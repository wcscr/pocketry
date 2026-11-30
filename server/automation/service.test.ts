import { mkdir, mkdtemp, readFile, readdir, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { beforeEach, afterEach, describe, expect, it } from "vitest";
import { ConnectedLibrary } from "../../shared/project-library/library";
import { readFolderProject } from "../../shared/project-library/format";
import { serializeProjectDoc } from "../../shared/gridfinity/project";
import { MAX_STAGED_PLANS, NodeLibraryFolder, STAGED_PLANS_DIR, SVG_IMPORTS_DIR } from "../project-library/node-folder";
import { folderFixture, modelBrowserFolder } from "../project-library/folder.test-support";
import { AutomationService } from "./service";
import { nodeProjectEditLocks } from "./project-locks";

let root: string;
let folder: NodeLibraryFolder;
let library: ConnectedLibrary;
let service: AutomationService;

beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), "pocketry-commands-"));
  folder = await NodeLibraryFolder.connect(root);
  library = new ConnectedLibrary(folder);
  service = makeService(library, folder);
});
afterEach(async () => { await rm(root, { recursive: true, force: true }); });

function makeService(target: ConnectedLibrary, workspace: NodeLibraryFolder = folder) {
  return new AutomationService(target, {
    write: (extension, bytes) => workspace.publishArtifact(extension, bytes),
    model: async () => { throw new Error("Geometry is qualified separately."); },
  }, nodeProjectEditLocks(workspace), workspace);
}

