import { parseCutoutPlacement, tracedShapeSchema } from "./cutout";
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
