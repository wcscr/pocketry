import { placeSurfaceTextOnSurface, surfaceTextObstacles } from "./surface-text-placement";
import { binReducer, commitBinDoc, INITIAL_BIN_STATE } from "@/state/bin-reducer";
import { artworkColor } from "@shared/gridfinity/artwork";
import { DEFAULT_BIN_MATERIALS, type BinMaterials } from "@shared/gridfinity/materials";
import { seatCenter } from "./artwork-placement";
import { unzipSync, strFromU8 } from "fflate";
import { describe, expect, it } from "vitest";
import {
  parseProjectDoc,
  serializeProjectDoc,
  PROJECT_SCHEMA_VERSION,
  type ProjectDoc,
} from "@shared/gridfinity/project";
import { parseBinSpec } from "@shared/gridfinity/types";
import { surfaceTextSchema } from "@shared/gridfinity/surface-text";
import { prepareModelExport } from "@/lib/project/model-export";
import { createBasicPocket } from "./basic-shape";
import { getHandler, context, nonManifoldEdgeCount, printableMeshVolume } from "./bin-worker-handlers.test-support";
import { importSvgShape } from "@/lib/geometry/svg-import";
import { withKernel } from "@/lib/manifold/runtime";
import { buildBinWithCutouts, EXPORT_QUALITY } from "./bin";

const logo = {
  name: "Badge",
  data: JSON.stringify(
    importSvgShape(
      '<svg width="10mm" height="10mm" viewBox="0 0 10 10"><path fill-rule="evenodd" d="M0 0H10V10H0Z M3 3H7V7H3Z"/></svg>',
    ).outlineMm,
  ),
};
function fixture(floor: boolean, svg: boolean, style: "raised" | "inset" | "deboss"): ProjectDoc {
  const { shape, cutout } = createBasicPocket("rectangle", { x: -20, y: -15 }, { x: 20, y: 15 }, "seat")!;
  const label = surfaceTextSchema.parse({
    id: "mark",
    text: svg ? "" : "P",
    ...(svg && { artwork: logo, widthMm: 10 }),
    position: { x: 0, y: floor ? 0 : 27 },
    style,
    heightMm: 0.6,
    ink: "#C59824",
    ...(floor && { pocket: { id: cutout.id, section: 0, upright: false } }),
  });
  return {
    schemaVersion: PROJECT_SCHEMA_VERSION,
    spec: parseBinSpec({
      gridX: 2,
      gridY: 2,
      heightUnits: 4,
      flatBottom: true,
      fill: "solid",
      lip: "none",
      surfaceTexts: [label],
    }),
    shapes: [shape],
    cutouts: [{ ...cutout, depth: { mode: "mm", value: 8 } }],
    fingerHoles: [],
  };
}
describe("Surface marks", () => {
  for (const floor of [true, false])
    for (const svg of [true, false])
      for (const style of ["raised", "inset", "deboss"] as const) {
        it([floor ? "floor" : "top", svg ? "logo" : "letter", style].join(" "), async () => {
          const doc = fixture(floor, svg, style);
          const copy = parseProjectDoc(JSON.parse(JSON.stringify(serializeProjectDoc(doc))))!;
          expect(copy.spec.surfaceTexts).toEqual(doc.spec.surfaceTexts);
          const model = prepareModelExport(copy, "3mf-multicolor");
          const result = (await getHandler()(model.buildRequest, context())).value;
          expect(nonManifoldEdgeCount(result.mesh)).toBe(0);
          expect(result.textMeshes?.length ?? 0).toBe(style === "deboss" ? 0 : 1);
          const meshes = [
            ...Object.values(result.materialMeshes ?? { body: result.bodyMesh ?? result.mesh }),
            ...(result.textMeshes ?? []).map((t) => t.mesh),
          ];
          expect(meshes.reduce((n, m) => n + printableMeshVolume(m), 0)).toBeCloseTo(
            printableMeshVolume(result.mesh),
            1,
          );
          expect(model.serialize(result).byteLength).toBeGreaterThan(100);
          const stl = prepareModelExport(copy, "stl").serialize(result);
          const view = new DataView(stl.buffer, stl.byteOffset);
          const z = (floor ? 20 : 28) + (style === "deboss" ? -0.6 : style === "raised" ? 0.6 : 0);
          let found = false;
          for (let i = 84; i < stl.length; i += 50)
            for (let j = i + 12; j < i + 48; j += 12)
              if (Math.abs(view.getFloat32(j + 8, true) - z) < 0.001) found = true;
          expect(found).toBe(true);
        });
      }
  it("detects a thin floor, stops at breakthrough and follows depth changes", async () => {
    const doc = fixture(true, true, "deboss");
    await withKernel((kernel) => {
      for (const thickness of [1.8, 1.6, 0.6, 0.4]) {
        doc.cutouts[0].depth = { mode: "mm", value: 28 - thickness };
        const built = buildBinWithCutouts(
          kernel,
          doc.spec,
          { ...doc, shapesById: new Map(doc.shapes.map((s) => [s.id, s])) },
          EXPORT_QUALITY,
        );
        expect(built.validationIssues.some((i) => i.code === "artwork-thin-floor")).toBe(thickness === 1.6);
        expect(built.validationIssues.some((i) => i.severity === "error")).toBe(thickness <= 0.6);
        if (thickness > 0.6) {
          const contains = (z: number) => kernel.arena.track(built.solid.slice(z)).toPolygons().length;
          expect(contains(thickness - 0.59)).toBeGreaterThan(contains(thickness - 0.61));
        }
      }
    });
  });
});