describe("local automation commands", () => {
  it("copies and edits a browser-saved project with new identity and one undo step", async () => {
    const doc = readFolderProject(JSON.parse(await readFile("samples/wiha-60mm-drivers/wiha-60mm-drivers.pocketry.json", "utf8")));
    const browser = new ConnectedLibrary(modelBrowserFolder(root).folder);
    await browser.commit({ requestId: "browser-original", changes: [{ projectId: "wiha", parents: [], name: doc.name!, doc }] });
    const original = await browser.read("wiha");
    const label = original.doc.spec.surfaceTexts[0];
    const input = {
      projectId: "wiha", revision: original.revision, requestId: "copy-edit", expectedBase: null,
      name: "Driver set", edits: [
        { type: "set_label_text", labelId: label.id, text: "Torx" },
        { type: "set_materials", settings: { binColor: "#334455" } },
      ],
    };
    const copied = await service.commands.copy_project.execute(input, new AbortController().signal);
    if (!("publications" in copied.outcome)) throw new Error("Missing publication");
    const { revision, projectIds: [id] } = copied.outcome.publications[0];
    const reopened = await browser.read(id, revision);
    expect(reopened.doc.name).toBe(input.name);
    expect(reopened.doc.shapes).toEqual(original.doc.shapes);
    expect(reopened.doc.cutouts).toEqual(original.doc.cutouts);
    expect(reopened.doc.fingerHoles).toEqual(original.doc.fingerHoles);
    expect(reopened.doc.spec.surfaceTexts[0]).toEqual({ ...label, text: "Torx" });
    expect(reopened.doc.materials).toMatchObject({ binColor: "#334455" });
    expect(reopened.doc.history!.stack).toHaveLength((original.doc.history?.index ?? 0) + 2);
    const restarted = makeService(new ConnectedLibrary(await NodeLibraryFolder.connect(root)));
    expect(await restarted.execute("copy_project", input)).toEqual({ outcome: copied.outcome });
    await expect(restarted.execute("copy_project", { ...input, name: "Other" })).rejects.toMatchObject({ code: "request-reused" });
    expect((await readdir(root)).filter(name => name.startsWith("pocketry-r"))).toHaveLength(2);

    const summary = await restarted.commands.read_project.execute({ projectId: id }, new AbortController().signal);
    expect(summary).toMatchObject({ projectId: id, revision, summary: { pockets: 2, labels: 1 } });
    expect(summary).not.toHaveProperty("geometry");
    expect(summary).not.toHaveProperty("history");
    const output = await restarted.commands.export_revision.execute({ projectId: id, revision, format: "backup" }, new AbortController().signal);
    const backup = await readFile(output.artifact.path, "utf8");
    expect(backup).toBe(JSON.stringify(serializeProjectDoc(reopened.doc)));
    expect(readFolderProject(JSON.parse(backup))).toEqual(reopened.doc);
  });

  it("validates the whole batch and preserves the original file on late rejection", async () => {
    const doc = folderFixture();
    await library.commit({ requestId: "create", changes: [{ projectId: "bin", name: doc.name, doc, parents: [] }] });
    const base = await library.read("bin");
    const change = { type: "set_compartments", settings: { columns: 3 } };
    await expect(service.execute("commit_project", {
      requestId: "invalid", projectId: "bin", expectedBase: base.revision,
      edits: [change, { type: "set_pocket_clearance", pocketId: "missing", clearanceMm: 1 }],
    })).rejects.toMatchObject({ code: "validation", details: { editIndex: 1 } });
    expect((await library.read("bin")).doc).toEqual(base.doc);
    expect(await library.inspect("invalid")).toMatchObject({ status: "not-found" });
    const edit = { requestId: "valid", projectId: "bin", expectedBase: base.revision, edits: [change] };
    await expect(service.execute("commit_project", edit)).resolves.toMatchObject({ outcome: { status: "published" } });
    await expect(makeService(new ConnectedLibrary(folder)).execute("commit_project", edit)).resolves.toMatchObject({ outcome: { status: "published" } });
    await expect(service.execute("commit_project", { ...edit, requestId: "stale" })).rejects.toMatchObject({ code: "stale-base" });
    expect((await readdir(root)).filter(name => name.startsWith("pocketry-r"))).toHaveLength(2);
  });

  it("starts the same two-row grid as the browser when enabling unused compartments", async () => {
    const doc = folderFixture("Empty hollow bin", 1);
    await library.commit({ requestId: "new-hollow", changes: [{ projectId: "hollow", parents: [], name: doc.name, doc }] });
    const { revision } = await library.read("hollow");
    const result = await service.commands.apply_edits.execute({
      projectId: "hollow", revision, edits: [{ type: "set_compartments", settings: { enabled: true } }],
    }, new AbortController().signal);
    expect(result.summary.compartments).toMatchObject({ enabled: true, rows: 2, columns: 1 });
    expect(result.validation.ok).toBe(true);
    expect((await library.read("hollow")).revision).toBe(revision);
  });

  it("uses bounded project pages and rejects unsupported versions and arbitrary patches", async () => {
    for (const suffix of ["a", "b"]) {
      const input = { name: "New bin " + suffix, requestId: "new-" + suffix, expectedBase: null };
      await service.execute("create_project", input);
      await expect(makeService(new ConnectedLibrary(folder)).execute("create_project", input)).resolves.toMatchObject({ outcome: { status: "published" } });
    }
    const first = await service.commands.list_projects.execute({ limit: 1 }, new AbortController().signal);
    expect(first.projects).toHaveLength(1);
    const next = await service.commands.list_projects.execute({ after: first.nextAfter, limit: 1 }, new AbortController().signal);
    expect(next.projects).toHaveLength(1);
    expect(next.projects[0].projectId).not.toBe(first.projects[0].projectId);
    expect(next.nextAfter).toBeNull();
    await expect(service.execute("import_project", {
      name: "Future project", requestId: "future", expectedBase: null, document: { schemaVersion: 700 },
    })).rejects.toMatchObject({ code: "unsupported-version" });
    await expect(service.execute("apply_edits", {
      projectId: next.projects[0].projectId, revision: next.projects[0].heads[0].revision,
      edits: [{ type: "set_compartments", settings: { columns: 3 }, arbitrary: "gridX" }],
    })).rejects.toMatchObject({ code: "validation" });
  });

  it("stages SVG previews by planId without echoing geometry and survives restarts", async () => {
    const svg = '<svg xmlns="http://www.w3.org/2000/svg" width="72mm" height="32mm" viewBox="0 0 72 32"><rect x="4" y="4" width="64" height="24" rx="2"/></svg>';
    const planned = await service.commands.preview_svg_bin.execute({
      svg,
      options: { objectDepthMm: 9, objectHeightMm: 16, name: "Driver", fingerAccess: { placement: "sides", diameterMm: 12 } },
    }, new AbortController().signal);
    expect(planned.planId).toMatch(/^plan-[0-9a-f]{64}$/);
    expect(planned.summary).toMatchObject({ gridX: 2, gridY: 1, heightUnits: 4, fingerPlacement: "sides" });
    expect("project" in planned).toBe(false);
    expect((await readdir(root)).filter(name => name.startsWith("pocketry-r"))).toHaveLength(0);

    // A fresh service instance (CLI invocation or restarted MCP server) imports via planId with zero vertex echo.
    const restartedFolder = await NodeLibraryFolder.connect(root);
    const restarted = makeService(new ConnectedLibrary(restartedFolder), restartedFolder);
    const importArgs = { name: "Driver bin", requestId: "import-svg-preview", expectedBase: null, planId: planned.planId };
    const imported = await restarted.commands.import_project.execute(importArgs, new AbortController().signal);
    expect(imported.outcome).toMatchObject({ status: "published" });
    if (!("publications" in imported.outcome)) throw new Error("Missing publication");
    const { projectIds: [projectId], revision } = imported.outcome.publications[0];
    const validation = await restarted.commands.validate_project.execute({ projectId, revision }, new AbortController().signal);
    expect(validation.validation.ok).toBe(true);
    const exported = await restarted.commands.export_revision.execute({ projectId, revision, format: "backup" }, new AbortController().signal);
    expect(readFolderProject(JSON.parse(await readFile(exported.artifact.path, "utf8"))).cutouts).toHaveLength(1);

    // Tampered staged plan is rejected by content hash verification.
    await writeFile(join(root, STAGED_PLANS_DIR, `${planned.planId}.json`), '{"tampered":true}');
    await expect(restarted.execute("import_project", {
      name: "Tampered plan", requestId: "tampered-plan", expectedBase: null, planId: planned.planId,
    })).rejects.toMatchObject({ code: "corrupt" });

    // Replay stays idempotent even if staged plans are later cleared.
    await rm(join(root, STAGED_PLANS_DIR), { recursive: true, force: true });
    expect(await restarted.execute("import_project", importArgs)).toEqual({ outcome: imported.outcome });
    await expect(restarted.execute("import_project", {
      name: "Missing plan", requestId: "missing-plan", expectedBase: null, planId: planned.planId,
    })).rejects.toMatchObject({ code: "not-found" });

    // Read-only library mounts still allow read-only preview_svg_bin via in-memory fallback.
    const readOnlyService = new AutomationService(library, {
      write: () => { throw new Error("read-only"); },
      model: () => { throw new Error("read-only"); },
    }, nodeProjectEditLocks(folder), {
      listSvgImports: async () => ({ imports: [], truncated: false }),
      readSvgImport: () => folder.readSvgImport("missing.svg", 1024),
      savePlan: async () => { throw new (await import("../../shared/project-library/format")).LibraryError("permission", "Read-only."); },
      readPlan: async () => null,
    });
    const readOnlyPreview = await readOnlyService.commands.preview_svg_bin.execute({
      svg, options: { objectDepthMm: 9, objectHeightMm: 16, name: "Driver", fingerAccess: { placement: "sides", diameterMm: 12 } },
    }, new AbortController().signal);
    expect(readOnlyPreview.planId).toBe(planned.planId);

    // Explicit includeProject still returns the full editable document when requested.
    const withProject = await service.commands.preview_svg_bin.execute({
      svg, includeProject: true,
      options: { objectDepthMm: 9, objectHeightMm: 16, name: "Driver", fingerAccess: { placement: "sides", diameterMm: 12 } },
    }, new AbortController().signal);
    expect(withProject.planId).toBe(planned.planId);
    expect(withProject).toHaveProperty("project");

    await expect(service.execute("preview_svg_bin", {
      svg: '<svg xmlns="http://www.w3.org/2000/svg" width="10mm" height="10mm"><path d="M 0 0 L 10 10"/></svg>',
      options: { objectDepthMm: 5 },
    })).rejects.toMatchObject({ code: "validation" });
    await expect(service.execute("preview_svg_bin", {
      svg: "x".repeat(2 * 1024 * 1024 + 1),
      options: { objectDepthMm: 5 },
    })).rejects.toMatchObject({ code: "validation" });
    await expect(service.execute("preview_svg_bin", {
      svg, svgRef: "tool.svg", options: { objectDepthMm: 5 },
    })).rejects.toMatchObject({ code: "validation" });
    await expect(service.execute("import_project", {
      name: "Both", requestId: "both", expectedBase: null, planId: planned.planId, document: {},
    })).rejects.toMatchObject({ code: "validation" });
  });

  it("lists and reads confined SVG files from imports/ and rejects symlinks or paths", async () => {
    expect(await service.commands.list_imports.execute({}, new AbortController().signal)).toEqual({ imports: [], truncated: false });
    const importsDir = join(root, SVG_IMPORTS_DIR);
    await mkdir(importsDir);
    const svg = '<svg xmlns="http://www.w3.org/2000/svg" width="30mm" height="16mm" viewBox="0 0 30 16"><rect x="2" y="2" width="26" height="12"/></svg>';
    await writeFile(join(importsDir, "pliers.svg"), svg);
    await writeFile(join(importsDir, "calipers.svg"), svg);
    await writeFile(join(importsDir, "notes.txt"), "ignored");
    await symlink(join(importsDir, "pliers.svg"), join(importsDir, "linked.svg"));

    const listed = await service.commands.list_imports.execute({}, new AbortController().signal);
    expect(listed.truncated).toBe(false);
    expect(listed.imports.map(entry => entry.name)).toEqual(["calipers.svg", "pliers.svg"]);

    const planned = await service.commands.preview_svg_bin.execute({
      svgRef: "calipers.svg", options: { objectDepthMm: 8 },
    }, new AbortController().signal);
    expect(planned.summary).toMatchObject({ gridX: 1, gridY: 1 });
    const imported = await service.commands.import_project.execute({
      name: "Calipers", requestId: "import-calipers", expectedBase: null, planId: planned.planId,
    }, new AbortController().signal);
    if (!("publications" in imported.outcome)) throw new Error("Missing publication");
    const saved = await library.read(imported.outcome.publications[0].projectIds[0]);
    expect(saved.doc.shapes[0].name).toBe("calipers");

    await expect(service.execute("preview_svg_bin", { svgRef: "../escape.svg", options: { objectDepthMm: 8 } }))
      .rejects.toMatchObject({ code: "validation" });
    await expect(service.execute("preview_svg_bin", { svgRef: "linked.svg", options: { objectDepthMm: 8 } }))
      .rejects.toMatchObject({ code: "corrupt" });
    await expect(service.execute("preview_svg_bin", { svgRef: "missing.svg", options: { objectDepthMm: 8 } }))
      .rejects.toMatchObject({ code: "not-found" });
  });

  it("prunes staged plans to the configured bound", async () => {
    for (let i = 0; i < MAX_STAGED_PLANS + 4; i++) {
      const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${20 + i}mm" height="12mm" viewBox="0 0 ${20 + i} 12"><rect x="1" y="1" width="${18 + i}" height="10"/></svg>`;
      await service.commands.preview_svg_bin.execute({
        svg, options: { objectDepthMm: 5, fingerAccess: { placement: "none" } },
      }, new AbortController().signal);
    }
    const stagedFiles = (await readdir(join(root, STAGED_PLANS_DIR))).filter(name => name.endsWith(".json"));
    expect(stagedFiles.length).toBeLessThanOrEqual(MAX_STAGED_PLANS);
  });

  it("returns a compact vertex-free layout view in read_project", async () => {
    const ryobi = readFolderProject(JSON.parse(await readFile("samples/ryobi-cutter/ryobi-cutter.pocketry.json", "utf8")));
    const wiha = readFolderProject(JSON.parse(await readFile("samples/wiha-60mm-drivers/wiha-60mm-drivers.pocketry.json", "utf8")));
    await library.commit({
      requestId: "seed-layout-samples",
      changes: [
        { projectId: "ryobi", parents: [], name: ryobi.name!, doc: ryobi },
        { projectId: "wiha", parents: [], name: wiha.name!, doc: wiha },
      ],
    });
    const ryobiLayout = await service.commands.read_project.execute({ projectId: "ryobi", detail: "layout" }, new AbortController().signal);
    const ryobiGeometry = await service.commands.read_project.execute({ projectId: "ryobi", detail: "geometry" }, new AbortController().signal);
    const layoutJson = JSON.stringify(ryobiLayout);
    const geometryJson = JSON.stringify(ryobiGeometry);
    expect(layoutJson).not.toContain("outlineMm");
    expect(layoutJson).not.toContain("curvesMm");
    expect(layoutJson.length).toBeLessThan(geometryJson.length / 4);
    expect(ryobiLayout).toMatchObject({
      projectId: "ryobi",
      layout: {
        envelope: {
          footprintKind: "custom",
          cells: expect.any(Array),
          bottom: "gridfinity",
          lip: "standard",
          interiorMm: null,
          infillTopZMm: expect.any(Number),
        },
        shapes: [expect.objectContaining({ id: ryobi.shapes[0].id, pointCount: ryobi.shapes[0].pointCount, obbMm: expect.any(Object) })],
        pockets: [expect.objectContaining({ id: ryobi.cutouts[0].id, shapeId: ryobi.cutouts[0].shapeId, clearanceMm: ryobi.cutouts[0].clearanceMm })],
      },
    });

    const wihaLayout = await service.commands.read_project.execute({ projectId: "wiha", detail: "layout" }, new AbortController().signal);
    expect(wihaLayout).toMatchObject({
      projectId: "wiha",
      layout: {
        envelope: {
          footprintKind: "rectangle",
          interiorMm: { widthMm: expect.any(Number), lengthMm: expect.any(Number) },
        },
        pockets: expect.arrayContaining([expect.objectContaining({ id: wiha.cutouts[0].id })]),
        labels: expect.arrayContaining([expect.objectContaining({ id: wiha.spec.surfaceTexts[0].id })]),
      },
    });
  });
});
