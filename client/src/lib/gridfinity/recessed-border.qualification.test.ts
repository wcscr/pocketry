import { describe, it, expect } from "vitest";
import { strFromU8, unzipSync } from "fflate";
import { prepareModelExport } from "@/lib/project/model-export";
import { parseBinSpec } from "@shared/gridfinity/types";
import { extractPrintableMeshData } from "@/lib/mesh/mesh-data";
import { buildBin, EXPORT_QUALITY } from "./bin";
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
  const { buildInsetLid } = await import("./inset-lid");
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

it("matches the HORL 3 V2 lid and fit strip downloads to the saved project", async () => {
  const { readFileSync } = await import("node:fs");
  const { withKernel } = await import("@/lib/manifold/runtime");
  const { buildInsetLid } = await import("./inset-lid");
  const { writeBinarySTL, STL_HEADER_BYTES } = await import("@/lib/export/stl-writer");
  const { parseProjectDoc } = await import("@shared/gridfinity/project");
  const { buildLidParts, writeLidThreeMf } = await import("./lid-materials");
  const { spec, materials } = parseProjectDoc(JSON.parse(readFileSync("samples/horl-3/horl-3.pocketry.json", "utf8")))!;
  await withKernel(kernel => {
    const { arena, Manifold } = kernel;
    const lid = buildInsetLid(kernel, spec);
    for (const strip of [false, true]) {
      const mesh = extractPrintableMeshData(kernel, strip ? buildInsetLid(kernel, spec, true) : lid);
      expect(nonManifoldEdgeCount(mesh)).toBe(0);
      const file = strip ? "horl-3-lid-fit-strip.stl" : "horl-3-lid.stl";
      const download = readFileSync(`samples/horl-3/${file}`);
      // The header contains the exporting application's version.
      expect(download.subarray(STL_HEADER_BYTES).equals(Buffer.from(writeBinarySTL(mesh), STL_HEADER_BYTES))).toBe(true);
    }
    const placed = arena.track(arena.track(lid.rotate([180, 0, 0])).translate([0, 0, 69.5]));
    const blank = buildBin(kernel, { ...spec, surfaceTexts: [] }, EXPORT_QUALITY).solid;
    expect(blank.boundingBox().max[2]).toBeCloseTo(40);
    expect(placed.boundingBox().min[2]).toBeCloseTo(33.7);
    const plain = buildInsetLid(kernel, { ...spec, recessedBorder: { ...spec.recessedBorder!,
      lid: { ...spec.recessedBorder!.lid!, contactRibs: false } } });
    const resting = arena.track(arena.track(plain.rotate([180, 0, 0])).translate([0, 0, 69.5]));
    expect(resting.boundingBox().min[2]).toBeCloseTo(33.5);
    expect(arena.track(resting.intersect(blank)).volume()).toBeCloseTo(0, 6);
    expect(arena.track(placed.intersect(blank)).volume()).toBeCloseTo(0, 6);
    // Probe just beyond nominal contact to distinguish touching ribs from a loose lid.
    const snug = buildInsetLid(kernel, { ...spec, recessedBorder: { ...spec.recessedBorder!,
      lid: { ...spec.recessedBorder!.lid!, ribInterferenceMm: 0.005 } } });
    const probe = arena.track(arena.track(snug.rotate([180, 0, 0])).translate([0, 0, 69.5]));
    const contacts = arena.trackAll(arena.track(probe.intersect(blank)).decompose()).filter(piece => piece.volume() > 1e-6);
    expect(contacts).toHaveLength(8);
    for (const contact of contacts) {
      const { min, max } = contact.boundingBox();
      expect(Math.min(max[0] - min[0], max[1] - min[1])).toBeCloseTo(0.005, 4);
    }
    const { body, band } = buildLidParts(kernel, spec, materials!.stackingRimThicknessMm);
    expect(band!.boundingBox().min[2]).toBeCloseTo(28.5);
    expect(band!.boundingBox().max[2]).toBeCloseTo(29.5);
    expect(body.volume() + band!.volume()).toBeCloseTo(lid.volume(), 4);
    expect(arena.track(body.intersect(band!)).volume()).toBeCloseTo(0, 5);
    for (const part of [body, band!]) expect(nonManifoldEdgeCount(extractPrintableMeshData(kernel, part))).toBe(0);
    const download = readFileSync("samples/horl-3/horl-3-lid.3mf");
    const model = (bytes: Uint8Array) => strFromU8(unzipSync(bytes)["3D/3dmodel.model"]);
    expect(model(download)).toEqual(model(writeLidThreeMf(kernel, spec, materials!)));
    expect(model(download)).toContain("Lid reveal");
    expect(model(download)).toContain(materials!.stackingRimColor);
    expect(model(writeLidThreeMf(kernel, spec, { ...materials!, colorStackingRim: false }))).not.toContain("Lid reveal");
    // Conservative boxes for the roller with gaskets, guide, strop and spare discs.
    for (const [x, y, floor, width, length, height] of [
      [-86, -6.5, 8.625, 101.5, 57.95, 56.75],
      [66, -22, 7.6, 118, 27, 56.4],
      [0, 35.2, 7, 253.5, 6.5, 50],
      [55, 13, 7, 132, 28, 54],
    ]) {
      const tool = arena.track(arena.track(Manifold.cube([width, length, height], true)).translate([x, y, floor + height / 2]));
      expect(placed.minGap(tool, 10)).toBeGreaterThan(2);
    }
  });
});

