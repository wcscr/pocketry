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
});
