import { expect, it } from "vitest";
import { strFromU8, unzipSync } from "fflate";
import { parseBinSpec } from "@shared/gridfinity/types";
import { parseProjectDoc, PROJECT_SCHEMA_VERSION, serializeProjectDoc } from "@shared/gridfinity/project";
import { surfaceTextSchema } from "@shared/gridfinity/surface-text";
import { labelTabSurfaces } from "@shared/gridfinity/label-tab-surfaces";
import { wallSlantOffsetMm } from "@shared/gridfinity/wall-slant";
import { ringBounds } from "@shared/geometry/rings";
import { withKernel } from "@/lib/manifold/runtime";
import { buildBinWithCutouts, EXPORT_QUALITY } from "./bin";
import { SNAP_LABEL_DEPTH_MM, SNAP_LABEL_HEIGHT_MM } from "./snap-label";
import { buildWallSection } from "./wall";
import { getHandler, context, nonManifoldEdgeCount, previewMeshVolume } from "./bin-worker-handlers.test-support";
import { prepareModelExport, writeSnapLabelModel } from "@/lib/project/model-export";

const spec = parseBinSpec({ gridX: 4, gridY: 4, gridPitch: "half", heightUnits: 3,
  fill: "none", lip: "none", bottomFilletRadiusMm: 8,
  compartments: { rows: 2, columns: 3, dividerThicknessMm: 1.2 },
  wallSlant: { axis: "y", angleDeg: 30 },
  labelTab: { wall: "south", autoWall: true, scope: "compartments", width: "full",
    recessMm: 0.5, frontRim: true,
    snap: { widthMm: 22, clearanceMm: 0.25, clearanceByTab: {
      r0c0: 0.3, r0c1: 0.25, r0c2: 0.2,
      r1c0: 0.3, r1c1: 0.25, r1c2: 0.2,
    }, labels: ["M1.4x4", "M1.7x4"] } },
});

it("persists snap settings through project migration and export", () => {
  const input = { schemaVersion: 61, shapes: [], spec, cutouts: [], fingerHoles: [] };
  const migrated = parseProjectDoc(input)!;
  expect(migrated.schemaVersion).toBe(PROJECT_SCHEMA_VERSION);
  expect(migrated.spec.labelTab?.snap).toEqual(spec.labelTab?.snap);
  expect(parseProjectDoc(serializeProjectDoc(migrated))?.spec.labelTab?.snap).toEqual(spec.labelTab?.snap);
  const previous = parseProjectDoc({ ...input, schemaVersion: 62 })!;
  expect(previous.spec.labelTab?.snap?.face).toBeUndefined();
  const published = parseProjectDoc({ ...input, schemaVersion: 63 })!;
  expect(published.spec.labelTab?.snap?.textStyle).toBeUndefined();
  published.spec.labelTab!.snap!.textStyle = "inset";
  expect(parseProjectDoc(serializeProjectDoc(published))?.spec.labelTab?.snap?.textStyle).toBe("inset");
});