it("keeps a planar engraving on a tilted pocket with a nonzero heading", async () => {
  const doc = fixture(true, false, "deboss");
  const c = doc.cutouts[0];
  c.rotationDeg = 28;
  c.tilt = { xDeg: 5, yDeg: 7 };
  for (const rigid of [false, true]) {
    c.elevationMm = rigid ? 12 : undefined;
    const result = await getHandler()(prepareModelExport(doc, "stl").buildRequest, context());
    expect(nonManifoldEdgeCount(result.value.mesh)).toBe(0);
  }
});

it("offers an undoable scale for an oversized mark and blocks a missing floor", async () => {
  const doc = fixture(true, true, "raised");
  const label = doc.spec.surfaceTexts[0];
  label.widthMm = 50;
  await withKernel((kernel) => {
    const build = () =>
      buildBinWithCutouts(
        kernel,
        doc.spec,
        { ...doc, shapesById: new Map(doc.shapes.map((s) => [s.id, s])) },
        EXPORT_QUALITY,
      );
    const fit = build().validationIssues.find((i) => i.artworkFitScale);
    expect(fit?.artworkFitScale).toBeGreaterThan(0);
    label.widthMm! *= fit!.artworkFitScale!;
    expect(build().validationIssues.some((i) => i.code === "artwork-seating")).toBe(true);
    doc.cutouts = [];
    expect(build().validationIssues.some((i) => i.severity === "error")).toBe(true);
  });
});

it("measures to the top of a hidden magnet bore rather than the underside", async () => {
  const doc = fixture(true, true, "deboss");
  doc.spec.flatBottom = false;
  doc.spec.magnetHoles = true;
  doc.spec.surfaceTexts[0].position = { x: 8, y: 8 };
  doc.spec.surfaceTexts[0].widthMm = 3;
  const result = await getHandler()(prepareModelExport(doc, "stl").buildRequest, context());
  const mark = result.value.artworkMetrics![0];
  // The supportless ceiling adds three 0.2 mm layers above the nominal bore.
  expect(mark.z - mark.remainingMm! - 0.6).toBeCloseTo(3, 3);
});

it("keeps both stepped seats distinct and respects their individual floor levels", async () => {
  const doc = fixture(true, true, "deboss");
  doc.cutouts[0].split = {
    boundary: [
      { x: -20, y: 0 },
      { x: 20, y: 0 },
    ],
    depths: [
      { mode: "mm", value: 8 },
      { mode: "mm", value: 5 },
    ],
  };
  for (const section of [0, 1] as const) {
    const mark = doc.spec.surfaceTexts[0];
    mark.pocket!.section = section;
    mark.widthMm = 5;
    mark.position = seatCenter(doc.cutouts[0], section, doc.shapes);
    const result = await getHandler()(prepareModelExport(doc, "stl").buildRequest, context());
    expect(result.value.artworkMetrics?.[0].z).toBeCloseTo(section ? 23 : 20);
  }
});

it("preserves custom, surface and shared colors after reopening, including named and painted exports", async () => {
  const doc = fixture(true, true, "inset");
  doc.spec.textColor = "#445566";
  const mark = doc.spec.surfaceTexts[0];
  doc.spec.surfaceTexts.push(
    { ...mark, id: "shared", position: { x: -12, y: 0 }, widthMm: 5, ink: undefined },
    { ...mark, id: "match", position: { x: 12, y: 0 }, widthMm: 5, ink: "surface", style: "raised" },
  );
  const copy = parseProjectDoc(serializeProjectDoc(doc))!;
  copy.spec.textColor = "#ABCDEF";
  for (const mode of ["3mf-multicolor", "3mf-prusa", "3mf"] as const) {
    const model = prepareModelExport(copy, mode);
    const result = await getHandler()(model.buildRequest, context());
    const files = unzipSync(model.serialize(result.value));
    const xml = Object.entries(files)
      .filter(([name]) => !name.endsWith(".png"))
      .map(([, bytes]) => strFromU8(bytes))
      .join("")
      .toUpperCase();
    expect(xml).not.toContain("445566");
    if (mode !== "3mf") {
      expect(xml.includes("C59824")).toBe(true);
      expect(xml.includes("ABCDEF")).toBe(true);
      expect(xml.includes("000000")).toBe(true);
    }
  }
});

