import { describe, it, expect } from "vitest";
import { strFromU8, unzipSync } from "fflate";
import { prepareModelExport } from "@/lib/project/model-export";
import { parseBinSpec } from "@shared/gridfinity/types";
import { EXPORT_QUALITY } from "./bin";
import { getHandler, getSurfaceFitCheckHandler, context, nonManifoldEdgeCount, printableMeshVolume } from "./bin-worker-handlers.test-support";
import { recessedExample } from "./recessed-border.test-support";

describe("Recessed border", () => {
  it("exports the three holders as a closed bin with non-overlapping material volumes", async () => {
    const doc = recessedExample();
    doc.materials = { ...doc.materials!, raisedTopColor: "#ffa034", recessFloorColor: "#22bbcc" };
    const model = prepareModelExport(doc, "3mf-multicolor");
    const result = (await getHandler()(model.buildRequest, context())).value;
    expect(nonManifoldEdgeCount(result.mesh)).toBe(0);
    expect(result.materialMeshes?.raisedTop).toBeDefined();
    expect(result.materialMeshes?.recessFloor).toBeDefined();
    let volume = 0;
    for (const part of Object.values(result.materialMeshes!)) {
      expect(nonManifoldEdgeCount(part)).toBe(0);
      volume += printableMeshVolume(part);
    }
    expect(volume).toBeCloseTo(printableMeshVolume(result.mesh), 1);
    const xml = strFromU8(unzipSync(model.serialize(result))["3D/3dmodel.model"]);
    expect(xml.toLowerCase()).toContain("#ffa034");
    expect(xml.toLowerCase()).toContain("#22bbcc");
    expect(prepareModelExport(doc, "stl").serialize(result)).toHaveLength(84 + result.mesh.indices.length / 3 * 50);
  });

  it.each([[8, 3], [0.5, 1]])("counts actual sheet components at %s mm recess", async (depthMm, count) => {
    const doc = recessedExample();
    const result = await getSurfaceFitCheckHandler()({
      spec: { ...doc.spec, recessedBorder: { ...doc.spec.recessedBorder!, depthMm } },
      layout: doc, quality: EXPORT_QUALITY, thicknessMm: 1, style: "full",
    }, context());
    expect(result.value.pieceCount).toBe(count);
    expect(nonManifoldEdgeCount(result.value.mesh)).toBe(0);
  });

  it.each(["standard", "none"] as const)("colors a full-depth channel without pockets, lip %s", async lip => {
    const doc = recessedExample();
    doc.cutouts = [];
    // Keep the original 2 × 4 blank for this dimensional regression.
    doc.spec = parseBinSpec({ ...doc.spec, gridY: 4, lip, recessedBorder: { ...doc.spec.recessedBorder!, fullDepth: true } });
    const result = (await getHandler()(prepareModelExport(doc, "3mf-multicolor").buildRequest, context())).value;
    expect(nonManifoldEdgeCount(result.mesh)).toBe(0);
    const top = result.materialMeshes!.raisedTop!;
    const x = Array.from(top.positions).filter((_, i) => i % 3 === 0);
    expect(Math.max(...x)).toBeCloseTo(41.75 - (lip === "standard" ? 2.6 : 0.95) - 5, 3);
    expect(result.materialMeshes!.recessFloor).toBeDefined();
  });

  it.each(["raisedTopColor", "recessFloorColor"] as const)("uses %s even when the parent color is off", async key => {
    const doc = recessedExample();
    doc.materials = { ...doc.materials!, colorPocketFloors: false, colorStackingRim: false, [key]: "#733441" };
    doc.cutouts = [doc.cutouts[3]];
    doc.cutouts[0].cornerRoundMm = 3;
    doc.cutouts[0].topFilletMm = 0.8;
    doc.spec = parseBinSpec({ ...doc.spec, flatBottom: true, lipNotches: true, fillHeightPercent: 70 });
    const model = prepareModelExport(doc, "3mf-prusa");
    const result = (await getHandler()(model.buildRequest, context())).value;
    const accent = key === "raisedTopColor" ? "raisedTop" : "recessFloor";
    expect(Object.keys(result.materialMeshes!).sort()).toEqual(["body", accent].sort());
    expect(nonManifoldEdgeCount(result.materialMeshes![accent]!)).toBe(0);
    expect(strFromU8(unzipSync(model.serialize(result))["3D/3dmodel.model"]).toLowerCase()).toContain("#733441");
  });

  it("supports concave footprints and rejects a collapsed inset", async () => {
    const doc = recessedExample();
    doc.cutouts = [];
    doc.spec = parseBinSpec({ ...doc.spec, gridY: 2, footprint: { kind: "custom",
      cells: [{x:0,y:0},{x:0,y:1},{x:1,y:0}] } });
    const build = () => getHandler()(prepareModelExport(doc,"3mf-multicolor").buildRequest, context());
    expect(nonManifoldEdgeCount((await build()).value.mesh)).toBe(0);
    doc.spec.recessedBorder!.widthMm = 32;
    await expect(build()).rejects.toThrow(/raised surface/);
  });
});

it("seats the inset skirt below the finish without crossing the bin or its color masks", async () => {
  const { withKernel } = await import("@/lib/manifold/runtime");
  const { buildBin } = await import("./bin");
  const { buildInsetLid } = await import("./inset-lid");
  const { extractPrintableMeshData } = await import("@/lib/mesh/mesh-data");
  const doc = recessedExample();
  doc.cutouts = [];
  doc.spec = parseBinSpec({ ...doc.spec, lip: "none", flatBottom: true,
    recessedBorder: { ...doc.spec.recessedBorder!, edgeWidthMm: 4, depthMm: 5,
      lid: { headroomMm: 29, clearanceMm: 0.35 } } });
  const result = await getHandler()(prepareModelExport(doc, "3mf-multicolor").buildRequest, context());
  const parts = Object.values(result.value.materialMeshes!);
  for (const part of parts) expect(nonManifoldEdgeCount(part)).toBe(0);
  expect(parts.reduce((total, part) => total + printableMeshVolume(part), 0))
    .toBeCloseTo(printableMeshVolume(result.value.mesh), 1);
  const sheet = await getSurfaceFitCheckHandler()({ spec: doc.spec, layout: doc, quality: EXPORT_QUALITY,
    thicknessMm: 0.6, style: "full" }, context());
  expect(sheet.value.pieceCount).toBe(2);
  await withKernel(kernel => {
    const bin = buildBin(kernel, doc.spec, EXPORT_QUALITY).solid;
    const { arena } = kernel;
    const rim = arena.track(bin.slice(27.99));
    const widths = rim.toPolygons().map(r => Math.max(...r.map(([x]) => x))).sort((a,b) => b-a);
    expect(widths.map(x => Math.round(x * 100) / 100)).toEqual([41.75, 37.75, 32.75]);
    for (const strip of [true, false]) {
      const lid = buildInsetLid(kernel, doc.spec, strip);
      expect(nonManifoldEdgeCount(extractPrintableMeshData(kernel, lid))).toBe(0);
      expect(lid.boundingBox().max[2]).toBeCloseTo(36);
      const placed = arena.track(arena.track(lid.rotate([180, 0, 0])).translate([0, 0, 59]));
      expect(arena.track(placed.intersect(bin)).volume()).toBeCloseTo(0, 5);
      expect(arena.track(arena.track(placed.translate([0, 0, -0.1])).intersect(bin)).volume()).toBeGreaterThan(1);
    }
  });
});