it.each([0, 0.2, 0.4, 0.8])("exports a flush inlay face down at %s mm expanded thickness", async thicknessMm => {
  const previous = spec.labelTab!;
  const face = thicknessMm ? { mode: "auto", marginMm: 0.6, widthMm: 24, heightMm: 13, thicknessMm, textSizeMm: 3.2 } : undefined;
  const build = (label: string, textStyle: "inset" | "raised") => getHandler()({
    spec: parseBinSpec({ ...spec, heightUnits: 4.5, labelTab: { ...previous,
      snap: { ...previous.snap!, labels: [label], face, textStyle },
    } }),
    quality: EXPORT_QUALITY,
    exportTopology: true,
  }, context());
  const { value: blank } = await build("", "inset");
  const { value: inset } = await build("M2", "inset");
  const { value: raised } = await build("M2", "raised");
  expect(inset.validationIssues).toEqual([]);
  expect(blank.validationIssues).toEqual([]);
  expect(raised.validationIssues).toEqual([]);
  const blankMesh = blank.snapLabelMeshes![0].mesh;
  const [insetPart] = inset.snapLabelMeshes!;
  const insetMesh = insetPart.mesh;
  const insetText = insetPart.textMesh!;
  const [raisedPart] = raised.snapLabelMeshes!;
  const raisedText = raisedPart.textMesh!;
  const heights = (mesh: typeof insetMesh) => mesh.positions.filter((_, index) => index % 3 === 2);
  const top = SNAP_LABEL_DEPTH_MM + thicknessMm;
  const depth = thicknessMm ? Math.min(0.3, thicknessMm / 2) : 0.3;
  expect(Math.max(...heights(blankMesh))).toBeCloseTo(top, 5);
  expect(Math.min(...heights(insetMesh))).toBeCloseTo(0, 5);
  expect(Math.max(...heights(insetMesh))).toBeCloseTo(top, 5);
  expect(Math.min(...heights(insetText))).toBeCloseTo(0, 5);
  expect(Math.max(...heights(insetText))).toBeCloseTo(depth, 5);
  expect(Math.min(...heights(raisedText))).toBeCloseTo(top, 5);
  expect(Math.max(...heights(raisedText))).toBeCloseTo(top + 0.4, 5);
  expect(raisedPart.mesh.positions).toEqual(blankMesh.positions);
  expect(previewMeshVolume(insetMesh) + previewMeshVolume(insetText)).toBeCloseTo(previewMeshVolume(blankMesh), 3);
  expect(nonManifoldEdgeCount(insetMesh)).toBe(0);
  expect(nonManifoldEdgeCount(insetText)).toBe(0);
  expect(inset.mesh.positions).toEqual(blank.mesh.positions);

  const xml = strFromU8(unzipSync(writeSnapLabelModel([insetPart, blank.snapLabelMeshes![0]], "#F25A25"))["3D/3dmodel.model"]);
  expect(xml).toContain('<m:color color="#F25A25FF"/>');
  expect(xml).toContain('pid="1" p1="1"');
  expect(xml.match(/<item objectid=/g)).toHaveLength(2);
  const labelObject = xml.match(/<object\b[^>]*>.*?<\/object>/s)![0];
  const z = [...labelObject.matchAll(/<vertex[^>]*\bz="([^"]+)"/g)].map(match => Number(match[1]));
  const textTriangles = [...labelObject.matchAll(/<triangle v1="(\d+)" v2="(\d+)" v3="(\d+)" pid="1" p1="1"/g)];
  expect(textTriangles.some(([, a, b, c]) =>
    [a, b, c].every(vertex => Math.abs(z[Number(vertex)]) < 1e-5))).toBe(true);
});

it("rotates snap-in lettering relative to its socket and previews both color volumes", async () => {
  const labelTab = spec.labelTab!;
  const build = async (angle: number | null, exportTopology: boolean) => (await getHandler()({
    spec: parseBinSpec({ ...spec, heightUnits: 4.5, labelTab: { ...labelTab, snap: {
      ...labelTab.snap!, labels: ["M2"], textStyle: "inset", textRotationsDeg: [angle],
    } } }),
    quality: EXPORT_QUALITY, exportTopology, previewInstalledSnapLabels: !exportTopology,
  }, context())).value;
  const [straight, rotated, installed, automatic, facingOpening] = await Promise.all([
    build(0, true), build(90, true), build(90, false), build(null, true), build(180, true),
  ]);
  const width = (mesh: NonNullable<NonNullable<typeof rotated.snapLabelMeshes>[number]["textMesh"]>, axis: number) => {
    const coordinates = mesh.positions.filter((_, index) => index % 3 === axis);
    return Math.max(...coordinates) - Math.min(...coordinates);
  };
  const a = straight.snapLabelMeshes![0].textMesh!, b = rotated.snapLabelMeshes![0].textMesh!;
  expect(automatic.snapLabelMeshes![0].textMesh!.positions).toEqual(facingOpening.snapLabelMeshes![0].textMesh!.positions);
  expect(automatic.snapLabelMeshes![0].textMesh!.positions).not.toEqual(a.positions);
  expect(width(b, 0)).toBeCloseTo(width(a, 1), 5);
  expect(width(b, 1)).toBeCloseTo(width(a, 0), 5);
  expect(installed.installedSnapLabelMesh).toBeDefined();
  expect(previewMeshVolume(installed.installedSnapLabelTextMesh!)).toBeCloseTo(previewMeshVolume(b), 3);
});

