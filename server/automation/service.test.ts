import { createHash } from "node:crypto";
import { link, mkdtemp, readFile, readdir, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { beforeEach, afterEach, describe, expect, it } from "vitest";
import { ConnectedLibrary } from "../../shared/project-library/library";
import { LibraryError, readFolderProject } from "../../shared/project-library/format";
import { serializeProjectDoc } from "../../shared/gridfinity/project";
import { MAX_STAGED_PLANS, NodeLibraryFolder, stagedPlanFilename } from "../project-library/node-folder";
import { folderFixture, modelBrowserFolder } from "../project-library/folder.test-support";
import { AutomationService, inlineCompute } from "./service";
import { encodePng } from "./photo-codec";
import { editTraceOutlineInNode, inspectPhotoInNode, tracePhotoInNode } from "./node-trace-runtime";
import { extractMcpImages, MCP_VERSION, serveMcp } from "./stdio";
import { nodeProjectEditLocks } from "./project-locks";
import { Readable, Writable } from "node:stream";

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
    expect(await service.commands.list_imports.execute({}, new AbortController().signal)).toEqual({ imports: [], photos: [], truncated: false });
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
    const wiha = readFolderProject(JSON.parse(await readFile("samples/wiha-60mm-drivers/rev-1/wiha-60mm-drivers.pocketry.json", "utf8")));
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
      write: (extension, bytes, label) => folder.publishArtifact(extension, bytes, label),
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
    expect(defaultFit.artifact.path.split("/").pop()).toMatch(/^pocketry-export-pocketed-fit-check-[0-9a-f-]+\.stl$/);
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

    // apply_edits is strictly read-only: writes no staged plan files, returns no planId, and returns a read-only previewToken.
    const readOnlyPreview = await service.commands.apply_edits.execute({
      projectId,
      revision: baseRevision,
      edits: [{ type: "set_compartments", settings: { enabled: true, rows: 2, columns: 3 } }],
    }, new AbortController().signal);
    expect(readOnlyPreview.validation.ok).toBe(true);
    expect("planId" in readOnlyPreview).toBe(false);
    expect(readOnlyPreview.previewToken).toMatch(/^preview-[0-9a-f]{64}$/);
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
    })).rejects.toMatchObject({ code: "validation", message: expect.stringMatching(/CLI/i) });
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
    const wihaDoc = readFolderProject(JSON.parse(await readFile("samples/wiha-drivers/rev-1/wiha-drivers.pocketry.json", "utf8")));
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

  it("supports Phase 6A base, grid pitch, arbitrary-mm, hardware hole, and fixed-depth controls with Bin UI guards", async () => {
    const signal = new AbortController().signal;

    // 1. create_project with hardware holes on full pitch succeeds.
    const created = await service.commands.create_project.execute({
      name: "Magnet Bin",
      requestId: "p6a-create-mag",
      expectedBase: null,
      gridX: 2,
      gridY: 2,
      heightUnits: 4,
      lip: "standard",
      magnetHoles: true,
      magnetCrushRibs: true,
      screwHoles: true,
      adjustFixedPocketDepths: true,
    }, signal);
    if (created.outcome.status !== "published") throw new Error("Expected published magnet bin");
    const projectId = created.outcome.publications[0].projectIds[0];
    let revision = created.outcome.publications[0].revision;

    const initialLayout = await service.commands.read_project.execute({
      projectId, revision, detail: "layout",
    }, signal) as unknown as {
      layout: {
        envelope: {
          bottom: string;
          magnetHoles: boolean;
          magnetCrushRibs: boolean;
          screwHoles: boolean;
          adjustFixedPocketDepths: boolean;
          grid: { x: number; y: number; pitch: string; arbitrarySizeMm?: { width: number; length: number } };
        };
      };
    };
    expect(initialLayout.layout.envelope).toMatchObject({
      bottom: "gridfinity",
      magnetHoles: true,
      magnetCrushRibs: true,
      screwHoles: true,
      adjustFixedPocketDepths: true,
      grid: { x: 2, y: 2, pitch: "full" },
    });

    // 2. create_project rejects invalid hardware/base/arbitrary combinations.
    await expect(service.commands.create_project.execute({
      name: "Bad Rib", requestId: "p6a-bad-rib", expectedBase: null, magnetCrushRibs: true,
    }, signal)).rejects.toMatchObject({ code: "validation", message: expect.stringMatching(/magnetCrushRibs requires magnetHoles/i) });

    await expect(service.commands.create_project.execute({
      name: "Bad Pitch Mag", requestId: "p6a-bad-pitch-mag", expectedBase: null, gridPitch: "half", magnetHoles: true,
    }, signal)).rejects.toMatchObject({ code: "validation", message: expect.stringMatching(/full 42 mm grid pitch/i) });

    await expect(service.commands.create_project.execute({
      name: "Bad Flat Mag", requestId: "p6a-bad-flat-mag", expectedBase: null, flatBottom: true, screwHoles: true,
    }, signal)).rejects.toMatchObject({ code: "validation", message: expect.stringMatching(/Gridfinity feet/i) });

    await expect(service.commands.create_project.execute({
      name: "Bad Arb Mix", requestId: "p6a-bad-arb-mix", expectedBase: null,
      arbitrarySizeMm: { width: 100, length: 60 }, gridX: 2,
    }, signal)).rejects.toMatchObject({ code: "validation", message: expect.stringMatching(/Do not mix/i) });

    await expect(service.commands.create_project.execute({
      name: "Bad Arb Flat", requestId: "p6a-bad-arb-flat", expectedBase: null,
      arbitrarySizeMm: { width: 100, length: 60 }, flatBottom: false,
    }, signal)).rejects.toMatchObject({ code: "validation", message: expect.stringMatching(/flatBottom: true/i) });

    // 3. create_project supports arbitrary exact-mm bins (auto-enabling flatBottom).
    const arbCreated = await service.commands.create_project.execute({
      name: "Exact Tray",
      requestId: "p6a-create-arb",
      expectedBase: null,
      arbitrarySizeMm: { width: 83.5, length: 41.5 },
      heightUnits: 3,
    }, signal);
    if (arbCreated.outcome.status !== "published") throw new Error("Expected published arbitrary bin");
    const arbId = arbCreated.outcome.publications[0].projectIds[0];
    const arbRev = arbCreated.outcome.publications[0].revision;
    const arbLayout = await service.commands.read_project.execute({
      projectId: arbId, revision: arbRev, detail: "layout",
    }, signal) as unknown as { layout: { envelope: { bottom: string; grid: { arbitrarySizeMm?: { width: number; length: number } } } } };
    expect(arbLayout.layout.envelope).toMatchObject({
      bottom: "flat",
      grid: { arbitrarySizeMm: { width: 83.5, length: 41.5 } },
    });

    // Returning exact-grid-compatible arbitrary bin to grid restores Gridfinity feet when flatBottom was automatic.
    const arbToGrid = await service.commands.commit_project.execute({
      requestId: "p6a-arb-to-grid",
      projectId: arbId,
      expectedBase: arbRev,
      edits: [{ type: "set_bin_spec", settings: { arbitrarySizeMm: null } }],
    }, signal);
    if (arbToGrid.outcome.status !== "published") throw new Error("Expected arb->grid commit");
    const restoredGridLayout = await service.commands.read_project.execute({
      projectId: arbId, revision: arbToGrid.outcome.publications[0].revision, detail: "layout",
    }, signal) as unknown as { layout: { envelope: { bottom: string; grid: { x: number; y: number; pitch: string; arbitrarySizeMm?: unknown } } } };
    expect(restoredGridLayout.layout.envelope).toMatchObject({
      bottom: "gridfinity",
      grid: { x: 2, y: 1, pitch: "full" },
    });
    expect(restoredGridLayout.layout.envelope.grid.arbitrarySizeMm).toBeUndefined();

    // 4. Switching full -> half pitch preserves physical size (2x2 full -> 4x4 half) and clears hardware holes.
    const toHalf = await service.commands.commit_project.execute({
      requestId: "p6a-to-half",
      projectId,
      expectedBase: revision,
      edits: [{ type: "set_bin_spec", settings: { gridPitch: "half" } }],
    }, signal);
    if (toHalf.outcome.status !== "published") throw new Error("Expected half-pitch commit");
    revision = toHalf.outcome.publications[0].revision;
    const halfLayout = await service.commands.read_project.execute({
      projectId, revision, detail: "layout",
    }, signal) as unknown as {
      layout: { envelope: { magnetHoles: boolean; screwHoles: boolean; magnetCrushRibs: boolean; grid: { x: number; y: number; pitch: string } } };
    };
    expect(halfLayout.layout.envelope).toMatchObject({
      magnetHoles: false,
      screwHoles: false,
      magnetCrushRibs: false,
      grid: { x: 4, y: 4, pitch: "half" },
    });

    // Rejects explicit magnetHoles on half pitch and rejects non-divisible half -> full without explicit gridX/gridY.
    await expect(service.commands.apply_edits.execute({
      projectId, revision,
      edits: [{ type: "set_bin_spec", settings: { magnetHoles: true } }],
    }, signal)).rejects.toMatchObject({ code: "validation", message: expect.stringMatching(/full 42 mm grid pitch/i) });

    const oddHalf = await service.commands.commit_project.execute({
      requestId: "p6a-odd-half",
      projectId,
      expectedBase: revision,
      edits: [{ type: "set_bin_spec", settings: { gridX: 3 } }],
    }, signal);
    if (oddHalf.outcome.status !== "published") throw new Error("Expected 3x4 half-pitch commit");
    revision = oddHalf.outcome.publications[0].revision;

    await expect(service.commands.apply_edits.execute({
      projectId, revision,
      edits: [{ type: "set_bin_spec", settings: { gridPitch: "full" } }],
    }, signal)).rejects.toMatchObject({ code: "validation", message: expect.stringMatching(/preserving current bin size/i) });

    // Transitioning grid -> arbitrary exact mm and resizing, while rejecting flatBottom: false in arbitrary mode.
    const toArb = await service.commands.commit_project.execute({
      requestId: "p6a-to-arb",
      projectId,
      expectedBase: revision,
      edits: [{ type: "set_bin_spec", settings: { arbitrarySizeMm: { width: 95, length: 55 } } }],
    }, signal);
    if (toArb.outcome.status !== "published") throw new Error("Expected grid->arb commit");
    revision = toArb.outcome.publications[0].revision;

    await expect(service.commands.apply_edits.execute({
      projectId, revision,
      edits: [{ type: "set_bin_spec", settings: { flatBottom: false } }],
    }, signal)).rejects.toMatchObject({ code: "validation", message: expect.stringMatching(/flatBottom: true/i) });

    // Non-grid-aligned arbitrary bin cannot return to grid without explicit gridX/gridY.
    await expect(service.commands.apply_edits.execute({
      projectId, revision,
      edits: [{ type: "set_bin_spec", settings: { arbitrarySizeMm: null } }],
    }, signal)).rejects.toMatchObject({ code: "validation", message: expect.stringMatching(/do not match an exact .*Gridfinity grid/i) });

    // Returning to grid with one explicit axis derives the omitted axis from its current mm size (never reusing stale gridY/gridX) or rejects if non-representable.
    const rectTray = await service.commands.create_project.execute({
      name: "Exact Arbitrary Tray",
      requestId: "p6a-exact-tray",
      expectedBase: null,
      arbitrarySizeMm: { width: 83.5, length: 125.5 },
      heightUnits: 4,
      flatBottom: true,
    }, signal);
    if (rectTray.outcome.status !== "published") throw new Error("Expected exact arbitrary tray");
    const rectTrayId = rectTray.outcome.publications[0].projectIds[0];
    const rectTrayRev = rectTray.outcome.publications[0].revision;

    const partialReturn = await service.commands.commit_project.execute({
      requestId: "p6a-partial-return",
      projectId: rectTrayId,
      expectedBase: rectTrayRev,
      edits: [{ type: "set_bin_spec", settings: { arbitrarySizeMm: null, gridX: 2 } }],
    }, signal);
    if (partialReturn.outcome.status !== "published") throw new Error("Expected partial-axis grid return");
    const partialReturnLayout = await service.commands.read_project.execute({
      projectId: rectTrayId, revision: partialReturn.outcome.publications[0].revision, detail: "layout",
    }, signal) as unknown as { layout: { envelope: { grid: { x: number; y: number }; outerMm: { widthMm: number; lengthMm: number } } } };
    expect(partialReturnLayout.layout.envelope).toMatchObject({
      grid: { x: 2, y: 3 },
      outerMm: { widthMm: 83.5, lengthMm: 125.5 },
    });

    const mixedTray = await service.commands.create_project.execute({
      name: "Non-Grid Length Tray",
      requestId: "p6a-mixed-tray",
      expectedBase: null,
      arbitrarySizeMm: { width: 83.5, length: 100 },
      heightUnits: 4,
      flatBottom: true,
    }, signal);
    if (mixedTray.outcome.status !== "published") throw new Error("Expected mixed arbitrary tray");
    await expect(service.commands.apply_edits.execute({
      projectId: mixedTray.outcome.publications[0].projectIds[0],
      revision: mixedTray.outcome.publications[0].revision,
      edits: [{ type: "set_bin_spec", settings: { arbitrarySizeMm: null, gridX: 2 } }],
    }, signal)).rejects.toMatchObject({ code: "validation", message: expect.stringMatching(/Current length \(100 mm\).*provide gridY/i) });

    const mixedWidthTray = await service.commands.create_project.execute({
      name: "Non-Grid Width Tray",
      requestId: "p6a-mixed-width-tray",
      expectedBase: null,
      arbitrarySizeMm: { width: 100, length: 125.5 },
      heightUnits: 4,
      flatBottom: true,
    }, signal);
    if (mixedWidthTray.outcome.status !== "published") throw new Error("Expected mixed width tray");
    await expect(service.commands.apply_edits.execute({
      projectId: mixedWidthTray.outcome.publications[0].projectIds[0],
      revision: mixedWidthTray.outcome.publications[0].revision,
      edits: [{ type: "set_bin_spec", settings: { arbitrarySizeMm: null, gridY: 3 } }],
    }, signal)).rejects.toMatchObject({ code: "validation", message: expect.stringMatching(/Current width \(100 mm\).*provide gridX/i) });

    // Returning with explicit gridX/gridY + enabling flatBottom: false + magnetHoles succeeds.
    const backToGrid = await service.commands.commit_project.execute({
      requestId: "p6a-back-to-grid",
      projectId,
      expectedBase: revision,
      edits: [{
        type: "set_bin_spec",
        settings: { arbitrarySizeMm: null, gridPitch: "full", gridX: 2, gridY: 2, flatBottom: false, magnetHoles: true },
      }],
    }, signal);
    if (backToGrid.outcome.status !== "published") throw new Error("Expected arb->grid explicit commit");
    revision = backToGrid.outcome.publications[0].revision;

    // 5. adjustFixedPocketDepths toggles via SET_ADJUST_FIXED_POCKET_DEPTHS and adjusts fixed pocket depths when fillHeightPercent changes.
    const pocketAdded = await service.commands.commit_project.execute({
      requestId: "p6a-add-pocket",
      projectId,
      expectedBase: revision,
      edits: [
        { type: "set_bin_spec", settings: { adjustFixedPocketDepths: false, heightUnits: 6 } },
        { type: "add_basic_pocket", shape: "rectangle", widthMm: 30, lengthMm: 20, depth: { mode: "mm", value: 18 } },
      ],
    }, signal);
    if (pocketAdded.outcome.status !== "published") throw new Error("Expected pocket commit");
    revision = pocketAdded.outcome.publications[0].revision;

    const adjustAndShrink = await service.commands.apply_edits.execute({
      projectId,
      revision,
      edits: [{ type: "set_bin_spec", settings: { adjustFixedPocketDepths: true, fillHeightPercent: 80 } }],
    }, signal) as unknown as { validation: { ok: boolean }; adjustedPockets?: Array<{ id: string; depth?: { mode: string; value?: number } }> };
    expect(adjustAndShrink.validation.ok).toBe(true);
    expect(adjustAndShrink.adjustedPockets).toHaveLength(1);
    expect(adjustAndShrink.adjustedPockets![0].depth?.value).toBeLessThan(18);

    // 6. Clearing magnetHoles clears magnetCrushRibs, and switching to flatBottom clears hardware holes.
    const clearedRibs = await service.commands.commit_project.execute({
      requestId: "p6a-clear-ribs",
      projectId,
      expectedBase: revision,
      edits: [
        { type: "set_bin_spec", settings: { magnetHoles: true, magnetCrushRibs: true, screwHoles: true } },
        { type: "set_bin_spec", settings: { magnetHoles: false } },
      ],
    }, signal);
    if (clearedRibs.outcome.status !== "published") throw new Error("Expected clear-ribs commit");
    revision = clearedRibs.outcome.publications[0].revision;
    const clearedRibsLayout = await service.commands.read_project.execute({
      projectId, revision, detail: "layout",
    }, signal) as unknown as { layout: { envelope: { flatBottom: boolean; magnetHoles: boolean; magnetCrushRibs: boolean; screwHoles: boolean } } };
    expect(clearedRibsLayout.layout.envelope).toMatchObject({ magnetHoles: false, magnetCrushRibs: false, screwHoles: true });

    const clearedFlat = await service.commands.commit_project.execute({
      requestId: "p6a-clear-flat",
      projectId,
      expectedBase: revision,
      edits: [
        { type: "set_bin_spec", settings: { magnetHoles: true, magnetCrushRibs: true, screwHoles: true } },
        { type: "set_bin_spec", settings: { flatBottom: true } },
      ],
    }, signal);
    if (clearedFlat.outcome.status !== "published") throw new Error("Expected clear-flat commit");
    const clearedFlatLayout = await service.commands.read_project.execute({
      projectId, revision: clearedFlat.outcome.publications[0].revision, detail: "layout",
    }, signal) as unknown as { layout: { envelope: { bottom: string; magnetHoles: boolean; magnetCrushRibs: boolean; screwHoles: boolean } } };
    expect(clearedFlatLayout.layout.envelope).toMatchObject({ bottom: "flat", magnetHoles: false, magnetCrushRibs: false, screwHoles: false });
  });

  it("supports Phase 6B parametric basic pockets (rectangle, rounded-rectangle, circle) and arrange_layout", async () => {
    const signal = new AbortController().signal;

    const created = await service.commands.create_project.execute({
      name: "Basic Multi-Pocket",
      requestId: "p6b-create",
      expectedBase: null,
      gridX: 1,
      gridY: 1,
      heightUnits: 4,
    }, signal);
    if (created.outcome.status !== "published") throw new Error("Expected published bin");
    const projectId = created.outcome.publications[0].projectIds[0];
    let revision = created.outcome.publications[0].revision;

    // Add 3 parametric pockets + auto-arrange in a single atomic batch, auto-growing the 1x1 bin to fit without overlap.
    const staged = await service.commands.stage_edits.execute({
      projectId,
      revision,
      edits: [
        {
          type: "add_basic_pocket",
          shape: "rectangle",
          name: "Hex Bit Tray",
          widthMm: 50,
          lengthMm: 22,
          depth: { mode: "mm", value: 12 },
          topFilletMm: 1,
        },
        {
          type: "add_basic_pocket",
          shape: "rounded-rectangle",
          name: "Battery Slot",
          widthMm: 45,
          lengthMm: 18,
          cornerRadiusMm: 4,
          clearanceMm: 0.4,
          depth: { mode: "mm", value: 12 },
          bottomFilletMm: 1.5,
        },
        {
          type: "add_basic_pocket",
          shape: "circle",
          name: "Socket Well",
          diameterMm: 24,
          depth: { mode: "remaining", floorThicknessMm: 7 },
        },
        { type: "arrange_layout" },
      ],
    }, signal) as unknown as {
      planId: string | null;
      validation: { ok: boolean; issues: unknown[] };
      created: { pocketIds: string[] };
      summary: { dimensionsMm: { widthMm: number; lengthMm: number } };
    };
    expect(staged.validation.ok).toBe(true);
    expect(staged.planId).toMatch(/^plan-[0-9a-f]{64}$/);
    expect(staged.created.pocketIds).toHaveLength(3);
    expect(staged.summary.dimensionsMm.widthMm).toBeGreaterThan(42);

    const committed = await service.commands.commit_project.execute({
      requestId: "p6b-commit",
      projectId,
      expectedBase: revision,
      planId: staged.planId!,
    }, signal);
    if (committed.outcome.status !== "published") throw new Error("Expected basic-pocket commit");
    revision = committed.outcome.publications[0].revision;

    const layout = await service.commands.read_project.execute({
      projectId, revision, detail: "layout",
    }, signal) as unknown as {
      layout: {
        shapes: Array<{ id: string; name: string; sizeMm: { width: number; length: number } }>;
        pockets: Array<{ id: string; name?: string; clearanceMm: number; topFilletMm?: number; bottomFilletMm?: number }>;
      };
    };
    expect(layout.layout.shapes).toHaveLength(3);
    expect(layout.layout.shapes.find(s => s.name === "Hex Bit Tray")?.sizeMm).toEqual({ width: 50, length: 22 });
    expect(layout.layout.shapes.find(s => s.name === "Battery Slot")?.sizeMm).toEqual({ width: 45, length: 18 });
    expect(layout.layout.shapes.find(s => s.name === "Socket Well")?.sizeMm).toEqual({ width: 24, length: 24 });
    expect(layout.layout.pockets.find(p => p.name === "Hex Bit Tray")).toMatchObject({ clearanceMm: 0, topFilletMm: 1 });
    expect(layout.layout.pockets.find(p => p.name === "Battery Slot")).toMatchObject({ clearanceMm: 0.4, bottomFilletMm: 1.5 });

    // Guard checks for add_basic_pocket and arrange_layout.
    await expect(service.commands.apply_edits.execute({
      projectId, revision,
      edits: [{ type: "add_basic_pocket", shape: "circle", widthMm: 20, lengthMm: 20, depth: { mode: "mm", value: 8 } }],
    }, signal)).rejects.toMatchObject({ code: "validation", message: expect.stringMatching(/diameterMm/i) });

    await expect(service.commands.apply_edits.execute({
      projectId, revision,
      edits: [{ type: "add_basic_pocket", shape: "rectangle", widthMm: 20, lengthMm: 10, cornerRadiusMm: 2, depth: { mode: "mm", value: 8 } }],
    }, signal)).rejects.toMatchObject({ code: "validation", message: expect.stringMatching(/not diameterMm or cornerRadiusMm/i) });

    await expect(service.commands.apply_edits.execute({
      projectId, revision,
      edits: [{ type: "add_basic_pocket", shape: "rounded-rectangle", widthMm: 20, lengthMm: 10, cornerRadiusMm: 6, depth: { mode: "mm", value: 8 } }],
    }, signal)).rejects.toMatchObject({ code: "validation", message: expect.stringMatching(/cornerRadiusMm/i) });

    await expect(service.commands.apply_edits.execute({
      projectId, revision,
      edits: [{ type: "add_basic_pocket", shape: "circle", diameterMm: 10, cornerRoundMm: 5, depth: { mode: "mm", value: 8 } }],
    }, signal)).rejects.toMatchObject({ code: "validation", message: expect.stringMatching(/collapses the opening/i) });

    // arrange_layout with keepBinSize: true rejects when pockets overflow a 1x1 bin.
    const tiny = await service.commands.create_project.execute({
      name: "Tiny Bin", requestId: "p6b-tiny", expectedBase: null, gridX: 1, gridY: 1, heightUnits: 4,
    }, signal);
    if (tiny.outcome.status !== "published") throw new Error("Expected tiny bin");
    await expect(service.commands.apply_edits.execute({
      projectId: tiny.outcome.publications[0].projectIds[0],
      revision: tiny.outcome.publications[0].revision,
      edits: [
        { type: "add_basic_pocket", shape: "rectangle", widthMm: 50, lengthMm: 20, depth: { mode: "mm", value: 8 } },
        { type: "arrange_layout", keepBinSize: true },
      ],
    }, signal)).rejects.toMatchObject({ code: "validation", message: expect.stringMatching(/do not fit inside the current bin size/i) });
  });

  it("supports Phase 6C label tabs, label CRUD with hardware symbols, auto-placement, and text color", async () => {
    const signal = new AbortController().signal;

    // 1. Hollow bin with compartments, sub-bin label tabs, and auto-placed symbol + wording labels.
    const hollow = await service.commands.create_project.execute({
      name: "Fastener Bin",
      requestId: "p6c-hollow",
      expectedBase: null,
      gridX: 2,
      gridY: 2,
      heightUnits: 4,
      fill: "none",
    }, signal);
    if (hollow.outcome.status !== "published") throw new Error("Expected hollow bin");
    const hollowId = hollow.outcome.publications[0].projectIds[0];
    let hollowRev = hollow.outcome.publications[0].revision;

    // Adding a label to a hollow bin before enabling a label tab is rejected.
    await expect(service.commands.apply_edits.execute({
      projectId: hollowId,
      revision: hollowRev,
      edits: [{ type: "add_label", text: "M4" }],
    }, signal)).rejects.toMatchObject({ code: "validation", message: expect.stringMatching(/Enable a usable label tab/i) });

    // Hollow bin rejects surface: "bin".
    await expect(service.commands.apply_edits.execute({
      projectId: hollowId,
      revision: hollowRev,
      edits: [{ type: "add_label", text: "M4", surface: "bin" }],
    }, signal)).rejects.toMatchObject({ code: "validation", message: expect.stringMatching(/Hollow bins place labels on label tabs/i) });

    // Enable compartments + sub-bin label tabs + 2 labels with hardware symbols + textColor in one batch.
    const hollowStaged = await service.commands.stage_edits.execute({
      projectId: hollowId,
      revision: hollowRev,
      edits: [
        { type: "set_compartments", settings: { enabled: true, rows: 1, columns: 2 } },
        { type: "set_label_tab", settings: { enabled: true, wall: "north", width: "full", recessMm: 0.5, frontRim: true, scope: "compartments" } },
        { type: "add_label", text: "M4x12", symbol: "socket-bolt", font: "helvetiker-bold", sizeMm: 5 },
        { type: "add_label", text: "M4", symbol: "hex-nut", font: "helvetiker", sizeMm: 5 },
        { type: "set_materials", settings: { textColor: "#111827" } },
      ],
    }, signal) as unknown as { planId: string | null; validation: { ok: boolean }; created: { labelIds: string[] } };
    expect(hollowStaged.validation.ok).toBe(true);
    expect(hollowStaged.planId).toMatch(/^plan-[0-9a-f]{64}$/);
    expect(hollowStaged.created.labelIds).toEqual(["label-1", "label-2"]);

    const hollowCommitted = await service.commands.commit_project.execute({
      requestId: "p6c-hollow-commit",
      projectId: hollowId,
      expectedBase: hollowRev,
      planId: hollowStaged.planId!,
    }, signal);
    if (hollowCommitted.outcome.status !== "published") throw new Error("Expected hollow label commit");
    hollowRev = hollowCommitted.outcome.publications[0].revision;

    const hollowLayout = await service.commands.read_project.execute({
      projectId: hollowId, revision: hollowRev, detail: "layout",
    }, signal) as unknown as {
      layout: {
        envelope: { textColor?: string; labelTab?: { wall: string; scope?: string; frontRim?: boolean } };
        labels: Array<{ id: string; text: string; surface: string; symbol?: string; font: string; positionMm: { x: number; y: number } }>;
      };
    };
    expect(hollowLayout.layout.envelope.textColor).toBe("#111827");
    expect(hollowLayout.layout.envelope.labelTab).toMatchObject({ wall: "north", scope: "compartments", frontRim: true });
    expect(hollowLayout.layout.labels).toHaveLength(2);
    expect(hollowLayout.layout.labels[0]).toMatchObject({ id: "label-1", text: "M4x12", surface: "label-tab", symbol: "socket-bolt", font: "helvetiker-bold" });
    expect(hollowLayout.layout.labels[1]).toMatchObject({ id: "label-2", text: "M4", surface: "label-tab", symbol: "hex-nut" });
    // Auto-placed onto two distinct compartment shelves (different X positions).
    expect(hollowLayout.layout.labels[0].positionMm.x).not.toBeCloseTo(hollowLayout.layout.labels[1].positionMm.x, 1);

    // 2. Solid bin with basic pocket + auto-placed solid-surface label + update_label + remove_label + set_label_tab guards.
    const solid = await service.commands.create_project.execute({
      name: "Labeled Tool Bin",
      requestId: "p6c-solid",
      expectedBase: null,
      gridX: 2,
      gridY: 2,
      heightUnits: 4,
      fill: "solid",
    }, signal);
    if (solid.outcome.status !== "published") throw new Error("Expected solid bin");
    const solidId = solid.outcome.publications[0].projectIds[0];
    let solidRev = solid.outcome.publications[0].revision;

    // Solid bin rejects scope: "compartments" on set_label_tab.
    await expect(service.commands.apply_edits.execute({
      projectId: solidId,
      revision: solidRev,
      edits: [{ type: "set_label_tab", settings: { scope: "compartments" } }],
    }, signal)).rejects.toMatchObject({ code: "validation", message: expect.stringMatching(/hollow bin/i) });

    // Solid bin rejects disabling label tab with extra settings.
    await expect(service.commands.apply_edits.execute({
      projectId: solidId,
      revision: solidRev,
      edits: [{ type: "set_label_tab", settings: { enabled: false, wall: "south" } }],
    }, signal)).rejects.toMatchObject({ code: "validation", message: expect.stringMatching(/disabling the label tab/i) });

    // Add a centered basic pocket and auto-place a label on the solid bin surface clear of the pocket.
    const solidCommit = await service.commands.commit_project.execute({
      requestId: "p6c-solid-add",
      projectId: solidId,
      expectedBase: solidRev,
      edits: [
        { type: "add_basic_pocket", shape: "rectangle", widthMm: 30, lengthMm: 20, positionMm: { x: 0, y: 10 }, depth: { mode: "mm", value: 10 } },
        { type: "add_label", text: "10MM", symbol: "washer", surface: "bin", sizeMm: 5 },
      ],
    }, signal);
    if (solidCommit.outcome.status !== "published") throw new Error("Expected solid label commit");
    solidRev = solidCommit.outcome.publications[0].revision;

    const solidLayout1 = await service.commands.read_project.execute({
      projectId: solidId, revision: solidRev, detail: "layout",
    }, signal) as unknown as { layout: { labels: Array<{ id: string; text: string; symbol?: string; surface: string; positionMm: { x: number; y: number } }> } };
    expect(solidLayout1.layout.labels).toHaveLength(1);
    expect(solidLayout1.layout.labels[0]).toMatchObject({ id: "label-1", text: "10MM", symbol: "washer", surface: "bin" });
    // Placed clear of the pocket centered at y=+10 (spanning y=[0..20]), so y < 0.
    expect(solidLayout1.layout.labels[0].positionMm.y).toBeLessThan(0);

    // Update label (change wording, clear symbol, switch to inset style, adjust size) and verify, then remove_label.
    const updated = await service.commands.commit_project.execute({
      requestId: "p6c-solid-update",
      projectId: solidId,
      expectedBase: solidRev,
      edits: [
        { type: "update_label", labelId: "label-1", settings: { text: "12MM", symbol: null, style: "inset", sizeMm: 6, heightMm: 0.8 } },
      ],
    }, signal);
    if (updated.outcome.status !== "published") throw new Error("Expected update_label commit");
    solidRev = updated.outcome.publications[0].revision;

    const solidLayout2 = await service.commands.read_project.execute({
      projectId: solidId, revision: solidRev, detail: "layout",
    }, signal) as unknown as { layout: { labels: Array<{ id: string; text: string; symbol?: string; style: string; sizeMm: number; heightMm: number }> } };
    expect(solidLayout2.layout.labels[0]).toMatchObject({ id: "label-1", text: "12MM", style: "inset", sizeMm: 6, heightMm: 0.8 });
    expect(solidLayout2.layout.labels[0].symbol).toBeUndefined();

    const removed = await service.commands.commit_project.execute({
      requestId: "p6c-solid-remove",
      projectId: solidId,
      expectedBase: solidRev,
      edits: [{ type: "remove_label", labelId: "label-1" }],
    }, signal);
    if (removed.outcome.status !== "published") throw new Error("Expected remove_label commit");
    const solidLayout3 = await service.commands.read_project.execute({
      projectId: solidId, revision: removed.outcome.publications[0].revision, detail: "layout",
    }, signal) as unknown as { layout: { labels: unknown[] } };
    expect(solidLayout3.layout.labels).toEqual([]);

    // Unsupported font characters and empty text+symbol are rejected.
    await expect(service.commands.apply_edits.execute({
      projectId: solidId,
      revision: removed.outcome.publications[0].revision,
      edits: [{ type: "add_label", text: "   ", surface: "bin" }],
    }, signal)).rejects.toMatchObject({ code: "validation", message: expect.stringMatching(/text or choose a symbol/i) });

    await expect(service.commands.apply_edits.execute({
      projectId: solidId,
      revision: removed.outcome.publications[0].revision,
      edits: [{ type: "add_label", text: "🔧", surface: "bin" }],
    }, signal)).rejects.toMatchObject({ code: "validation", message: expect.stringMatching(/unsupported character/i) });

    // 3. Active snap-in label sockets block fixed label-tab surface labels and route omitted surface on solid bins to "bin".
    const snapBaseDoc = (await library.read(solidId)).doc;
    const snapDoc = {
      ...snapBaseDoc,
      history: undefined,
      spec: {
        ...snapBaseDoc.spec,
        labelTab: {
          wall: "north" as const,
          width: "full" as const,
          edge: null,
          recessMm: 0.5,
          frontRim: true,
          snap: { enabled: true, widthMm: 22, clearanceMm: 0.25, labels: ["M4"] },
        },
      },
    };
    const snapSeeded = await library.commit({
      requestId: "p6c-snap-seed",
      changes: [{ projectId: "snap-bin", parents: [], name: "Snap Bin", doc: snapDoc }],
    });
    if (!("publications" in snapSeeded)) throw new Error("Expected snap seed");
    const snapRev = snapSeeded.publications[0].revision;

    await expect(service.commands.apply_edits.execute({
      projectId: "snap-bin",
      revision: snapRev,
      edits: [{ type: "add_label", text: "M4", surface: "label-tab" }],
    }, signal)).rejects.toMatchObject({ code: "validation", message: expect.stringMatching(/snap-in label sockets/i) });

    const snapFallback = await service.commands.commit_project.execute({
      requestId: "p6c-snap-fallback",
      projectId: "snap-bin",
      expectedBase: snapRev,
      edits: [{ type: "add_label", text: "BODY" }],
    }, signal);
    if (snapFallback.outcome.status !== "published") throw new Error("Expected snap fallback commit");
    const snapLayout = await service.commands.read_project.execute({
      projectId: "snap-bin", revision: snapFallback.outcome.publications[0].revision, detail: "layout",
    }, signal) as unknown as { layout: { labels: Array<{ id: string; text: string; surface: string }> } };
    expect(snapLayout.layout.labels).toMatchObject([{ id: "label-1", text: "BODY", surface: "bin" }]);

    await expect(service.commands.apply_edits.execute({
      projectId: "snap-bin",
      revision: snapFallback.outcome.publications[0].revision,
      edits: [{ type: "update_label", labelId: "label-1", settings: { surface: "label-tab" } }],
    }, signal)).rejects.toMatchObject({ code: "validation", message: expect.stringMatching(/snap-in label sockets/i) });

    // Re-enabling a previously snap-disabled tab honors explicit set_label_tab settings instead of clobbering them.
    const snapToggled = await service.commands.commit_project.execute({
      requestId: "p6c-snap-toggle",
      projectId: "snap-bin",
      expectedBase: snapFallback.outcome.publications[0].revision,
      edits: [
        { type: "set_label_tab", settings: { enabled: false } },
        { type: "set_label_tab", settings: { enabled: true, wall: "south", depthMm: 12 } },
      ],
    }, signal);
    if (snapToggled.outcome.status !== "published") throw new Error("Expected snap toggle commit");
    const snapToggledLayout = await service.commands.read_project.execute({
      projectId: "snap-bin", revision: snapToggled.outcome.publications[0].revision, detail: "layout",
    }, signal) as unknown as { layout: { envelope: { labelTab?: { wall: string; depthMm?: number } } } };
    expect(snapToggledLayout.layout.envelope.labelTab).toMatchObject({ wall: "south", depthMm: 12 });

    // 4. Auto-placement fails cleanly before staging a planId when no free shelf or clear surface exists,
    //    and tab auto-placement preserves explicit rotationDeg while defaulting to the shelf's reading direction when omitted.
    const singleShelf = await service.commands.create_project.execute({
      name: "Single Shelf Hollow",
      requestId: "p6c-single-shelf",
      expectedBase: null,
      gridX: 2,
      gridY: 1,
      heightUnits: 4,
      fill: "none",
    }, signal);
    if (singleShelf.outcome.status !== "published") throw new Error("Expected single-shelf hollow bin");
    const singleShelfId = singleShelf.outcome.publications[0].projectIds[0];
    const singleShelfRev = singleShelf.outcome.publications[0].revision;

    const firstLabelCommit = await service.commands.commit_project.execute({
      requestId: "p6c-single-shelf-m4",
      projectId: singleShelfId,
      expectedBase: singleShelfRev,
      edits: [
        { type: "set_label_tab", settings: { enabled: true, wall: "north", width: "full", scope: "outer", recessMm: 0.5, frontRim: true } },
        { type: "add_label", text: "M4", rotationDeg: 180 },
      ],
    }, signal);
    if (firstLabelCommit.outcome.status !== "published") throw new Error("Expected M4 label commit");
    const singleShelfRev2 = firstLabelCommit.outcome.publications[0].revision;

    const singleShelfLayout = await service.commands.read_project.execute({
      projectId: singleShelfId, revision: singleShelfRev2, detail: "layout",
    }, signal) as unknown as { layout: { labels: Array<{ id: string; text: string; surface: string; rotationDeg?: number }> } };
    expect(singleShelfLayout.layout.labels).toMatchObject([
      { id: "label-1", text: "M4", surface: "label-tab", rotationDeg: 180 },
    ]);

    // Adding a second auto-placed label when the sole shelf is already occupied must fail before issuing a planId.
    await expect(service.commands.stage_edits.execute({
      projectId: singleShelfId,
      revision: singleShelfRev2,
      edits: [{ type: "add_label", text: "M5" }],
    }, signal)).rejects.toMatchObject({ code: "validation", message: expect.stringMatching(/Could not auto-place label on a free label tab/i) });

    // Omitting rotationDeg on a south shelf uses the shelf's default reading orientation (180°), while explicit 0° is preserved.
    const southShelf = await service.commands.create_project.execute({
      name: "South Shelf Rotation",
      requestId: "p6c-south-shelf",
      expectedBase: null,
      gridX: 2,
      gridY: 1,
      heightUnits: 4,
      fill: "none",
    }, signal);
    if (southShelf.outcome.status !== "published") throw new Error("Expected south-shelf hollow bin");
    const southId = southShelf.outcome.publications[0].projectIds[0];
    const southCommitted = await service.commands.commit_project.execute({
      requestId: "p6c-south-commit",
      projectId: southId,
      expectedBase: southShelf.outcome.publications[0].revision,
      edits: [
        { type: "set_compartments", settings: { enabled: true, rows: 1, columns: 2 } },
        { type: "set_label_tab", settings: { enabled: true, wall: "south", width: "full", scope: "compartments", recessMm: 0.5, frontRim: true } },
        { type: "add_label", text: "A" },
        { type: "add_label", text: "B", rotationDeg: 0 },
      ],
    }, signal);
    if (southCommitted.outcome.status !== "published") throw new Error("Expected south-shelf labels commit");
    const southLayout = await service.commands.read_project.execute({
      projectId: southId, revision: southCommitted.outcome.publications[0].revision, detail: "layout",
    }, signal) as unknown as { layout: { labels: Array<{ id: string; text: string; rotationDeg?: number }> } };
    expect(southLayout.layout.labels[0]).toMatchObject({ id: "label-1", text: "A", rotationDeg: 180 });
    expect(southLayout.layout.labels[1].rotationDeg).toBeUndefined();

    // Auto-placement on a completely covered solid bin surface also rejects cleanly before staging a planId.
    const crowdedSolid = await service.commands.create_project.execute({
      name: "Crowded Solid",
      requestId: "p6c-crowded-solid",
      expectedBase: null,
      gridX: 1,
      gridY: 1,
      heightUnits: 4,
      fill: "solid",
    }, signal);
    if (crowdedSolid.outcome.status !== "published") throw new Error("Expected crowded solid bin");
    await expect(service.commands.stage_edits.execute({
      projectId: crowdedSolid.outcome.publications[0].projectIds[0],
      revision: crowdedSolid.outcome.publications[0].revision,
      edits: [
        { type: "add_basic_pocket", shape: "rectangle", widthMm: 30, lengthMm: 30, depth: { mode: "mm", value: 10 } },
        { type: "add_label", text: "NO ROOM", surface: "bin", sizeMm: 8 },
      ],
    }, signal)).rejects.toMatchObject({ code: "validation", message: expect.stringMatching(/Could not auto-place label on a clear area/i) });
  });

  it("binds apply_edits previewToken to revision, edits, and SVG digests and rejects drifted commits with conflict", async () => {
    const signal = new AbortController().signal;
    const svg20 = '<svg xmlns="http://www.w3.org/2000/svg" width="20mm" height="10mm" viewBox="0 0 20 10"><rect x="0" y="0" width="20" height="10"/></svg>';
    const svg32 = '<svg xmlns="http://www.w3.org/2000/svg" width="32mm" height="10mm" viewBox="0 0 32 10"><rect x="0" y="0" width="32" height="10"/></svg>';
    const svgPath = join(root, "tool.svg");
    await writeFile(svgPath, svg20, "utf8");

    const created = await service.commands.create_project.execute({
      name: "Preview Token Bin",
      requestId: "pt-create",
      expectedBase: null,
      gridX: 2,
      gridY: 1,
      heightUnits: 4,
      fill: "solid",
    }, signal);
    if (!("publications" in created.outcome)) throw new Error("Missing publication");
    const projectId = created.outcome.publications[0].projectIds[0];
    const baseRevision = created.outcome.publications[0].revision;

    const edits = [
      { type: "add_svg_pocket" as const, svgRef: "tool.svg", depth: { mode: "mm" as const, value: 10 } },
    ];

    // Read-only preview binds (projectId, baseRevision, edits, svgDigests) without writing staged files.
    const preview20 = await service.commands.apply_edits.execute({ projectId, revision: baseRevision, edits }, signal);
    expect(preview20.validation.ok).toBe(true);
    expect(preview20.previewToken).toMatch(/^preview-[0-9a-f]{64}$/);
    expect((await readdir(root)).filter(name => name.startsWith("pocketry-plan-"))).toEqual([]);

    // Invalid preview returns previewToken: null.
    const invalidPreview = await service.commands.apply_edits.execute({
      projectId,
      revision: baseRevision,
      edits: [{ type: "add_basic_pocket", shape: "rectangle", widthMm: 200, lengthMm: 20, depth: { mode: "mm", value: 10 } }],
    }, signal);
    expect(invalidPreview.validation.ok).toBe(false);
    expect(invalidPreview.previewToken).toBeNull();

    // Replacing the SVG file on disk (20 mm -> 32 mm) causes commit_project with the old previewToken to fail with conflict.
    await writeFile(svgPath, svg32, "utf8");
    await expect(service.commands.commit_project.execute({
      requestId: "pt-drifted-svg",
      projectId,
      expectedBase: baseRevision,
      edits,
      previewToken: preview20.previewToken!,
    }, signal)).rejects.toMatchObject({ code: "conflict" });

    // Removing the SVG file on disk after preview also fails with conflict when previewToken is supplied.
    await rm(svgPath);
    await expect(service.commands.commit_project.execute({
      requestId: "pt-removed-svg",
      projectId,
      expectedBase: baseRevision,
      edits,
      previewToken: preview20.previewToken!,
    }, signal)).rejects.toMatchObject({ code: "conflict" });

    // Restoring 20 mm SVG but mutating edits also fails with conflict.
    await writeFile(svgPath, svg20, "utf8");
    await expect(service.commands.commit_project.execute({
      requestId: "pt-mutated-edits",
      projectId,
      expectedBase: baseRevision,
      edits: [{ type: "add_svg_pocket", svgRef: "tool.svg", depth: { mode: "mm", value: 12 } }],
      previewToken: preview20.previewToken!,
    }, signal)).rejects.toMatchObject({ code: "conflict" });

    // Combining planId with previewToken is rejected by validation.
    await expect(service.execute("commit_project", {
      requestId: "pt-plan-conflict",
      projectId,
      expectedBase: baseRevision,
      planId: `plan-${"a".repeat(64)}`,
      previewToken: preview20.previewToken!,
    })).rejects.toMatchObject({ code: "validation" });

    // Nothing was published during the rejected attempts.
    expect((await library.read(projectId)).revision).toBe(baseRevision);

    // Committing with matching 20 mm SVG + previewToken succeeds and saves the 20 mm pocket.
    const committed = await service.commands.commit_project.execute({
      requestId: "pt-commit-20",
      projectId,
      expectedBase: baseRevision,
      edits,
      previewToken: preview20.previewToken!,
    }, signal);
    if (!("publications" in committed.outcome)) throw new Error("Missing commit publication");
    const saved = await library.read(projectId);
    const layout = await service.commands.read_project.execute({
      projectId, revision: saved.revision, detail: "layout",
    }, signal) as unknown as { layout: { shapes: Array<{ sizeMm: { width: number; length: number } }> } };
    expect(layout.layout.shapes[0].sizeMm.width).toBeCloseTo(20, 0);

    // Idempotent retry of the same requestId + previewToken still returns the durable publication even if the SVG later changes.
    await writeFile(svgPath, svg32, "utf8");
    const replayed = await service.commands.commit_project.execute({
      requestId: "pt-commit-20",
      projectId,
      expectedBase: baseRevision,
      edits,
      previewToken: preview20.previewToken!,
    }, signal);
    expect(replayed.outcome).toEqual(committed.outcome);
  });

  it("returns post-edit layout from apply_edits(includeLayout), reports accurate flat-bottom floor/pocket bounds/tab surfaces/snapLabels, and supports pocket rename/mirror", async () => {
    const signal = new AbortController().signal;

    // 1. Flat-bottom exact-mm bin preserves physical baseHeightMm (7) and exposes defaultPocketFloorMm (2).
    const flatCreated = await service.commands.create_project.execute({
      name: "Exact Drawer",
      requestId: "g2-flat-create",
      expectedBase: null,
      arbitrarySizeMm: { width: 120, length: 80 },
      heightUnits: 4,
      lip: "none",
      fill: "solid",
    }, signal);
    if (flatCreated.outcome.status !== "published") throw new Error("Expected published flat bin");
    const flatId = flatCreated.outcome.publications[0].projectIds[0];
    const flatRev = flatCreated.outcome.publications[0].revision;

    const batchEdits = [
      {
        type: "add_basic_pocket" as const,
        shape: "rectangle" as const,
        name: "Battery",
        widthMm: 20,
        lengthMm: 40,
        clearanceMm: 0.5,
        depth: { mode: "mm" as const, value: 14 },
      },
      { type: "arrange_layout" as const, keepBinSize: true },
    ];
    const plainPreview = await service.commands.apply_edits.execute({
      projectId: flatId,
      revision: flatRev,
      edits: batchEdits,
    }, signal);
    const layoutPreview = await service.commands.apply_edits.execute({
      projectId: flatId,
      revision: flatRev,
      edits: batchEdits,
      includeLayout: true,
    }, signal);
    expect(plainPreview.layout).toBeUndefined();
    expect(layoutPreview.previewToken).toBe(plainPreview.previewToken);
    expect(layoutPreview.layout?.envelope.bottom).toBe("flat");
    expect(layoutPreview.layout?.envelope.baseHeightMm).toBe(7);
    expect(layoutPreview.layout?.envelope.defaultPocketFloorMm).toBe(2);
    const previewPocket = layoutPreview.layout?.pockets[0];
    expect(previewPocket?.boundsMm).toBeDefined();
    // 20x40 mm rotated to horizontal OBB + 0.5 mm clearance per side -> 41x21 mm AABB.
    expect(previewPocket!.boundsMm!.maxX - previewPocket!.boundsMm!.minX).toBeCloseTo(41, 1);
    expect(previewPocket!.boundsMm!.maxY - previewPocket!.boundsMm!.minY).toBeCloseTo(21, 1);

    // Conservative boundsMm includes topFilletMm rounding alongside clearance.
    const filletedPreview = await service.commands.apply_edits.execute({
      projectId: flatId,
      revision: flatRev,
      includeLayout: true,
      edits: [
        {
          type: "add_basic_pocket" as const,
          shape: "rectangle" as const,
          name: "Filleted Slot",
          widthMm: 20,
          lengthMm: 30,
          clearanceMm: 0,
          topFilletMm: 2,
          positionMm: { x: 0, y: 0 },
          depth: { mode: "mm" as const, value: 10 },
        },
      ],
    }, signal);
    expect(filletedPreview.layout?.pockets[0]?.boundsMm).toEqual({
      minX: -12,
      maxX: 12,
      minY: -17,
      maxY: 17,
    });

    // Commit with the previewToken, then rename and mirror the pocket via update_pocket.
    const committed = await service.commands.commit_project.execute({
      requestId: "g2-flat-commit",
      projectId: flatId,
      expectedBase: flatRev,
      edits: batchEdits,
      previewToken: layoutPreview.previewToken!,
    }, signal);
    if (committed.outcome.status !== "published") throw new Error("Expected committed flat bin");
    const pocketId = previewPocket!.id;
    const renamedMirrored = await service.commands.commit_project.execute({
      requestId: "g2-rename-mirror",
      projectId: flatId,
      expectedBase: committed.outcome.publications[0].revision,
      edits: [{ type: "update_pocket", pocketId, settings: { name: "9V Battery", mirrored: true } }],
    }, signal);
    if (renamedMirrored.outcome.status !== "published") throw new Error("Expected rename/mirror commit");
    const flatRead = await service.commands.read_project.execute({
      projectId: flatId,
      revision: renamedMirrored.outcome.publications[0].revision,
      detail: "layout",
    }, signal) as unknown as {
      layout: { pockets: Array<{ id: string; name?: string; mirrored?: boolean; boundsMm?: { minX: number; maxX: number; minY: number; maxY: number } }> };
    };
    expect(flatRead.layout.pockets[0]).toMatchObject({
      id: pocketId,
      name: "9V Battery",
      mirrored: true,
    });
    expect(flatRead.layout.pockets[0].boundsMm).toBeDefined();

    // 2. Hollow flat-bottom bin preserves 7 mm physical baseHeightMm with 2 mm defaultPocketFloorMm,
    //    and a 1 mm outer tab fully covered by the stacking lip reports writableBoundsMm: null.
    const hollowFlatCreated = await service.commands.create_project.execute({
      name: "Hollow Flat Lip Tab",
      requestId: "g2-hollow-flat-create",
      expectedBase: null,
      gridX: 2,
      gridY: 1,
      heightUnits: 4,
      fill: "none",
      flatBottom: true,
      lip: "standard",
    }, signal);
    if (hollowFlatCreated.outcome.status !== "published") throw new Error("Expected hollow flat bin");
    const hollowFlatId = hollowFlatCreated.outcome.publications[0].projectIds[0];
    const hollowFlatRev = hollowFlatCreated.outcome.publications[0].revision;
    const coveredTabPreview = await service.commands.apply_edits.execute({
      projectId: hollowFlatId,
      revision: hollowFlatRev,
      includeLayout: true,
      edits: [
        { type: "set_label_tab", settings: { enabled: true, scope: "outer", wall: "north", depthMm: 1, recessMm: 0 } },
      ],
    }, signal);
    expect(coveredTabPreview.layout?.envelope.bottom).toBe("flat");
    expect(coveredTabPreview.layout?.envelope.baseHeightMm).toBe(7);
    expect(coveredTabPreview.layout?.envelope.defaultPocketFloorMm).toBe(2);
    expect(coveredTabPreview.layout?.envelope.labelTabSurfaces).toEqual([
      expect.objectContaining({ key: "outer", writableBoundsMm: null }),
    ]);

    // 3. Hollow Gridfinity compartment bin exposes computed labelTabSurfaces writable bounds and topZMm.
    const hollowCreated = await service.commands.create_project.execute({
      name: "Compartment Tabs",
      requestId: "g2-hollow-create",
      expectedBase: null,
      gridX: 3,
      gridY: 1,
      heightUnits: 4,
      fill: "none",
      lip: "standard",
    }, signal);
    if (hollowCreated.outcome.status !== "published") throw new Error("Expected hollow bin");
    const hollowId = hollowCreated.outcome.publications[0].projectIds[0];
    const hollowRev = hollowCreated.outcome.publications[0].revision;
    const tabsPreview = await service.commands.apply_edits.execute({
      projectId: hollowId,
      revision: hollowRev,
      includeLayout: true,
      edits: [
        { type: "set_compartments", settings: { enabled: true, rows: 1, columns: 3, scoop: true } },
        { type: "set_label_tab", settings: { enabled: true, scope: "compartments", wall: "north", depthMm: 12, recessMm: 0.8 } },
      ],
    }, signal);
    expect(tabsPreview.layout?.envelope.baseHeightMm).toBe(7);
    expect(tabsPreview.layout?.envelope.defaultPocketFloorMm).toBe(7);
    expect(tabsPreview.layout?.envelope.labelTabSurfaces).toHaveLength(3);
    for (const surface of tabsPreview.layout!.envelope.labelTabSurfaces!) {
      expect(surface.topZMm).toBeCloseTo(26.0, 2);
      expect(surface.writableBoundsMm).not.toBeNull();
      expect(surface.writableBoundsMm!.maxX).toBeGreaterThan(surface.writableBoundsMm!.minX);
      expect(surface.writableBoundsMm!.maxY).toBeGreaterThan(surface.writableBoundsMm!.minY);
    }

    // 4. Imported bin with active snap-in labels exposes envelope.snapLabels in detail: "layout".
    const baseSnap = folderFixture("Snap Tab Bin", 2);
    const snapDoc = serializeProjectDoc({
      ...baseSnap,
      spec: {
        ...baseSnap.spec,
        gridX: 2,
        gridY: 1,
        heightUnits: 4,
        fill: "none",
        compartments: { enabled: true, rows: 1, columns: 2, dividerThicknessMm: 1.2, scoop: false },
        labelTab: {
          wall: "north",
          edge: null,
          autoWall: false,
          width: "full",
          widthMm: 28,
          depthMm: 12,
          recessMm: 0.5,
          frontRim: true,
          scope: "compartments",
          snap: {
            enabled: true,
            labels: ["M3", "M4"],
            tabKeys: ["r0c0", "r0c1"],
            clearanceMm: 0.25,
            widthMm: 8,
          },
        },
      },
    });
    const snapImported = await service.commands.import_project.execute({
      requestId: "g2-snap-import",
      expectedBase: null,
      name: "Snap Tab Bin",
      document: snapDoc,
    }, signal);
    if (snapImported.outcome.status !== "published") throw new Error("Expected snap-label import");
    const snapRead = await service.commands.read_project.execute({
      projectId: snapImported.outcome.publications[0].projectIds[0],
      revision: snapImported.outcome.publications[0].revision,
      detail: "layout",
    }, signal) as unknown as {
      layout: { envelope: { snapLabels?: { enabled: boolean; face: string; labelCount: number; tabKeys: string[] } } };
    };
    expect(snapRead.layout.envelope.snapLabels).toEqual({
      enabled: true,
      face: "flush",
      labelCount: 2,
      tabKeys: ["r0c0", "r0c1"],
    });
  });

  it("supports Phase 8C list_imports(photos), inspect_photo, trace_photo(saveSvgName), MCP image blocks, and SVG handoff", async () => {
    const signal = new AbortController().signal;
    const traceService = new AutomationService(
      library,
      {
        write: (extension, bytes) => folder.publishArtifact(extension, bytes),
        writeOverlay: (extension, bytes, s) => folder.publishOverlay(extension, bytes, s),
        remove: (artifactPath) => folder.removeArtifact(artifactPath),
        model: async () => { throw new Error("Geometry is qualified separately."); },
      },
      nodeProjectEditLocks(folder),
      folder,
      {
        ...inlineCompute(),
        inspectPhoto: (input) => inspectPhotoInNode(input),
        tracePhoto: (input, s) => tracePhotoInNode({ ...input, signal: s }),
        editTraceOutline: (input) => editTraceOutlineInNode(input),
      },
    );
    try {
    const width = 320;
    const height = 240;
    const data = new Uint8ClampedArray(width * height * 4).fill(255);
    for (let i = 0; i < data.length; i += 4) {
      data[i] = 245;
      data[i + 1] = 245;
      data[i + 2] = 245;
    }
    for (let y = 70; y < 170; y++) {
      for (let x = 90; x < 230; x++) {
        const i = (y * width + x) * 4;
        data[i] = 35;
        data[i + 1] = 38;
        data[i + 2] = 44;
      }
    }
    const pngBytes = await encodePng({ width, height, data });
    await writeFile(join(root, "driver-photo.png"), pngBytes);

    const importsBefore = await traceService.commands.list_imports.execute({}, signal);
    expect(importsBefore.photos.map(p => p.filename)).toEqual(["driver-photo.png"]);

    const calibrationOverride = {
      kind: "manual-ruler" as const,
      startPx: { x: 0, y: 0 },
      endPx: { x: 200, y: 0 },
      lengthMm: 50,
    };

    // Inspect via MCP stdio with includeOverlayImage: true to verify image content block + clean structuredContent.
    const frames = [
      { jsonrpc: "2.0", id: 1, method: "initialize", params: { protocolVersion: MCP_VERSION, capabilities: {}, clientInfo: { name: "test", version: "1.0" } } },
      { jsonrpc: "2.0", method: "notifications/initialized" },
      {
        jsonrpc: "2.0",
        id: 2,
        method: "tools/call",
        params: {
          name: "inspect_photo",
          arguments: { photoRef: "driver-photo.png", calibrationOverride, includeOverlayImage: true },
        },
      },
    ];
    const replies: Array<{ id: number; result?: { content?: Array<{ type: string; mimeType?: string }>; structuredContent?: { ok: boolean; result?: Record<string, unknown> }; isError?: boolean } }> = [];
    const out = new Writable({ write(chunk, _enc, cb) { replies.push(JSON.parse(chunk.toString())); cb(); } });
    await serveMcp(traceService, Readable.from(frames.map(f => Buffer.from(JSON.stringify(f) + "\n"))), out);
    const inspectReply = replies.find(r => r.id === 2)!;
    expect(inspectReply.result?.isError).toBe(false);
    expect(inspectReply.result?.content).toHaveLength(2);
    expect(inspectReply.result?.content?.[1]).toMatchObject({ type: "image", mimeType: "image/jpeg" });
    expect(inspectReply.result?.structuredContent?.result?.calibrationStatus).toBe("manual-ruler");

    // Trace ROI and save calibrated SVG (explicit non-overwriting name).
    const traced = await traceService.commands.trace_photo.execute({
      photoRef: "driver-photo.png",
      roi: { x: 50, y: 40, width: 220, height: 160 },
      calibrationOverride,
      boundary: "color",
      marginMm: 0.5,
      saveSvgName: "traced-driver.svg",
      includeOverlayImage: true,
    }, signal);
    expect(extractMcpImages(traced)).toHaveLength(1);
    expect(JSON.stringify(traced)).not.toContain("base64");
    expect(traced.overlayCropPx).toMatchObject({
      x: expect.any(Number),
      y: expect.any(Number),
      width: expect.any(Number),
      height: expect.any(Number),
    });
    expect(traced.savedSvg).toMatchObject({ svgRef: "traced-driver.svg" });

    const overlayCacheDir = join(folder.root, ".pocketry-cache", "overlays");
    const listCachedOverlays = async () =>
      (await readdir(overlayCacheDir).catch(() => [])).filter(n => n.startsWith("pocketry-overlay-") && n.endsWith(".png"));

    // Overlays are stored in .pocketry-cache/overlays/ and do not clutter the library root.
    expect((await readdir(root)).filter(n => n.startsWith("pocketry-export-") && n.endsWith(".png"))).toEqual([]);
    expect((traced.overlayArtifact as { path: string }).path.startsWith(overlayCacheDir)).toBe(true);

    // Re-saving to the same saveSvgName fails fast with conflict without writing an orphaned overlay PNG.
    const entriesBeforeConflict = await listCachedOverlays();
    await expect(traceService.commands.trace_photo.execute({
      photoRef: "driver-photo.png",
      roi: { x: 50, y: 40, width: 220, height: 160 },
      calibrationOverride,
      boundary: "color",
      saveSvgName: "traced-driver.svg",
    }, signal)).rejects.toMatchObject({ code: "conflict" });
    const entriesAfterConflict = await listCachedOverlays();
    expect(entriesAfterConflict).toEqual(entriesBeforeConflict);

    // Concurrent trace_photo calls racing on the same new saveSvgName publish exactly one SVG and one overlay PNG.
    const pngsBeforeRace = await listCachedOverlays();
    const raceResults = await Promise.allSettled([
      traceService.commands.trace_photo.execute({
        photoRef: "driver-photo.png",
        roi: { x: 50, y: 40, width: 220, height: 160 },
        calibrationOverride,
        boundary: "color",
        saveSvgName: "concurrent-race.svg",
      }, signal),
      traceService.commands.trace_photo.execute({
        photoRef: "driver-photo.png",
        roi: { x: 50, y: 40, width: 220, height: 160 },
        calibrationOverride,
        boundary: "color",
        saveSvgName: "concurrent-race.svg",
      }, signal),
    ]);
    const fulfilledRace = raceResults.filter(r => r.status === "fulfilled");
    const rejectedRace = raceResults.filter((r): r is PromiseRejectedResult => r.status === "rejected");
    expect(fulfilledRace).toHaveLength(1);
    expect(rejectedRace).toHaveLength(1);
    expect(rejectedRace[0].reason).toMatchObject({ code: "conflict" });
    const pngsAfterRace = await listCachedOverlays();
    expect(pngsAfterRace.length).toBe(pngsBeforeRace.length + 1);

    // Failed overlay write must NOT leave the SVG behind, so an identical retry succeeds after the limit is lifted.
    let failOverlayOnce = true;
    const retryService = new AutomationService(
      library,
      {
        write: (extension, bytes) => folder.publishArtifact(extension, bytes),
        writeOverlay: (extension, bytes, s) => {
          if (failOverlayOnce) {
            failOverlayOnce = false;
            return Promise.reject(new LibraryError("storage", "The configured library folder could not be accessed."));
          }
          return folder.publishOverlay(extension, bytes, s);
        },
        remove: (artifactPath) => folder.removeArtifact(artifactPath),
        model: async () => { throw new Error("Geometry is qualified separately."); },
      },
      nodeProjectEditLocks(folder),
      folder,
      {
        ...inlineCompute(),
        inspectPhoto: (input) => inspectPhotoInNode(input),
        tracePhoto: (input, s) => tracePhotoInNode({ ...input, signal: s }),
        editTraceOutline: (input) => editTraceOutlineInNode(input),
      },
    );
    try {
      const pngsBeforeRetry = await listCachedOverlays();
      await expect(retryService.commands.trace_photo.execute({
        photoRef: "driver-photo.png",
        roi: { x: 50, y: 40, width: 220, height: 160 },
        calibrationOverride,
        boundary: "color",
        saveSvgName: "retry-after-overlay-fail.svg",
      }, signal)).rejects.toMatchObject({ code: "storage" });
      expect(await folder.svgImportExists("retry-after-overlay-fail.svg")).toBe(false);
      expect(await listCachedOverlays()).toEqual(pngsBeforeRetry);

      const retried = await retryService.commands.trace_photo.execute({
        photoRef: "driver-photo.png",
        roi: { x: 50, y: 40, width: 220, height: 160 },
        calibrationOverride,
        boundary: "color",
        saveSvgName: "retry-after-overlay-fail.svg",
      }, signal);
      expect(retried.savedSvg).toMatchObject({ svgRef: "retry-after-overlay-fail.svg" });
      expect(await folder.svgImportExists("retry-after-overlay-fail.svg")).toBe(true);
    } finally {
      retryService.close();
    }

    // Generated overlay PNG artifacts must stay excluded from list_imports.photos, while saved SVG appears in imports.
    const importsAfter = await traceService.commands.list_imports.execute({}, signal);
    expect(importsAfter.photos.map(p => p.filename)).toEqual(["driver-photo.png"]);
    expect(importsAfter.imports.map(i => i.name)).toContain("traced-driver.svg");

    // Hand off traced-driver.svg directly into stage_svg_bin -> import_project.
    const staged = await traceService.commands.stage_svg_bin.execute({
      svgRef: "traced-driver.svg",
      options: { objectDepthMm: 10 },
    }, signal);
    const imported = await traceService.commands.import_project.execute({
      requestId: "p8c-import-traced",
      expectedBase: null,
      name: "Traced Driver Bin",
      planId: staged.planId,
    }, signal);
    expect(imported.outcome.status).toBe("published");

    // Phase 8.6: direct trace_photo -> edit_trace_outline handoff accepts indexed contours unchanged.
    const tracedWithVertices = await traceService.commands.trace_photo.execute({
      photoRef: "driver-photo.png",
      roi: { x: 50, y: 40, width: 220, height: 160 },
      calibrationOverride,
      boundary: "color",
      includeVertices: true,
    }, signal);
    const directHandoff = await traceService.commands.edit_trace_outline.execute({
      contours: tracedWithVertices.contours as never,
      photoRef: "driver-photo.png",
      calibrationOverride,
      roi: { x: 50, y: 40, width: 220, height: 160 },
      edits: [{ type: "simplify", contourIndex: 0, toleranceMm: 0.5 }],
      includeVertices: true,
    }, signal);
    expect(directHandoff.crossesItself).toBe(false);
    expect((directHandoff.contours as { contourIndex: number; outer: { i: number; x: number; y: number }[] }[])[0].outer.length).toBeGreaterThanOrEqual(4);

    // Phase 8.6: edit_trace_outline previews edits on the photo, rejects saving self-intersections and zero-area pockets, and CAS-replaces SVGs cleanly.
    const editedPreview = await traceService.commands.edit_trace_outline.execute({
      svgRef: "traced-driver.svg",
      photoRef: "driver-photo.png",
      calibrationOverride,
      roi: { x: 50, y: 40, width: 220, height: 160 },
      edits: [{ type: "simplify", contourIndex: 0, toleranceMm: 0.5 }],
      annotateVertices: true,
      includeVertices: true,
      includeOverlayImage: true,
    }, signal);
    const savedTracedSvg = traced.savedSvg as { svgRef: string; sha256: string };
    expect(editedPreview.crossesItself).toBe(false);
    expect(editedPreview.sourceSvgSha256).toBe(savedTracedSvg.sha256);
    const previewContours = editedPreview.contours as { outer: unknown[] }[];
    expect(previewContours[0].outer.length).toBeGreaterThanOrEqual(4);
    expect(extractMcpImages(editedPreview)).toHaveLength(1);

    // Zero-area collinear triangle is refused before saving (cannot produce an un-importable pocket).
    await expect(traceService.commands.edit_trace_outline.execute({
      contours: [{ outer: [{ x: 100, y: 100 }, { x: 155, y: 100 }, { x: 125, y: 130 }] }],
      workingSizePx: { width: 320, height: 240 },
      mmPerPx: 0.25,
      edits: [{ type: "move_vertex", contourIndex: 0, index: 2, point: { x: 125, y: 100 } }],
      saveSvgName: "flat-triangle.svg",
    }, signal)).rejects.toMatchObject({ code: "validation", message: expect.stringMatching(/zero-area/i) });
    expect(await folder.svgImportExists("flat-triangle.svg")).toBe(false);

    // Self-intersecting edit is allowed in preview (so agent can inspect it) but refused when saving.
    const crossingEdits = [
      { type: "move_vertex" as const, contourIndex: 0, index: 1, point: { x: 230, y: 170 } },
      { type: "move_vertex" as const, contourIndex: 0, index: 2, point: { x: 220, y: 80 } },
    ];
    const crossingPreview = await traceService.commands.edit_trace_outline.execute({
      contours: [{ outer: [{ x: 100, y: 80 }, { x: 220, y: 80 }, { x: 220, y: 160 }, { x: 100, y: 160 }] }],
      photoRef: "driver-photo.png",
      calibrationOverride,
      edits: crossingEdits,
    }, signal);
    expect(crossingPreview.crossesItself).toBe(true);
    await expect(traceService.commands.edit_trace_outline.execute({
      contours: [{ outer: [{ x: 100, y: 80 }, { x: 220, y: 80 }, { x: 220, y: 160 }, { x: 100, y: 160 }] }],
      photoRef: "driver-photo.png",
      calibrationOverride,
      edits: crossingEdits,
      saveSvgName: "bad-crossing.svg",
    }, signal)).rejects.toMatchObject({ code: "validation" });
    expect(await folder.svgImportExists("bad-crossing.svg")).toBe(false);

    // Use schema-only checks: rejected destinations must never reach the filesystem.
    const editSchema = traceService.commands.edit_trace_outline.schema;
    const replacement = { svgRef: "traced-driver.svg", expectedSha256: savedTracedSvg.sha256 };
    expect(editSchema.safeParse({ svgRef: "other.svg", edits: [], replaceSvg: replacement }).success).toBe(false);
    expect(editSchema.safeParse({ contours: [{ outer: [{ x: 0, y: 0 }, { x: 2, y: 0 }, { x: 0, y: 2 }] }],
      edits: [], replaceSvg: replacement }).success).toBe(false);
    const previewWithoutVertices = await traceService.commands.edit_trace_outline.execute({
      svgRef: "traced-driver.svg", edits: [],
    }, signal);
    expect(previewWithoutVertices).not.toHaveProperty("contours");
    expect(Array.isArray(previewWithoutVertices.suspectSegments)).toBe(true);
    expect(Array.isArray(traced.suspectSegments)).toBe(true);
    expect((previewWithoutVertices.warnings as string[]).some(w => /blank background without a photo/i.test(w))).toBe(true);

    // Auto-resolves photoRef by sourcePhotoSha256 when editing an auto-calibrated SVG without passing photoRef.
    const driverPhotoBytes = await readFile(join(root, "driver-photo.png"));
    const driverSha = createHash("sha256").update(driverPhotoBytes).digest("hex");
    const autoCalSvg = [
      `<svg xmlns="http://www.w3.org/2000/svg" width="80mm" height="60mm" viewBox="0 0 320 240">`,
      `<!-- Pocketry trace provenance: sourcePhotoSha256=${driverSha} calibration=calibrated detector=teed -->`,
      `<path d="M100 80 L220 80 L220 160 L100 160 Z" fill="none" stroke="#000"/>`,
      `</svg>`,
    ].join("\n");
    await writeFile(join(root, "auto-cal-tool.svg"), autoCalSvg);
    let autoResolvedPhotoLen = 0;
    const autoResolveService = new AutomationService(
      library,
      {
        write: (extension, bytes, label) => folder.publishArtifact(extension, bytes, label),
        writeOverlay: (extension, bytes, s) => folder.publishOverlay(extension, bytes, s),
        remove: (artifactPath) => folder.removeArtifact(artifactPath),
        model: async () => new Uint8Array(),
      },
      nodeProjectEditLocks(folder),
      folder,
      {
        ...inlineCompute(),
        editTraceOutline: async (input) => {
          autoResolvedPhotoLen = input.photoBytes?.byteLength ?? 0;
          return {
            sourcePhotoSha256: driverSha,
            workingSizePx: { width: 320, height: 240 },
            roi: { x: 100, y: 80, width: 120, height: 80 },
            overlayCropPx: { x: 80, y: 60, width: 160, height: 120 },
            mmPerPx: 0.25,
            outlineSummary: { widthMm: 30, heightMm: 20, partCount: 1, holeCount: 0, vertexCount: 4 },
            crossesItself: false,
            suspectSegments: [],
            svgText: autoCalSvg,
            warnings: [],
            overlayPng: new Uint8Array([137, 80, 78, 71]),
          };
        },
      },
    );
    try {
      const autoRes = await autoResolveService.commands.edit_trace_outline.execute({
        svgRef: "auto-cal-tool.svg",
        edits: [],
      }, signal);
      expect(autoResolvedPhotoLen).toBe(driverPhotoBytes.byteLength);
      expect(autoRes.photoRef).toBe("driver-photo.png");
    } finally {
      autoResolveService.close();
    }

    const zoomedPreview = await traceService.commands.edit_trace_outline.execute({
      svgRef: "traced-driver.svg",
      photoRef: "driver-photo.png",
      calibrationOverride,
      roi: { x: 50, y: 40, width: 220, height: 160 },
      viewCropPx: { x: 80, y: 60, width: 90, height: 70 },
      edits: [],
    }, signal);
    expect(zoomedPreview.overlayCropPx).toEqual({ x: 80, y: 60, width: 90, height: 70 });

    // CAS replaceSvg succeeds with matching expectedSha256 and refuses stale digest without leaving orphan PNGs.
    const replaced = await traceService.commands.edit_trace_outline.execute({
      svgRef: "traced-driver.svg",
      photoRef: "driver-photo.png",
      calibrationOverride,
      roi: { x: 50, y: 40, width: 220, height: 160 },
      edits: [{ type: "simplify", contourIndex: 0, toleranceMm: 0.6 }],
      replaceSvg: { svgRef: "traced-driver.svg", expectedSha256: savedTracedSvg.sha256 },
    }, signal);
    expect(replaced.savedSvg).toMatchObject({ svgRef: "traced-driver.svg", replaced: true });

    const pngsBeforeStaleCas = await listCachedOverlays();
    await expect(traceService.commands.edit_trace_outline.execute({
      svgRef: "traced-driver.svg",
      edits: [{ type: "simplify", contourIndex: 0, toleranceMm: 0.6 }],
      replaceSvg: { svgRef: "traced-driver.svg", expectedSha256: "0".repeat(64) },
    }, signal)).rejects.toMatchObject({ code: "conflict" });
    const pngsAfterStaleCas = await listCachedOverlays();
    expect(pngsAfterStaleCas).toEqual(pngsBeforeStaleCas);
    expect((await readdir(root)).filter(n => n.startsWith("pocketry-export-") && n.endsWith(".png"))).toEqual([]);
    } finally {
      traceService.close();
    }
  }, 45_000);
});
