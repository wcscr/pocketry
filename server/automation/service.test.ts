import { createHash } from "node:crypto";
import { link, mkdtemp, readFile, readdir, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { beforeEach, afterEach, describe, expect, it } from "vitest";
import { ConnectedLibrary } from "../../shared/project-library/library";
import { readFolderProject } from "../../shared/project-library/format";
import { serializeProjectDoc } from "../../shared/gridfinity/project";
import { MAX_STAGED_PLANS, NodeLibraryFolder, stagedPlanFilename } from "../project-library/node-folder";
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

  it("preserves read-only v1 preview_svg_bin and stages compact plans via explicit stage_svg_bin", async () => {
    const svg = '<svg xmlns="http://www.w3.org/2000/svg" width="72mm" height="32mm" viewBox="0 0 72 32"><rect x="4" y="4" width="64" height="24" rx="2"/></svg>';
    const options = { objectDepthMm: 9, objectHeightMm: 16, name: "Driver", fingerAccess: { placement: "sides" as const, diameterMm: 12 } };

    // API v1 default: preview_svg_bin is strictly read-only (creates no staged files) and returns project JSON for import_project.
    const v1Preview = await service.commands.preview_svg_bin.execute({ svg, options }, new AbortController().signal);
    expect(v1Preview.summary).toMatchObject({ gridX: 2, gridY: 1, heightUnits: 4, fingerPlacement: "sides" });
    expect("project" in v1Preview && v1Preview.project).toBeTruthy();
    expect("planId" in v1Preview).toBe(false);
    expect(await readdir(root)).toEqual([]);
    const v1Imported = await service.commands.import_project.execute({
      name: "Driver v1", requestId: "import-svg-v1", expectedBase: null, document: (v1Preview as { project: Record<string, unknown> }).project,
    }, new AbortController().signal);
    expect(v1Imported.outcome).toMatchObject({ status: "published" });

    // Read-only compact sizing preview (includeProject: false) also writes nothing.
    const compactPreview = await service.commands.preview_svg_bin.execute({
      svg, options, includeProject: false,
    }, new AbortController().signal);
    expect(compactPreview).toEqual({ summary: v1Preview.summary });
    expect((await readdir(root)).filter(name => name.startsWith("pocketry-plan-"))).toEqual([]);

    // Explicit mutating stage_svg_bin stages a content-addressed planId without echoing geometry.
    const staged = await service.commands.stage_svg_bin.execute({ svg, options }, new AbortController().signal);
    expect(staged.planId).toMatch(/^plan-[0-9a-f]{64}$/);
    expect(staged.summary).toMatchObject({ gridX: 2, gridY: 1, heightUnits: 4, fingerPlacement: "sides" });
    expect("project" in staged).toBe(false);
    const planFile = join(root, stagedPlanFilename(staged.planId));

    // A fresh service instance (CLI invocation or restarted MCP server) imports via planId with zero vertex echo.
    const restartedFolder = await NodeLibraryFolder.connect(root);
    const restarted = makeService(new ConnectedLibrary(restartedFolder), restartedFolder);
    const importArgs = { name: "Driver bin", requestId: "import-svg-staged", expectedBase: null, planId: staged.planId };
    const imported = await restarted.commands.import_project.execute(importArgs, new AbortController().signal);
    expect(imported.outcome).toMatchObject({ status: "published" });
    if (!("publications" in imported.outcome)) throw new Error("Missing publication");
    const { projectIds: [projectId], revision } = imported.outcome.publications[0];
    const validation = await restarted.commands.validate_project.execute({ projectId, revision }, new AbortController().signal);
    expect(validation.validation.ok).toBe(true);
    const exported = await restarted.commands.export_revision.execute({ projectId, revision, format: "backup" }, new AbortController().signal);
    expect(readFolderProject(JSON.parse(await readFile(exported.artifact.path, "utf8"))).cutouts).toHaveLength(1);

    // Tampered staged plan is rejected by content hash verification.
    await writeFile(planFile, '{"tampered":true}');
    await expect(restarted.execute("import_project", {
      name: "Tampered plan", requestId: "tampered-plan", expectedBase: null, planId: staged.planId,
    })).rejects.toMatchObject({ code: "corrupt" });

    // Replay stays idempotent even if staged plans are later cleared.
    await rm(planFile, { force: true });
    expect(await restarted.execute("import_project", importArgs)).toEqual({ outcome: imported.outcome });
    await expect(restarted.execute("import_project", {
      name: "Missing plan", requestId: "missing-plan", expectedBase: null, planId: staged.planId,
    })).rejects.toMatchObject({ code: "not-found" });

    await expect(service.execute("preview_svg_bin", {
      svg: '<svg xmlns="http://www.w3.org/2000/svg" width="10mm" height="10mm"><path d="M 0 0 L 10 10"/></svg>',
      options: { objectDepthMm: 5 },
    })).rejects.toMatchObject({ code: "validation" });
    await expect(service.execute("preview_svg_bin", {
      svg: "x".repeat(2 * 1024 * 1024 + 1),
      options: { objectDepthMm: 5 },
    })).rejects.toMatchObject({ code: "validation" });
    await expect(service.execute("stage_svg_bin", {
      svg, svgRef: "tool.svg", options: { objectDepthMm: 5 },
    })).rejects.toMatchObject({ code: "validation" });
    await expect(service.execute("import_project", {
      name: "Both", requestId: "both", expectedBase: null, planId: staged.planId, document: {},
    })).rejects.toMatchObject({ code: "validation" });
  });

  it("lists and reads root-confined SVG files and rejects symlinks, hardlinks, and paths", async () => {
    expect(await service.commands.list_imports.execute({}, new AbortController().signal)).toEqual({ imports: [], truncated: false });
    const svg = '<svg xmlns="http://www.w3.org/2000/svg" width="30mm" height="16mm" viewBox="0 0 30 16"><rect x="2" y="2" width="26" height="12"/></svg>';
    await writeFile(join(root, "pliers.svg"), svg);
    await writeFile(join(root, "calipers.svg"), svg);
    await writeFile(join(root, "notes.txt"), "ignored");
    await symlink(join(root, "pliers.svg"), join(root, "linked.svg"));

    const outside = await mkdtemp(join(tmpdir(), "pocketry-outside-"));
    try {
      const outsideSvg = join(outside, "secret.svg");
      await writeFile(outsideSvg, svg);
      await link(outsideSvg, join(root, "hardlinked.svg"));

      const listed = await service.commands.list_imports.execute({}, new AbortController().signal);
      expect(listed.truncated).toBe(false);
      expect(listed.imports.map(entry => entry.name)).toEqual(["calipers.svg", "pliers.svg"]);

      const staged = await service.commands.stage_svg_bin.execute({
        svgRef: "calipers.svg", options: { objectDepthMm: 8 },
      }, new AbortController().signal);
      expect(staged.summary).toMatchObject({ gridX: 1, gridY: 1 });
      const imported = await service.commands.import_project.execute({
        name: "Calipers", requestId: "import-calipers", expectedBase: null, planId: staged.planId,
      }, new AbortController().signal);
      if (!("publications" in imported.outcome)) throw new Error("Missing publication");
      const saved = await library.read(imported.outcome.publications[0].projectIds[0]);
      expect(saved.doc.shapes[0].name).toBe("calipers");

      await expect(service.execute("stage_svg_bin", { svgRef: "../escape.svg", options: { objectDepthMm: 8 } }))
        .rejects.toMatchObject({ code: "validation" });
      await expect(service.execute("stage_svg_bin", { svgRef: "linked.svg", options: { objectDepthMm: 8 } }))
        .rejects.toMatchObject({ code: "corrupt" });
      await expect(service.execute("stage_svg_bin", { svgRef: "hardlinked.svg", options: { objectDepthMm: 8 } }))
        .rejects.toMatchObject({ code: "corrupt" });
      await expect(service.execute("stage_svg_bin", { svgRef: "missing.svg", options: { objectDepthMm: 8 } }))
        .rejects.toMatchObject({ code: "not-found" });

      // A symlink placed at a staged plan filename is rejected and leaves the outside target untouched.
      const planPath = join(root, stagedPlanFilename(staged.planId));
      await rm(planPath, { force: true });
      await symlink(outsideSvg, planPath);
      await expect(service.execute("stage_svg_bin", { svgRef: "calipers.svg", options: { objectDepthMm: 8 } }))
        .rejects.toMatchObject({ code: "corrupt" });
      expect(await readFile(outsideSvg, "utf8")).toBe(svg);
    } finally {
      await rm(outside, { recursive: true, force: true });
    }
  });

  it("prunes staged plans to the configured bound", async () => {
    for (let i = 0; i < MAX_STAGED_PLANS + 4; i++) {
      const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${20 + i}mm" height="12mm" viewBox="0 0 ${20 + i} 12"><rect x="1" y="1" width="${18 + i}" height="10"/></svg>`;
      await service.commands.stage_svg_bin.execute({
        svg, options: { objectDepthMm: 5, fingerAccess: { placement: "none" } },
      }, new AbortController().signal);
    }
    const stagedFiles = (await readdir(root)).filter(name => /^pocketry-plan-[0-9a-f]{64}\.json$/.test(name));
    expect(stagedFiles.length).toBeLessThanOrEqual(MAX_STAGED_PLANS);
  });

  it("returns a compact vertex-free layout view with accurate split depths and bounded OBB cost", async () => {
    const ryobi = readFolderProject(JSON.parse(await readFile("samples/ryobi-cutter/ryobi-cutter.pocketry.json", "utf8")));
    const wiha = readFolderProject(JSON.parse(await readFile("samples/wiha-60mm-drivers/wiha-60mm-drivers.pocketry.json", "utf8")));
    // Also build a 2,500-vertex circle outline (exceeds MAX_LAYOUT_OBB_SHAPE_POINTS) to verify OBB work stays bounded.
    const ring = Array.from({ length: 2_500 }, (_, i) => {
      const theta = (2 * Math.PI * i) / 2_500;
      return { x: Math.cos(theta) * 10, y: Math.sin(theta) * 10 };
    });
    const denseDoc = readFolderProject({
      ...wiha,
      name: "Dense circle",
      shapes: [{ id: "dense-shape", name: "Dense circle", outlineMm: [{ outer: ring, holes: [] }], bboxMm: { minX: -10, minY: -10, maxX: 10, maxY: 10 }, pointCount: ring.length, sourceMmPerPx: 1 }],
      cutouts: [],
      fingerHoles: [],
    });
    await library.commit({
      requestId: "seed-layout-samples",
      changes: [
        { projectId: "ryobi", parents: [], name: ryobi.name!, doc: ryobi },
        { projectId: "wiha", parents: [], name: wiha.name!, doc: wiha },
        { projectId: "dense", parents: [], name: "Dense circle", doc: denseDoc },
      ],
    });
    const ryobiLayout = await service.commands.read_project.execute({ projectId: "ryobi", detail: "layout" }, new AbortController().signal);
    const ryobiGeometry = await service.commands.read_project.execute({ projectId: "ryobi", detail: "geometry" }, new AbortController().signal);
    const layoutJson = JSON.stringify(ryobiLayout);
    const geometryJson = JSON.stringify(ryobiGeometry);
    expect(layoutJson).not.toContain("outlineMm");
    expect(layoutJson).not.toContain("curvesMm");
    expect(layoutJson.length).toBeLessThan(geometryJson.length / 4);
    const ryobiPocket = (ryobiLayout as unknown as { layout: { pockets: Record<string, unknown>[] } }).layout.pockets[0];
    expect(ryobiPocket).not.toHaveProperty("resolvedDepthMm");
    expect(ryobiPocket).not.toHaveProperty("floorZMm");
    expect(ryobiPocket).toMatchObject({
      id: ryobi.cutouts[0].id,
      shapeId: ryobi.cutouts[0].shapeId,
      clearanceMm: ryobi.cutouts[0].clearanceMm,
      splitSections: [
        expect.objectContaining({ resolvedDepthMm: expect.any(Number), floorZMm: expect.any(Number) }),
        expect.objectContaining({ resolvedDepthMm: expect.any(Number), floorZMm: expect.any(Number) }),
      ],
    });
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
      },
    });

    const wihaLayout = await service.commands.read_project.execute({ projectId: "wiha", detail: "layout" }, new AbortController().signal);
    const wihaPockets = (wihaLayout as unknown as { layout: { pockets: Record<string, unknown>[] } }).layout.pockets;
    const splitWiha = wihaPockets.find(pocket => "splitSections" in pocket) as { splitSections: { resolvedDepthMm: number }[] } | undefined;
    expect(splitWiha).toBeDefined();
    expect(splitWiha).not.toHaveProperty("resolvedDepthMm");
    expect(splitWiha!.splitSections.map(s => s.resolvedDepthMm)).toEqual([5.5, 10.25]);
    expect(wihaLayout).toMatchObject({
      projectId: "wiha",
      layout: {
        envelope: {
          footprintKind: "rectangle",
          interiorMm: { widthMm: expect.any(Number), lengthMm: expect.any(Number) },
        },
        labels: expect.arrayContaining([expect.objectContaining({ id: wiha.spec.surfaceTexts[0].id })]),
      },
    });

    const denseLayout = await service.commands.read_project.execute({ projectId: "dense", detail: "layout" }, new AbortController().signal);
    const denseShape = (denseLayout as unknown as { layout: { shapes: Record<string, unknown>[] } }).layout.shapes[0];
    expect(denseShape).toMatchObject({ id: "dense-shape", sizeMm: { width: 20, length: 20 }, pointCount: 2_500 });
    expect(denseShape).not.toHaveProperty("obbMm");
  });

  it("validates and routes fit-check-stl exports with thickness and style options", async () => {
    const calls: { format: string; fitCheck?: { thicknessMm?: number; style?: string } }[] = [];
    const fitService = new AutomationService(library, {
      write: (extension, bytes) => folder.publishArtifact(extension, bytes),
      model: async (_project, format, _signal, fitCheck) => {
        calls.push({ format, fitCheck });
        return new Uint8Array([1, 2, 3, 4]);
      },
    }, nodeProjectEditLocks(folder), folder);

    const empty = await fitService.commands.create_project.execute({
      name: "Empty", requestId: "empty-fit", expectedBase: null,
    }, new AbortController().signal);
    if (!("publications" in empty.outcome)) throw new Error("Missing publication");
    const emptyPub = empty.outcome.publications[0];
    await expect(fitService.execute("export_revision", {
      projectId: emptyPub.projectIds[0], revision: emptyPub.revision, format: "fit-check-stl",
    })).rejects.toMatchObject({ code: "validation" });

    const svg = '<svg xmlns="http://www.w3.org/2000/svg" width="40mm" height="20mm" viewBox="0 0 40 20"><rect x="2" y="2" width="36" height="16"/></svg>';
    const planned = await fitService.commands.stage_svg_bin.execute({
      svg, options: { objectDepthMm: 8 },
    }, new AbortController().signal);
    const imported = await fitService.commands.import_project.execute({
      name: "Pocketed", requestId: "pocketed-fit", expectedBase: null, planId: planned.planId,
    }, new AbortController().signal);
    if (!("publications" in imported.outcome)) throw new Error("Missing publication");
    const pub = imported.outcome.publications[0];

    const defaultFit = await fitService.commands.export_revision.execute({
      projectId: pub.projectIds[0], revision: pub.revision, format: "fit-check-stl",
    }, new AbortController().signal);
    expect(defaultFit.artifact.path.endsWith(".stl")).toBe(true);
    expect(defaultFit.artifact.format).toBe("fit-check-stl");

    await fitService.commands.export_revision.execute({
      projectId: pub.projectIds[0], revision: pub.revision, format: "fit-check-stl", thicknessMm: 0.8, fitCheckStyle: "full",
    }, new AbortController().signal);
    expect(calls).toEqual([
      { format: "fit-check-stl", fitCheck: { thicknessMm: 0.6, style: "outline" } },
      { format: "fit-check-stl", fitCheck: { thicknessMm: 0.8, style: "full" } },
    ]);

    // Unfinished pocket depths, hollow bins, and non-text layout errors fail fast with validation before spawning the worker.
    const savedDoc = (await library.read(pub.projectIds[0], pub.revision)).doc;
    const pendingDoc = {
      ...savedDoc,
      cutouts: [{ ...savedDoc.cutouts[0], depthPending: true }],
    };
    const hollowDoc = {
      ...savedDoc,
      spec: { ...savedDoc.spec, fill: "none" as const },
    };
    const oversizedPocketDoc = {
      ...savedDoc,
      cutouts: [{ ...savedDoc.cutouts[0], position: { x: 200, y: 0 } }],
    };
    const fingerOnlyDoc = {
      ...savedDoc,
      cutouts: [],
      fingerHoles: [{ id: "fh-1", kind: "straight" as const, center: { x: 0, y: 0 }, diameterMm: 16, depthMm: 10, topFilletMm: 0, bottomFilletMm: 0, rotationDeg: 0 }],
    };
    const extraCommit = await library.commit({
      requestId: "fit-check-gating-cases",
      changes: [
        { projectId: "pending-fit", parents: [], name: "Pending Fit", doc: pendingDoc },
        { projectId: "hollow-fit", parents: [], name: "Hollow Fit", doc: hollowDoc },
        { projectId: "invalid-fit", parents: [], name: "Invalid Fit", doc: oversizedPocketDoc },
        { projectId: "finger-fit", parents: [], name: "Finger Fit", doc: fingerOnlyDoc },
      ],
    });
    if (!("publications" in extraCommit)) throw new Error("Missing gating publication");
    const extraRev = extraCommit.publications[0].revision;

    await expect(fitService.execute("export_revision", {
      projectId: "pending-fit", revision: extraRev, format: "fit-check-stl",
    })).rejects.toMatchObject({ code: "validation" });
    await expect(fitService.execute("export_revision", {
      projectId: "hollow-fit", revision: extraRev, format: "fit-check-stl",
    })).rejects.toMatchObject({ code: "validation" });
    await expect(fitService.execute("export_revision", {
      projectId: "invalid-fit", revision: extraRev, format: "fit-check-stl",
    })).rejects.toMatchObject({ code: "validation" });
    // Finger-access-only solid bin is rejected for outline style, but allowed for full style (matching Bin UI).
    await expect(fitService.execute("export_revision", {
      projectId: "finger-fit", revision: extraRev, format: "fit-check-stl", fitCheckStyle: "outline",
    })).rejects.toMatchObject({ code: "validation" });
    await fitService.commands.export_revision.execute({
      projectId: "finger-fit", revision: extraRev, format: "fit-check-stl", fitCheckStyle: "full",
    }, new AbortController().signal);
    expect(calls).toHaveLength(3);

    await expect(fitService.execute("export_revision", {
      projectId: pub.projectIds[0], revision: pub.revision, format: "stl", thicknessMm: 0.8,
    })).rejects.toMatchObject({ code: "validation" });
  });

  it("keeps apply_edits strictly read-only and stages validated batches via explicit stage_edits", async () => {
    const first = await service.commands.create_project.execute({
      name: "Organizer", requestId: "create-edit-plan-1", expectedBase: null, gridX: 2, gridY: 2, heightUnits: 4, fill: "none",
    }, new AbortController().signal);
    const second = await service.commands.create_project.execute({
      name: "Other", requestId: "create-edit-plan-2", expectedBase: null, gridX: 2, gridY: 2, heightUnits: 4, fill: "none",
    }, new AbortController().signal);
    if (!("publications" in first.outcome) || !("publications" in second.outcome)) throw new Error("Missing publications");
    const projectId = first.outcome.publications[0].projectIds[0];
    const baseRevision = first.outcome.publications[0].revision;
    const otherProjectId = second.outcome.publications[0].projectIds[0];
    const otherRevision = second.outcome.publications[0].revision;

    // apply_edits is strictly read-only: writes no staged plan files and returns no planId.
    const readOnlyPreview = await service.commands.apply_edits.execute({
      projectId,
      revision: baseRevision,
      edits: [{ type: "set_compartments", settings: { enabled: true, rows: 2, columns: 3 } }],
    }, new AbortController().signal);
    expect(readOnlyPreview.validation.ok).toBe(true);
    expect("planId" in readOnlyPreview).toBe(false);
    expect((await readdir(root)).filter(name => name.startsWith("pocketry-plan-"))).toEqual([]);

    // stage_edits previews and stages a content-addressed planId bound to (projectId, baseRevision).
    const staged = await service.commands.stage_edits.execute({
      projectId,
      revision: baseRevision,
      edits: [{ type: "set_compartments", settings: { enabled: true, rows: 2, columns: 3 } }],
    }, new AbortController().signal);
    expect(staged.validation.ok).toBe(true);
    expect(staged.planId).toMatch(/^plan-[0-9a-f]{64}$/);

    // Invalid edit previews return planId: null without staging a file.
    const tightSvg = '<svg xmlns="http://www.w3.org/2000/svg" width="34mm" height="16mm" viewBox="0 0 34 16"><rect x="1" y="1" width="32" height="14"/></svg>';
    const tightPlan = await service.commands.stage_svg_bin.execute({
      svg: tightSvg, options: { objectDepthMm: 8 },
    }, new AbortController().signal);
    const tightImported = await service.commands.import_project.execute({
      name: "Tight", requestId: "create-tight-bin", expectedBase: null, planId: tightPlan.planId,
    }, new AbortController().signal);
    if (!("publications" in tightImported.outcome)) throw new Error("Missing tight publication");
    const tightId = tightImported.outcome.publications[0].projectIds[0];
    const tightSaved = await library.read(tightId);
    const invalidStaged = await service.commands.stage_edits.execute({
      projectId: tightId,
      revision: tightSaved.revision,
      edits: [{ type: "set_pocket_clearance", pocketId: tightSaved.doc.cutouts[0].id, clearanceMm: 5 }],
    }, new AbortController().signal);
    expect(invalidStaged.validation.ok).toBe(false);
    expect(invalidStaged.planId).toBeNull();

    // Cross-kind and cross-project replays are rejected clearly.
    await expect(service.execute("import_project", {
      name: "Wrong Kind", requestId: "wrong-kind-import", expectedBase: null, planId: staged.planId,
    })).rejects.toMatchObject({ code: "validation" });
    await expect(service.execute("commit_project", {
      requestId: "svg-plan-in-commit", projectId, expectedBase: baseRevision, planId: tightPlan.planId,
    })).rejects.toMatchObject({ code: "validation" });
    await expect(service.execute("commit_project", {
      requestId: "cross-project-commit", projectId: otherProjectId, expectedBase: otherRevision, planId: staged.planId,
    })).rejects.toMatchObject({ code: "validation" });
    await expect(service.execute("copy_project", {
      requestId: "cross-project-copy", name: "Bad Copy", expectedBase: null, projectId: otherProjectId, revision: otherRevision, planId: staged.planId,
    })).rejects.toMatchObject({ code: "validation" });
    await expect(service.execute("commit_project", {
      requestId: "both-commit", projectId, expectedBase: baseRevision, planId: staged.planId,
      edits: [{ type: "set_compartments", settings: { enabled: true, rows: 2, columns: 3 } }],
    })).rejects.toMatchObject({ code: "validation" });

    // copy_project and commit_project apply the staged edit batch cleanly, including across separate processes.
    const copied = await service.commands.copy_project.execute({
      requestId: "copy-via-plan", name: "Organizer Copy", expectedBase: null,
      projectId, revision: baseRevision, planId: staged.planId!,
    }, new AbortController().signal);
    if (!("publications" in copied.outcome)) throw new Error("Missing copy publication");
    const copiedDoc = await library.read(copied.outcome.publications[0].projectIds[0]);
    expect(copiedDoc.doc.spec.compartments).toMatchObject({ enabled: true, rows: 2, columns: 3 });

    const peerService = makeService(library, folder);
    let committedHead;
    try {
      const committed = await peerService.commands.commit_project.execute({
        requestId: "commit-via-plan", projectId, expectedBase: baseRevision, planId: staged.planId!,
      }, new AbortController().signal);
      if (!("publications" in committed.outcome)) throw new Error("Missing commit publication");
      committedHead = await library.read(projectId);
      expect(committedHead.doc.spec.compartments).toMatchObject({ enabled: true, rows: 2, columns: 3 });

      // Idempotent retry still succeeds even after the staged plan file is removed from disk on a fresh process.
      await rm(join(root, stagedPlanFilename(staged.planId!)));
      const replayed = await peerService.commands.commit_project.execute({
        requestId: "commit-via-plan", projectId, expectedBase: baseRevision, planId: staged.planId!,
      }, new AbortController().signal);
      expect(replayed.outcome).toEqual(committed.outcome);

      // A new requestId against a pruned plan fails cleanly with not-found.
      await expect(peerService.execute("commit_project", {
        requestId: "commit-pruned-plan", projectId, expectedBase: baseRevision, planId: staged.planId!,
      })).rejects.toMatchObject({ code: "not-found" });
    } finally {
      peerService.close();
    }

    // Wrong base revision and tampered staged edit plan are rejected.
    const secondStaged = await service.commands.stage_edits.execute({
      projectId, revision: committedHead.revision,
      edits: [{ type: "set_compartments", settings: { rows: 3 } }],
    }, new AbortController().signal);
    await expect(service.execute("commit_project", {
      requestId: "stale-plan-rev", projectId, expectedBase: baseRevision, planId: secondStaged.planId,
    })).rejects.toMatchObject({ code: "validation" });

    const planPath = join(root, stagedPlanFilename(secondStaged.planId!));
    const tampered = (await readFile(planPath, "utf8")).replace('"rows":3', '"rows":4');
    await writeFile(planPath, tampered);
    await expect(service.execute("commit_project", {
      requestId: "tampered-edit-plan", projectId, expectedBase: committedHead.revision, planId: secondStaged.planId,
    })).rejects.toMatchObject({ code: "corrupt" });
  });

  it("exports 2D layout-svg without spawning 3D geometry, hides exported SVGs from list_imports, and surfaces placementGroupId", async () => {
    const svg = '<svg xmlns="http://www.w3.org/2000/svg" width="40mm" height="20mm" viewBox="0 0 40 20"><rect x="2" y="2" width="36" height="16"/></svg>';
    await writeFile(join(root, "calipers.svg"), svg);
    const planned = await service.commands.stage_svg_bin.execute({
      svgRef: "calipers.svg", options: { objectDepthMm: 8 },
    }, new AbortController().signal);
    const imported = await service.commands.import_project.execute({
      name: "Grouped Bin", requestId: "grouped-import", expectedBase: null, planId: planned.planId,
    }, new AbortController().signal);
    if (!("publications" in imported.outcome)) throw new Error("Missing publication");
    const projectId = imported.outcome.publications[0].projectIds[0];
    const saved = await library.read(projectId);
    const placementGroup = {
      id: "grp-1",
      pivot: { x: 0, y: 0, z: 0 },
      origin: { x: 0, y: 0, z: 0 },
      rotation: [0, 0, 0, 1] as [number, number, number, number],
    };
    const groupedDoc = {
      ...saved.doc,
      cutouts: [{ ...saved.doc.cutouts[0], placementGroup }],
      fingerHoles: [{
        id: "fh-grp",
        kind: "straight" as const,
        center: { x: 0, y: 0 },
        diameterMm: 16,
        depthMm: 10,
        topFilletMm: 0,
        bottomFilletMm: 0,
        rotationDeg: 0,
        placementGroup,
      }],
    };
    const committed = await library.commit({
      requestId: "grouped-commit",
      changes: [{ projectId, parents: [saved.revision], name: "Grouped Bin", doc: groupedDoc }],
    });
    if (!("publications" in committed)) throw new Error("Missing grouped commit");
    const groupedRev = committed.publications[0].revision;

    const layoutRead = await service.commands.read_project.execute({
      projectId, revision: groupedRev, detail: "layout",
    }, new AbortController().signal) as unknown as {
      layout: {
        pockets: Array<{ id: string; placementGroupId?: string }>;
        fingerAccess: Array<{ id: string; placementGroupId?: string }>;
      };
    };
    expect(layoutRead.layout.pockets[0].placementGroupId).toBe("grp-1");
    expect(layoutRead.layout.fingerAccess[0].placementGroupId).toBe("grp-1");

    // layout-svg runs purely in 2D without invoking artifacts.model (which throws in this fixture).
    const exported = await service.commands.export_revision.execute({
      projectId, revision: groupedRev, format: "layout-svg",
    }, new AbortController().signal);
    expect(exported.artifact.format).toBe("layout-svg");
    expect(exported.artifact.path.endsWith(".svg")).toBe(true);
    const svgContent = await readFile(exported.artifact.path, "utf8");
    expect(svgContent).toContain("<svg ");
    expect(svgContent).toContain('data-finger-id="fh-grp"');
    expect(svgContent).toContain("Grouped Bin");

    // Exported layout-svg artifacts must not appear as user SVG imports.
    const listed = await service.commands.list_imports.execute({}, new AbortController().signal);
    expect(listed.imports.map(entry => entry.name)).toEqual(["calipers.svg"]);

    // Fit-check-only options are rejected on layout-svg.
    await expect(service.execute("export_revision", {
      projectId, revision: groupedRev, format: "layout-svg", thicknessMm: 0.8,
    })).rejects.toMatchObject({ code: "validation" });
  });

  it("supports a two-tool SVG workflow via add_svg_pocket and update_pocket with SVG digest pinning", async () => {
    const calipersSvg = '<svg xmlns="http://www.w3.org/2000/svg" width="40mm" height="20mm" viewBox="0 0 40 20"><rect x="2" y="2" width="36" height="16"/></svg>';
    const pliersSvg = '<svg xmlns="http://www.w3.org/2000/svg" width="34mm" height="18mm" viewBox="0 0 34 18"><rect x="2" y="2" width="30" height="14"/></svg>';
    await writeFile(join(root, "calipers.svg"), calipersSvg);
    await writeFile(join(root, "pliers.svg"), pliersSvg);

    const imports = await service.commands.list_imports.execute({}, new AbortController().signal);
    expect(imports.imports.map(entry => entry.name)).toEqual(["calipers.svg", "pliers.svg"]);

    const created = await service.commands.create_project.execute({
      name: "Two Tools", requestId: "two-tools-create", expectedBase: null, gridX: 3, gridY: 2, heightUnits: 5, fill: "solid",
    }, new AbortController().signal);
    if (!("publications" in created.outcome)) throw new Error("Missing create publication");
    const projectId = created.outcome.publications[0].projectIds[0];
    const baseRev = created.outcome.publications[0].revision;

    // Out-of-bounds placement fails validation at staging time without writing a plan.
    const outOfBounds = await service.commands.stage_edits.execute({
      projectId,
      revision: baseRev,
      edits: [
        { type: "add_svg_pocket", svgRef: "calipers.svg", name: "Calipers", positionMm: { x: 200, y: 0 }, depth: { mode: "mm", value: 10 } },
        { type: "add_svg_pocket", svgRef: "pliers.svg", name: "Pliers", positionMm: { x: 0, y: 0 }, depth: { mode: "mm", value: 12 } },
      ],
    }, new AbortController().signal);
    expect(outOfBounds.validation.ok).toBe(false);
    expect(outOfBounds.planId).toBeNull();

    // Separated placement stages cleanly with pinned SVG SHA-256 digests.
    const staged = await service.commands.stage_edits.execute({
      projectId,
      revision: baseRev,
      edits: [
        { type: "add_svg_pocket", svgRef: "calipers.svg", name: "Calipers", positionMm: { x: -28, y: 0 }, depth: { mode: "mm", value: 10 }, clearanceMm: 0.4 },
        { type: "add_svg_pocket", svgRef: "pliers.svg", name: "Pliers", positionMm: { x: 28, y: 0 }, rotationDeg: 90, depth: { mode: "mm", value: 12 }, clearanceMm: 0.4 },
      ],
    }, new AbortController().signal);
    expect(staged.validation.ok).toBe(true);
    expect(staged.planId).toMatch(/^plan-[0-9a-f]{64}$/);
    expect(staged.summary).toMatchObject({ shapes: 2, pockets: 2 });

    // Replacing or removing a referenced SVG after staging blocks both commit_project and copy_project with conflict.
    await writeFile(join(root, "pliers.svg"), pliersSvg.replace("30", "26"));
    await expect(service.execute("commit_project", {
      requestId: "two-tools-tampered-svg", projectId, expectedBase: baseRev, planId: staged.planId,
    })).rejects.toMatchObject({ code: "conflict" });
    await expect(service.execute("copy_project", {
      requestId: "two-tools-copy-tampered-svg", name: "Tampered Copy", expectedBase: null,
      projectId, revision: baseRev, planId: staged.planId,
    })).rejects.toMatchObject({ code: "conflict" });
    await rm(join(root, "pliers.svg"));
    await expect(service.execute("commit_project", {
      requestId: "two-tools-removed-svg", projectId, expectedBase: baseRev, planId: staged.planId,
    })).rejects.toMatchObject({ code: "conflict" });
    await expect(service.execute("copy_project", {
      requestId: "two-tools-copy-removed-svg", name: "Removed Copy", expectedBase: null,
      projectId, revision: baseRev, planId: staged.planId,
    })).rejects.toMatchObject({ code: "conflict" });
    expect((await library.read(projectId)).revision).toBe(baseRev);

    // Restoring the exact staged SVG lets a separate process commit once cleanly.
    await writeFile(join(root, "pliers.svg"), pliersSvg);
    const peerService = makeService(library, folder);
    let publishedRev: string;
    try {
      const committed = await peerService.commands.commit_project.execute({
        requestId: "two-tools-commit", projectId, expectedBase: baseRev, planId: staged.planId!,
      }, new AbortController().signal);
      if (!("publications" in committed.outcome)) throw new Error("Missing two-tool commit");
      publishedRev = committed.outcome.publications[0].revision;

      // Idempotent retry still replays cleanly even after the SVG is modified later.
      await writeFile(join(root, "pliers.svg"), pliersSvg.replace("30", "22"));
      const replayed = await peerService.commands.commit_project.execute({
        requestId: "two-tools-commit", projectId, expectedBase: baseRev, planId: staged.planId!,
      }, new AbortController().signal);
      expect(replayed.outcome).toEqual(committed.outcome);
    } finally {
      peerService.close();
    }

    // Reopen and inspect layout + 2D SVG preview.
    const layoutRead = await service.commands.read_project.execute({
      projectId, revision: publishedRev, detail: "layout",
    }, new AbortController().signal) as unknown as {
      layout: {
        shapes: Array<{ id: string }>;
        pockets: Array<{ id: string; name?: string; positionMm: { x: number; y: number }; rotationDeg: number; resolvedDepthMm: number }>;
      };
    };
    expect(layoutRead.layout.shapes).toHaveLength(2);
    expect(layoutRead.layout.pockets).toHaveLength(2);
    expect(layoutRead.layout.pockets[0]).toMatchObject({ name: "Calipers", positionMm: { x: -28, y: 0 }, resolvedDepthMm: 10 });
    expect(layoutRead.layout.pockets[1]).toMatchObject({ name: "Pliers", positionMm: { x: 28, y: 0 }, rotationDeg: 90, resolvedDepthMm: 12 });

    const svgPreview = await service.commands.export_revision.execute({
      projectId, revision: publishedRev, format: "layout-svg",
    }, new AbortController().signal);
    const svgContent = await readFile(svgPreview.artifact.path, "utf8");
    expect(svgContent).toContain("Calipers");
    expect(svgContent).toContain("Pliers");

    // update_pocket adjusts position, rotation, clearance, and depth cleanly.
    const secondPocketId = layoutRead.layout.pockets[1].id;
    const nudged = await service.commands.stage_edits.execute({
      projectId,
      revision: publishedRev,
      edits: [{
        type: "update_pocket",
        pocketId: secondPocketId,
        settings: { positionMm: { x: 30, y: 4 }, rotationDeg: 45, clearanceMm: 0.5, depth: { mode: "mm", value: 14 } },
      }],
    }, new AbortController().signal);
    expect(nudged.validation.ok).toBe(true);
    const nudgedCommit = await service.commands.commit_project.execute({
      requestId: "two-tools-nudge", projectId, expectedBase: publishedRev, planId: nudged.planId!,
    }, new AbortController().signal);
    if (!("publications" in nudgedCommit.outcome)) throw new Error("Missing nudge commit");
    const updatedDoc = await library.read(projectId);
    expect(updatedDoc.doc.cutouts[1]).toMatchObject({
      position: { x: 30, y: 4 }, rotationDeg: 45, clearanceMm: 0.5, depth: { mode: "mm", value: 14 },
    });

    // Hollow bins reject add_svg_pocket; split pockets reject update_pocket depth edits.
    const hollow = await service.commands.create_project.execute({
      name: "Hollow", requestId: "hollow-for-svg", expectedBase: null, gridX: 2, gridY: 2, heightUnits: 4, fill: "none",
    }, new AbortController().signal);
    if (!("publications" in hollow.outcome)) throw new Error("Missing hollow publication");
    await expect(service.execute("apply_edits", {
      projectId: hollow.outcome.publications[0].projectIds[0],
      revision: hollow.outcome.publications[0].revision,
      edits: [{ type: "add_svg_pocket", svgRef: "calipers.svg", depth: { mode: "mm", value: 10 } }],
    })).rejects.toMatchObject({ code: "validation" });

    const wihaDoc = readFolderProject(JSON.parse(await readFile("samples/wiha-60mm-drivers/wiha-60mm-drivers.pocketry.json", "utf8")));
    const wihaCommit = await library.commit({
      requestId: "wiha-split-guard",
      changes: [{ projectId: "wiha-split", parents: [], name: "Wiha", doc: wihaDoc }],
    });
    if (!("publications" in wihaCommit)) throw new Error("Missing wiha publication");
    const splitCutout = wihaDoc.cutouts.find(cutout => cutout.split)!;
    await expect(service.execute("apply_edits", {
      projectId: "wiha-split",
      revision: wihaCommit.publications[0].revision,
      edits: [{ type: "update_pocket", pocketId: splitCutout.id, settings: { depth: { mode: "mm", value: 10 } } }],
    })).rejects.toMatchObject({ code: "validation" });

    // Reusing one svgRef with different pocket names deduplicates TracedShape and allocates distinct pocket IDs.
    const dupRes = await service.commands.copy_project.execute({
      requestId: "two-same-svg-copy",
      name: "Pair Bin",
      expectedBase: null,
      projectId,
      revision: baseRev,
      edits: [
        { type: "add_svg_pocket", svgRef: "calipers.svg", name: "Left Caliper", positionMm: { x: -28, y: 0 }, depth: { mode: "mm", value: 10 } },
        { type: "add_svg_pocket", svgRef: "calipers.svg", name: "Right Caliper", positionMm: { x: 28, y: 0 }, depth: { mode: "mm", value: 10 } },
      ],
    }, new AbortController().signal);
    if (!("publications" in dupRes.outcome)) throw new Error("Missing pair copy publication");
    const dupDoc = await library.read(dupRes.outcome.publications[0].projectIds[0]);
    expect(dupDoc.doc.shapes).toHaveLength(1);
    expect(dupDoc.doc.cutouts).toHaveLength(2);
    expect(dupDoc.doc.cutouts[0].id).not.toBe(dupDoc.doc.cutouts[1].id);
    expect(dupDoc.doc.cutouts[0].name).toBe("Left Caliper");
    expect(dupDoc.doc.cutouts[1].name).toBe("Right Caliper");

    // Flat-bottom bins preserve explicitly authored remaining floor thickness (never silently rewritten to 1.2 mm).
    const flatBase = await library.read(projectId, baseRev);
    const flatCommit = await library.commit({
      requestId: "flat-bottom-seed",
      changes: [{
        projectId: "flat-bin",
        parents: [],
        name: "Flat Bin",
        doc: { ...flatBase.doc, spec: { ...flatBase.doc.spec, flatBottom: true } },
      }],
    });
    if (!("publications" in flatCommit)) throw new Error("Missing flat bin");
    const flatEdit = await service.commands.commit_project.execute({
      requestId: "flat-bottom-add-pocket",
      projectId: "flat-bin",
      expectedBase: flatCommit.publications[0].revision,
      edits: [{
        type: "add_svg_pocket",
        svgRef: "calipers.svg",
        positionMm: { x: 0, y: 0 },
        depth: { mode: "remaining", floorThicknessMm: 7 },
      }],
    }, new AbortController().signal);
    if (!("publications" in flatEdit.outcome)) throw new Error("Missing flat edit");
    const flatSaved = await library.read("flat-bin");
    expect(flatSaved.doc.cutouts[0].depth).toEqual({ mode: "remaining", floorThicknessMm: 7 });

    // Rigid pockets preserve sourceDepthMm when update_pocket switches depth mode to through.
    const rigidSeed = await library.commit({
      requestId: "rigid-seed",
      changes: [{
        projectId: "rigid-bin",
        parents: [],
        name: "Rigid Bin",
        doc: {
          ...flatSaved.doc,
          history: undefined,
          spec: { ...flatBase.doc.spec },
          cutouts: [{
            ...flatSaved.doc.cutouts[0],
            elevationMm: 10,
            insertionMode: "vertical",
            depth: { mode: "mm", value: 12 },
          }],
        },
      }],
    });
    if (!("publications" in rigidSeed)) throw new Error("Missing rigid seed");
    const rigidUpdated = await service.commands.commit_project.execute({
      requestId: "rigid-through-edit",
      projectId: "rigid-bin",
      expectedBase: rigidSeed.publications[0].revision,
      edits: [{
        type: "update_pocket",
        pocketId: flatSaved.doc.cutouts[0].id,
        settings: { depth: { mode: "through" } },
      }],
    }, new AbortController().signal);
    if (!("publications" in rigidUpdated.outcome)) throw new Error("Missing rigid update");
    const rigidSaved = await library.read("rigid-bin");
    expect(rigidSaved.doc.cutouts[0].depth).toMatchObject({ mode: "through", sourceDepthMm: 12 });

    // Uncalibrated SVG without widthMm fails cleanly; providing widthMm succeeds.
    await writeFile(join(root, "unitless.svg"), '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 50"><rect x="5" y="5" width="90" height="40"/></svg>');
    await expect(service.execute("apply_edits", {
      projectId,
      revision: baseRev,
      edits: [{ type: "add_svg_pocket", svgRef: "unitless.svg", depth: { mode: "mm", value: 10 } }],
    })).rejects.toMatchObject({ code: "validation" });
    const calibrated = await service.commands.apply_edits.execute({
      projectId,
      revision: baseRev,
      edits: [{ type: "add_svg_pocket", svgRef: "unitless.svg", widthMm: 36, depth: { mode: "mm", value: 10 } }],
    }, new AbortController().signal);
    expect(calibrated.validation.ok).toBe(true);

    // Byte-identical Gauge.svg and Spare.svg without explicit names share one TracedShape and keep filename-derived pocket names.
    const gaugeSvg = '<svg xmlns="http://www.w3.org/2000/svg" width="20mm" height="10mm" viewBox="0 0 20 10"><rect x="0" y="0" width="20" height="10"/></svg>';
    await writeFile(join(root, "Gauge.svg"), gaugeSvg);
    await writeFile(join(root, "Spare.svg"), gaugeSvg);
    const twinCopy = await service.commands.copy_project.execute({
      requestId: "gauge-and-spare-copy",
      name: "Gauge and Spare",
      expectedBase: null,
      projectId,
      revision: baseRev,
      edits: [
        { type: "add_svg_pocket", svgRef: "Gauge.svg", positionMm: { x: -20, y: 0 }, depth: { mode: "mm", value: 8 }, clearanceMm: 0 },
        { type: "add_svg_pocket", svgRef: "Spare.svg", positionMm: { x: 20, y: 0 }, depth: { mode: "mm", value: 8 }, clearanceMm: 0 },
      ],
    }, new AbortController().signal);
    if (!("publications" in twinCopy.outcome)) throw new Error("Missing gauge/spare copy");
    const twinId = twinCopy.outcome.publications[0].projectIds[0];
    const twinRev = twinCopy.outcome.publications[0].revision;
    const twinDoc = await library.read(twinId, twinRev);
    expect(twinDoc.doc.shapes).toHaveLength(1);
    expect(twinDoc.doc.cutouts).toHaveLength(2);
    expect(twinDoc.doc.cutouts.map(c => c.name)).toEqual(["Gauge", "Spare"]);
    expect(twinDoc.doc.cutouts[0]).toMatchObject({ cornerRoundMm: 0, topFilletMm: 0, bottomFilletMm: 0 });
    const twinLayout = await service.commands.export_revision.execute({
      projectId: twinId, revision: twinRev, format: "layout-svg",
    }, new AbortController().signal);
    const twinSvg = await readFile(twinLayout.artifact.path, "utf8");
    expect(twinSvg).toContain("Gauge");
    expect(twinSvg).toContain("Spare");

    // ISO-8859-1 SVG pins the exact raw on-disk SHA-256 bytes and rejects even single-byte non-UTF-8 edits after staging.
    const isoBytes = Buffer.from(
      '<?xml version="1.0" encoding="ISO-8859-1"?><svg xmlns="http://www.w3.org/2000/svg" width="20mm" height="10mm" viewBox="0 0 20 10"><title>Jauge calibr\xe9e</title><rect x="0" y="0" width="20" height="10"/></svg>',
      "latin1",
    );
    const expectedIsoSha = createHash("sha256").update(isoBytes).digest("hex");
    await writeFile(join(root, "iso-gauge.svg"), isoBytes);
    const isoStaged = await service.commands.stage_edits.execute({
      projectId,
      revision: baseRev,
      edits: [{ type: "add_svg_pocket", svgRef: "iso-gauge.svg", positionMm: { x: 0, y: 0 }, depth: { mode: "mm", value: 8 } }],
    }, new AbortController().signal);
    expect(isoStaged.validation.ok).toBe(true);
    const isoPlan = JSON.parse(await readFile(join(root, stagedPlanFilename(isoStaged.planId!)), "utf8")) as {
      svgDigests?: Record<string, string>;
    };
    expect(isoPlan.svgDigests?.["iso-gauge.svg"]).toBe(expectedIsoSha);

    // Changing one non-ASCII Latin-1 byte (0xe9 -> 0xe8) must invalidate the staged plan with conflict.
    const mutatedIso = Buffer.from(isoBytes);
    const accentIdx = mutatedIso.indexOf(0xe9);
    expect(accentIdx).toBeGreaterThan(0);
    mutatedIso[accentIdx] = 0xe8;
    await writeFile(join(root, "iso-gauge.svg"), mutatedIso);
    await expect(service.execute("commit_project", {
      requestId: "iso-single-byte-tamper", projectId, expectedBase: baseRev, planId: isoStaged.planId,
    })).rejects.toMatchObject({ code: "conflict" });
  });

  it("supports set_bin_spec, remove_pocket, and finger-access edits with footprint, fill, and bin-limit guards", async () => {
    const toolSvg = '<svg xmlns="http://www.w3.org/2000/svg" width="36mm" height="18mm" viewBox="0 0 36 18"><rect x="0" y="0" width="36" height="18"/></svg>';
    await writeFile(join(root, "tool.svg"), toolSvg);

    const created = await service.commands.create_project.execute({
      name: "Resizable Bin", requestId: "p4-create", expectedBase: null, gridX: 2, gridY: 1, heightUnits: 4, fill: "solid",
    }, new AbortController().signal);
    if (!("publications" in created.outcome)) throw new Error("Missing create publication");
    const projectId = created.outcome.publications[0].projectIds[0];
    const rev0 = created.outcome.publications[0].revision;

    // 1. Atomic batch: resize bin to 3×2×5u, place a pocket, and add straight + oblong finger access.
    const staged = await service.commands.stage_edits.execute({
      projectId,
      revision: rev0,
      edits: [
        { type: "set_bin_spec", settings: { gridX: 3, gridY: 2, heightUnits: 5, lip: "none", fillHeightPercent: 90 } },
        { type: "add_svg_pocket", svgRef: "tool.svg", name: "Tool", positionMm: { x: -20, y: 0 }, depth: { mode: "mm", value: 12 } },
        { type: "add_finger_access", name: "Thumb", centerMm: { x: -20, y: 12 }, kind: "straight", diameterMm: 18, depthMm: 12 },
        { type: "add_finger_access", name: "Slot", centerMm: { x: 25, y: 0 }, kind: "oblong-straight", diameterMm: 16, lengthMm: 30, depthMm: 10, rotationDeg: 90 },
      ],
    }, new AbortController().signal);
    expect(staged.validation.ok).toBe(true);
    expect(staged.planId).toMatch(/^plan-[0-9a-f]{64}$/);
    const committed = await service.commands.commit_project.execute({
      requestId: "p4-commit-1", projectId, expectedBase: rev0, planId: staged.planId!,
    }, new AbortController().signal);
    if (!("publications" in committed.outcome)) throw new Error("Missing commit 1");
    const rev1 = committed.outcome.publications[0].revision;
    const saved1 = await library.read(projectId, rev1);
    expect(saved1.doc.spec).toMatchObject({ gridX: 3, gridY: 2, heightUnits: 5, lip: "none", fillHeightPercent: 90 });
    expect(saved1.doc.cutouts).toHaveLength(1);
    expect(saved1.doc.fingerHoles).toHaveLength(2);
    expect(saved1.doc.fingerHoles.map(h => h.id)).toEqual(["finger-1", "finger-2"]);
    expect(saved1.doc.fingerHoles[1]).toMatchObject({ kind: "oblong-straight", lengthMm: 30, rotationDeg: 90 });

    // 2. Update finger access, and verify oversized depth rejects rather than silently shrinking.
    await expect(service.execute("apply_edits", {
      projectId, revision: rev1,
      edits: [{ type: "add_finger_access", centerMm: { x: 0, y: 0 }, depthMm: 90 }],
    })).rejects.toMatchObject({ code: "validation" });
    await expect(service.execute("apply_edits", {
      projectId, revision: rev1,
      edits: [{ type: "update_finger_access", fingerId: "finger-1", settings: { depthMm: 90 } }],
    })).rejects.toMatchObject({ code: "validation" });
    const outOfBoundsFinger = await service.commands.stage_edits.execute({
      projectId, revision: rev1,
      edits: [{ type: "update_finger_access", fingerId: "finger-1", settings: { centerMm: { x: 200, y: 0 } } }],
    }, new AbortController().signal);
    expect(outOfBoundsFinger.validation.ok).toBe(false);
    expect(outOfBoundsFinger.planId).toBeNull();

    const updatedFinger = await service.commands.commit_project.execute({
      requestId: "p4-update-finger", projectId, expectedBase: rev1,
      edits: [{ type: "update_finger_access", fingerId: "finger-1", settings: { name: "Left Thumb", centerMm: { x: -20, y: 14 }, diameterMm: 20, depthMm: 14 } }],
    }, new AbortController().signal);
    if (!("publications" in updatedFinger.outcome)) throw new Error("Missing update finger commit");
    const rev2 = updatedFinger.outcome.publications[0].revision;
    expect((await library.read(projectId, rev2)).doc.fingerHoles[0]).toMatchObject({
      name: "Left Thumb", center: { x: -20, y: 14 }, diameterMm: 20, depthMm: 14,
    });

    // 3. Switching to hollow is blocked while pockets or finger access exist; removing them in the same batch succeeds with wallThicknessMm.
    await expect(service.execute("apply_edits", {
      projectId, revision: rev2,
      edits: [{ type: "set_bin_spec", settings: { fill: "none" } }],
    })).rejects.toMatchObject({ code: "validation" });
    await expect(service.execute("apply_edits", {
      projectId, revision: rev2,
      edits: [{ type: "set_bin_spec", settings: { wallThicknessMm: 2.5 } }],
    })).rejects.toMatchObject({ code: "validation" });

    const pocketId = saved1.doc.cutouts[0].id;
    const toHollow = await service.commands.commit_project.execute({
      requestId: "p4-to-hollow", projectId, expectedBase: rev2,
      edits: [
        { type: "remove_pocket", pocketId },
        { type: "remove_finger_access", fingerId: "finger-1" },
        { type: "remove_finger_access", fingerId: "finger-2" },
        { type: "set_bin_spec", settings: { fill: "none", wallThicknessMm: 2.5 } },
      ],
    }, new AbortController().signal);
    if (!("publications" in toHollow.outcome)) throw new Error("Missing hollow commit");
    const rev3 = toHollow.outcome.publications[0].revision;
    const hollowSaved = await library.read(projectId, rev3);
    expect(hollowSaved.doc.spec).toMatchObject({ fill: "none", wallThicknessMm: 2.5 });
    expect(hollowSaved.doc.cutouts).toHaveLength(0);
    expect(hollowSaved.doc.fingerHoles).toHaveLength(0);

    // Hollow bins reject add_finger_access and fillHeightPercent, and allow resetting wallThicknessMm to null.
    await expect(service.execute("apply_edits", {
      projectId, revision: rev3,
      edits: [{ type: "add_finger_access", centerMm: { x: 0, y: 0 } }],
    })).rejects.toMatchObject({ code: "validation" });
    await expect(service.execute("apply_edits", {
      projectId, revision: rev3,
      edits: [{ type: "set_bin_spec", settings: { fillHeightPercent: 80 } }],
    })).rejects.toMatchObject({ code: "validation" });
    const resetWall = await service.commands.apply_edits.execute({
      projectId, revision: rev3,
      edits: [{ type: "set_bin_spec", settings: { wallThicknessMm: null } }],
    }, new AbortController().signal);
    expect(resetWall.validation.ok).toBe(true);

    // 4. Custom-footprint bins and exact-mm bins reject gridX/gridY changes while still allowing heightUnits.
    const customSeed = await library.commit({
      requestId: "p4-custom-seed",
      changes: [{
        projectId: "custom-fp-bin",
        parents: [],
        name: "L Bin",
        doc: {
          ...hollowSaved.doc,
          history: undefined,
          spec: {
            ...hollowSaved.doc.spec,
            gridX: 2,
            gridY: 2,
            footprint: { kind: "custom", cells: [{ x: 0, y: 0 }, { x: 1, y: 0 }, { x: 0, y: 1 }] },
          },
        },
      }],
    });
    if (!("publications" in customSeed)) throw new Error("Missing custom seed");
    const customRev = customSeed.publications[0].revision;
    await expect(service.execute("apply_edits", {
      projectId: "custom-fp-bin", revision: customRev,
      edits: [{ type: "set_bin_spec", settings: { gridX: 3 } }],
    })).rejects.toMatchObject({ code: "validation" });
    const customHeight = await service.commands.apply_edits.execute({
      projectId: "custom-fp-bin", revision: customRev,
      edits: [{ type: "set_bin_spec", settings: { heightUnits: 6 } }],
    }, new AbortController().signal);
    expect(customHeight.validation.ok).toBe(true);

    const exactSeed = await library.commit({
      requestId: "p4-exact-seed",
      changes: [{
        projectId: "exact-mm-bin",
        parents: [],
        name: "Exact Bin",
        doc: {
          ...hollowSaved.doc,
          history: undefined,
          spec: {
            ...hollowSaved.doc.spec,
            flatBottom: true,
            arbitrarySizeMm: { width: 90, length: 50 },
          },
        },
      }],
    });
    if (!("publications" in exactSeed)) throw new Error("Missing exact seed");
    await expect(service.execute("apply_edits", {
      projectId: "exact-mm-bin", revision: exactSeed.publications[0].revision,
      edits: [{ type: "set_bin_spec", settings: { gridY: 3 } }],
    })).rejects.toMatchObject({ code: "validation" });

    // 5. Grouped finger access rejects independent centerMm / rotationDeg edits.
    const fingerGroup = { id: "grp-f", pivot: { x: 0, y: 0, z: 0 }, origin: { x: 0, y: 0, z: 0 }, rotation: [0, 0, 0, 1] as [number, number, number, number] };
    const groupedSeed = await library.commit({
      requestId: "p4-grouped-finger-seed",
      changes: [{
        projectId: "grouped-finger-bin",
        parents: [],
        name: "Grouped Finger",
        doc: {
          ...saved1.doc,
          history: undefined,
          fingerHoles: saved1.doc.fingerHoles.map(hole => ({ ...hole, placementGroup: fingerGroup })),
        },
      }],
    });
    if (!("publications" in groupedSeed)) throw new Error("Missing grouped finger seed");
    await expect(service.execute("apply_edits", {
      projectId: "grouped-finger-bin", revision: groupedSeed.publications[0].revision,
      edits: [{ type: "update_finger_access", fingerId: "finger-1", settings: { centerMm: { x: 0, y: 0 } } }],
    })).rejects.toMatchObject({ code: "validation" });

    // 6. Elongated slots reject lengthMm shorter than minimumFingerHoleLengthMm (never silently expanded at build time).
    await expect(service.execute("apply_edits", {
      projectId, revision: rev1,
      edits: [{ type: "add_finger_access", centerMm: { x: 0, y: 0 }, kind: "oblong-straight", diameterMm: 20, lengthMm: 10 }],
    })).rejects.toMatchObject({ code: "validation" });
    await expect(service.execute("apply_edits", {
      projectId, revision: rev1,
      edits: [{ type: "update_finger_access", fingerId: "finger-2", settings: { lengthMm: 10 } }],
    })).rejects.toMatchObject({ code: "validation" });

    // 7. Linked rotated finger access rejects lengthMm that fits finger-1 along X but would silently shrink due to finger-2 along Y.
    const linkedSeed = await library.commit({
      requestId: "p4-linked-finger-seed",
      changes: [{
        projectId: "linked-finger-bin",
        parents: [],
        name: "Linked Finger",
        doc: {
          ...saved1.doc,
          history: undefined,
          spec: { ...saved1.doc.spec, gridX: 3, gridY: 1 },
          cutouts: [],
          fingerHoles: [
            { id: "lf-1", center: { x: -20, y: 0 }, kind: "oblong-straight", diameterMm: 14, lengthMm: 24, depthMm: 10, rotationDeg: 0, topFilletMm: 0, bottomFilletMm: 0, designLink: { id: "dl-1", tilt: false } },
            { id: "lf-2", center: { x: 20, y: 0 }, kind: "oblong-straight", diameterMm: 14, lengthMm: 24, depthMm: 10, rotationDeg: 90, topFilletMm: 0, bottomFilletMm: 0, designLink: { id: "dl-1", tilt: false } },
          ],
        },
      }],
    });
    if (!("publications" in linkedSeed)) throw new Error("Missing linked finger seed");
    await expect(service.execute("apply_edits", {
      projectId: "linked-finger-bin", revision: linkedSeed.publications[0].revision,
      edits: [{ type: "update_finger_access", fingerId: "lf-1", settings: { lengthMm: 60 } }],
    })).rejects.toMatchObject({ code: "validation" });

    // 8. Adding and removing a pocket in the same batch leaves no orphan TracedShape.
    const addRemove = await service.commands.apply_edits.execute({
      projectId, revision: rev0,
      edits: [
        { type: "add_svg_pocket", svgRef: "tool.svg", positionMm: { x: 0, y: 0 }, depth: { mode: "mm", value: 8 } },
        { type: "remove_pocket", pocketId: saved1.doc.cutouts[0].id },
      ],
    }, new AbortController().signal);
    expect(addRemove.summary).toMatchObject({ shapes: 0, pockets: 0 });

    // 9. Round scoop rejects explicit depth above its radius with a deep-scoop hint, defaults omitted depth to <= radius,
    //    and read_project(detail: "layout") reports effective cut depth even for legacy over-deep saved scoops.
    await expect(service.execute("apply_edits", {
      projectId, revision: rev1,
      edits: [{ type: "add_finger_access", centerMm: { x: 0, y: 0 }, kind: "scoop", diameterMm: 18, depthMm: 12 }],
    })).rejects.toThrow(/deep-scoop/);
    await expect(service.execute("apply_edits", {
      projectId, revision: rev1,
      edits: [{ type: "update_finger_access", fingerId: "finger-1", settings: { kind: "scoop", diameterMm: 18, depthMm: 12 } }],
    })).rejects.toThrow(/deep-scoop/);

    const validScoop = await service.commands.copy_project.execute({
      requestId: "p4-valid-scoop", name: "Valid Scoops", expectedBase: null, projectId, revision: rev1,
      edits: [
        { type: "add_finger_access", name: "Default Scoop", centerMm: { x: 0, y: 0 }, kind: "scoop", diameterMm: 18 },
        { type: "add_finger_access", name: "Deep Scoop", centerMm: { x: 0, y: -18 }, kind: "deep-scoop", diameterMm: 18, depthMm: 12 },
      ],
    }, new AbortController().signal);
    if (!("publications" in validScoop.outcome)) throw new Error("Missing valid scoop copy");
    const scoopSaved = await library.read(validScoop.outcome.publications[0].projectIds[0]);
    const defaultScoop = scoopSaved.doc.fingerHoles.find(h => h.name === "Default Scoop")!;
    expect(defaultScoop.depthMm).toBe(9);
    const deepScoop = scoopSaved.doc.fingerHoles.find(h => h.name === "Deep Scoop")!;
    expect(deepScoop.depthMm).toBe(12);

    const legacyScoopSeed = await library.commit({
      requestId: "p4-legacy-scoop-seed",
      changes: [{
        projectId: "legacy-scoop-bin",
        parents: [],
        name: "Legacy Scoop",
        doc: {
          ...saved1.doc,
          history: undefined,
          cutouts: [],
          fingerHoles: [{
            id: "legacy-scoop",
            center: { x: 0, y: 0 },
            kind: "scoop",
            diameterMm: 18,
            depthMm: 12,
            rotationDeg: 0,
            topFilletMm: 0,
            bottomFilletMm: 0,
          }],
        },
      }],
    });
    if (!("publications" in legacyScoopSeed)) throw new Error("Missing legacy scoop seed");
    const legacyLayout = await service.commands.read_project.execute({
      projectId: "legacy-scoop-bin", revision: legacyScoopSeed.publications[0].revision, detail: "layout",
    }, new AbortController().signal) as unknown as {
      layout: { fingerAccess: Array<{ id: string; depthMm: number; requestedDepthMm?: number }> };
    };
    expect(legacyLayout.layout.fingerAccess[0]).toMatchObject({ id: "legacy-scoop", depthMm: 9, requestedDepthMm: 12 });
    const legacySvg = await service.commands.export_revision.execute({
      projectId: "legacy-scoop-bin", revision: legacyScoopSeed.publications[0].revision, format: "layout-svg",
    }, new AbortController().signal);
    const legacySvgText = await readFile(legacySvg.artifact.path, "utf8");
    expect(legacySvgText).toContain("Finger access (legacy-scoop) · scoop · Ø18 mm · depth 9 mm");

    // 10. Hollow-fill guard reuses shared fill rule: retained-material role="hole" objects survive hollow wall edits.
    const retainedMask = { ...saved1.doc.cutouts[0], id: "retained-island", role: "hole" as const };
    const hollowMaskSeed = await library.commit({
      requestId: "p4-hollow-mask-seed",
      changes: [{
        projectId: "hollow-mask-bin",
        parents: [],
        name: "Hollow Mask",
        doc: {
          ...hollowSaved.doc,
          history: undefined,
          shapes: saved1.doc.shapes,
          cutouts: [retainedMask],
          fingerHoles: [],
        },
      }],
    });
    if (!("publications" in hollowMaskSeed)) throw new Error("Missing hollow mask seed");
    const hollowMaskEdit = await service.commands.commit_project.execute({
      requestId: "p4-hollow-mask-wall-edit",
      projectId: "hollow-mask-bin",
      expectedBase: hollowMaskSeed.publications[0].revision,
      edits: [{ type: "set_bin_spec", settings: { fill: "none", wallThicknessMm: 3 } }],
    }, new AbortController().signal);
    if (!("publications" in hollowMaskEdit.outcome)) throw new Error("Missing hollow mask edit");
    const hollowMaskAfter = await library.read("hollow-mask-bin");
    expect(hollowMaskAfter.doc.spec).toMatchObject({ fill: "none", wallThicknessMm: 3 });
    expect(hollowMaskAfter.doc.cutouts).toHaveLength(1);
    expect(hollowMaskAfter.doc.cutouts[0]).toMatchObject({ id: "retained-island", role: "hole" });

    // 11. Shrinking a bin with set_bin_spec rejects edits that would silently shrink or convert existing finger access
    //     (e.g., scoop -> deep-scoop on width shrink or depth clamping on height shrink), unless updated/removed first.
    const shrinkSource = await service.commands.copy_project.execute({
      requestId: "p4-shrink-finger-seed", name: "Shrink Finger Seed", expectedBase: null, projectId, revision: rev1,
      edits: [
        { type: "remove_finger_access", fingerId: "finger-1" },
        { type: "remove_finger_access", fingerId: "finger-2" },
        { type: "remove_pocket", pocketId: saved1.doc.cutouts[0].id },
        { type: "set_bin_spec", settings: { gridX: 2, gridY: 2, heightUnits: 6 } },
        { type: "add_finger_access", name: "Wide Scoop", centerMm: { x: 0, y: 0 }, kind: "scoop", diameterMm: 50, depthMm: 20 },
      ],
    }, new AbortController().signal);
    if (!("publications" in shrinkSource.outcome)) throw new Error("Missing shrink seed copy");
    const shrinkProjectId = shrinkSource.outcome.publications[0].projectIds[0];
    const shrinkRev = shrinkSource.outcome.publications[0].revision;
    const shrinkSaved = await library.read(shrinkProjectId);
    const wideScoopId = shrinkSaved.doc.fingerHoles[0].id;

    // Shrinking footprint width would silently clamp diameterMm and convert scoop -> deep-scoop; must reject.
    await expect(service.execute("stage_edits", {
      projectId: shrinkProjectId, revision: shrinkRev,
      edits: [{ type: "set_bin_spec", settings: { gridX: 1, gridY: 1 } }],
    })).rejects.toThrow(new RegExp(`alter existing finger access.*${wideScoopId}`));

    // Shrinking heightUnits would silently clamp depthMm; must reject.
    await expect(service.execute("stage_edits", {
      projectId: shrinkProjectId, revision: shrinkRev,
      edits: [{ type: "set_bin_spec", settings: { heightUnits: 3 } }],
    })).rejects.toThrow(new RegExp(`alter existing finger access.*${wideScoopId}`));

    // Updating the finger access first in the same batch lets the resize succeed cleanly without silent mutation.
    const shrinkAdjusted = await service.commands.commit_project.execute({
      requestId: "p4-shrink-finger-adjusted",
      projectId: shrinkProjectId,
      expectedBase: shrinkRev,
      edits: [
        { type: "update_finger_access", fingerId: wideScoopId, settings: { diameterMm: 18, depthMm: 9 } },
        { type: "set_bin_spec", settings: { gridX: 1, gridY: 1, heightUnits: 3 } },
      ],
    }, new AbortController().signal);
    if (!("publications" in shrinkAdjusted.outcome)) throw new Error("Missing adjusted shrink commit");
    const shrinkAfter = await library.read(shrinkProjectId);
    expect(shrinkAfter.doc.spec).toMatchObject({ gridX: 1, gridY: 1, heightUnits: 3 });
    expect(shrinkAfter.doc.fingerHoles[0]).toMatchObject({ id: wideScoopId, kind: "scoop", diameterMm: 18, depthMm: 9 });

    // 12. Finger-access creation and updates reject edge radii the exporter cannot honor (never silently clamped),
    //     and read_project(detail: "layout") reports effective (and clamped requested) edge radii.
    await expect(service.execute("stage_edits", {
      projectId, revision: rev1,
      edits: [{ type: "add_finger_access", centerMm: { x: 0, y: 0 }, kind: "straight", diameterMm: 18, depthMm: 4, topFilletMm: 4, bottomFilletMm: 4 }],
    })).rejects.toThrow(/topFilletMm.*cannot exceed 2 mm.*bottomFilletMm.*cannot exceed 2 mm/);

    await expect(service.execute("apply_edits", {
      projectId, revision: rev1,
      edits: [{ type: "add_finger_access", centerMm: { x: 0, y: 0 }, kind: "straight", diameterMm: 6, depthMm: 10, bottomFilletMm: 4 }],
    })).rejects.toThrow(/bottomFilletMm.*cannot exceed 3 mm/);

    await expect(service.execute("apply_edits", {
      projectId, revision: rev1,
      edits: [{ type: "add_finger_access", centerMm: { x: 0, y: 0 }, kind: "deep-scoop", diameterMm: 18, depthMm: 10, bottomFilletMm: 2 }],
    })).rejects.toThrow(/flat-bottom/);

    const roundedSeed = await service.commands.copy_project.execute({
      requestId: "p4-rounded-finger-seed", name: "Rounded Finger Seed", expectedBase: null, projectId, revision: rev1,
      edits: [
        { type: "remove_finger_access", fingerId: "finger-1" },
        { type: "remove_finger_access", fingerId: "finger-2" },
        { type: "remove_pocket", pocketId: saved1.doc.cutouts[0].id },
        { type: "add_finger_access", name: "Rounded Cut", centerMm: { x: 0, y: 0 }, kind: "straight", diameterMm: 18, depthMm: 10, topFilletMm: 4, bottomFilletMm: 4 },
      ],
    }, new AbortController().signal);
    if (!("publications" in roundedSeed.outcome)) throw new Error("Missing rounded finger seed");
    const roundedProjectId = roundedSeed.outcome.publications[0].projectIds[0];
    const roundedRev = roundedSeed.outcome.publications[0].revision;
    const roundedHoleId = (await library.read(roundedProjectId)).doc.fingerHoles[0].id;

    // Depth-only reduction from 10 mm to 4 mm must reject because both 4 mm radii exceed the 2 mm export limit.
    await expect(service.execute("stage_edits", {
      projectId: roundedProjectId, revision: roundedRev,
      edits: [{ type: "update_finger_access", fingerId: roundedHoleId, settings: { depthMm: 4 } }],
    })).rejects.toThrow(/topFilletMm.*cannot exceed 2 mm.*bottomFilletMm.*cannot exceed 2 mm/);

    await expect(service.execute("commit_project", {
      requestId: "p4-rounded-finger-depth-only-fail",
      projectId: roundedProjectId,
      expectedBase: roundedRev,
      edits: [{ type: "update_finger_access", fingerId: roundedHoleId, settings: { depthMm: 4 } }],
    })).rejects.toMatchObject({ code: "validation" });
    expect((await library.read(roundedProjectId)).revision).toBe(roundedRev);

    // Diameter-only reduction that would clamp bottomFilletMm (4 mm > 6 / 2 = 3 mm) must also reject.
    await expect(service.execute("apply_edits", {
      projectId: roundedProjectId, revision: roundedRev,
      edits: [{ type: "update_finger_access", fingerId: roundedHoleId, settings: { diameterMm: 6 } }],
    })).rejects.toThrow(/bottomFilletMm.*cannot exceed 3 mm/);

    // Explicit bottomFilletMm on a curved-bottom update must reject.
    await expect(service.execute("apply_edits", {
      projectId: roundedProjectId, revision: roundedRev,
      edits: [{ type: "update_finger_access", fingerId: roundedHoleId, settings: { kind: "deep-scoop", bottomFilletMm: 2 } }],
    })).rejects.toThrow(/flat-bottom/);

    // Lowering depth and both edge radii together succeeds and reports matching effective radii in layout.
    const roundedAdjusted = await service.commands.commit_project.execute({
      requestId: "p4-rounded-finger-adjusted",
      projectId: roundedProjectId,
      expectedBase: roundedRev,
      edits: [{ type: "update_finger_access", fingerId: roundedHoleId, settings: { depthMm: 4, topFilletMm: 2, bottomFilletMm: 2 } }],
    }, new AbortController().signal);
    if (!("publications" in roundedAdjusted.outcome)) throw new Error("Missing rounded finger commit");
    const roundedLayout = await service.commands.read_project.execute({
      projectId: roundedProjectId, revision: roundedAdjusted.outcome.publications[0].revision, detail: "layout",
    }, new AbortController().signal) as unknown as {
      layout: { fingerAccess: Array<{ id: string; depthMm: number; topFilletMm?: number; bottomFilletMm?: number; requestedTopFilletMm?: number; requestedBottomFilletMm?: number }> };
    };
    expect(roundedLayout.layout.fingerAccess[0]).toMatchObject({ id: roundedHoleId, depthMm: 4, topFilletMm: 2, bottomFilletMm: 2 });
    expect(roundedLayout.layout.fingerAccess[0].requestedTopFilletMm).toBeUndefined();
    expect(roundedLayout.layout.fingerAccess[0].requestedBottomFilletMm).toBeUndefined();

    // Legacy/browser-saved finger access with stored radii exceeding depth/2 reports effective + requested radii
    // in read_project(detail: "layout") and still allows position-only updates.
    const legacyFilletSeed = await library.commit({
      requestId: "p4-legacy-fillet-seed",
      changes: [{
        projectId: "legacy-fillet-bin",
        parents: [],
        name: "Legacy Fillet",
        doc: {
          ...saved1.doc,
          history: undefined,
          cutouts: [],
          fingerHoles: [{
            id: "legacy-fillet",
            center: { x: 0, y: 0 },
            kind: "straight",
            diameterMm: 18,
            depthMm: 4,
            rotationDeg: 0,
            topFilletMm: 4,
            bottomFilletMm: 4,
          }],
        },
      }],
    });
    if (!("publications" in legacyFilletSeed)) throw new Error("Missing legacy fillet seed");
    const legacyFilletLayout = await service.commands.read_project.execute({
      projectId: "legacy-fillet-bin", revision: legacyFilletSeed.publications[0].revision, detail: "layout",
    }, new AbortController().signal) as unknown as {
      layout: { fingerAccess: Array<{ id: string; topFilletMm?: number; requestedTopFilletMm?: number; bottomFilletMm?: number; requestedBottomFilletMm?: number }> };
    };
    expect(legacyFilletLayout.layout.fingerAccess[0]).toMatchObject({
      id: "legacy-fillet",
      topFilletMm: 2,
      requestedTopFilletMm: 4,
      bottomFilletMm: 2,
      requestedBottomFilletMm: 4,
    });
    const movedLegacy = await service.commands.apply_edits.execute({
      projectId: "legacy-fillet-bin",
      revision: legacyFilletSeed.publications[0].revision,
      edits: [{ type: "update_finger_access", fingerId: "legacy-fillet", settings: { centerMm: { x: 4, y: 0 } } }],
    }, new AbortController().signal);
    expect(movedLegacy.validation.ok).toBe(true);

    // Switching a flat-bottom hole to a curved kind retains its stored bottomFilletMm as dormant;
    // read_project(detail: "layout") exposes effective 0 + dormant requestedBottomFilletMm so edits can reason about it.
    const curvedSwitch = await service.commands.commit_project.execute({
      requestId: "p4-rounded-finger-curved-switch",
      projectId: roundedProjectId,
      expectedBase: roundedAdjusted.outcome.publications[0].revision,
      edits: [{ type: "update_finger_access", fingerId: roundedHoleId, settings: { kind: "deep-scoop" } }],
    }, new AbortController().signal);
    if (!("publications" in curvedSwitch.outcome)) throw new Error("Missing curved switch commit");
    const curvedRev = curvedSwitch.outcome.publications[0].revision;
    const curvedLayout = await service.commands.read_project.execute({
      projectId: roundedProjectId, revision: curvedRev, detail: "layout",
    }, new AbortController().signal) as unknown as {
      layout: { fingerAccess: Array<{ id: string; kind: string; topFilletMm?: number; bottomFilletMm?: number; requestedBottomFilletMm?: number }> };
    };
    expect(curvedLayout.layout.fingerAccess[0]).toMatchObject({
      id: roundedHoleId,
      kind: "deep-scoop",
      topFilletMm: 2,
      bottomFilletMm: 0,
      requestedBottomFilletMm: 2,
    });
    // Switching back to flat-bottom with a shallower depth rejects the re-activated dormant bottomFilletMm unless lowered.
    await expect(service.execute("apply_edits", {
      projectId: roundedProjectId, revision: curvedRev,
      edits: [{ type: "update_finger_access", fingerId: roundedHoleId, settings: { kind: "straight", depthMm: 2, topFilletMm: 1 } }],
    })).rejects.toThrow(/bottomFilletMm.*cannot exceed 1 mm/);
  });

  it("guards pocket edge fillets on depth/fill-height edits, exposes them in layout, and returns created/adjusted metadata", async () => {
    const caliperDoc = readFolderProject(JSON.parse(await readFile("samples/caliper-storage/caliper-storage.pocketry.json", "utf8")));
    const wihaDoc = readFolderProject(JSON.parse(await readFile("samples/wiha-drivers/wiha-drivers.pocketry.json", "utf8")));
    const seeded = await library.commit({
      requestId: "p5a-pocket-fillet-seed",
      changes: [
        { projectId: "caliper", parents: [], name: caliperDoc.name!, doc: caliperDoc },
        { projectId: "wiha-drv", parents: [], name: wihaDoc.name!, doc: wihaDoc },
      ],
    });
    if (!("publications" in seeded)) throw new Error("Missing pocket fillet seed");
    const seedRev = seeded.publications[0].revision;

    // 1. read_project(detail: "layout") exposes pocket cornerRoundMm, topFilletMm, bottomFilletMm, and envelope hardware/dormant compartments.
    const caliperLayout = await service.commands.read_project.execute({
      projectId: "caliper", revision: seedRev, detail: "layout",
    }, new AbortController().signal) as unknown as {
      layout: {
        envelope: {
          magnetHoles: boolean;
          screwHoles: boolean;
          magnetCrushRibs: boolean;
          adjustFixedPocketDepths: boolean;
          compartments: { dormant?: boolean };
        };
        pockets: Array<{
          id: string;
          cornerRoundMm?: number;
          topFilletMm?: number;
          bottomFilletMm?: number;
          requestedBottomFilletMm?: number;
        }>;
      };
    };
    expect(caliperLayout.layout.envelope).toMatchObject({
      magnetHoles: caliperDoc.spec.magnetHoles,
      screwHoles: caliperDoc.spec.screwHoles,
      magnetCrushRibs: caliperDoc.spec.magnetCrushRibs,
      adjustFixedPocketDepths: caliperDoc.spec.adjustFixedPocketDepths,
      compartments: expect.objectContaining({ dormant: true }),
    });
    const caliperPocket = caliperDoc.cutouts[0];
    expect(caliperLayout.layout.pockets[0]).toMatchObject({
      id: caliperPocket.id,
      cornerRoundMm: caliperPocket.cornerRoundMm,
      topFilletMm: caliperPocket.topFilletMm,
      bottomFilletMm: caliperPocket.bottomFilletMm,
    });

    // 2. Depth-only reduction on caliper pocket rejects silent bottomFilletMm clamping (2.8 mm > 2 / 2 = 1 mm).
    await expect(service.execute("stage_edits", {
      projectId: "caliper", revision: seedRev,
      edits: [{ type: "update_pocket", pocketId: caliperPocket.id, settings: { depth: { mode: "mm", value: 2 } } }],
    })).rejects.toThrow(/bottomFilletMm.*cannot exceed 1 mm/);

    // Lowering bottomFilletMm together succeeds and clears clamping.
    const caliperShallow = await service.commands.commit_project.execute({
      requestId: "p5a-caliper-shallow",
      projectId: "caliper",
      expectedBase: seedRev,
      edits: [{
        type: "update_pocket",
        pocketId: caliperPocket.id,
        settings: { depth: { mode: "mm", value: 2 }, bottomFilletMm: 1, cornerRoundMm: 0.5 },
      }],
    }, new AbortController().signal);
    if (!("publications" in caliperShallow.outcome)) throw new Error("Missing caliper shallow commit");
    const shallowRev = caliperShallow.outcome.publications[0].revision;
    const shallowLayout = await service.commands.read_project.execute({
      projectId: "caliper", revision: shallowRev, detail: "layout",
    }, new AbortController().signal) as unknown as {
      layout: { pockets: Array<{ cornerRoundMm?: number; topFilletMm?: number; bottomFilletMm?: number; requestedBottomFilletMm?: number }> };
    };
    expect(shallowLayout.layout.pockets[0]).toMatchObject({ cornerRoundMm: 0.5, topFilletMm: 1, bottomFilletMm: 1 });
    expect(shallowLayout.layout.pockets[0].requestedBottomFilletMm).toBeUndefined();

    // Switching to depth: "through" retains bottomFilletMm as dormant and exposes it in layout; explicit bottomFilletMm on through rejects.
    await expect(service.execute("apply_edits", {
      projectId: "caliper", revision: shallowRev,
      edits: [{ type: "update_pocket", pocketId: caliperPocket.id, settings: { depth: { mode: "through" }, bottomFilletMm: 1 } }],
    })).rejects.toThrow(/through cuts/);
    const throughCommit = await service.commands.commit_project.execute({
      requestId: "p5a-caliper-through",
      projectId: "caliper",
      expectedBase: shallowRev,
      edits: [{ type: "update_pocket", pocketId: caliperPocket.id, settings: { depth: { mode: "through" } } }],
    }, new AbortController().signal);
    if (!("publications" in throughCommit.outcome)) throw new Error("Missing caliper through commit");
    const throughLayout = await service.commands.read_project.execute({
      projectId: "caliper", revision: throughCommit.outcome.publications[0].revision, detail: "layout",
    }, new AbortController().signal) as unknown as {
      layout: { pockets: Array<{ bottomFilletMm?: number; requestedBottomFilletMm?: number }> };
    };
    expect(throughLayout.layout.pockets[0]).toMatchObject({ bottomFilletMm: 0, requestedBottomFilletMm: 1 });

    // 3. set_bin_spec({ fillHeightPercent: 75 }) on wiha-drivers rejects silent clamping of split pocket bottomFilletMm,
    //    while unrelated gridX resize succeeds; lowering bottomFilletMm first succeeds and returns clean adjustedPockets.
    const wihaSplitPocket = wihaDoc.cutouts.find(cutout => cutout.split)!;
    const wihaLayout = await service.commands.read_project.execute({
      projectId: "wiha-drv", revision: seedRev, detail: "layout",
    }, new AbortController().signal) as unknown as {
      layout: { pockets: Array<{ id: string; bottomFilletMm?: number; requestedBottomFilletMm?: number; splitSections?: Array<{ bottomFilletMm?: number; requestedBottomFilletMm?: number }> }> };
    };
    const wihaSplitLayout = wihaLayout.layout.pockets.find(pocket => pocket.id === wihaSplitPocket.id)!;
    expect(wihaSplitLayout).toMatchObject({ bottomFilletMm: 2.75, requestedBottomFilletMm: 2.8 });
    expect(wihaSplitLayout.splitSections![0]).toMatchObject({ bottomFilletMm: 2.75, requestedBottomFilletMm: 2.8 });
    expect(wihaSplitLayout.splitSections![1]).toMatchObject({ bottomFilletMm: 2.8 });
    expect(wihaSplitLayout.splitSections![1].requestedBottomFilletMm).toBeUndefined();

    // Unrelated footprint resize does not falsely reject pre-existing clamped browser fillets.
    const wihaWider = await service.commands.apply_edits.execute({
      projectId: "wiha-drv", revision: seedRev,
      edits: [{ type: "set_bin_spec", settings: { gridX: wihaDoc.spec.gridX + 1 } }],
    }, new AbortController().signal);
    expect(wihaWider.validation.ok).toBe(true);
    expect("adjustedPockets" in wihaWider).toBe(false);

    // Lowering fillHeightPercent shrinks section 0 below 2 * 2.75 mm -> must reject.
    await expect(service.execute("stage_edits", {
      projectId: "wiha-drv", revision: seedRev,
      edits: [{ type: "set_bin_spec", settings: { fillHeightPercent: 75 } }],
    })).rejects.toThrow(new RegExp(`clamp edge fillets.*${wihaSplitPocket.id}`));

    // Lowering bottomFilletMm on all pockets first allows fillHeightPercent: 75 and reports clean rounded adjustedPockets.
    const wihaAdjusted = await service.commands.stage_edits.execute({
      projectId: "wiha-drv", revision: seedRev,
      edits: [
        ...wihaDoc.cutouts.map(pocket => ({
          type: "update_pocket" as const,
          pocketId: pocket.id,
          settings: { bottomFilletMm: 2 },
        })),
        { type: "set_bin_spec", settings: { fillHeightPercent: 75 } },
      ],
    }, new AbortController().signal) as unknown as {
      validation: { ok: boolean };
      planId: string | null;
      adjustedPockets?: Array<{ id: string; splitDepths?: Array<{ mode: string; value?: number }> }>;
    };
    expect(wihaAdjusted.validation.ok).toBe(true);
    expect(wihaAdjusted.planId).toMatch(/^plan-[0-9a-f]{64}$/);
    const adjustedSplit = wihaAdjusted.adjustedPockets?.find(entry => entry.id === wihaSplitPocket.id);
    expect(adjustedSplit?.splitDepths?.[0]).toEqual({ mode: "mm", value: 4.685 });

    // 4. add_svg_pocket validates edge radii, and stage_edits/apply_edits return surviving created IDs.
    const svg = '<svg xmlns="http://www.w3.org/2000/svg" width="24mm" height="14mm" viewBox="0 0 24 14"><rect x="1" y="1" width="22" height="12"/></svg>';
    await writeFile(join(root, "bit.svg"), svg);
    const fresh = await service.commands.create_project.execute({
      name: "Created IDs", requestId: "p5a-created-ids", expectedBase: null, gridX: 2, gridY: 1, heightUnits: 4, fill: "solid",
    }, new AbortController().signal);
    if (!("publications" in fresh.outcome)) throw new Error("Missing fresh create");
    const freshId = fresh.outcome.publications[0].projectIds[0];
    const freshRev = fresh.outcome.publications[0].revision;

    await expect(service.execute("apply_edits", {
      projectId: freshId, revision: freshRev,
      edits: [{ type: "add_svg_pocket", svgRef: "bit.svg", depth: { mode: "mm", value: 4 }, bottomFilletMm: 3 }],
    })).rejects.toThrow(/bottomFilletMm.*cannot exceed 2 mm/);
    await expect(service.execute("apply_edits", {
      projectId: freshId, revision: freshRev,
      edits: [{ type: "add_svg_pocket", svgRef: "bit.svg", depth: { mode: "through" }, bottomFilletMm: 1 }],
    })).rejects.toThrow(/through cuts/);

    const stagedCreated = await service.commands.stage_edits.execute({
      projectId: freshId, revision: freshRev,
      edits: [
        { type: "add_svg_pocket", svgRef: "bit.svg", name: "Bit", positionMm: { x: -12, y: 0 }, depth: { mode: "mm", value: 8 }, cornerRoundMm: 0.5, topFilletMm: 1, bottomFilletMm: 2 },
        { type: "add_finger_access", name: "Notch", centerMm: { x: 16, y: 0 }, kind: "straight", diameterMm: 14, depthMm: 8 },
      ],
    }, new AbortController().signal);
    expect(stagedCreated.validation.ok).toBe(true);
    expect(stagedCreated.created.pocketIds).toHaveLength(1);
    expect(stagedCreated.created.pocketIds[0]).toMatch(/^pocket-/);
    expect(stagedCreated.created.fingerIds).toEqual(["finger-1"]);
    expect(stagedCreated.created.labelIds).toEqual([]);

    // Adding and removing a pocket in the same batch omits it from created.pocketIds.
    const transientAdd = await service.commands.apply_edits.execute({
      projectId: freshId, revision: freshRev,
      edits: [
        { type: "add_svg_pocket", svgRef: "bit.svg", positionMm: { x: 0, y: 0 }, depth: { mode: "mm", value: 8 } },
        { type: "remove_pocket", pocketId: stagedCreated.created.pocketIds[0] },
      ],
    }, new AbortController().signal);
    expect(transientAdd.created).toEqual({ pocketIds: [], fingerIds: [], labelIds: [] });

    // 5. Hollow bin with enabled compartments does NOT mark compartments dormant; switching to solid DOES.
    const hollow = await service.commands.create_project.execute({
      name: "Dormant Check", requestId: "p5a-dormant-check", expectedBase: null, gridX: 2, gridY: 1, heightUnits: 3, fill: "none",
    }, new AbortController().signal);
    if (!("publications" in hollow.outcome)) throw new Error("Missing hollow create");
    const hollowId = hollow.outcome.publications[0].projectIds[0];
    const hollowDivided = await service.commands.commit_project.execute({
      requestId: "p5a-hollow-divided", projectId: hollowId, expectedBase: hollow.outcome.publications[0].revision,
      edits: [{ type: "set_compartments", settings: { enabled: true, rows: 2, columns: 2 } }],
    }, new AbortController().signal);
    if (!("publications" in hollowDivided.outcome)) throw new Error("Missing hollow divided");
    const hollowLayout = await service.commands.read_project.execute({
      projectId: hollowId, revision: hollowDivided.outcome.publications[0].revision, detail: "layout",
    }, new AbortController().signal) as unknown as {
      layout: { envelope: { compartments: { enabled?: boolean; dormant?: boolean } } };
    };
    expect(hollowLayout.layout.envelope.compartments.enabled).toBe(true);
    expect(hollowLayout.layout.envelope.compartments.dormant).toBeUndefined();

    const switchedSolid = await service.commands.commit_project.execute({
      requestId: "p5a-hollow-to-solid", projectId: hollowId, expectedBase: hollowDivided.outcome.publications[0].revision,
      edits: [{ type: "set_bin_spec", settings: { fill: "solid" } }],
    }, new AbortController().signal);
    if (!("publications" in switchedSolid.outcome)) throw new Error("Missing solid switch");
    const solidLayout = await service.commands.read_project.execute({
      projectId: hollowId, revision: switchedSolid.outcome.publications[0].revision, detail: "layout",
    }, new AbortController().signal) as unknown as {
      layout: { envelope: { compartments: { enabled?: boolean; dormant?: boolean } } };
    };
    expect(solidLayout.layout.envelope.compartments).toMatchObject({ enabled: true, dormant: true });
  });

  it("decodes UTF-16 and UTF-8 BOM SVGs and fails fast on 3D export layout errors before launching geometry export", async () => {
    // 1. UTF-16LE BOM, UTF-16BE BOM, and UTF-8 BOM + declared ISO-8859-1 SVG imports decode cleanly.
    const svgText = '<?xml version="1.0" encoding="UTF-16"?><svg xmlns="http://www.w3.org/2000/svg" width="30mm" height="16mm" viewBox="0 0 30 16"><rect x="2" y="2" width="26" height="12"/></svg>';
    const utf16le = Buffer.concat([Buffer.from([0xff, 0xfe]), Buffer.from(svgText, "utf16le")]);
    const utf16beBody = Buffer.from(svgText, "utf16le").swap16();
    const utf16be = Buffer.concat([Buffer.from([0xfe, 0xff]), utf16beBody]);
    const utf8BomLatin1 = Buffer.concat([
      Buffer.from([0xef, 0xbb, 0xbf]),
      Buffer.from('<?xml version="1.0" encoding="iso-8859-1"?><svg xmlns="http://www.w3.org/2000/svg" width="30mm" height="16mm" viewBox="0 0 30 16"><!-- caf\xe9 --><rect x="2" y="2" width="26" height="12"/></svg>', "latin1"),
    ]);
    await writeFile(join(root, "utf16le.svg"), utf16le);
    await writeFile(join(root, "utf16be.svg"), utf16be);
    await writeFile(join(root, "utf8bom-latin1.svg"), utf8BomLatin1);

    for (const svgRef of ["utf16le.svg", "utf16be.svg", "utf8bom-latin1.svg"]) {
      const planned = await service.commands.preview_svg_bin.execute({
        svgRef, options: { objectDepthMm: 8, fingerAccess: { placement: "none" } }, includeProject: false,
      }, new AbortController().signal);
      expect(planned.summary).toMatchObject({ gridX: 1, gridY: 1 });
    }

    // 2. export_revision fails fast on layout errors for stl/3mf without invoking artifacts.model,
    //    while layout-svg and backup still succeed and fit-check-stl still ignores label-only errors.
    const modelCalls: string[] = [];
    const exportService = new AutomationService(library, {
      write: (extension, bytes) => folder.publishArtifact(extension, bytes),
      model: async (_project, format) => {
        modelCalls.push(format);
        return new Uint8Array([1, 2, 3, 4]);
      },
    }, nodeProjectEditLocks(folder), folder);

    const simpleSvg = '<svg xmlns="http://www.w3.org/2000/svg" width="40mm" height="20mm" viewBox="0 0 40 20"><rect x="2" y="2" width="36" height="16"/></svg>';
    const plannedSimple = await exportService.commands.stage_svg_bin.execute({
      svg: simpleSvg, options: { objectDepthMm: 8, fingerAccess: { placement: "none" } },
    }, new AbortController().signal);
    const importedSimple = await exportService.commands.import_project.execute({
      name: "Valid Base", requestId: "p5a-export-valid-base", expectedBase: null, planId: plannedSimple.planId,
    }, new AbortController().signal);
    if (!("publications" in importedSimple.outcome)) throw new Error("Missing valid base import");
    const validDoc = (await library.read(importedSimple.outcome.publications[0].projectIds[0])).doc;
    const badPocketDoc = {
      ...validDoc,
      history: undefined,
      cutouts: [{ ...validDoc.cutouts[0], position: { x: 250, y: 0 } }],
    };
    const pendingDepthDoc = {
      ...validDoc,
      history: undefined,
      cutouts: [{ ...validDoc.cutouts[0], depthPending: true as const }],
    };
    const seeded = await library.commit({
      requestId: "p5a-export-preflight-seed",
      changes: [
        { projectId: "bad-pocket", parents: [], name: "Bad Pocket", doc: badPocketDoc },
        { projectId: "pending-depth", parents: [], name: "Pending Depth", doc: pendingDepthDoc },
      ],
    });
    if (!("publications" in seeded)) throw new Error("Missing export preflight seed");
    const rev = seeded.publications[0].revision;

    for (const format of ["stl", "3mf", "3mf-multicolor", "3mf-bambu", "3mf-prusa"] as const) {
      await expect(exportService.execute("export_revision", {
        projectId: "bad-pocket", revision: rev, format,
      })).rejects.toMatchObject({ code: "validation" });
      await expect(exportService.execute("export_revision", {
        projectId: "pending-depth", revision: rev, format,
      })).rejects.toMatchObject({ code: "validation" });
    }
    expect(modelCalls).toEqual([]);

    // Diagnostic formats (layout-svg, backup) still succeed on invalid designs.
    const diagSvg = await exportService.commands.export_revision.execute({
      projectId: "bad-pocket", revision: rev, format: "layout-svg",
    }, new AbortController().signal);
    expect(diagSvg.artifact.format).toBe("layout-svg");
    const diagBackup = await exportService.commands.export_revision.execute({
      projectId: "bad-pocket", revision: rev, format: "backup",
    }, new AbortController().signal);
    expect(diagBackup.artifact.format).toBe("backup");
    expect(modelCalls).toEqual([]);
  });

  it("rejects collapsing cornerRoundMm/clearanceMm, uses split regions for tilted pocket fillets, and tracks mid-batch fill-height adjustments", async () => {
    // 1. P1: 4 x 20 mm SVG pocket with clearanceMm=0.3 (available radius 2.3 mm) rejects cornerRoundMm >= 2.3 mm and collapsing clearance.
    const narrowSvg = '<svg xmlns="http://www.w3.org/2000/svg" width="4mm" height="20mm" viewBox="0 0 4 20"><rect x="0" y="0" width="4" height="20"/></svg>';
    await writeFile(join(root, "narrow.svg"), narrowSvg);
    const created = await service.commands.create_project.execute({
      name: "Narrow Pocket", requestId: "p5a-narrow-create", expectedBase: null, gridX: 2, gridY: 2, heightUnits: 4, fill: "solid",
    }, new AbortController().signal);
    if (!("publications" in created.outcome)) throw new Error("Missing narrow create");
    const narrowId = created.outcome.publications[0].projectIds[0];
    const narrowRev = created.outcome.publications[0].revision;

    await expect(service.execute("stage_edits", {
      projectId: narrowId, revision: narrowRev,
      edits: [{ type: "add_svg_pocket", svgRef: "narrow.svg", depth: { mode: "mm", value: 10 }, cornerRoundMm: 3 }],
    })).rejects.toThrow(/cornerRoundMm \(3 mm\) collapses the opening.*2\.3 mm/);

    await expect(service.execute("apply_edits", {
      projectId: narrowId, revision: narrowRev,
      edits: [{ type: "add_svg_pocket", svgRef: "narrow.svg", depth: { mode: "mm", value: 10 }, cornerRoundMm: 2.3 }],
    })).rejects.toThrow(/collapses the opening/);

    await expect(service.execute("apply_edits", {
      projectId: narrowId, revision: narrowRev,
      edits: [{ type: "add_svg_pocket", svgRef: "narrow.svg", depth: { mode: "mm", value: 10 }, clearanceMm: -2.5 }],
    })).rejects.toThrow(/clearanceMm \(-2\.5 mm\) collapses the opening/);

    // Valid cornerRoundMm=2 succeeds, then update_pocket/set_pocket_clearance rejecting collapse keeps the pocket intact.
    const narrowCommitted = await service.commands.commit_project.execute({
      requestId: "p5a-narrow-valid", projectId: narrowId, expectedBase: narrowRev,
      edits: [{ type: "add_svg_pocket", svgRef: "narrow.svg", depth: { mode: "mm", value: 10 }, cornerRoundMm: 2 }],
    }, new AbortController().signal);
    if (!("publications" in narrowCommitted.outcome)) throw new Error("Missing narrow commit");
    const narrowRev2 = narrowCommitted.outcome.publications[0].revision;
    const narrowPocketId = (await library.read(narrowId)).doc.cutouts[0].id;

    await expect(service.execute("stage_edits", {
      projectId: narrowId, revision: narrowRev2,
      edits: [{ type: "update_pocket", pocketId: narrowPocketId, settings: { cornerRoundMm: 3 } }],
    })).rejects.toThrow(/collapses the opening/);

    await expect(service.execute("apply_edits", {
      projectId: narrowId, revision: narrowRev2,
      edits: [{ type: "set_pocket_clearance", pocketId: narrowPocketId, clearanceMm: -0.5 }],
    })).rejects.toThrow(/collapses the opening/);

    // 2. P2: 30 deg tilted split pocket with 18 mm and 10 mm seats honors its 3 mm topFilletMm using split regions (not whole outline).
    const baseDoc = (await library.read(narrowId, narrowRev)).doc;
    const splitRectShape = {
      id: "tilted-rect",
      name: "Tilted Rect",
      outlineMm: [{ outer: [{ x: -8, y: -15 }, { x: 8, y: -15 }, { x: 8, y: 15 }, { x: -8, y: 15 }], holes: [] }],
      bboxMm: { minX: -8, minY: -15, maxX: 8, maxY: 15 },
      pointCount: 4,
      sourceMmPerPx: null,
      source: "basic-shape" as const,
    };
    const tiltedSplitDoc = {
      ...baseDoc,
      history: undefined,
      spec: { ...baseDoc.spec, gridX: 3, gridY: 3, heightUnits: 6, fill: "solid" as const },
      shapes: [splitRectShape],
      cutouts: [{
        id: "tilted-split-1",
        shapeId: splitRectShape.id,
        position: { x: 0, y: 0 },
        rotationDeg: 0,
        tilt: { xDeg: 30, yDeg: 0 },
        mirrored: false,
        scaleX: 1,
        scaleY: 1,
        aspectRatioLocked: true,
        depth: { mode: "mm" as const, value: 18 },
        // Directed boundary (-8,0)->(8,0): section 0 is y>0 (rotated upward by +30 deg around X, needs 18 mm),
        // section 1 is y<0 (rotated downward by +30 deg around X, 10 mm seat).
        split: {
          boundary: [{ x: -8, y: 0 }, { x: 8, y: 0 }],
          depths: [{ mode: "mm" as const, value: 18 }, { mode: "mm" as const, value: 10 }] as const,
        },
        clearanceMm: 0,
        cornerRoundMm: 0,
        topFilletMm: 3,
        bottomFilletMm: 0,
        fingerHoles: [],
      }],
      fingerHoles: [],
    };
    const tiltedSeed = await library.commit({
      requestId: "p5a-tilted-split-seed",
      changes: [{ projectId: "tilted-split", parents: [], name: "Tilted Split", doc: tiltedSplitDoc }],
    });
    if (!("publications" in tiltedSeed)) throw new Error("Missing tilted split seed");
    const tiltedRev = tiltedSeed.publications[0].revision;

    const tiltedLayout = await service.commands.read_project.execute({
      projectId: "tilted-split", revision: tiltedRev, detail: "layout",
    }, new AbortController().signal) as unknown as {
      layout: { pockets: Array<{ id: string; topFilletMm?: number; requestedTopFilletMm?: number }> };
    };
    expect(tiltedLayout.layout.pockets[0]).toMatchObject({ id: "tilted-split-1", topFilletMm: 3 });
    expect(tiltedLayout.layout.pockets[0].requestedTopFilletMm).toBeUndefined();

    // Reapplying the existing 3 mm topFilletMm must succeed cleanly.
    const reapplied = await service.commands.apply_edits.execute({
      projectId: "tilted-split", revision: tiltedRev,
      edits: [{ type: "update_pocket", pocketId: "tilted-split-1", settings: { topFilletMm: 3 } }],
    }, new AbortController().signal);
    expect(reapplied.validation.ok).toBe(true);

    // 3. P2: Batch with explicit update_pocket(depth) followed by set_bin_spec(fillHeightPercent) reports adjustedPockets in apply_edits and stage_edits.
    const caliperDoc = readFolderProject(JSON.parse(await readFile("samples/caliper-storage/caliper-storage.pocketry.json", "utf8")));
    const caliperAdjustableDoc = {
      ...caliperDoc,
      history: undefined,
      spec: { ...caliperDoc.spec, adjustFixedPocketDepths: true },
    };
    const caliperSeed = await library.commit({
      requestId: "p5a-caliper-batch-adjust-seed",
      changes: [{ projectId: "caliper-batch", parents: [], name: caliperDoc.name!, doc: caliperAdjustableDoc }],
    });
    if (!("publications" in caliperSeed)) throw new Error("Missing caliper batch seed");
    const caliperRev = caliperSeed.publications[0].revision;
    const caliperPocketId = caliperDoc.cutouts[0].id;
    const depthThenFillEdits = [
      { type: "update_pocket" as const, pocketId: caliperPocketId, settings: { depth: { mode: "mm" as const, value: 16 } } },
      { type: "set_bin_spec" as const, settings: { fillHeightPercent: 80 } },
    ];

    const previewBatch = await service.commands.apply_edits.execute({
      projectId: "caliper-batch", revision: caliperRev, edits: depthThenFillEdits,
    }, new AbortController().signal) as unknown as {
      validation: { ok: boolean };
      adjustedPockets?: Array<{ id: string; depth?: { mode: string; value?: number } }>;
    };
    expect(previewBatch.validation.ok).toBe(true);
    expect(previewBatch.adjustedPockets).toContainEqual({ id: caliperPocketId, depth: { mode: "mm", value: 12.74 } });

    const stagedBatch = await service.commands.stage_edits.execute({
      projectId: "caliper-batch", revision: caliperRev, edits: depthThenFillEdits,
    }, new AbortController().signal) as unknown as {
      validation: { ok: boolean };
      planId: string | null;
      adjustedPockets?: Array<{ id: string; depth?: { mode: string; value?: number } }>;
    };
    expect(stagedBatch.validation.ok).toBe(true);
    expect(stagedBatch.planId).toMatch(/^plan-[0-9a-f]{64}$/);
    expect(stagedBatch.adjustedPockets).toContainEqual({ id: caliperPocketId, depth: { mode: "mm", value: 12.74 } });

    // Explicit depth AFTER fillHeightPercent supersedes the side-effect adjustment for that pocket.
    const fillThenDepth = await service.commands.apply_edits.execute({
      projectId: "caliper-batch", revision: caliperRev,
      edits: [
        { type: "set_bin_spec", settings: { fillHeightPercent: 80 } },
        { type: "update_pocket", pocketId: caliperPocketId, settings: { depth: { mode: "mm", value: 12 } } },
      ],
    }, new AbortController().signal) as unknown as {
      validation: { ok: boolean };
      adjustedPockets?: Array<{ id: string }>;
    };
    expect(fillThenDepth.validation.ok).toBe(true);
    expect(fillThenDepth.adjustedPockets?.some(entry => entry.id === caliperPocketId)).toBe(false);

    // Reverting fillHeightPercent back to 100% in the same batch leaves no net adjustment -> adjustedPockets omitted.
    const fillReverted = await service.commands.apply_edits.execute({
      projectId: "caliper-batch", revision: caliperRev,
      edits: [
        { type: "set_bin_spec", settings: { fillHeightPercent: 80 } },
        { type: "set_bin_spec", settings: { fillHeightPercent: 100 } },
      ],
    }, new AbortController().signal);
    expect(fillReverted.validation.ok).toBe(true);
    expect("adjustedPockets" in fillReverted).toBe(false);
  });
});
