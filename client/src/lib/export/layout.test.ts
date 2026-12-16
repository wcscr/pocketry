import { version } from "../../../../package.json";
import { fingerHoleSchema, parseCutoutPlacement, type TracedShape } from "@shared/gridfinity/cutout";
import { binFootprintMm } from "@shared/gridfinity/standard";
import { parseBinSpec } from "@shared/gridfinity/types";
import { signedArea } from "@shared/geometry/rings";
import { describe, expect, it } from "vitest";

import { generateLayoutDXF, generateLayoutSVG, layoutRingsMm } from "./layout";

function rectShape(id: string, width: number, height: number): TracedShape {
  const hw = width / 2;
  const hh = height / 2;
  return {
    id,
    name: id,
    outlineMm: [
      {
        outer: [
          { x: -hw, y: -hh },
          { x: hw, y: -hh },
          { x: hw, y: hh },
          { x: -hw, y: hh },
        ],
        holes: [],
      },
    ],
    bboxMm: { minX: -hw, minY: -hh, maxX: hw, maxY: hh },
    pointCount: 4,
    sourceMmPerPx: 0.2,
  };
}

const SPEC = parseBinSpec({ gridX: 2, gridY: 3, heightUnits: 6, fill: "solid" });
const SHAPE = rectShape("s1", 30, 10);
const BY_ID = new Map([[SHAPE.id, SHAPE]]);

function cutout(extra: Record<string, unknown> = {}) {
  return parseCutoutPlacement({
    id: "c1",
    shapeId: "s1",
    position: { x: 5, y: -8 },
    ...extra,
  });
}

describe("layoutRingsMm", () => {
  it.each([150, 671.5])("exports a diameter %s round opening with chord error below 0.01 mm", async (diameterMm) => {
    const hole = fingerHoleSchema.parse({ id: "large", center: { x: 0, y: 0 }, diameterMm });
    const ring = layoutRingsMm(SPEC, [], BY_ID, [hole])[1];
    expect(ring.length).toBeGreaterThan(64);
    for (let i = 0; i < ring.length; i++) {
      const next = ring[(i + 1) % ring.length];
      expect(diameterMm / 2 - Math.hypot((ring[i].x + next.x) / 2, (ring[i].y + next.y) / 2))
        .toBeLessThanOrEqual(0.01 + 1e-9);
    }
    const svg = await generateLayoutSVG(SPEC, [], BY_ID, [hole]);
    const dxf = await generateLayoutDXF(SPEC, [], BY_ID, [hole]);
    expect(svg.match(/ L /g)!.length).toBeGreaterThan(ring.length);
    expect(svg).toContain(`<!-- Designed with Pocketry ${version} -->`);
    expect(dxf).toContain(`999\nDesigned with Pocketry ${version}\n`);
    expect(dxf).toContain(`90\n${ring.length}\n`);
  });

  it("exports the actual L footprint instead of its bounding rectangle", () => {
    const shaped = parseBinSpec({
      ...SPEC,
      gridX: 2,
      gridY: 2,
      footprint: {
        kind: "custom",
        cells: [{ x: 0, y: 0 }, { x: 1, y: 0 }, { x: 0, y: 1 }],
      },
    });
    const footprint = layoutRingsMm(shaped, [], BY_ID)[0];
    expect(footprint.some((point) => point.x < 5 && point.y > 5)).toBe(true);
    expect(Math.abs(signedArea(footprint))).toBeLessThan(
      binFootprintMm(2) * binFootprintMm(2) * 0.8,
    );
  });

  it("emits the footprint plus each pocket and independent finger access ring", () => {
    const rings = layoutRingsMm(SPEC, [cutout()], BY_ID, [
      {
        id: "f1",
        center: { x: 18, y: 0 },
        diameterMm: 18,
        kind: "straight",
        depthMm: 12,
        topFilletMm: 0,
        bottomFilletMm: 0,
      },
      {
        id: "f2",
        kind: "oblong-deep-scoop",
        center: { x: -18, y: 0 },
        diameterMm: 10,
        depthMm: 24,
        lengthMm: 30,
        rotationDeg: 90,
        topFilletMm: 0,
        bottomFilletMm: 0,
      },
    ]);
    // footprint + outline + hole circle + scoop circle
    expect(rings).toHaveLength(4);

    // Footprint bbox matches the bin exactly, centred on the origin.
    const xs = rings[0].map((p) => p.x);
    const ys = rings[0].map((p) => p.y);
    expect(Math.max(...xs)).toBeCloseTo(binFootprintMm(2) / 2, 9);
    expect(Math.min(...ys)).toBeCloseTo(-binFootprintMm(3) / 2, 9);
    // Footprint area ≈ w·l − corner deficit (r = 3.75): sanity via bounds.
    expect(Math.abs(signedArea(rings[0]))).toBeGreaterThan(
      binFootprintMm(2) * binFootprintMm(3) * 0.98,
    );

    // The pocket ring is the placed rectangle (y-up bin frame).
    const pocket = rings[1];
    const px = pocket.map((p) => p.x);
    const py = pocket.map((p) => p.y);
    expect(Math.min(...px)).toBeCloseTo(5 - 15, 9);
    expect(Math.max(...px)).toBeCloseTo(5 + 15, 9);
    expect(Math.min(...py)).toBeCloseTo(-8 - 5, 9);
  });

  it("skips dangling shape references", () => {
    const rings = layoutRingsMm(SPEC, [cutout({ shapeId: "ghost" })], BY_ID);
    expect(rings).toHaveLength(1); // footprint only
  });
});