it("exports a moved symbol-only label and recovers its original shelf after a layout reduction", async () => {
  const tab = spec.labelTab!;
  const snap = { ...tab.snap!, labels: [""], tabKeys: ["r1c2"], textStyle: "inset" as const,
    lettering: [{ symbol: "hex-nut" as const, offset: { x: 3, y: 1 } }] };
  const original = parseBinSpec({ ...spec, labelTab: { ...tab, snap } });
  const exported = (bin: typeof original) => getHandler()({ spec: bin, quality: EXPORT_QUALITY, exportTopology: true }, context());
  const { value: restored } = await exported(original);
  const part = restored.snapLabelMeshes![0];
  expect(part.text).toBe("Hex nut");
  expect(part.tabKey).toBe("r1c2");
  expect(nonManifoldEdgeCount(part.textMesh!)).toBe(0);
  const midpoint = (axis: number) => {
    const values = part.textMesh!.positions.filter((_, index) => index % 3 === axis);
    return (Math.max(...values) + Math.min(...values)) / 2;
  };
  expect(midpoint(0)).toBeCloseTo(3, 4);
  expect(midpoint(1)).toBeCloseTo(-1, 4);
  const { value: missing } = await exported(parseBinSpec({ ...original, compartments: { ...original.compartments, columns: 2 } }));
  expect(missing.snapLabelMeshes).toBeUndefined();
  expect(missing.validationIssues).toContainEqual(expect.objectContaining({
    code: "snap-label-text", snapLabel: { index: 0, control: "socket" },
  }));
});