/** Use a plain rectangular blank and synthetic marks so the lid tests run
 * independently of which designs are offered in the sample library. */
function longLidExample() {
  const doc = recessedExample();
  doc.cutouts = [];
  doc.shapes = [];
  const logo = { name: "Triangle", data: JSON.stringify([{
    outer: [{ x: 0, y: 0 }, { x: 9, y: 0 }, { x: 3, y: 6 }], holes: [],
  }]) };
  doc.spec = parseBinSpec({
    gridX: 6, gridY: 3, heightUnits: 5.5, fill: "solid", flatBottom: true,
    lip: "none", fillHeightPercent: 100,
    recessedBorder: {
      enabled: true, edgeWidthMm: 3, widthMm: 5, depthMm: 5, fullDepth: false,
      openingChamferMm: 0.4, floorChamferMm: 0.4,
      lid: { headroomMm: 29, clearanceMm: 0.45, contactRibs: true, ribInterferenceMm: 0.035,
        engraving: { artwork: logo, widthMm: 18 } },
    },
  });
  return doc;
}

it("fits a loaded long bin and engraves only the outside of the lid", async () => {
  const { withKernel } = await import("@/lib/manifold/runtime");
  const { buildInsetLid } = await import("./inset-lid");
  const { parseProjectDoc, serializeProjectDoc } = await import("@shared/gridfinity/project");
  const doc = longLidExample();
  const lid = doc.spec.recessedBorder!.lid!;
  lid.headroomMm = 30;
  lid.loadedHeightMm = 27;
  const saved = serializeProjectDoc(doc);
  expect(Object.keys(saved.artworkSources!)).toHaveLength(1);
  expect(parseProjectDoc(saved)?.spec.recessedBorder?.lid).toEqual(lid);
  await withKernel(kernel => {
    const { arena, Manifold } = kernel;
    const cover = buildInsetLid(kernel, doc.spec);
    expect(nonManifoldEdgeCount(extractPrintableMeshData(kernel, cover))).toBe(0);
    const placed = arena.track(arena.track(cover.rotate([180, 0, 0])).translate([0, 0, 70.5]));
    const blank = buildBin(kernel, doc.spec, EXPORT_QUALITY).solid;
    const contacts = arena.trackAll(arena.track(placed.intersect(blank)).decompose())
      .filter(piece => piece.volume() > 1e-6);
    expect(contacts).toHaveLength(8);
    for (const tip of contacts) {
      const { min, max } = tip.boundingBox();
      expect(Math.min(max[0] - min[0], max[1] - min[1])).toBeCloseTo(0.035, 4);
    }
    const nominal = buildInsetLid(kernel, { ...doc.spec, recessedBorder: { ...doc.spec.recessedBorder!,
      lid: { ...lid, ribInterferenceMm: undefined } } });
    const seated = arena.track(arena.track(nominal.rotate([180, 0, 0])).translate([0, 0, 70.5]));
    expect(arena.track(seated.intersect(blank)).volume()).toBeCloseTo(0, 5);
    expect(arena.track(arena.track(placed.translate([0, 0, -0.05])).intersect(blank)).volume()).toBeGreaterThan(1);
    for (const strip of [false, true]) {
      const part = strip ? buildInsetLid(kernel, doc.spec, true) : cover;
      const guide = arena.track(part.slice(32.9));
      for (const z of [34.1, 34.3, 34.5, 34.7, 34.9, 35.1]) {
        const ribs = arena.trackAll(arena.track(arena.track(part.slice(z)).subtract(guide)).decompose());
        // Ignore numerical remnants where the two polygonal corner arcs coincide.
        const spans = ribs.filter(rib => rib.area() > 1e-6).map(rib => {
          const { min, max } = rib.bounds();
          const dx = max[0] - min[0], dy = max[1] - min[1];
          expect(Math.min(dx, dy)).toBeCloseTo(0.235, 4);
          const axis = dx < dy ? 0 : 1;
          expect(Math.max(-min[axis], max[axis])).toBeCloseTo(axis === 0 ? 122.785 : 59.785, 4);
          return Math.round(Math.max(dx, dy));
        });
        expect(spans.sort()).toEqual(strip ? [15, 15] : [10, 10, 15, 15, 15, 15, 15, 15]);
      }
    }
    const plain = buildInsetLid(kernel, { ...doc.spec, recessedBorder: { ...doc.spec.recessedBorder!,
      lid: { ...lid, engraving: undefined } } });
    const mark = arena.track(plain.subtract(cover));
    expect(mark.volume()).toBeGreaterThan(1);
    expect(mark.boundingBox().max[2]).toBeCloseTo(0.4);
    expect(mark.boundingBox().min[0]).toBeCloseTo(-9);
    expect(mark.boundingBox().max[0]).toBeCloseTo(9);
    // Simulate loaded tools above the rim, including one directly under the engraving.
    for (const [x, y, floor, width, length, height] of [
      [-70, -15, 8, 70, 45, 55],
      [65, -20, 7, 75, 30, 56],
      [0, 35, 7, 210, 10, 50],
      [0, 0, 8, 32, 25, 54],
    ]) {
      const tool = arena.track(arena.track(Manifold.cube([width, length, height], true)).translate([x, y, floor + height / 2]));
      expect(placed.minGap(tool, 10)).toBeGreaterThan(3);
    }
    lid.engraving!.widthMm = 200;
    expect(() => buildInsetLid(kernel, doc.spec)).toThrow(/Resize the logo/);
    expect(buildInsetLid(kernel, doc.spec, true).boundingBox().max[0]).toBe(9);
    lid.headroomMm = 27;
    expect(() => buildInsetLid(kernel, doc.spec)).toThrow(/tallest object/);
  });
});

