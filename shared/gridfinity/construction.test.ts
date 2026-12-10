import { fingerHoleSchema, parseCutoutPlacement, tracedShapeSchema } from "./cutout";
import { describe, expect, it } from "vitest";
import { DEFAULT_REFINED_MAGNETS, refinedMagnetSchema } from "./construction";
import { parseBinSpec } from "./types";
import { validateBinSpec, validateLayout } from "./validate";
import { parseProjectDoc, PROJECT_SCHEMA_VERSION } from "./project";
const refinedConstructionPreset = () => ({ magnetHoles: true, magnetStyle: "refined" as const, refinedMagnet: { ...DEFAULT_REFINED_MAGNETS } });
describe("refined construction settings", () => {
  it("rejects unsupported pitch, conflicting bores, insufficient roof and malformed dimensions", () => {
    for (const [patch, code] of [
      [{ gridPitch: "half" as const }, "refined-magnet-pitch"],
      [{ screwHoles: true }, "refined-magnet-conflict"],
      [{ magnetCrushRibs: true }, "refined-magnet-conflict"],
      [{ refinedMagnet: { ...DEFAULT_REFINED_MAGNETS, thicknessMm: 3.5, captiveHeightMm: 1.2 } }, "refined-magnet-roof"],
    ] as const) {
      const spec = parseBinSpec({ gridX: 2, gridY: 2, heightUnits: 3, ...refinedConstructionPreset(), ...patch });
      expect(validateBinSpec(spec).issues).toContainEqual(expect.objectContaining({ code, severity: "error" }));
    }
    expect(refinedMagnetSchema.safeParse({ diameterMm: NaN }).success).toBe(false);
    expect(refinedMagnetSchema.safeParse({ captiveHeightMm: 0 }).success).toBe(false);
  });
  it("defaults to the print-checked 6 × 2 mm side-entry settings", () => {
    expect(DEFAULT_REFINED_MAGNETS).toEqual({ diameterMm: 6.25, thicknessMm: 2.1, captiveHeightMm: .4,
      sideAccess: "right", easyRelease: "auto", cornerOnly: true, crushDepthMm: .15 });
  });
  it("migrates the preceding project without enabling new geometry, and saves explicit preferences", () => {
    const spec = parseBinSpec({ gridX: 2, gridY: 1, heightUnits: 3, lipNotches: true });
    const legacy = parseProjectDoc({ schemaVersion: 68, shapes: [], cutouts: [], fingerHoles: [], spec });
    expect(legacy?.spec).toEqual(spec);
    expect(legacy?.schemaVersion).toBe(PROJECT_SCHEMA_VERSION);
    expect(legacy?.spec.magnetStyle).toBeUndefined();
    const explicit = parseBinSpec({ ...spec, ...refinedConstructionPreset() });
    const current = parseProjectDoc({ ...legacy, schemaVersion: PROJECT_SCHEMA_VERSION, spec: explicit,
      history: { index: 1, stack: [spec, explicit].map(spec => ({ label: "Construction", doc: { spec, cutouts: [], fingerHoles: [] } })) } })!;
    expect(current.history!.stack[1].doc.spec.refinedMagnet).toEqual(DEFAULT_REFINED_MAGNETS);
    expect(parseProjectDoc(JSON.parse(JSON.stringify(current)))).toEqual(current);
  });
});

it("retains inactive socket settings on flat and peg bottoms", () => {
  for (const bottom of [{ flatBottom: true }, { pegBottom: { diameterMm: 4.8, lengthMm: 4, underside: "flat" as const } }]) {
    const spec = parseBinSpec({ gridX: 2, gridY: 1, heightUnits: 3, lip: "none", ...bottom,
      magnetHoles: true, magnetStyle: "refined", screwHoles: true, magnetCrushRibs: true });
    expect(validateBinSpec(spec).issues.filter(issue => issue.code.startsWith("refined-"))).toEqual([]);
  }
});

