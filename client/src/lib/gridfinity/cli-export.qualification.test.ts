import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { fileURLToPath } from "node:url";
import { withKernel } from "../manifold/runtime";
import { buildBinWithCutouts, EXPORT_QUALITY } from "./bin";
import { buildSurfaceFitCheckSolid } from "./fit-check";
import { writeBinarySTL } from "../export/stl-writer";
import { extractPrintableMeshData } from "../mesh/mesh-data";
import { DEFAULT_PEG_BOTTOM, pegBottomExtensionMm } from "../../../../shared/gridfinity/peg-bottom";
import { mkdir, mkdtemp, readdir, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { unzipSync, strFromU8 } from "fflate";
import { afterEach, describe, expect, it } from "vitest";
import { PROJECT_SCHEMA_VERSION, projectDocSchema } from "../../../../shared/gridfinity/project";
import { parseCutoutPlacement, resolvePocketDepth, type TracedShape } from "../../../../shared/gridfinity/cutout";
import { parseBinSpec } from "../../../../shared/gridfinity/types";
import { DEFAULT_BIN_MATERIALS } from "../../../../shared/gridfinity/materials";
import { renderProjectLayoutSvg } from "../../../../shared/gridfinity/layout-svg";
import { projectLayoutIssues } from "../../../../shared/gridfinity/project-validation";
import { exportProject } from "../../../../scripts/lib/export-bin";
import { generateOutlineSVG } from "../export/svg";
import { ConnectedLibrary } from "../../../../shared/project-library/library";
import { readFolderProject } from "../../../../shared/project-library/format";
import { NodeLibraryFolder } from "../../../../server/project-library/node-folder";
import { AutomationService, inlineCompute } from "../../../../server/automation/service";
import { nodeProjectEditLocks } from "../../../../server/automation/project-locks";
import { encodePng } from "../../../../server/automation/photo-codec";
import { editTraceOutlineInNode, inspectPhotoInNode, loadNodeOpenCV, tracePhotoInNode } from "../../../../server/automation/node-trace-runtime";
import { createPocketryTemplateDictionary } from "../calibrate/detect";
import { TEMPLATE_PAPER_MM, templateMarkerCentersMm, templateMarkerSizeMm } from "../calibrate/template";

const directories: string[] = [];
const rectangleSvg = '<svg xmlns="http://www.w3.org/2000/svg" width="30mm" height="16mm" viewBox="0 0 30 16"><rect x="2" y="2" width="26" height="12"/></svg>';
const exec = promisify(execFile);

function runExportCli(args: string[]) {
  return exec(process.execPath, ["--import", "tsx", "scripts/export-bin.ts", ...args], {
    cwd: fileURLToPath(new URL("../../../../", import.meta.url)), timeout: 20_000,
  });
}

async function temporaryDirectory() {
  const directory = await mkdtemp(join(tmpdir(), "pocketry-export-"));
  directories.push(directory);
  return directory;
}
afterEach(async () => { await Promise.all(directories.splice(0).map(path => rm(path, { recursive: true, force: true }))); });


describe("current project export compatibility", () => {
  it.each(["flat", "sloped"] as const)("places %s peg bases on the bed and transforms material meshes together", async underside => {
    const directory = await temporaryDirectory();
    const project = projectDocSchema.parse({ schemaVersion: PROJECT_SCHEMA_VERSION,
      spec: parseBinSpec({ gridX: 1, gridY: 1, heightUnits: 2, fill: "none",
        pegBottom: { ...DEFAULT_PEG_BOTTOM, underside, density: 1 } }), shapes: [], cutouts: [], fingerHoles: [],
      materials: { ...DEFAULT_BIN_MATERIALS, colorDividerTops: true } });
    const result = await exportProject(project, directory, `pegs-${underside}`);
    const stl = await readFile(result.paths.stl);
    const minMax = [Infinity, -Infinity];
    for (let i = 0; i < stl.readUInt32LE(80); i++) for (let v = 0; v < 3; v++) {
      const z = stl.readFloatLE(84 + i * 50 + 12 + v * 12 + 8);
      minMax[0] = Math.min(minMax[0], z); minMax[1] = Math.max(minMax[1], z);
    }
    expect(minMax[0]).toBeCloseTo(0, 5);
    expect(minMax[1]).toBeCloseTo(result.dimensions.totalHeightMm, 4);
    const model = strFromU8(unzipSync(await readFile(result.paths.threeMf))["3D/3dmodel.model"]);
    const zs = [...model.matchAll(/<vertex x="[^"]+" y="[^"]+" z="([^"]+)"/g)].map(m => Number(m[1]));
    expect(Math.min(...zs)).toBeCloseTo(0, 5);
    expect(Math.max(...zs)).toBeCloseTo(minMax[1], 4);
    await withKernel(kernel => {
      const built = buildBinWithCutouts(kernel, project.spec, null, EXPORT_QUALITY).solid;
      const transformed = underside === "flat"
        ? kernel.arena.track(kernel.arena.track(built.rotate([180, 0, 0])).translate([0, 0, built.boundingBox().max[2]]))
        : kernel.arena.track(built.translate([0, 0, pegBottomExtensionMm(project.spec)]));
      const expected = Buffer.from(writeBinarySTL(extractPrintableMeshData(kernel, transformed)));
      expect(stl.subarray(80)).toEqual(expected.subarray(80));
    });
  }, 20_000);

  it("runs the legacy CLI with its original defaults through the current builder", async () => {
    const directory = await temporaryDirectory();
    await runExportCli(["--out", directory]);
    // Legacy exports write only the two printable files.
    expect((await readdir(directory)).sort()).toEqual(["bin-2x3x6.3mf", "bin-2x3x6.stl"]);
    const spec = parseBinSpec({ gridX: 2, gridY: 3, heightUnits: 6, fill: "none", lip: "standard" });
    const stl = await readFile(join(directory, "bin-2x3x6.stl"));
    await withKernel(kernel => {
      const built = buildBinWithCutouts(kernel, spec, null, EXPORT_QUALITY);
      const expected = Buffer.from(writeBinarySTL(extractPrintableMeshData(kernel, built.solid)));
      expect(stl.subarray(80)).toEqual(expected.subarray(80));
    });
    const model = strFromU8(unzipSync(await readFile(join(directory, "bin-2x3x6.3mf")))["3D/3dmodel.model"]);
    expect(model.match(/<mesh>/g)).toHaveLength(1);
  }, 25_000);

  it("preserves an existing legacy STL when the 3MF destination cannot be written", async () => {
    const directory = await temporaryDirectory();
    const args = ["1x1x2", "--out", directory];
    await runExportCli(args);

    const stlPath = join(directory, "bin-1x1x2.stl");
    const threeMfPath = join(directory, "bin-1x1x2.3mf");
    const originalStl = await readFile(stlPath);
    await rm(threeMfPath);
    await mkdir(threeMfPath);

    await expect(runExportCli(args)).rejects.toMatchObject({
      code: 1, stderr: expect.stringContaining("bin-1x1x2.3mf"),
    });
    expect((await readFile(stlPath)).equals(originalStl)).toBe(true);
    expect((await readdir(directory)).sort()).toEqual(["bin-1x1x2.3mf", "bin-1x1x2.stl"]);
  }, 25_000);

  it("refuses an explicitly named empty bin that would overwrite an SVG export", async () => {
    const directory = await temporaryDirectory();
    const input = join(directory, "tool.svg");
    await writeFile(input, rectangleSvg);
    await runExportCli(["--svg", input, "--object-depth", "8", "--out", directory]);
    const artifacts = ["tool.stl", "tool.3mf", "tool.pocketry.json"].map(file => join(directory, file));
    const original = await Promise.all(artifacts.map(file => readFile(file)));

    await expect(runExportCli(["--name", "tool", "--out", directory])).rejects.toMatchObject({
      code: 1, stderr: expect.stringContaining("Refusing to overwrite existing file"),
    });
    const after = await Promise.all(artifacts.map(file => readFile(file)));
    expect(after.every((bytes, index) => bytes.equals(original[index]))).toBe(true);
  }, 25_000);

  it("keeps generated legacy stems available when deriving SVG and saved-project names", async () => {
    const directory = await temporaryDirectory();
    const input = join(directory, "bin-1x1x2.svg");
    const svgOut = join(directory, "svg-output");
    const projectOut = join(directory, "project-output");
    await writeFile(input, rectangleSvg);
    await runExportCli(["--svg", input, "--object-depth", "8", "--out", svgOut]);
    expect((await readdir(svgOut)).sort()).toEqual([
      "bin-1x1x2-export.3mf", "bin-1x1x2-export.pocketry.json", "bin-1x1x2-export.stl",
    ]);

    const project = join(directory, "bin-1x1x2.pocketry.json");
    await writeFile(project, await readFile(join(svgOut, "bin-1x1x2-export.pocketry.json")));
    await runExportCli(["--project", project, "--out", projectOut]);
    expect((await readdir(projectOut)).sort()).toEqual(["bin-1x1x2-export.3mf", "bin-1x1x2-export.stl"]);

    for (const out of [svgOut, projectOut]) {
      const artifacts = (await readdir(out)).map(file => join(out, file));
      const original = await Promise.all(artifacts.map(file => readFile(file)));
      await runExportCli(["1x1x2", "--out", out]);
      await runExportCli(["1x1x2", "--out", out]);
      const after = await Promise.all(artifacts.map(file => readFile(file)));
      expect(after.every((bytes, index) => bytes.equals(original[index]))).toBe(true);
      expect(await readdir(out)).toEqual(expect.arrayContaining(["bin-1x1x2.3mf", "bin-1x1x2.stl"]));
    }
  }, 30_000);

  it("reserves legacy stems case-insensitively for unnamed exports", async () => {
    const directory = await temporaryDirectory();
    await expect(runExportCli(["--name", "BIN-1X1X2.5-SOLID-NOLIP", "--out", directory])).rejects.toMatchObject({
      code: 1, stderr: expect.stringContaining("reserved for unnamed empty-bin exports"),
    });
    expect(await readdir(directory)).toEqual([]);
  }, 25_000);

  it("uses input-derived names, prevents silent overwrites, and supports --preview in SVG CLI mode", async () => {
    const directory = await temporaryDirectory();
    const outDir = join(directory, "out");
    const first = join(directory, "alpha.svg");
    const second = join(directory, "beta.svg");
    await writeFile(first, rectangleSvg);
    await writeFile(second, rectangleSvg);

    const preview = await runExportCli(["--svg", first, "--object-depth", "8", "--preview"]);
    const planned = JSON.parse(preview.stdout);
    expect(planned.summary).toMatchObject({ gridX: 1, gridY: 1 });
    expect(planned.project.cutouts).toHaveLength(1);
    expect((await readdir(directory)).sort()).toEqual(["alpha.svg", "beta.svg"]);

    await runExportCli(["--svg", first, "--object-depth", "8", "--out", outDir]);
    await runExportCli(["--svg", second, "--object-depth", "8", "--out", outDir]);
    expect((await readdir(outDir)).sort()).toEqual([
      "alpha.3mf", "alpha.pocketry.json", "alpha.stl",
      "beta.3mf", "beta.pocketry.json", "beta.stl",
    ]);
    await expect(runExportCli(["--svg", first, "--object-depth", "8", "--out", outDir]))
      .rejects.toMatchObject({ stderr: expect.stringContaining("Refusing to overwrite existing file") });
  }, 45_000);

  it.each([
    { style: "full" as const, thicknessMm: 0.6 },
    { style: "outline" as const, thicknessMm: 0.8 },
  ])("serializes %s surface fit-check geometry to a binary STL resting on z = 0", async ({ style, thicknessMm }) => {
    const spec = parseBinSpec({ gridX: 2, gridY: 1, heightUnits: 3, fill: "solid", lip: "standard" });
    const shape: TracedShape = {
      id: "rect",
      name: "Wrench",
      outlineMm: [{ outer: [{ x: -15, y: -6 }, { x: 15, y: -6 }, { x: 15, y: 6 }, { x: -15, y: 6 }], holes: [] }],
      bboxMm: { minX: -15, minY: -6, maxX: 15, maxY: 6 },
      pointCount: 4,
      sourceMmPerPx: 1,
    };
    const cutout = parseCutoutPlacement({
      id: "cut-1",
      shapeId: "rect",
      position: { x: 0, y: 0 },
      depth: { mode: "mm", value: 10 },
      clearanceMm: 0.5,
    });
    await withKernel(kernel => {
      const solid = buildSurfaceFitCheckSolid(
        kernel,
        spec,
        { shapesById: new Map([[shape.id, shape]]), cutouts: [cutout], fingerHoles: [] },
        thicknessMm,
        EXPORT_QUALITY,
        style,
      );
      const stl = Buffer.from(writeBinarySTL(extractPrintableMeshData(kernel, solid), `Pocketry fit check ${style}`));
      const triangles = stl.readUInt32LE(80);
      expect(triangles).toBeGreaterThan(20);
      expect(stl.byteLength).toBe(84 + triangles * 50);
      let minZ = Infinity;
      let maxZ = -Infinity;
      for (let i = 0; i < triangles; i++) for (let v = 0; v < 3; v++) {
        const z = stl.readFloatLE(84 + i * 50 + 12 + v * 12 + 8);
        minZ = Math.min(minZ, z);
        maxZ = Math.max(maxZ, z);
      }
      expect(minZ).toBeCloseTo(0, 5);
      expect(maxZ).toBeCloseTo(thicknessMm, 4);
    });
  }, 20_000);

  it("aligns layout-svg rigid 30° axial-insertion opening with the surface fit-check STL", async () => {
    const spec = parseBinSpec({ gridX: 2, gridY: 2, heightUnits: 6, fill: "solid", lip: "none" });
    const shape: TracedShape = {
      id: "rigid-rect",
      name: "Block",
      outlineMm: [{ outer: [{ x: -10, y: -5 }, { x: 10, y: -5 }, { x: 10, y: 5 }, { x: -10, y: 5 }], holes: [] }],
      bboxMm: { minX: -10, minY: -5, maxX: 10, maxY: 5 },
      pointCount: 4,
      sourceMmPerPx: 1,
    };
    const cutout = parseCutoutPlacement({
      id: "axial-30",
      shapeId: "rigid-rect",
      position: { x: 0, y: 0 },
      elevationMm: 14,
      tilt: { xDeg: 30, yDeg: 0 },
      insertionMode: "axis",
      depth: { mode: "mm", value: 12 },
      clearanceMm: 0,
      cornerRoundMm: 0,
      topFilletMm: 0,
      bottomFilletMm: 0,
    });
    const project = { name: "Axial 30", spec, shapes: [shape], cutouts: [cutout], fingerHoles: [] };
    expect(projectLayoutIssues(project).filter(issue => issue.severity === "error")).toEqual([]);

    const svg = renderProjectLayoutSvg(project);
    const openingD = svg.match(/<path d="([^"]+)" data-pocket-opening="true"/)?.[1] ?? "";
    const svgYs = [...openingD.matchAll(/[ML](-?\d+(?:\.\d+)?)\s+(-?\d+(?:\.\d+)?)/g)].map(m => -Number(m[2]));
    const svgMinY = Math.min(...svgYs);
    const svgMaxY = Math.max(...svgYs);

    await withKernel(kernel => {
      const solid = buildSurfaceFitCheckSolid(
        kernel,
        spec,
        { shapesById: new Map([[shape.id, shape]]), cutouts: [cutout], fingerHoles: [] },
        0.6,
        EXPORT_QUALITY,
        "outline",
      );
      const mesh = extractPrintableMeshData(kernel, solid);
      let meshMinY = Infinity;
      let meshMaxY = -Infinity;
      for (let i = 1; i < mesh.positions.length; i += 3) {
        meshMinY = Math.min(meshMinY, mesh.positions[i]);
        meshMaxY = Math.max(meshMaxY, mesh.positions[i]);
      }
      // Outline fit-check offsets the surface opening outward by 5 mm on every side.
      expect(svgMinY).toBeCloseTo(meshMinY + 5, 1);
      expect(svgMaxY).toBeCloseTo(meshMaxY - 5, 1);
    });
  }, 20_000);

  it("proves a complete two-tool calibrated SVG workflow through staging, single publish, editable reopen, layout SVG, and fit-check STL", async () => {
    const directory = await temporaryDirectory();
    const folder = await NodeLibraryFolder.connect(directory);
    const library = new ConnectedLibrary(folder);
    const service = new AutomationService(
      library,
      {
        write: (extension, bytes) => folder.publishArtifact(extension, bytes),
        model: async (project, format, _signal, fitCheck) => {
          if (format !== "fit-check-stl" || !fitCheck) throw new Error(`Unexpected format: ${format}`);
          return await withKernel(kernel => {
            const solid = buildSurfaceFitCheckSolid(
              kernel,
              project.spec,
              {
                shapesById: new Map(project.shapes.map(shape => [shape.id, shape])),
                cutouts: project.cutouts,
                fingerHoles: project.fingerHoles,
              },
              fitCheck.thicknessMm ?? 0.6,
              EXPORT_QUALITY,
              fitCheck.style ?? "outline",
            );
            return new Uint8Array(writeBinarySTL(extractPrintableMeshData(kernel, solid), `Pocketry fit check ${fitCheck.style}`));
          });
        },
      },
      nodeProjectEditLocks(folder),
      folder,
      {
        ...inlineCompute(),
        inspectPhoto: (input) => inspectPhotoInNode(input),
        tracePhoto: (input, signal) => tracePhotoInNode({ ...input, signal }),
      },
    );

    try {
      // 1. Save two calibrated Trace outlines into the connected library folder.
      const toolOneSvg = generateOutlineSVG(
        [{ outer: [{ x: 20, y: 20 }, { x: 180, y: 20 }, { x: 180, y: 100 }, { x: 20, y: 100 }], holes: [] }],
        { width: 200, height: 120, mmPerPx: 0.25 }, // 40×20 mm
      );
      const toolTwoSvg = generateOutlineSVG(
        [{ outer: [{ x: 20, y: 20 }, { x: 140, y: 20 }, { x: 140, y: 120 }, { x: 20, y: 120 }], holes: [] }],
        { width: 160, height: 140, mmPerPx: 0.25 }, // 30×25 mm
      );
      await writeFile(join(directory, "calipers-a.svg"), toolOneSvg);
      await writeFile(join(directory, "wrench-b.svg"), toolTwoSvg);

      const listed = await service.commands.list_imports.execute({}, new AbortController().signal);
      expect(listed.imports.map(entry => entry.name)).toEqual(["calipers-a.svg", "wrench-b.svg"]);

      // 2. Create solid bin, place both calibrated pockets, stage once, and publish once.
      const created = await service.commands.create_project.execute({
        name: "Calipers & Wrench", requestId: "two-tool-q-create", expectedBase: null,
        gridX: 3, gridY: 2, heightUnits: 5, fill: "solid",
      }, new AbortController().signal);
      if (!("publications" in created.outcome)) throw new Error("Missing create publication");
      const projectId = created.outcome.publications[0].projectIds[0];
      const baseRevision = created.outcome.publications[0].revision;

      const staged = await service.commands.stage_edits.execute({
        projectId,
        revision: baseRevision,
        edits: [
          { type: "set_bin_spec", settings: { heightUnits: 6 } },
          { type: "add_svg_pocket", svgRef: "calipers-a.svg", name: "Calipers", positionMm: { x: -28, y: 0 }, depth: { mode: "mm", value: 10 }, clearanceMm: 0.4 },
          { type: "add_svg_pocket", svgRef: "wrench-b.svg", name: "Wrench", positionMm: { x: 26, y: 0 }, depth: { mode: "mm", value: 12 }, clearanceMm: 0.4 },
          { type: "add_finger_access", name: "Calipers grip", centerMm: { x: -28, y: 12 }, kind: "straight", diameterMm: 18, depthMm: 10 },
        ],
      }, new AbortController().signal);
      expect(staged.validation.ok).toBe(true);
      expect(staged.planId).toMatch(/^plan-[0-9a-f]{64}$/);

      const committed = await service.commands.commit_project.execute({
        requestId: "two-tool-q-commit", projectId, expectedBase: baseRevision, planId: staged.planId!,
      }, new AbortController().signal);
      if (!("publications" in committed.outcome)) throw new Error("Missing commit publication");
      const revision = committed.outcome.publications[0].revision;

      // 3. Reopen the editable bin via backup export and layout read.
      const backupExport = await service.commands.export_revision.execute({
        projectId, revision, format: "backup",
      }, new AbortController().signal);
      const reopened = readFolderProject(JSON.parse(await readFile(backupExport.artifact.path, "utf8")));
      expect(reopened.spec.heightUnits).toBe(6);
      expect(reopened.shapes).toHaveLength(2);
      expect(reopened.cutouts).toHaveLength(2);
      expect(reopened.fingerHoles).toHaveLength(1);
      expect(reopened.shapes[0].bboxMm.maxX - reopened.shapes[0].bboxMm.minX).toBeCloseTo(40, 2);
      expect(reopened.shapes[1].bboxMm.maxX - reopened.shapes[1].bboxMm.minX).toBeCloseTo(30, 2);

      // 4. Export 2D layout-svg preview and real Manifold fit-check STL (default outline, 0.6 mm).
      const layoutSvg = await service.commands.export_revision.execute({
        projectId, revision, format: "layout-svg",
      }, new AbortController().signal);
      const svgText = await readFile(layoutSvg.artifact.path, "utf8");
      expect(svgText).toContain("Calipers");
      expect(svgText).toContain("Wrench");
      expect(svgText).not.toContain('data-truncated="true"');

      const fitCheck = await service.commands.export_revision.execute({
        projectId, revision, format: "fit-check-stl",
      }, new AbortController().signal);
      const stl = await readFile(fitCheck.artifact.path);
      const triangles = stl.readUInt32LE(80);
      expect(triangles).toBeGreaterThan(40);
      expect(stl.byteLength).toBe(84 + triangles * 50);
      let minZ = Infinity;
      let maxZ = -Infinity;
      for (let i = 0; i < triangles; i++) for (let v = 0; v < 3; v++) {
        const z = stl.readFloatLE(84 + i * 50 + 12 + v * 12 + 8);
        minZ = Math.min(minZ, z);
        maxZ = Math.max(maxZ, z);
      }
      expect(minZ).toBeCloseTo(0, 5);
      expect(maxZ).toBeCloseTo(0.6, 4);
    } finally {
      service.close();
    }
  }, 30_000);

  it("preserves the calibrated 20×10 mm SVG profile to 0.25 mm above the pocket floor in exported STL", async () => {
    const directory = await temporaryDirectory();
    const folder = await NodeLibraryFolder.connect(directory);
    const library = new ConnectedLibrary(folder);
    const service = new AutomationService(
      library,
      {
        write: (extension, bytes) => folder.publishArtifact(extension, bytes),
        model: async (project) => withKernel(kernel => {
          const built = buildBinWithCutouts(
            kernel,
            project.spec,
            {
              shapesById: new Map(project.shapes.map(shape => [shape.id, shape])),
              cutouts: project.cutouts,
              fingerHoles: project.fingerHoles,
            },
            EXPORT_QUALITY,
          );
          return new Uint8Array(writeBinarySTL(extractPrintableMeshData(kernel, built.solid), "Pocketry square fit"));
        }),
      },
      nodeProjectEditLocks(folder),
      folder,
      {
        ...inlineCompute(),
        inspectPhoto: (input) => inspectPhotoInNode(input),
        tracePhoto: (input, signal) => tracePhotoInNode({ ...input, signal }),
      },
    );

    try {
      const rect20x10 = '<svg xmlns="http://www.w3.org/2000/svg" width="20mm" height="10mm" viewBox="0 0 20 10"><rect x="0" y="0" width="20" height="10"/></svg>';
      await writeFile(join(directory, "gauge-20x10.svg"), rect20x10);

      const created = await service.commands.create_project.execute({
        name: "Square Fit", requestId: "square-fit-create", expectedBase: null,
        gridX: 2, gridY: 1, heightUnits: 4, fill: "solid",
      }, new AbortController().signal);
      if (!("publications" in created.outcome)) throw new Error("Missing create publication");
      const projectId = created.outcome.publications[0].projectIds[0];
      const baseRevision = created.outcome.publications[0].revision;

      const staged = await service.commands.stage_edits.execute({
        projectId,
        revision: baseRevision,
        edits: [{
          type: "add_svg_pocket",
          svgRef: "gauge-20x10.svg",
          positionMm: { x: 0, y: 0 },
          clearanceMm: 0,
          depth: { mode: "mm", value: 8 },
        }],
      }, new AbortController().signal);
      expect(staged.validation.ok).toBe(true);

      const committed = await service.commands.commit_project.execute({
        requestId: "square-fit-commit", projectId, expectedBase: baseRevision, planId: staged.planId!,
      }, new AbortController().signal);
      if (!("publications" in committed.outcome)) throw new Error("Missing commit publication");
      const revision = committed.outcome.publications[0].revision;
      const saved = await library.read(projectId, revision);
      expect(saved.doc.cutouts[0]).toMatchObject({ cornerRoundMm: 0, topFilletMm: 0, bottomFilletMm: 0 });

      const stlExport = await service.commands.export_revision.execute({
        projectId, revision, format: "stl",
      }, new AbortController().signal);
      const stl = await readFile(stlExport.artifact.path);
      const triangles = stl.readUInt32LE(80);
      const floorZ = resolvePocketDepth(saved.doc.spec, saved.doc.cutouts[0].depth).floorZ!;
      const sliceZ = floorZ + 0.25;

      // Collect pocket-wall intersections at 0.25 mm above the pocket floor (excluding outer bin walls at |x|>38, |y|>17).
      let minX = Infinity;
      let maxX = -Infinity;
      let minY = Infinity;
      let maxY = -Infinity;
      const verts: Array<{ x: number; y: number; z: number }> = [
        { x: 0, y: 0, z: 0 }, { x: 0, y: 0, z: 0 }, { x: 0, y: 0, z: 0 },
      ];
      for (let i = 0; i < triangles; i++) {
        const base = 84 + i * 50 + 12;
        for (let v = 0; v < 3; v++) {
          verts[v].x = stl.readFloatLE(base + v * 12);
          verts[v].y = stl.readFloatLE(base + v * 12 + 4);
          verts[v].z = stl.readFloatLE(base + v * 12 + 8);
        }
        for (let e = 0; e < 3; e++) {
          const a = verts[e];
          const b = verts[(e + 1) % 3];
          const da = a.z - sliceZ;
          const db = b.z - sliceZ;
          if ((da <= 0 && db >= 0) || (da >= 0 && db <= 0)) {
            if (Math.abs(b.z - a.z) < 1e-6) continue;
            const t = (sliceZ - a.z) / (b.z - a.z);
            const x = a.x + t * (b.x - a.x);
            const y = a.y + t * (b.y - a.y);
            if (Math.abs(x) < 15 && Math.abs(y) < 10) {
              minX = Math.min(minX, x);
              maxX = Math.max(maxX, x);
              minY = Math.min(minY, y);
              maxY = Math.max(maxY, y);
            }
          }
        }
      }
      expect(maxX - minX).toBeCloseTo(20, 1);
      expect(maxY - minY).toBeCloseTo(10, 1);
    } finally {
      service.close();
    }
  }, 30_000);

  it("proves an end-to-end Phase 6A-6C multi-pocket bin (magnets, basic pockets, auto-arrange, label tab + symbol label) through 2D layout-svg and full 3D STL export", async () => {
    const directory = await temporaryDirectory();
    const folder = await NodeLibraryFolder.connect(directory);
    const library = new ConnectedLibrary(folder);
    const service = new AutomationService(
      library,
      {
        write: (extension, bytes) => folder.publishArtifact(extension, bytes),
        model: async (project, format) => {
          if (format !== "stl") throw new Error(`Unexpected format: ${format}`);
          return await withKernel(kernel => {
            const built = buildBinWithCutouts(
              kernel,
              project.spec,
              {
                shapesById: new Map(project.shapes.map(shape => [shape.id, shape])),
                cutouts: project.cutouts,
                fingerHoles: project.fingerHoles,
              },
              EXPORT_QUALITY,
            );
            expect(built.validationIssues.filter(issue => issue.severity === "error")).toEqual([]);
            expect(built.textParts).toHaveLength(2);
            expect(built.cutoutReports).toHaveLength(3);
            expect(built.cutoutReports.every(report => !report.emptied)).toBe(true);
            return new Uint8Array(writeBinarySTL(extractPrintableMeshData(kernel, built.solid), "Phase 6 bin"));
          });
        },
      },
      nodeProjectEditLocks(folder),
      folder,
      {
        ...inlineCompute(),
        inspectPhoto: (input) => inspectPhotoInNode(input),
        tracePhoto: (input, signal) => tracePhotoInNode({ ...input, signal }),
      },
    );
    try {
      const signal = new AbortController().signal;
      const created = await service.commands.create_project.execute({
        name: "Phase 6 Hardware Tray",
        requestId: "p6-qual-create",
        expectedBase: null,
        gridX: 1,
        gridY: 1,
        heightUnits: 4,
        magnetHoles: true,
        magnetCrushRibs: true,
      }, signal);
      if (created.outcome.status !== "published") throw new Error("Expected published bin");
      const projectId = created.outcome.publications[0].projectIds[0];
      const baseRevision = created.outcome.publications[0].revision;

      const staged = await service.commands.stage_edits.execute({
        projectId,
        revision: baseRevision,
        edits: [
          { type: "add_basic_pocket", shape: "rectangle", name: "Driver", widthMm: 52, lengthMm: 16, depth: { mode: "mm", value: 12 } },
          { type: "add_basic_pocket", shape: "rounded-rectangle", name: "Bit Box", widthMm: 36, lengthMm: 20, cornerRadiusMm: 3, depth: { mode: "mm", value: 12 } },
          { type: "add_basic_pocket", shape: "circle", name: "Socket", diameterMm: 22, depth: { mode: "mm", value: 12 } },
          { type: "arrange_layout" },
          // Give the bin a second row so the north label tab sits clear of the centered pockets.
          { type: "set_bin_spec", settings: { gridY: 2 } },
          { type: "set_label_tab", settings: { enabled: true, wall: "north", width: "center", widthMm: 36, recessMm: 0.5, frontRim: true } },
          { type: "add_label", text: "M4", symbol: "socket-bolt", surface: "label-tab", sizeMm: 4.5, rotationDeg: 180 },
          { type: "add_label", text: "BITS", surface: "bin", sizeMm: 5 },
        ],
      }, signal);
      expect(staged.validation.ok).toBe(true);
      expect(staged.planId).toMatch(/^plan-[0-9a-f]{64}$/);

      const committed = await service.commands.commit_project.execute({
        requestId: "p6-qual-commit",
        projectId,
        expectedBase: baseRevision,
        planId: staged.planId!,
      }, signal);
      if (committed.outcome.status !== "published") throw new Error("Expected committed Phase 6 bin");
      const revision = committed.outcome.publications[0].revision;
      const saved = await library.read(projectId, revision);
      expect(saved.doc.spec.surfaceTexts[0]).toMatchObject({ text: "M4", rotationDeg: 180 });

      const svgExport = await service.commands.export_revision.execute({
        projectId, revision, format: "layout-svg",
      }, signal);
      const svgText = await readFile(svgExport.artifact.path, "utf8");
      expect(svgText).toContain("<svg");
      expect(svgText).toContain("Driver");
      expect(svgText).toContain("Bit Box");
      expect(svgText).toContain("Socket");

      const stlExport = await service.commands.export_revision.execute({
        projectId, revision, format: "stl",
      }, signal);
      const stl = await readFile(stlExport.artifact.path);
      const triangles = stl.readUInt32LE(80);
      expect(triangles).toBeGreaterThan(500);
      expect(stl.byteLength).toBe(84 + triangles * 50);
    } finally {
      service.close();
    }
  }, 45_000);

  it("qualifies the full Phase 8 end-to-end loop (photo -> inspect_photo -> trace_photo -> stage_svg_bin -> import_project -> fit-check-stl)", async () => {
    const dir = await temporaryDirectory();
    const cv = await loadNodeOpenCV();
    const paper = TEMPLATE_PAPER_MM.letter;
    const pxPerMm = 4;
    const padPx = 40;
    const width = Math.round(paper.width * pxPerMm) + padPx * 2;
    const height = Math.round(paper.height * pxPerMm) + padPx * 2;
    const data = new Uint8ClampedArray(width * height * 4);
    for (let y = 0; y < height; y++) {
      for (let x = 0; x < width; x++) {
        const i = (y * width + x) * 4;
        const onPaper = x >= padPx && x < width - padPx && y >= padPx && y < height - padPx;
        const v = onPaper ? 248 : 50;
        data[i] = v; data[i + 1] = v; data[i + 2] = v; data[i + 3] = 255;
      }
    }
    const dict = createPocketryTemplateDictionary(cv);
    const markerMat = new cv.Mat();
    try {
      const markerPx = Math.round(templateMarkerSizeMm("letter") * pxPerMm);
      for (const center of templateMarkerCentersMm("letter")) {
        dict.generateImageMarker(center.id, markerPx, markerMat, 1);
        const startX = Math.round(padPx + center.x * pxPerMm - markerPx / 2);
        const startY = Math.round(padPx + center.y * pxPerMm - markerPx / 2);
        for (let r = 0; r < markerPx; r++) {
          for (let c = 0; c < markerPx; c++) {
            const i = ((startY + r) * width + (startX + c)) * 4;
            const v = markerMat.data[r * markerPx + c];
            data[i] = v; data[i + 1] = v; data[i + 2] = v; data[i + 3] = 255;
          }
        }
      }
    } finally {
      dict.delete();
      markerMat.delete();
    }
    const cx = Math.round(padPx + (paper.width / 2) * pxPerMm);
    const cy = Math.round(padPx + (paper.height / 2) * pxPerMm);
    for (let y = cy - 48; y < cy + 48; y++) {
      for (let x = cx - 120; x < cx + 120; x++) {
        const i = (y * width + x) * 4;
        data[i] = 35; data[i + 1] = 40; data[i + 2] = 48; data[i + 3] = 255;
      }
    }
    await writeFile(join(dir, "sheet-tool.png"), await encodePng({ width, height, data }));

    const folder = await NodeLibraryFolder.connect(dir);
    const library = new ConnectedLibrary(folder);
    const service = new AutomationService(
      library,
      {
        write: (extension, bytes, label) => folder.publishArtifact(extension, bytes, label),
        model: async (project, format, _signal, fitCheck) => {
          if (format !== "fit-check-stl") throw new Error(`Unexpected format: ${format}`);
          return await withKernel(kernel => {
            const solid = buildSurfaceFitCheckSolid(
              kernel,
              project.spec,
              {
                shapesById: new Map(project.shapes.map(s => [s.id, s])),
                cutouts: project.cutouts,
                fingerHoles: project.fingerHoles,
              },
              fitCheck?.thicknessMm ?? 0.6,
              EXPORT_QUALITY,
              fitCheck?.style ?? "outline",
            );
            return new Uint8Array(writeBinarySTL(extractPrintableMeshData(kernel, solid), "Phase 8 fit check"));
          });
        },
      },
      nodeProjectEditLocks(folder),
      folder,
      {
        ...inlineCompute(),
        inspectPhoto: (input) => inspectPhotoInNode(input),
        editTraceOutline: editTraceOutlineInNode,
        tracePhoto: (input, signal) => tracePhotoInNode({ ...input, signal }),
      },
    );
    try {
      const signal = new AbortController().signal;
      const inspected = await service.commands.inspect_photo.execute({
        photoRef: "sheet-tool.png",
        includeOverlayImage: true,
      }, signal);
      expect(inspected.calibrationStatus).toBe("calibrated");
      expect(inspected.defaultSafeRoi).toBeDefined();

      const traced = await service.commands.trace_photo.execute({
        photoRef: "sheet-tool.png",
        boundary: "auto",
        saveSvgName: "sheet-tool.svg",
      }, signal);
      expect(traced.savedSvg).toMatchObject({ svgRef: "sheet-tool.svg" });

      const reopen = { svgRef: "sheet-tool.svg", edits: [] };
      const matched = await service.commands.edit_trace_outline.execute(reopen, signal);
      expect(matched.photoRef).toBe("sheet-tool.png");

      // Editing physical dimensions in an external SVG editor keeps the viewBox and photo hash.
      const original = await readFile(join(dir, "sheet-tool.svg"), "utf8");
      const resized = original.replace(/(width|height)="([0-9.]+)mm"/g,
        (_, axis, value) => `${axis}="${Number(value) * 0.9}mm"`);
      await writeFile(join(dir, "resized.svg"), resized);
      const scaled = { ...reopen, svgRef: "resized.svg" };
      const fallback = await service.commands.edit_trace_outline.execute(scaled, signal);
      expect(fallback).not.toHaveProperty("photoRef");
      expect(fallback.sourcePhotoSha256).toBe(matched.sourcePhotoSha256);
      expect(fallback.mmPerPx).toBeCloseTo(Number(matched.mmPerPx) * 0.9, 5);
      expect(fallback.warnings).toContainEqual(expect.stringMatching(/blank background.*scale.*does not match/i));
      await expect(service.commands.edit_trace_outline.execute({
        ...scaled, photoRef: "sheet-tool.png",
      }, signal)).rejects.toMatchObject({ code: "validation", message: expect.stringMatching(/scale.*does not match/i) });
      await expect(service.commands.edit_trace_outline.execute({
        ...scaled, mmPerPx: Number(matched.mmPerPx),
      }, signal)).rejects.toMatchObject({ code: "validation", message: expect.stringMatching(/explicit mmPerPx/i) });

      // An SVG editor may also strip physical dimensions. The caller can supply its own scale.
      const unitless = original.replace(/(width|height)="[0-9.]+mm"/g, "");
      await writeFile(join(dir, "unitless.svg"), unitless);
      const measured = { ...reopen, svgRef: "unitless.svg", mmPerPx: Number(matched.mmPerPx) * 0.8 };
      const manual = await service.commands.edit_trace_outline.execute(measured, signal);
      expect(manual).not.toHaveProperty("photoRef");
      expect(manual.mmPerPx).toBeCloseTo(measured.mmPerPx, 5);
      expect(manual.warnings).toContainEqual(expect.stringMatching(/blank background.*explicit mmPerPx/i));
      await expect(service.commands.edit_trace_outline.execute({
        ...measured, photoRef: "sheet-tool.png",
      }, signal)).rejects.toMatchObject({ code: "validation", message: expect.stringMatching(/explicit mmPerPx/i) });

      const staged = await service.commands.stage_svg_bin.execute({
        svgRef: "sheet-tool.svg",
        options: { objectDepthMm: 10, clearanceMm: 0.3 },
      }, signal);
      const imported = await service.commands.import_project.execute({
        requestId: "p8-qual-import",
        expectedBase: null,
        name: "Photo Traced Tool in the long precision screwdriver drawer",
        planId: staged.planId,
      }, signal);
      if (imported.outcome.status !== "published") throw new Error("Expected published photo-traced project");
      const projectId = imported.outcome.publications[0].projectIds[0];
      const revision = imported.outcome.publications[0].revision;

      const fitCheck = await service.commands.export_revision.execute({
        projectId,
        revision,
        format: "fit-check-stl",
        thicknessMm: 0.6,
        fitCheckStyle: "outline",
      }, signal);
      expect(fitCheck.artifact.path).toMatch(/-fit-check-[0-9a-f-]+\.stl$/);
      const stl = await readFile(fitCheck.artifact.path);
      const triangles = stl.readUInt32LE(80);
      expect(triangles).toBeGreaterThan(100);
      expect(stl.byteLength).toBe(84 + triangles * 50);
    } finally {
      service.close();
    }
  }, 60_000);
});