it.each(["standard", "none"] as const)("places fresh text and logos clear of a recessed border with lip %s", async lip => {
  const doc = fixture(false, false, "raised");
  doc.cutouts = [];
  doc.shapes = [];
  doc.spec = parseBinSpec({
    gridX: 2, gridY: 2, heightUnits: 4, fill: "solid", fillHeightPercent: 100, lip,
    recessedBorder: { enabled: true, depthMm: 5, widthMm: 5, fullDepth: false, edgeWidthMm: 3 },
  });
  for (const content of [{ text: "Text" }, { text: "", artwork: logo, widthMm: 10 }]) {
    doc.spec.surfaceTexts = [];
    const fresh = surfaceTextSchema.parse({ id: "mark", font: "helvetiker", position: { x: 0, y: 0 }, ...content });
    const mark = placeSurfaceTextOnSurface(doc.spec, fresh, surfaceTextObstacles(doc.spec, [], [], []));
    expect(mark).not.toBe(fresh);
    doc.spec.surfaceTexts = [mark];
    const model = prepareModelExport(doc, "stl");
    const { value } = await getHandler()(model.buildRequest, context());
    expect(value.textMeshes).toHaveLength(1);
    expect(model.serialize(value).byteLength).toBeGreaterThan(84);
  }
});

it("keeps an engraving on the original depth section when a stepped pocket is mirrored", async () => {
  const doc = fixture(true, false, "deboss");
  const host = doc.cutouts[0], mark = doc.spec.surfaceTexts[0];
  host.split = {
    boundary: [{ x: 0, y: -15 }, { x: 0, y: 15 }],
    depths: [{ mode: "mm", value: 8 }, { mode: "mm", value: 5 }],
  };
  mark.position = seatCenter(host, 0, doc.shapes);
  const start = commitBinDoc(INITIAL_BIN_STATE, { spec: doc.spec, cutouts: [host], fingerHoles: [] }, "Start");
  const next = binReducer(start, { type: "UPDATE_CUTOUT", id: host.id, patch: { mirrored: true } });
  expect(next.cutouts[0].mirrored).toBe(true);
  expect(next.spec.surfaceTexts[0].position).toEqual(seatCenter(next.cutouts[0], 0, doc.shapes));
  const model = prepareModelExport({ ...doc, cutouts: next.cutouts, spec: next.spec }, "stl");
  const { value } = await getHandler()(model.buildRequest, context());
  expect(value.artworkMetrics?.[0].z).toBeCloseTo(20);
});

it("uses the active channel color for matched lettering in preview and 3MF, restoring ordinary colors when paused", async () => {
  const doc = fixture(true, false, "raised");
  const { shape, cutout } = createBasicPocket("rectangle", { x: -36, y: -12 }, { x: 36, y: 12 }, "channel")!;
  doc.shapes = [shape];
  doc.cutouts = [{ ...cutout, matchBorderDepth: true, depth: { mode: "mm", value: 8 } }];
  doc.spec.recessedBorder = { enabled: true, depthMm: 8, widthMm: 5, fullDepth: false };
  const mark = doc.spec.surfaceTexts[0];
  mark.pocket!.id = cutout.id;
  mark.ink = "surface";
  const materials: BinMaterials = {
    ...DEFAULT_BIN_MATERIALS, colorStackingRim: false, colorPocketFloors: true,
    binColor: "#222222", pocketFloorColor: "#AA0000", recessFloorColor: "#00AA00",
  };
  doc.materials = materials;
  const color = () => artworkColor(mark, doc.spec, materials, materials.binColor, doc.cutouts);
  expect(color()).toBe("#00AA00");
  const model = prepareModelExport(doc, "3mf-multicolor");
  const { value } = await getHandler()(model.buildRequest, context());
  const xml = strFromU8(unzipSync(model.serialize(value))["3D/3dmodel.model"]);
  expect(xml).toContain("#00AA00");
  expect(xml).not.toContain("#AA0000");
  const floor = xml.match(/name="[^"]*recessed floor"[^>]*pindex="(\d+)"/);
  expect(floor).toBeTruthy();
  expect(xml.match(/name="Text: P"[^>]*pindex="(\d+)"/)?.[1]).toBe(floor![1]);
  doc.cutouts[0].matchBorderDepth = false;
  expect(color()).toBe("#AA0000");
  doc.cutouts[0].matchBorderDepth = true;
  doc.spec.recessedBorder.enabled = false;
  expect(color()).toBe("#AA0000");
  materials.colorPocketFloors = false;
  expect(color()).toBe("#222222");
  doc.spec.recessedBorder.enabled = true;
  expect(color()).toBe("#00AA00");
  mark.ink = "#123456";
  expect(color()).toBe("#123456");
});