it.each([[0, 0], [0.4, 0.4], [0.6, 0], [0, 0.25]])(
  "cuts a 1U channel and matching full-surface sheet with opening %s and floor %s",
  async (openingChamferMm, floorChamferMm) => {
    const { withKernel } = await import("@/lib/manifold/runtime");
    const { buildSurfaceFitCheckSolid } = await import("./fit-check");
    const { buildInsetLid } = await import("./inset-lid");
    const spec = parseBinSpec({ gridX: 1, gridY: 1, heightUnits: 2, lip: "none", flatBottom: true, fill: "solid",
      recessedBorder: { enabled: true, edgeWidthMm: 3, widthMm: 5, depthMm: 5, fullDepth: false,
        openingChamferMm, floorChamferMm, lid: { headroomMm: 5, clearanceMm: 0.45, contactRibs: true } } });
    await withKernel(kernel => {
      const { arena } = kernel;
      const bin = buildBin(kernel, spec, EXPORT_QUALITY).solid;
      const lid = buildInsetLid(kernel, spec);
      const placed = arena.track(arena.track(lid.rotate([180, 0, 0])).translate([0, 0, 21]));
      expect(arena.track(placed.intersect(bin)).volume()).toBeCloseTo(0, 5);
      const sheet = buildSurfaceFitCheckSolid(kernel, spec, { shapesById: new Map(), cutouts: [], fingerHoles: [] },
        0.6, EXPORT_QUALITY);
      for (const [part, z, delta] of [
        [bin, 9.1, -Math.max(0, floorChamferMm - 0.1)],
        [bin, 11.5, 0],
        [bin, 13.9, Math.max(0, openingChamferMm - 0.1)],
        [sheet, 0.5, Math.max(0, openingChamferMm - 0.1)],
      ] as const) {
        const radii = arena.track(part.slice(z)).toPolygons()
          .map(r => Math.max(...r.map(([x]) => x))).sort((a, b) => b - a);
        expect(radii).toHaveLength(3);
        expect(radii[1]).toBeCloseTo(17.75 + delta, 4);
        // The original square-edged channel offsets polygonal corner arcs.
        expect(radii[2]).toBeCloseTo(12.75 - delta, openingChamferMm || floorChamferMm ? 4 : 2);
      }
    });
  },
);

