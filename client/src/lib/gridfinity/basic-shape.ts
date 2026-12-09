import type { Point } from "@shared/geometry/types";
import { parseCutoutPlacement, type TracedShape } from "@shared/gridfinity/cutout";
import { normalizeOutline, outlineBounds, outlinePointCount } from "@/lib/geometry/outline";

export type BasicPocketShape = "rectangle" | "square" | "circle";
export type ParametricBasicPocketShape = "rectangle" | "rounded-rectangle" | "circle";
export const BASIC_POCKET_LABELS: Record<BasicPocketShape | ParametricBasicPocketShape, string> = {
  rectangle: "Rectangle",
  "rounded-rectangle": "Rounded rectangle",
  square: "Square",
  circle: "Circle",
};

function circleRing(radiusMm: number): Point[] {
  // <= 0.02 mm chord error; multiples of four preserve exact cardinal dimensions.
  const segments = Math.max(32, 4 * Math.ceil(Math.PI / Math.acos(Math.max(-1, 1 - 0.02 / Math.max(radiusMm, 0.02))) / 4));
  return Array.from({ length: segments }, (_, index) => ({
    x: radiusMm * Math.cos(index * 2 * Math.PI / segments),
    y: radiusMm * Math.sin(index * 2 * Math.PI / segments),
  }));
}

function roundedRectangleRing(widthMm: number, lengthMm: number, cornerRadiusMm: number): Point[] {
  const halfWidth = widthMm / 2;
  const halfLength = lengthMm / 2;
  const r = cornerRadiusMm;
  const cx = halfWidth - r;
  const cy = halfLength - r;
  const arcSegments = Math.min(
    64,
    Math.max(4, Math.ceil((Math.PI / 2) / Math.acos(Math.max(-1, 1 - 0.02 / Math.max(r, 0.02))))),
  );
  const corners = [
    { x: cx, y: -cy, start: -Math.PI / 2 },
    { x: cx, y: cy, start: 0 },
    { x: -cx, y: cy, start: Math.PI / 2 },
    { x: -cx, y: -cy, start: Math.PI },
  ];
  const points: Point[] = [];
  const pushPoint = (point: Point) => {
    const prev = points.at(-1);
    if (prev && Math.hypot(point.x - prev.x, point.y - prev.y) < 1e-9) return;
    points.push(point);
  };
  for (const corner of corners) {
    for (let step = 0; step <= arcSegments; step++) {
      const angle = corner.start + (step / arcSegments) * (Math.PI / 2);
      pushPoint({
        x: corner.x + r * Math.cos(angle),
        y: corner.y + r * Math.sin(angle),
      });
    }
  }
  if (points.length > 1 && Math.hypot(points[0].x - points.at(-1)!.x, points[0].y - points.at(-1)!.y) < 1e-9) {
    points.pop();
  }
  return points;
}

export type ParametricBasicPocketSpec =
  | { shape: "rectangle"; widthMm: number; lengthMm: number }
  | { shape: "rounded-rectangle"; widthMm: number; lengthMm: number; cornerRadiusMm: number }
  | { shape: "circle"; diameterMm: number };

/** Build a centered millimeter TracedShape for a parametric rectangle, rounded rectangle, or circle pocket. */
export function createParametricBasicShape(spec: ParametricBasicPocketSpec, id: string, name?: string): TracedShape {
  let outer: Point[];
  if (spec.shape === "circle") {
    if (!Number.isFinite(spec.diameterMm) || spec.diameterMm < 1) {
      throw new Error("Circle pocket diameterMm must be at least 1 mm.");
    }
    outer = circleRing(spec.diameterMm / 2);
  } else {
    if (!Number.isFinite(spec.widthMm) || !Number.isFinite(spec.lengthMm) || spec.widthMm < 1 || spec.lengthMm < 1) {
      throw new Error("Basic pocket widthMm and lengthMm must be at least 1 mm.");
    }
    if (spec.shape === "rounded-rectangle") {
      const maxRadius = Math.min(spec.widthMm, spec.lengthMm) / 2;
      if (!Number.isFinite(spec.cornerRadiusMm) || spec.cornerRadiusMm <= 0 || spec.cornerRadiusMm > maxRadius + 1e-9) {
        throw new Error(`Rounded rectangle cornerRadiusMm must be greater than 0 and at most ${Math.round(maxRadius * 1000) / 1000} mm.`);
      }
      outer = roundedRectangleRing(spec.widthMm, spec.lengthMm, Math.min(spec.cornerRadiusMm, maxRadius));
    } else {
      const halfWidth = spec.widthMm / 2;
      const halfLength = spec.lengthMm / 2;
      outer = [
        { x: -halfWidth, y: -halfLength },
        { x: halfWidth, y: -halfLength },
        { x: halfWidth, y: halfLength },
        { x: -halfWidth, y: halfLength },
      ];
    }
  }
  const outlineMm = normalizeOutline([{ outer, holes: [] }]);
  return {
    id,
    name: name ?? `${BASIC_POCKET_LABELS[spec.shape]} pocket`,
    outlineMm,
    bboxMm: outlineBounds(outlineMm)!,
    pointCount: outlinePointCount(outlineMm),
    source: "basic-shape",
    sourceMmPerPx: null,
  };
}

/** Opposite-corner rectangles/squares; circles are drawn from centre to edge. */
export function basicPocketDimensions(kind: BasicPocketShape, start: Point, end: Point) {
  const dx = end.x - start.x;
  const dy = end.y - start.y;
  const diameter = 2 * Math.hypot(dx, dy);
  const side = Math.max(Math.abs(dx), Math.abs(dy));
  const width = kind === "circle" ? diameter : kind === "square" ? side : Math.abs(dx);
  const length = kind === "circle" ? diameter : kind === "square" ? side : Math.abs(dy);
  return {
    width, length,
    position: kind === "circle" ? { ...start } : {
      x: start.x + (dx < 0 ? -1 : 1) * width / 2,
      y: start.y + (dy < 0 ? -1 : 1) * length / 2,
    },
  };
}

/** Creates ordinary pocket data in mm. It never places other objects or grows the bin. */
export function createBasicPocket(kind: BasicPocketShape, start: Point, end: Point, id: string) {
  const { width, length, position } = basicPocketDimensions(kind, start, end);
  if (![width, length, position.x, position.y].every(Number.isFinite) || width < 1 || length < 1) return null;
  const halfWidth = width / 2;
  const halfLength = length / 2;
  const outer = kind === "circle"
    ? circleRing(halfWidth)
    : [{ x: -halfWidth, y: -halfLength }, { x: halfWidth, y: -halfLength },
      { x: halfWidth, y: halfLength }, { x: -halfWidth, y: halfLength }];
  const outlineMm = normalizeOutline([{ outer, holes: [] }]);
  const shape: TracedShape = {
    id, name: `${BASIC_POCKET_LABELS[kind]} pocket`, outlineMm,
    bboxMm: outlineBounds(outlineMm)!, pointCount: outlinePointCount(outlineMm),
    source: "basic-shape", sourceMmPerPx: null,
  };
  const cutout = parseCutoutPlacement({
    id: `cutout-${id}`, shapeId: id, position,
    aspectRatioLocked: kind !== "rectangle",
    // Preserve the drawn dimensions and sharp corners until explicitly edited.
    clearanceMm: 0, cornerRoundMm: 0, topFilletMm: 0, bottomFilletMm: 0,
  });
  return { shape, cutout };
}