it("validates actual cut floors for refined magnets, including split and raised pockets", () => {
  const shape = tracedShapeSchema.parse({ id: "tool", name: "Gauge", sourceMmPerPx: 1, pointCount: 4,
    outlineMm: [{ outer: [{ x: -5, y: -5 }, { x: 5, y: -5 }, { x: 5, y: 5 }, { x: -5, y: 5 }], holes: [] }],
    bboxMm: { minX: -5, maxX: 5, minY: -5, maxY: 5 } });
  const shapes = new Map([[shape.id, shape]]);
  const spec = parseBinSpec({ gridX: 2, gridY: 2, heightUnits: 4, ...refinedConstructionPreset() });
  const through = { mode: "through" } as const;
  const blind = { mode: "remaining", floorThicknessMm: 7 } as const;
  const cut = parseCutoutPlacement({ id: "gauge", shapeId: shape.id, position: { x: 0, y: 0 }, depth: through });
  const split = { boundary: [{ x: -5, y: 0 }, { x: 5, y: 0 }], depths: [blind, through] };
  function conflict(patch: Record<string, unknown>, settings = spec) {
    const issues = validateLayout(settings, [parseCutoutPlacement({ ...cut, ...patch })], shapes);
    return issues.find(issue => issue.code === "refined-magnet-pocket");
  }
  expect(conflict({})).toMatchObject({ severity: "error", cutoutIds: [cut.id] });
  expect(conflict({ depth: blind, split })).toBeDefined();
  expect(conflict({ split: { ...split, depths: [blind, blind] } })).toBeUndefined();
  expect(conflict({ role: "hole" })).toBeUndefined();
  expect(conflict({ elevationMm: 7 })).toBeUndefined();
  expect(conflict({ elevationMm: 0 })).toBeDefined();
  expect(conflict({ depth: { mode: "remaining", floorThicknessMm: 6.9 } })).toBeDefined();
  expect(conflict({ depth: blind })).toBeUndefined();
  expect(conflict({}, parseBinSpec({ ...spec, magnetStyle: "standard" }))).toBeUndefined();
  expect(conflict({}, parseBinSpec({ ...spec, flatBottom: true }))).toBeUndefined();
});

describe("finger access over refined magnet hardware", () => {
  const spec = parseBinSpec({ gridX: 1, gridY: 1, heightUnits: 2, fill: "solid", lip: "none", ...refinedConstructionPreset() });
  const finger = fingerHoleSchema.parse({ id: "finger", kind: "straight", diameterMm: 11, depthMm: 12, center: { x: 13, y: 13 } });
  function conflict(patch: Partial<typeof finger>, bin = spec) {
    return validateLayout(bin, [], new Map(), [{ ...finger, ...patch }]).find(issue => issue.code === "refined-magnet-finger");
  }
  it("blocks the reported cut, permits a 1.2 mm roof and leaves clear or inactive placements alone", () => {
    expect(conflict({})).toMatchObject({ severity: "error", fingerHoleIds: [finger.id] });
    expect(conflict({ depthMm: 10.2 })).toBeUndefined();
    expect(conflict({ depthMm: 10.21 })).toBeDefined();
    expect(conflict({ center: { x: 0, y: 0 } })).toBeUndefined();
    expect(conflict({}, { ...spec, magnetStyle: "standard" })).toBeUndefined();
    expect(conflict({}, { ...spec, magnetHoles: false })).toBeUndefined();
    expect(conflict({}, { ...spec, flatBottom: true })).toBeUndefined();
    expect(conflict({ depthMm: 10.2 }, { ...spec, refinedMagnet: { ...DEFAULT_REFINED_MAGNETS, thicknessMm: 2.5 } })).toBeDefined();
  });
  it("checks the entry side and the optional removal slot even when the opening misses the bore", () => {
    const opening = { diameterMm: 6, center: { x: 18.9, y: 17.9 } };
    expect(conflict(opening)).toBeDefined();
    expect(conflict(opening, { ...spec, refinedMagnet: { ...DEFAULT_REFINED_MAGNETS, sideAccess: "left" } })).toBeDefined();
    const rightOnly = { diameterMm: 6, center: { x: 13, y: 20 } };
    expect(conflict(rightOnly)).toBeDefined();
    expect(conflict(rightOnly, { ...spec, refinedMagnet: { ...DEFAULT_REFINED_MAGNETS, sideAccess: "left" } })).toBeUndefined();
    const relief = { diameterMm: 6, center: { x: 13, y: 5.5 } };
    expect(conflict(relief)).toBeDefined();
    expect(conflict(relief, { ...spec, refinedMagnet: { ...DEFAULT_REFINED_MAGNETS, easyRelease: "off" } })).toBeUndefined();
  });
  it("checks rotated slots and observes corner-only placement on a custom footprint", () => {
    const slot = { kind: "flat-ended-straight" as const, diameterMm: 6, lengthMm: 42, center: { x: 0, y: 0 } };
    expect(conflict(slot)).toBeUndefined();
    expect(conflict({ ...slot, rotationDeg: 45 })).toBeDefined();
    const bin = parseBinSpec({ ...spec, gridX: 2, gridY: 2,
      footprint: { kind: "custom", cells: [{ x: 0, y: 0 }, { x: 0, y: 1 }, { x: 1, y: 0 }] } });
    const inner = { center: { x: -8, y: -8 }, diameterMm: 6 };
    expect(conflict(inner, bin)).toBeUndefined();
    expect(conflict(inner, { ...bin, refinedMagnet: { ...DEFAULT_REFINED_MAGNETS, cornerOnly: false } })).toBeDefined();
  });
});