it("seats and sections the lid in the preview without changing the bin or exporting the cover", async () => {
  const { spec } = longLidExample();
  const request = { spec: { ...spec, surfaceTexts: [] }, quality: EXPORT_QUALITY, previewInsetLid: true };
  // Use the sample's exact lid and rim, without the tool cavities.
  const build = getHandler();
  const { value, transfer } = await build(request, context());
  expect(value.lidPreviewError).toBeUndefined();
  const mesh = value.lidMesh!;
  expect(mesh.normals).toBeNull();
  expect(nonManifoldEdgeCount(mesh)).toBe(0);
  expect(transfer).toContain(mesh.positions.buffer);
  const z = mesh.positions.filter((_, i) => i % 3 === 2);
  expect(Math.min(...z)).toBeCloseTo(38.5 - 4.8);
  expect(Math.max(...z)).toBeCloseTo(38.5 + 29 + 2);
  expect(z.some(v => Math.abs(v - 69.1) < 1e-4)).toBe(true); // recessed mark on the exterior
  const cut = await build({ ...request, section: { axis: "y", offsetMm: 7 } }, context());
  const y = cut.value.lidMesh!.positions.filter((_, i) => i % 3 === 1);
  expect(Math.max(...y)).toBeCloseTo(7);
  expect(nonManifoldEdgeCount(cut.value.lidMesh!)).toBe(0);
  const bare = await build({ ...request, previewInsetLid: false }, context());
  expect(bare.value.lidMesh).toBeUndefined();
  expect(value.stats.volumeMm3).toBe(bare.value.stats.volumeMm3);
  expect(value.stats.triangles).toBe(bare.value.stats.triangles);
  const printable = await build({ ...request, exportTopology: true }, context());
  expect(printable.value.lidMesh).toBeUndefined();
  expect(printable.value.stats.volumeMm3).toBe(value.stats.volumeMm3);
  request.spec.recessedBorder!.lid!.engraving!.widthMm = 500;
  const invalid = await build(request, context());
  expect(invalid.value.lidPreviewError).toMatch(/Resize the logo/);
  expect(invalid.value.lidMesh).toBeUndefined();
  expect(invalid.value.mesh.indices.length).toBeGreaterThan(0);
});