it("exports fixed lettering from a previously saved bin with snap-in sockets enabled", async () => {
  const bin = parseBinSpec({
    gridX: 3, gridY: 2, heightUnits: 4.5, fill: "none", lip: "none",
    labelTab: { wall: "north", width: "full", scope: "outer",
      snap: { widthMm: 22, clearanceMm: 0.25, labels: [""] } },
  });
  const bounds = ringBounds(labelTabSurfaces(bin)[0].ring)!;
  // The v63 project has a blank snap-in centered on the shelf and fixed text beside it.
  const fixed = surfaceTextSchema.parse({
    id: "fixed-id", name: "Fixed\u0001 ID & <outer>", text: "ID", font: "helvetiker-bold", sizeMm: 4, heightMm: 0.5,
    surface: "label-tab", position: { x: bounds.minX + 12, y: (bounds.minY + bounds.maxY) / 2 },
  });
  const saved = parseProjectDoc({
    schemaVersion: 63, spec: { ...bin, surfaceTexts: [fixed] }, shapes: [], cutouts: [], fingerHoles: [],
  })!;
  const model = prepareModelExport(saved, "3mf");
  const build = getHandler();
  const { value } = await build(model.buildRequest, context());
  expect(value.validationIssues).toEqual([]);
  expect(value.textMeshes?.map(part => part.label)).toEqual([fixed]);
  expect(value.snapLabelMeshes).toHaveLength(1);
  const files = unzipSync(model.serialize(value));
  const xml = strFromU8(files["3D/3dmodel.model"]);
  const config = strFromU8(files["Metadata/model_settings.config"]);
  const safeName = "Fixed ID &amp; &lt;outer&gt;";
  expect([...xml.matchAll(/<object[^>]* name="([^"]*)"/g)].map(([, name]) => name)).toContain(safeName);
  expect([...config.matchAll(/key="name" value="([^"]*)"/g)].map(([, name]) => name)).toContain(safeName);
  expect(xml.includes("\u0001") || config.includes("\u0001")).toBe(false);

  // An automatic expanded face covers the fixed lettering. The lettered bin
  // stays printable, and the conflicting separate label reports a fit error.
  const tab = saved.spec.labelTab!;
  const expanded = parseBinSpec({ ...saved.spec, labelTab: { ...tab, snap: {
    ...tab.snap!, face: { mode: "auto", marginMm: 0.6, widthMm: 24, heightMm: 13, thicknessMm: 0.4, textSizeMm: 3.2 },
  } } });
  const { value: withOverhang } = await build({ ...model.buildRequest, spec: expanded }, context());
  expect(withOverhang.textMeshes?.map(part => part.label)).toEqual([fixed]);
  expect(withOverhang.snapLabelMeshes).toBeUndefined();
  expect(withOverhang.validationIssues).toEqual([
    expect.objectContaining({ code: "snap-label-text", snapLabel: { index: 0, control: "face" } }),
  ]);
});

it("lays one label per socket into the sectioned preview while keeping both exports separate", async () => {
  const labelTab = spec.labelTab!;
  const bin = parseBinSpec({ ...spec, heightUnits: 4.5, labelTab: { ...labelTab,
    snap: { ...labelTab.snap!, labels: ["", "M2", ""], tabKeys: ["r0c0", "r0c0", "r1c2"] },
  } });
  const request = { spec: bin, quality: EXPORT_QUALITY };
  const { value: plain } = await getHandler()(request, context());
  const { value: preview, transfer } = await getHandler()({ ...request, previewInstalledSnapLabels: true }, context());
  const { value: sectioned } = await getHandler()({
    ...request, previewInstalledSnapLabels: true, section: { axis: "x", offsetMm: 0 },
  }, context());
  const { value: exported } = await getHandler()({ ...request, previewInstalledSnapLabels: true, exportTopology: true }, context());
  expect(plain.installedSnapLabelMesh).toBeUndefined();
  expect(preview.mesh.positions).toEqual(plain.mesh.positions);
  expect(preview.stats.volumeMm3).toBe(plain.stats.volumeMm3);
  expect(preview.snapLabelMeshes).toBeUndefined();
  expect(exported.installedSnapLabelMesh).toBeUndefined();
  expect(exported.snapLabelMeshes?.map(part => part.tabKey)).toEqual(["r0c0", "r0c0", "r1c2"]);
  const [first, , last] = exported.snapLabelMeshes!;
  const installed = preview.installedSnapLabelMesh!;
  expect(transfer).toContain(installed.positions.buffer);
  expect(previewMeshVolume(installed)).toBeCloseTo(previewMeshVolume(first.mesh) + previewMeshVolume(last.mesh), 2);
  expect(previewMeshVolume(sectioned.installedSnapLabelMesh!)).toBeCloseTo(previewMeshVolume(first.mesh), 2);
  expect(installed.positions.filter((_, index) => index % 3 === 2).every(z => z > 20)).toBe(true);
});

it("ignores disabled socket settings in preview and export even when the saved fit is invalid", async () => {
  const labelTab = spec.labelTab!;
  const disabled = parseBinSpec({ ...spec, labelTab: { ...labelTab,
    snap: { ...labelTab.snap!, enabled: false, widthMm: 100, tabKeys: ["outer"] },
  } });
  const plain = { ...spec, labelTab: { ...labelTab, snap: null } };
  for (const exportTopology of [false, true]) {
    const build = async (bin: typeof spec) =>
      (await getHandler()({ spec: bin, quality: EXPORT_QUALITY, exportTopology }, context())).value;
    const [before, after] = [await build(plain), await build(disabled)];
    expect(after.validationIssues).toEqual([]);
    expect(after.snapLabelMeshes).toBeUndefined();
    expect(after.mesh.positions).toEqual(before.mesh.positions);
    expect(after.mesh.indices).toEqual(before.mesh.indices);
  }
});

it("uses flush geometry while the expanded settings are inactive and restores the same mesh on re-enable", async () => {
  const labelTab = spec.labelTab!;
  const face = { mode: "auto" as const, marginMm: 0.7, widthMm: 24, heightMm: 13, thicknessMm: 0.6, textSizeMm: 3.2 };
  const snap = { ...labelTab.snap!, labels: [""], tabKeys: ["r0c0"] };
  const build = async (options: typeof snap) =>
    (await getHandler()({ spec: parseBinSpec({ ...spec, labelTab: { ...labelTab, snap: options } }),
      quality: EXPORT_QUALITY, exportTopology: true }, context())).value;
  const flush = await build(snap);
  const expanded = await build({ ...snap, face });
  const paused = await build({ ...snap, face: { ...face, enabled: false } });
  const resumed = await build({ ...snap, enabled: true, face: { ...face, enabled: true } });
  for (const result of [flush, expanded, paused, resumed]) {
    expect(result.validationIssues).toEqual([]);
    expect(result.snapLabelMeshes).toHaveLength(1);
  }
  expect(paused.snapLabelMeshes).toEqual(flush.snapLabelMeshes);
  expect(resumed.snapLabelMeshes).toEqual(expanded.snapLabelMeshes);
  expect(expanded.snapLabelMeshes).not.toEqual(flush.snapLabelMeshes);
  expect(paused.mesh.indices).toEqual(expanded.mesh.indices);
  expect(paused.mesh.positions).toEqual(expanded.mesh.positions);
});

it("cuts six fit-test sockets and builds two separate printable labels", async () => {
  await withKernel(kernel => {
    const plain = buildBinWithCutouts(kernel, { ...spec, labelTab: { ...spec.labelTab!, snap: null } }, null, EXPORT_QUALITY);
    const built = buildBinWithCutouts(kernel, spec, null, EXPORT_QUALITY);
    expect(built.validationIssues).toEqual([]);
    expect(built.bodySolid.status()).toBe("NoError");
    expect(built.bodySolid.volume()).toBeLessThan(plain.bodySolid.volume() - 300);
    expect(built.snapLabelParts.map(part => part.text)).toEqual(["M1.4x4", "M1.7x4"]);
    expect(labelTabSurfaces(spec)).toHaveLength(6);
    for (const part of built.snapLabelParts) {
      expect(part.solid.status()).toBe("NoError");
      expect(part.solid.decompose().map(solid => kernel.arena.track(solid))
        .filter(solid => solid.volume() > 1e-5)).toHaveLength(1);
      const face = kernel.arena.track(part.solid.slice(SNAP_LABEL_DEPTH_MM - 0.001)).bounds();
      expect(face.max[0] - face.min[0]).toBeCloseTo(spec.labelTab!.snap!.widthMm, 5);
      expect(face.max[1] - face.min[1]).toBeCloseTo(SNAP_LABEL_HEIGHT_MM, 5);
      expect(part.solid.boundingBox().max[2]).toBeCloseTo(SNAP_LABEL_DEPTH_MM, 5);
      expect(part.textSolid!.boundingBox().max[2]).toBeCloseTo(SNAP_LABEL_DEPTH_MM + 0.4, 5);
    }
    for (const surface of labelTabSurfaces(spec)) {
      const bounds = ringBounds(surface.ring)!;
      const x = (bounds.minX + bounds.maxX) / 2, y = (bounds.minY + bounds.maxY) / 2;
      const z = surface.z - SNAP_LABEL_DEPTH_MM;
      const seated = kernel.arena.track(kernel.arena.track(built.snapLabelParts[0].solid
        .rotate([0, 0, surface.rotationDeg])).translate([x, y, z]));
      expect(kernel.arena.track(seated.intersect(built.bodySolid)).volume()).toBeLessThan(1e-4);
      const lifted = kernel.arena.track(seated.translate([0, 0, 0.3]));
      expect(kernel.arena.track(lifted.intersect(built.bodySolid)).volume()).toBeGreaterThan(0.05);
    }
  });
});

it("blocks export when edited shelves are too narrow for a saved socket", async () => {
  await withKernel(kernel => {
    const narrow = parseBinSpec({ ...spec, labelTab: { ...spec.labelTab!, snap: { ...spec.labelTab!.snap!, widthMm: 30 } } });
    const built = buildBinWithCutouts(kernel, narrow, null, EXPORT_QUALITY);
    expect(built.validationIssues.some(issue => issue.code === "snap-label-socket" && issue.severity === "error")).toBe(true);
  });
});

it("fills each assigned tab above the unchanged latch on a flush shelf", async () => {
  await withKernel(kernel => {
    const expanded = parseBinSpec({ ...spec, labelTab: { ...spec.labelTab!, recessMm: 0, frontRim: false,
      snap: { ...spec.labelTab!.snap!, face: { mode: "auto", marginMm: 0.6,
        widthMm: 24, heightMm: 13, thicknessMm: 0.4, textSizeMm: 3.2 } } } });
    const built = buildBinWithCutouts(kernel, expanded, null, EXPORT_QUALITY);
    expect(built.validationIssues).toEqual([]);
    expect(built.snapLabelParts).toHaveLength(2);
    for (const part of built.snapLabelParts) {
      expect(part.widthMm).toBeGreaterThan(24);
      expect(part.solid.decompose().filter(solid => solid.volume() > 1e-5)).toHaveLength(1);
      expect(part.solid.boundingBox().max[2]).toBeCloseTo(SNAP_LABEL_DEPTH_MM + 0.4, 5);
      expect(part.textSolid!.boundingBox().max[2]).toBeCloseTo(SNAP_LABEL_DEPTH_MM + 0.8, 5);
    }
    expect(built.snapLabelParts.map(part => part.tabKey)).toEqual(["r0c0", "r0c1"]);
    const widerTabs = parseBinSpec({ ...expanded, gridX: 5 });
    const wider = buildBinWithCutouts(kernel, widerTabs, null, EXPORT_QUALITY);
    expect(wider.validationIssues).toEqual([]);
    expect(wider.snapLabelParts[0].widthMm).toBeGreaterThan(built.snapLabelParts[0].widthMm);
    const fittingManual = parseBinSpec({ ...expanded, labelTab: { ...expanded.labelTab!, snap: {
      ...expanded.labelTab!.snap!, tabKeys: ["r0c1", "r0c0"],
      face: { ...expanded.labelTab!.snap!.face!, mode: "manual", widthMm: 24, heightMm: 13 } } } });
    const manualBuilt = buildBinWithCutouts(kernel, fittingManual, null, EXPORT_QUALITY);
    expect(manualBuilt.validationIssues).toEqual([]);
    expect(manualBuilt.snapLabelParts.map(part => part.tabKey)).toEqual(["r0c1", "r0c0"]);
    for (const part of manualBuilt.snapLabelParts) expect(part.widthMm).toBeCloseTo(24, 5);
    const manualSections = manualBuilt.snapLabelParts.map(({ solid }) =>
      kernel.arena.track(solid.slice(SNAP_LABEL_DEPTH_MM + 0.1)));
    expect(manualSections[1].area()).toBeLessThan(manualSections[0].area());
    const manual = parseBinSpec({ ...expanded, labelTab: { ...expanded.labelTab!, snap: {
      ...expanded.labelTab!.snap!, face: { ...expanded.labelTab!.snap!.face!, mode: "manual", widthMm: 26, heightMm: 15 } } } });
    const tooLarge = buildBinWithCutouts(kernel, manual, null, EXPORT_QUALITY);
    expect(tooLarge.validationIssues.some(issue => issue.code === "snap-label-text" && issue.severity === "error")).toBe(true);
  });
});

it.each([
  { recessMm: 0, frontRim: false },
  { recessMm: 0.5, frontRim: false },
  { recessMm: 0.5, frontRim: true },
])("follows the inner corner with a $recessMm mm recess and front rim $frontRim", async ({ recessMm, frontRim }) => {
  await withKernel(kernel => {
    const expanded = parseBinSpec({ ...spec, heightUnits: 4.5, labelTab: { ...spec.labelTab!, recessMm, frontRim,
      snap: { ...spec.labelTab!.snap!, tabKeys: ["r0c0", "r0c1"],
        face: { mode: "auto", marginMm: 0.6, widthMm: 24, heightMm: 13, thicknessMm: 0.4, textSizeMm: 3.2 } } } });
    const built = buildBinWithCutouts(kernel, expanded, null, EXPORT_QUALITY);
    expect(built.validationIssues).toEqual([]);
    const [corner, straight] = built.snapLabelParts.map(({ solid }) =>
      kernel.arena.track(solid.slice(SNAP_LABEL_DEPTH_MM + 0.1)));
    expect(corner.numVert()).toBeGreaterThan(straight.numVert());
    expect(corner.area()).toBeLessThan(straight.area() - 0.5);

    const surface = labelTabSurfaces(expanded).find(tab => tab.key === "r0c0")!;
    const bounds = ringBounds(surface.ring)!;
    const offset = wallSlantOffsetMm(expanded, surface.z);
    const binWall = kernel.arena.track(buildWallSection(kernel, expanded, EXPORT_QUALITY.circularSegments)
      .translate([offset.x, offset.y]));
    const placed = kernel.arena.track(corner.translate([(bounds.minX + bounds.maxX) / 2, (bounds.minY + bounds.maxY) / 2]));
    expect(kernel.arena.track(placed.intersect(binWall)).area()).toBeLessThan(1e-4);
  });
});

it("exports the socketed bin and flat label meshes through the worker", async () => {
  const { value, transfer } = await getHandler()({ spec, quality: EXPORT_QUALITY, exportTopology: true }, context());
  expect(value.validationIssues).toEqual([]);
  expect(value.snapLabelMeshes?.map(part => part.text)).toEqual(["M1.4x4", "M1.7x4"]);
  for (const part of value.snapLabelMeshes ?? []) {
    expect(nonManifoldEdgeCount(part.mesh)).toBe(0);
    expect(transfer).toContain(part.mesh.positions.buffer);
    expect(Math.min(...part.mesh.positions.filter((_, index) => index % 3 === 2))).toBeCloseTo(0, 5);
  }
  const file = writeSnapLabelModel(value.snapLabelMeshes!, "#000000");
  expect(file.byteLength).toBeGreaterThan(1000);
});

it("exports expanded faces as separate manifold objects with a safe gap", async () => {
  const expanded = parseBinSpec({ ...spec, labelTab: { ...spec.labelTab!, recessMm: 0, frontRim: false,
    snap: { ...spec.labelTab!.snap!, face: { mode: "auto", marginMm: 0.6,
      widthMm: 24, heightMm: 13, thicknessMm: 0.4, textSizeMm: 3.2 } } } });
  const { value } = await getHandler()({ spec: expanded, quality: EXPORT_QUALITY, exportTopology: true }, context());
  expect(value.validationIssues).toEqual([]);
  const boxes = (value.snapLabelMeshes ?? []).map(part => {
    expect(nonManifoldEdgeCount(part.mesh)).toBe(0);
    const xs = part.mesh.positions.filter((_, index) => index % 3 === 0);
    return { min: Math.min(...xs), max: Math.max(...xs) };
  });
  expect(boxes).toHaveLength(2);
  expect(boxes[1].min - boxes[0].max).toBeGreaterThanOrEqual(4.99);
});


it.each([false, true])("exports a manifold blank label with expanded face %s", async expanded => {
  const face = expanded ? { mode: "auto", marginMm: 0.6, widthMm: 24, heightMm: 13,
    thicknessMm: 0.4, textSizeMm: 3.2 } : undefined;
  const blank = parseBinSpec({ ...spec, labelTab: { ...spec.labelTab!, frontRim: false,
    snap: { ...spec.labelTab!.snap!, labels: [""], tabKeys: ["r0c0"], face } } });
  const restored = parseProjectDoc(serializeProjectDoc({
    schemaVersion: PROJECT_SCHEMA_VERSION, shapes: [], cutouts: [], fingerHoles: [], spec: blank,
  }))!;
  expect(restored.spec.labelTab?.snap?.labels).toEqual([""]);
  const { value } = await getHandler()({ spec: restored.spec, quality: EXPORT_QUALITY, exportTopology: true }, context());
  expect(value.validationIssues).toEqual([]);
  expect(value.snapLabelMeshes).toHaveLength(1);
  const [label] = value.snapLabelMeshes!;
  expect(label).toMatchObject({ text: "", tabKey: "r0c0" });
  expect(nonManifoldEdgeCount(label.mesh)).toBe(0);
  const heights = label.mesh.positions.filter((_, index) => index % 3 === 2);
  expect(Math.min(...heights)).toBeCloseTo(0, 5);
  expect(Math.max(...heights)).toBeCloseTo(SNAP_LABEL_DEPTH_MM + (expanded ? 0.4 : 0), 5);
});

it("exports the valid socketed bin but no partial label set when wording does not fit", async () => {
  const badWording = parseBinSpec({ ...spec, labelTab: { ...spec.labelTab!,
    snap: { ...spec.labelTab!.snap!, labels: ["M2", "M3 stainless steel machine screws"] } } });
  const { value } = await getHandler()({ spec: badWording, quality: EXPORT_QUALITY, exportTopology: true }, context());
  expect(nonManifoldEdgeCount(value.mesh)).toBe(0);
  expect(value.snapLabelMeshes).toBeUndefined();
  expect(value.validationIssues).toEqual([expect.objectContaining({
    code: "snap-label-text", severity: "error", snapLabel: { index: 1, control: "wording" },
  })]);

  const badSocket = parseBinSpec({ ...badWording, labelTab: { ...badWording.labelTab!,
    snap: { ...badWording.labelTab!.snap!, widthMm: 30 } } });
  await expect(getHandler()({ spec: badSocket, quality: EXPORT_QUALITY, exportTopology: true }, context()))
    .rejects.toThrow(/Snap socket .* does not fit/);
});