describe("generateLayoutDXF", () => {
  it("writes one closed LWPOLYLINE per ring in millimetres", async () => {
    const dxf = await generateLayoutDXF(SPEC, [cutout()], BY_ID);
    expect(dxf.match(/LWPOLYLINE/g)).toHaveLength(2);
    expect(dxf).toContain("millimetres, bin top view");
    // Layout exports need the same complete document as Trace for CAD imports.
    for (const name of ["TABLES", "BLOCKS", "OBJECTS"]) {
      expect(dxf).toContain(`  0\nSECTION\n  2\n${name}\n`);
    }
    expect(dxf).toContain("*Model_Space");
    expect(dxf).toContain("ACAD_GROUP");
    // A pocket vertex in bin-frame mm survives untransformed: x = 5+15 = 20.
    expect(dxf).toContain("20.000000");
    expect(dxf.endsWith("EOF\n")).toBe(true);
  });
});

describe("generateLayoutSVG", () => {
  it("is sized in real millimetres with the y-flip applied once", async () => {
    const svg = await generateLayoutSVG(SPEC, [cutout()], BY_ID);
    expect(svg).toContain(`width="${binFootprintMm(2)}mm"`);
    expect(svg).toContain(`height="${binFootprintMm(3)}mm"`);
    expect(svg.match(/<path /g)).toHaveLength(2);
    // Bin-frame (20, -13) → view (20 + 41.75, 62.75 + 13) = (61.75, 75.75).
    expect(svg).toContain("61.7500 75.7500");
  });
});


it.each(["flat-ended-scoop", "flat-ended-straight"] as const)("exports %s as a rectangle at its saved position and rotation", (kind) => {
  const rings = layoutRingsMm(SPEC, [], BY_ID, [{
    id: "flat", kind, center: { x: 5, y: -8 },
    diameterMm: 16, lengthMm: 40, depthMm: 25, rotationDeg: 90,
    topFilletMm: 0, bottomFilletMm: 0,
  }]);
  expect(rings).toHaveLength(2);
  const ring = rings[1];
  expect(ring).toHaveLength(4);
  expect(Math.abs(signedArea(ring))).toBeCloseTo(640, 8);
  expect(Math.min(...ring.map(p => p.x))).toBeCloseTo(-3, 8);
  expect(Math.max(...ring.map(p => p.x))).toBeCloseTo(13, 8);
  expect(Math.min(...ring.map(p => p.y))).toBeCloseTo(-28, 8);
  expect(Math.max(...ring.map(p => p.y))).toBeCloseTo(12, 8);
});

it("exports the exact arbitrary footprint to SVG without subtracting a grid gap", async () => {
  const spec = parseBinSpec({ gridX: 1, gridY: 1, heightUnits: 1, lip: "none", flatBottom: true, arbitrarySizeMm: { width: 171.2, length: 29.7 } });
  const svg = await generateLayoutSVG(spec, [], new Map());
  expect(svg).toContain('width="171.2mm"'); expect(svg).toContain('height="29.7mm"');
  const outer = layoutRingsMm(spec, [], new Map())[0];
  expect(Math.max(...outer.map(p => p.x)) - Math.min(...outer.map(p => p.x))).toBeCloseTo(171.2, 8);
});