it.each([[1.75, 4], [2, 5], [2.25, 6]])(
  "fits a raised %s mm rim and %s mm channel with the accent on either part",
  async (edgeWidthMm, widthMm) => {
    const { withKernel } = await import("@/lib/manifold/runtime");
    const { buildSurfaceFitCheckSolid } = await import("./fit-check");
    const { buildInsetLid } = await import("./inset-lid");
    const { binDimensionsMm } = await import("./bin");
    const spec = parseBinSpec({ gridX: 1, gridY: 1, heightUnits: 2, lip: "none", flatBottom: true, fill: "solid",
      recessedBorder: { enabled: true, edgeWidthMm, edgeRiseMm: 1.5, widthMm, depthMm: 5, fullDepth: false,
        openingChamferMm: 0.4, floorChamferMm: 0.4,
        lid: { headroomMm: 5, clearanceMm: 0.45, contactRibs: true, bandOnLid: true } } });
    expect(binDimensionsMm(spec)).toMatchObject({ heightToRimMm: 15.5, totalHeightMm: 15.5 });
    await withKernel(kernel => {
      const { arena } = kernel;
      const bin = buildBin(kernel, spec, EXPORT_QUALITY).solid;
      const lid = buildInsetLid(kernel, spec);
      const placed = arena.track(arena.track(lid.rotate([180, 0, 0])).translate([0, 0, 22.5]));
      expect(arena.track(placed.intersect(bin)).volume()).toBeCloseTo(0, 5);
      const guide = arena.track(placed.slice(10.5)).toPolygons()
        .map(r => Math.max(...r.map(([x]) => x))).sort((a, b) => b - a);
      expect(guide[0]).toBeCloseTo(20.75 - edgeWidthMm - 0.2);
      expect(guide[1]).toBeCloseTo(20.75 - edgeWidthMm - widthMm + 0.2);
      const sheet = buildSurfaceFitCheckSolid(kernel, spec, { shapesById: new Map(), cutouts: [], fingerHoles: [] },
        0.6, EXPORT_QUALITY);
      expect(sheet.boundingBox().max[2]).toBeCloseTo(2.1);
      expect(nonManifoldEdgeCount(extractPrintableMeshData(kernel, sheet))).toBe(0);
    });
    const build = getHandler();
    const request = { spec, quality: EXPORT_QUALITY, previewInsetLid: true,
      stackingRimMaterialThicknessMm: 1, borderWidthMm: edgeWidthMm };
    const lid = await build(request, context());
    expect(lid.value.lidPreviewError).toBeUndefined();
    expect(lid.value.materialMeshes?.stackingRim).toBeUndefined();
    expect(lid.transfer).toContain(lid.value.lidBandMesh!.positions.buffer);
    const zRange = (positions: Float32Array) => {
      const z = positions.filter((_, i) => i % 3 === 2);
      return [Math.min(...z), Math.max(...z)];
    };
    expect(zRange(lid.value.lidBandMesh!.positions)).toEqual([15.5, 16.5]);
    expect(zRange(lid.value.materialMeshes!.raisedTop!.positions)).toEqual([13, 14]);
    const cut = await build({ ...request, section: { axis: "y", offsetMm: 0 } }, context());
    expect(nonManifoldEdgeCount(cut.value.lidBandMesh!)).toBe(0);
    spec.recessedBorder!.lid!.bandOnLid = false;
    const base = await build(request, context());
    expect(base.value.lidBandMesh).toBeUndefined();
    expect(zRange(base.value.materialMeshes!.stackingRim!.positions)).toEqual([14.5, 15.5]);
    expect(base.value.stats.volumeMm3).toBeCloseTo(lid.value.stats.volumeMm3);
  },
);
