import { z } from "zod";

import { minAreaObb } from "../geometry/obb";
import { distanceToSegment, pointInRing, ringBounds, signedArea } from "../geometry/rings";
import type { Bounds, Outline, Point, Ring } from "../geometry/types";
import {
  effectiveFingerHoleTopFilletMm,
  elongatedFingerHoleEndpoints,
  fingerHoleSchema,
  MIN_OBLONG_DEEP_SCOOP_SPAN_MM,
  parseCutoutPlacement,
  signedDistanceToInterior,
  tracedShapeSchema,
  transformOutlinePlacement,
  type FingerHole,
  type TracedShape,
} from "./cutout";
import { infillTopZ } from "./fill";
import { projectDocSchema, PROJECT_SCHEMA_VERSION, type ProjectDoc } from "./project";
import {
  BASE_HEIGHT,
  BASE_GAP_MM,
  BASE_PROFILE_HEIGHT,
  binFootprintMm,
  binTotalHeightMm,
  D_WALL,
  GRID_DIMENSIONS_MM,
  HEIGHT_UNIT_MM,
  STACKING_LIP_DEPTH,
  STACKING_LIP_SUPPORT_HEIGHT,
} from "./standard";
import { MAX_GRID, MAX_HEIGHT_UNITS, parseBinSpec, type BinSpec } from "./types";
import { validateBinSpec, validateLayout, type ValidationIssue } from "./validate";

const pointSchema = z.object({ x: z.number().finite(), y: z.number().finite() }).strict();

export const svgFingerAccessOptionsSchema = z.object({
  /**
   * "auto" (default) replicates Pocketry's sample patterns: one crossing
   * oblong-deep-scoop across a graspable section. For elongated tools, try
   * an end deep-scoop, then a wider search for a crossing on a narrow shaft.
   * Omit access if none fits. "sides"/"ends"/"both" place round cutouts along the object's OBB
   * axes. "none" omits access. "custom" uses exact bin-local centers.
   */
  placement: z.enum(["auto", "sides", "ends", "both", "none", "custom"]).default("auto"),
  diameterMm: z.number().finite().min(6).max(80).optional(),
  /** How far a round side/end cutout extends past the cleared silhouette. */
  extensionMm: z.number().finite().positive().max(80).default(4),
  /** Depth below the pocket deck, leaving at least the pocket's floor. */
  depthMm: z.number().finite().min(1).max(120).optional(),
  /** Custom centers are bin-local, y-up millimeters and are never translated. */
  centers: z.array(pointSchema).min(1).max(32).optional(),
}).strict().superRefine((access, context) => {
  if (access.placement === "custom" && !access.centers) {
    context.addIssue({ code: z.ZodIssueCode.custom, path: ["centers"], message: "Custom finger access requires centers in bin-local millimeters." });
  }
  if (access.placement !== "custom" && access.centers) {
    context.addIssue({ code: z.ZodIssueCode.custom, path: ["centers"], message: "Finger centers require placement: custom." });
  }
});

/** One upright SVG pocket; source geometry is already calibrated in millimeters. */
export const svgBinOptionsSchema = z.object({
  objectDepthMm: z.number().finite().positive().max(280),
  /** Highest part above the floor, including features outside the pocket body. */
  objectHeightMm: z.number().finite().positive().max(280).optional(),
  clearanceMm: z.number().finite().min(0).max(5).default(0.3),
  depthClearanceMm: z.number().finite().min(0).max(5).default(0.2),
  stackingClearanceMm: z.number().finite().min(0).max(20).default(0.8),
  /** Native Pocketry base is 7 mm; never expose its 4.75 mm socket profile. */
  minimumFloorMm: z.number().finite().min(BASE_PROFILE_HEIGHT + 1.2).max(100).default(BASE_HEIGHT),
  /** An explicit CCW rotation overrides automatic orientation search. */
  rotationDeg: z.number().finite().optional(),
  autoRotate: z.boolean().default(true),
  gridX: z.number().int().min(1).max(MAX_GRID).optional(),
  gridY: z.number().int().min(1).max(MAX_GRID).optional(),
  /** Exported bins use only whole 7 mm units, including explicit heights. */
  heightUnits: z.number().int().min(1).max(MAX_HEIGHT_UNITS).optional(),
  fingerAccess: svgFingerAccessOptionsSchema.prefault({}),
  lip: z.enum(["standard", "none"]).default("standard"),
  name: z.string().trim().min(1).max(80).optional(),
}).strict().superRefine((options, context) => {
  if (options.objectHeightMm !== undefined && options.objectHeightMm < options.objectDepthMm) {
    context.addIssue({ code: z.ZodIssueCode.custom, path: ["objectHeightMm"], message: "Object height must include the entire pocket body depth." });
  }
  const effectiveDiameter = options.fingerAccess.diameterMm ?? 18;
  if (!["none", "custom"].includes(options.fingerAccess.placement)
      && options.fingerAccess.extensionMm + options.clearanceMm >= effectiveDiameter) {
    context.addIssue({ code: z.ZodIssueCode.custom, path: ["fingerAccess", "extensionMm"], message: "Finger extension plus clearance must be smaller than its diameter so the opening meets the object." });
  }
});

export type SvgBinOptionsInput = z.input<typeof svgBinOptionsSchema>;
export type SvgBinOptions = z.infer<typeof svgBinOptionsSchema>;

export interface SvgBinSummary {
  gridX: number;
  gridY: number;
  heightUnits: number;
  dimensionsMm: { widthMm: number; lengthMm: number; heightToRimMm: number; totalHeightMm: number };
  objectDimensionsMm: { widthMm: number; lengthMm: number };
  rotationDeg: number;
  pocketPositionMm: Point;
  pocketDepthMm: number;
  floorZMm: number;
  deckZMm: number;
  objectTopZMm: number;
  /** Nominal 7 mm Gridfinity mating plane; lip height is not credited as clearance. */
  stackingPlaneZMm: number;
  stackingClearanceMm: number;
  fingerPlacement: SvgBinOptions["fingerAccess"]["placement"];
  fingerKind?: FingerHole["kind"];
  fingerCentersMm: Point[];
  warnings: string[];
}

export interface SvgBinPlan {
  project: ProjectDoc;
  summary: SvgBinSummary;
}

const EPSILON = 1e-7;
const PROTECTED_LAYOUT_CODES = new Set([
  "lip-collision", "finger-hole-lip-collision", "lip-support-clipped", "finger-hole-outside",
]);
const AUTO_FINGER_OMITTED_WARNING =
  "Automatic finger access was omitted because no clean crossing slot or end scoop fit this outline within the bin; add finger access manually if needed.";

function outlineBounds(outline: Outline): Bounds {
  const bounds = outline.map(part => ringBounds(part.outer)).filter((bound): bound is Bounds => bound !== null);
  if (!bounds.length) throw new Error("The SVG silhouette has no area.");
  return {
    minX: Math.min(...bounds.map(bound => bound.minX)), minY: Math.min(...bounds.map(bound => bound.minY)),
    maxX: Math.max(...bounds.map(bound => bound.maxX)), maxY: Math.max(...bounds.map(bound => bound.maxY)),
  };
}

function rotate(point: Point, degrees: number): Point {
  const radians = degrees * Math.PI / 180;
  return { x: point.x * Math.cos(radians) - point.y * Math.sin(radians), y: point.x * Math.sin(radians) + point.y * Math.cos(radians) };
}

function rotatedBounds(points: readonly Point[], degrees: number): Bounds {
  const radians = degrees * Math.PI / 180;
  const cos = Math.cos(radians), sin = Math.sin(radians);
  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
  for (const point of points) {
    const x = point.x * cos - point.y * sin;
    const y = point.x * sin + point.y * cos;
    if (x < minX) minX = x;
    if (x > maxX) maxX = x;
    if (y < minY) minY = y;
    if (y > maxY) maxY = y;
  }
  if (!Number.isFinite(minX)) throw new Error("The SVG silhouette has no area.");
  return { minX, minY, maxX, maxY };
}

function rotateOutline(outline: Outline, degrees: number): Outline {
  return outline.map(part => ({ outer: part.outer.map(point => rotate(point, degrees)), holes: part.holes.map(ring => ring.map(point => rotate(point, degrees))) }));
}

/** Intersections with actual outer edges, avoiding a bounding-box-only grip in empty concavities. */
function crossSection(rings: readonly Ring[], axis: "x" | "y", coordinate: number): number[] {
  const other = axis === "x" ? "y" : "x";
  const values: number[] = [];
  for (const ring of rings) for (let index = 0; index < ring.length; index++) {
    const start = ring[index], end = ring[(index + 1) % ring.length];
    if (Math.abs(start[axis] - end[axis]) < EPSILON) {
      if (Math.abs(coordinate - start[axis]) < EPSILON) values.push(start[other], end[other]);
      continue;
    }
    const fraction = (coordinate - start[axis]) / (end[axis] - start[axis]);
    if (fraction >= 0 && fraction <= 1) values.push(start[other] + fraction * (end[other] - start[other]));
  }
  return values;
}

/** Even-odd scanline solid intervals along the orthogonal axis at `coordinate`. */
function solidIntervals(rings: readonly Ring[], axis: "x" | "y", coordinate: number): [number, number][] {
  const other = axis === "x" ? "y" : "x";
  const values: number[] = [];
  for (const ring of rings) {
    for (let index = 0; index < ring.length; index++) {
      const start = ring[index];
      const end = ring[(index + 1) % ring.length];
      const a = start[axis];
      const b = end[axis];
      if ((a <= coordinate && b > coordinate) || (b <= coordinate && a > coordinate)) {
        const fraction = (coordinate - a) / (b - a);
        values.push(start[other] + fraction * (end[other] - start[other]));
      }
    }
  }
  values.sort((left, right) => left - right);
  const intervals: [number, number][] = [];
  for (let index = 0; index + 1 < values.length; index += 2) {
    const min = values[index];
    const max = values[index + 1];
    if (max - min > EPSILON) intervals.push([min, max]);
  }
  return intervals;
}

function bandCrossExtent(rings: readonly Ring[], xCenter: number, halfWidth: number) {
  const centerIntervals = solidIntervals(rings, "x", xCenter);
  if (centerIntervals.length !== 1) return null;
  const [centerMin, centerMax] = centerIntervals[0];
  let minY = centerMin;
  let maxY = centerMax;
  let maxIntervals = 1;
  for (const frac of [-1, -0.5, 0.5, 1]) {
    const intervals = solidIntervals(rings, "x", xCenter + frac * halfWidth);
    if (intervals.length === 0) return null;
    maxIntervals = Math.max(maxIntervals, intervals.length);
    for (const [lo, hi] of intervals) {
      if (lo < minY) minY = lo;
      if (hi > maxY) maxY = hi;
    }
  }
  return {
    centerMin,
    centerMax,
    centerWidth: centerMax - centerMin,
    minY,
    maxY,
    bandWidth: maxY - minY,
    maxIntervals,
  };
}

function roundHalfMm(value: number): number {
  return Math.round(value * 2) / 2;
}

function orientation2d(a: Point, b: Point, c: Point): number {
  return (b.x - a.x) * (c.y - a.y) - (b.y - a.y) * (c.x - a.x);
}

function pointOnSegment(p: Point, a: Point, b: Point): boolean {
  return (
    p.x >= Math.min(a.x, b.x) - EPSILON && p.x <= Math.max(a.x, b.x) + EPSILON
    && p.y >= Math.min(a.y, b.y) - EPSILON && p.y <= Math.max(a.y, b.y) + EPSILON
  );
}

function segmentsIntersect(a1: Point, a2: Point, b1: Point, b2: Point): boolean {
  const o1 = orientation2d(a1, a2, b1);
  const o2 = orientation2d(a1, a2, b2);
  const o3 = orientation2d(b1, b2, a1);
  const o4 = orientation2d(b1, b2, a2);
  if (((o1 > EPSILON && o2 < -EPSILON) || (o1 < -EPSILON && o2 > EPSILON))
      && ((o3 > EPSILON && o4 < -EPSILON) || (o3 < -EPSILON && o4 > EPSILON))) {
    return true;
  }
  if (Math.abs(o1) <= EPSILON && pointOnSegment(b1, a1, a2)) return true;
  if (Math.abs(o2) <= EPSILON && pointOnSegment(b2, a1, a2)) return true;
  if (Math.abs(o3) <= EPSILON && pointOnSegment(a1, b1, b2)) return true;
  if (Math.abs(o4) <= EPSILON && pointOnSegment(a2, b1, b2)) return true;
  return false;
}

function segmentToSegmentDistance(a1: Point, a2: Point, b1: Point, b2: Point): number {
  if (segmentsIntersect(a1, a2, b1, b2)) return 0;
  return Math.min(
    distanceToSegment(a1, b1, b2),
    distanceToSegment(a2, b1, b2),
    distanceToSegment(b1, a1, a2),
    distanceToSegment(b2, a1, a2),
  );
}

/** True when a finger-access cutout (including its top fillet) intersects any preserved interior hole island. */
function fingerHoleCutsInteriorIsland(placedOutline: Outline, hole: FingerHole): boolean {
  const islands = placedOutline.flatMap(part => part.holes);
  if (islands.length === 0) return false;
  const margin = hole.diameterMm / 2 + effectiveFingerHoleTopFilletMm(hole);
  if (hole.kind === "oblong-deep-scoop" || hole.kind === "oblong-straight") {
    const { start, end } = elongatedFingerHoleEndpoints(hole);
    for (const island of islands) {
      if (pointInRing(island, start) || pointInRing(island, end)) return true;
      for (let index = 0; index < island.length; index++) {
        if (segmentToSegmentDistance(start, end, island[index], island[(index + 1) % island.length]) < margin - EPSILON) {
          return true;
        }
      }
    }
    return false;
  }
  for (const island of islands) {
    if (pointInRing(island, hole.center)) return true;
    for (let index = 0; index < island.length; index++) {
      if (distanceToSegment(hole.center, island[index], island[(index + 1) % island.length]) < margin - EPSILON) {
        return true;
      }
    }
  }
  return false;
}

function fingerHoleFitsInterior(hole: FingerHole, spec: BinSpec, lipIntrusion: number): boolean {
  const radius = hole.diameterMm / 2;
  const margin = radius + lipIntrusion + effectiveFingerHoleTopFilletMm(hole);
  if (hole.kind === "oblong-deep-scoop" || hole.kind === "oblong-straight") {
    const { start, end } = elongatedFingerHoleEndpoints(hole);
    return (
      signedDistanceToInterior(start, spec) + EPSILON >= margin
      && signedDistanceToInterior(end, spec) + EPSILON >= margin
    );
  }
  return signedDistanceToInterior(hole.center, spec) + EPSILON >= margin;
}

function accessPair(outline: Outline, axis: "x" | "y", offset: number, minSeparationMm = 0): Point[] {
  const bounds = outlineBounds(outline);
  const middle = axis === "x" ? (bounds.minX + bounds.maxX) / 2 : (bounds.minY + bounds.maxY) / 2;
  const rings = outline.map(part => part.outer);
  // The central line is preferred. Disconnected silhouettes can have a gap there;
  // edge midpoints provide a deterministic nearby line that actually meets a shell.
  const candidates = [middle, ...rings.flatMap(ring => ring.map((point, index) => (point[axis] + ring[(index + 1) % ring.length][axis]) / 2))]
    .sort((left, right) => Math.abs(left - middle) - Math.abs(right - middle) || left - right);
  let fallback: Point[] | null = null;
  for (const coordinate of candidates) {
    const intersections = crossSection(rings, axis, coordinate);
    if (intersections.length < 2) continue;
    const minimum = Math.min(...intersections), maximum = Math.max(...intersections);
    if (maximum - minimum < EPSILON) continue;
    const pair = axis === "x"
      ? [{ x: coordinate, y: minimum - offset }, { x: coordinate, y: maximum + offset }]
      : [{ x: minimum - offset, y: coordinate }, { x: maximum + offset, y: coordinate }];
    if (!fallback) fallback = pair;
    const separation = Math.hypot(pair[1].x - pair[0].x, pair[1].y - pair[0].y);
    if (separation >= minSeparationMm - EPSILON) return pair;
  }
  if (fallback) return fallback;
  throw new Error("Cannot place finger access against this silhouette.");
}

function automaticCenters(alignedOutline: Outline, options: SvgBinOptions): Point[] {
  const access = options.fingerAccess;
  const diameter = access.diameterMm ?? 18;
  const offset = options.clearanceMm + access.extensionMm - diameter / 2;
  const minSeparation = diameter + 1;
  return [
    ...(access.placement === "sides" || access.placement === "both" ? accessPair(alignedOutline, "x", offset, minSeparation) : []),
    ...(access.placement === "ends" || access.placement === "both" ? accessPair(alignedOutline, "y", offset, minSeparation) : []),
  ];
}

/** Positive overlap with the actual filled silhouette; holes remain excluded. */
function connectedToPocket(outline: Outline, center: Point, radiusMm: number): boolean {
  for (const part of outline) {
    if (pointInRing(part.outer, center) && !part.holes.some(ring => pointInRing(ring, center))) return true;
    for (const ring of [part.outer, ...part.holes]) for (let index = 0; index < ring.length; index++) {
      if (distanceToSegment(center, ring[index], ring[(index + 1) % ring.length]) < radiusMm - EPSILON) return true;
    }
  }
  return false;
}

function verticalSpec(options: SvgBinOptions): { heightUnits: number; fillHeightPercent: number; deckZMm: number; floorZMm: number } {
  const pocketDepth = options.objectDepthMm + options.depthClearanceMm;
  const objectHeight = options.objectHeightMm ?? options.objectDepthMm;
  const lipAllowance = options.lip === "standard" ? STACKING_LIP_SUPPORT_HEIGHT : 0;
  const heights = options.heightUnits === undefined
    ? Array.from({ length: MAX_HEIGHT_UNITS }, (_, index) => index + 1)
    : [options.heightUnits];
  for (const heightUnits of heights) {
    const rim = heightUnits * HEIGHT_UNIT_MM;
    const available = rim - lipAllowance - BASE_HEIGHT;
    if (available <= 0) {
      // An explicitly unstackable 1u bin can cut a shallow pocket into the
      // ordinary base itself, while preserving material above its socket.
      const floorZMm = BASE_HEIGHT - pocketDepth;
      if (options.lip === "none" && available === 0 && floorZMm >= options.minimumFloorMm - EPSILON
          && floorZMm + objectHeight + options.stackingClearanceMm <= rim + EPSILON) {
        return { heightUnits, fillHeightPercent: 100, deckZMm: BASE_HEIGHT, floorZMm };
      }
      continue;
    }
    const deckZMm = Math.max(options.minimumFloorMm + pocketDepth, BASE_HEIGHT + available * 0.01);
    const floorZMm = deckZMm - pocketDepth;
    if (deckZMm > rim - lipAllowance + EPSILON || floorZMm + objectHeight + options.stackingClearanceMm > rim + EPSILON) continue;
    return { heightUnits, fillHeightPercent: Math.min(100, Math.max(1, (deckZMm - BASE_HEIGHT) / available * 100)), deckZMm, floorZMm };
  }
  throw new Error(options.heightUnits === undefined
    ? "The object, pocket floor and stacking clearance exceed Pocketry's maximum whole-unit height."
    : "The requested whole-unit height cannot fit the object, pocket floor and stacking clearance.");
}

interface Candidate {
  spec: BinSpec;
  rotationDeg: number;
  position: Point;
  holes: FingerHole[];
  warnings: ValidationIssue[];
}

/**
 * Plan an editable Pocketry project without loading WASM. Orientation search
 * includes 0.5 degree samples and the exact oriented-bounding-box alignment;
 * minimum footprint means the smallest feasible full-grid candidate searched.
 * The existing layout validator and exact circular-boundary clearance protect
 * the ordinary wall and stacking lip. Final exports still run kernel validation.
 */
export function planSvgBin(inputShape: TracedShape, inputOptions: unknown): SvgBinPlan {
  const options = svgBinOptionsSchema.parse(inputOptions);
  const shape = tracedShapeSchema.parse(inputShape);
  if (shape.outlineMm.some(part => signedArea(part.outer) <= EPSILON || part.holes.some(ring => signedArea(ring) >= -EPSILON))) {
    throw new Error("SVG rings must have nonzero area, positive outer winding and negative hole winding.");
  }
  if (shape.sourceMmPerPx === null && shape.source !== "basic-shape") throw new Error("The SVG must be calibrated in millimeters.");
  const points = shape.outlineMm.flatMap(part => part.outer);
  const obb = minAreaObb(points);
  const aligned = rotateOutline(shape.outlineMm, obb.angleDeg);
  const normalized = (angle: number) => ((angle % 360) + 540) % 360 - 180;
  const isAuto = options.fingerAccess.placement === "auto";
  const rawCenters = isAuto ? [] : automaticCenters(aligned, options);
  const vertical = verticalSpec(options);
  const pocketDepth = options.objectDepthMm + options.depthClearanceMm;
  const diameter = options.fingerAccess.diameterMm ?? 18;
  const radius = diameter / 2;
  const requestedDepth = options.fingerAccess.depthMm ?? Math.min(120, Math.max(1, Math.round((pocketDepth - 1) * 10) / 10));
  if (options.fingerAccess.placement !== "none" && requestedDepth > pocketDepth + EPSILON) {
    throw new Error("Finger access depth cannot extend below the pocket floor; shallow pockets may need finger access disabled.");
  }
  const angles = options.rotationDeg !== undefined ? [normalized(options.rotationDeg)] : !options.autoRotate ? [0]
    : [...new Set([obb.angleDeg, 0, ...Array.from({ length: options.fingerAccess.placement === "custom" ? 720 : 360 }, (_, index) => index * 0.5)]
      .map(angle => Math.round(normalized(angle) * 1e8) / 1e8))];
  let best: Candidate | null = null;
  const shapeMap = new Map([[shape.id, shape]]);
  const margin = options.lip === "standard" ? STACKING_LIP_DEPTH : D_WALL;
  const lipIntrusion = options.lip === "standard" ? STACKING_LIP_DEPTH - D_WALL : 0;

  for (const rotationDeg of angles) {
    const outlineBox = rotatedBounds(points, rotationDeg);
    let centers = options.fingerAccess.placement === "custom" ? options.fingerAccess.centers!
      : rawCenters.map(center => rotate(center, rotationDeg - obb.angleDeg));
    const envelope = {
      minX: Math.min(outlineBox.minX - options.clearanceMm, ...centers.map(center => center.x - radius)),
      maxX: Math.max(outlineBox.maxX + options.clearanceMm, ...centers.map(center => center.x + radius)),
      minY: Math.min(outlineBox.minY - options.clearanceMm, ...centers.map(center => center.y - radius)),
      maxY: Math.max(outlineBox.maxY + options.clearanceMm, ...centers.map(center => center.y + radius)),
    };
    const custom = options.fingerAccess.placement === "custom";
    const position = { x: -(custom ? outlineBox.minX + outlineBox.maxX : envelope.minX + envelope.maxX) / 2,
      y: -(custom ? outlineBox.minY + outlineBox.maxY : envelope.minY + envelope.maxY) / 2 };
    if (!custom) centers = centers.map(center => ({ x: center.x + position.x, y: center.y + position.y }));
    const spanX = 2 * Math.max(Math.abs(outlineBox.minX + position.x) + options.clearanceMm, Math.abs(outlineBox.maxX + position.x) + options.clearanceMm,
      ...centers.map(center => Math.abs(center.x) + radius));
    const spanY = 2 * Math.max(Math.abs(outlineBox.minY + position.y) + options.clearanceMm, Math.abs(outlineBox.maxY + position.y) + options.clearanceMm,
      ...centers.map(center => Math.abs(center.y) + radius));
    const requiredX = Math.max(1, Math.ceil((spanX + 2 * margin + BASE_GAP_MM - EPSILON) / GRID_DIMENSIONS_MM));
    const requiredY = Math.max(1, Math.ceil((spanY + 2 * margin + BASE_GAP_MM - EPSILON) / GRID_DIMENSIONS_MM));
    // One extra cell per axis covers a rounded-corner rejection of the bounding box.
    const xs = options.gridX === undefined ? [requiredX, requiredX + 1].filter(value => value <= MAX_GRID) : [options.gridX];
    const ys = options.gridY === undefined ? [requiredY, requiredY + 1].filter(value => value <= MAX_GRID) : [options.gridY];
    if (!xs.length || !ys.length) continue;
    if (best && xs[0] * ys[0] > best.spec.gridX * best.spec.gridY) continue;
    const placement = parseCutoutPlacement({ id: "svg-pocket", shapeId: shape.id, name: options.name ?? shape.name,
      position, rotationDeg, depth: { mode: "mm", value: pocketDepth }, clearanceMm: options.clearanceMm,
      cornerRoundMm: 0, topFilletMm: 0, bottomFilletMm: 0 });
    const placedOutline = transformOutlinePlacement(shape.outlineMm, placement);
    if (centers.some(center => !connectedToPocket(placedOutline, center, radius + options.clearanceMm))) continue;
    const holes = centers.map((center, index) => fingerHoleSchema.parse({ id: `svg-finger-${index + 1}`, center,
      diameterMm: diameter, kind: "straight", depthMm: requestedDepth, topFilletMm: 0, bottomFilletMm: 0 }));
    for (const gridX of xs) for (const gridY of ys) {
      if (best && gridX * gridY > best.spec.gridX * best.spec.gridY) continue;
      const spec = parseBinSpec({ gridX, gridY, heightUnits: vertical.heightUnits, lip: options.lip,
        fill: "solid", fillHeightPercent: vertical.fillHeightPercent, magnetHoles: false, screwHoles: false, labelTab: null });
      // Distance at the center checks the entire circle, including arc extrema
      // between the validator's finite polygon samples at rounded bin corners.
      if (centers.some(center => signedDistanceToInterior(center, spec) + EPSILON < radius + lipIntrusion)) continue;
      const issues = [...validateBinSpec(spec).issues, ...validateLayout(spec, [placement], shapeMap, holes)];
      if (issues.some(issue => issue.severity === "error" || PROTECTED_LAYOUT_CODES.has(issue.code))) continue;
      const candidate = { spec, rotationDeg, position, holes, warnings: issues.filter(issue => issue.severity === "warning") };
      const score = (value: Candidate) => [value.spec.gridX * value.spec.gridY, value.spec.gridX < value.spec.gridY ? 1 : 0,
        Math.abs(normalized(value.rotationDeg - obb.angleDeg)), value.spec.gridX + value.spec.gridY];
      const candidateScore = score(candidate), bestScore = best && score(best);
      if (!bestScore || candidateScore.some((value, index) => value < bestScore[index] && candidateScore.slice(0, index).every((previous, previousIndex) => previous === bestScore[previousIndex]))) best = candidate;
    }
  }
  if (!best) throw new Error("No full-grid bin fits the SVG pocket and finger access while preserving the wall and stacking lip. Check explicit dimensions, centers or finger diameter.");

  if (isAuto) {
    best = applySampleBasedFingerAccess({
      candidate: best,
      shape,
      aligned,
      obb,
      options,
      pocketDepth,
      requestedDepth,
      lipIntrusion,
      shapeMap,
      normalized,
    });
  }

  const spec = best.spec;
  const cutout = parseCutoutPlacement({ id: "svg-pocket", shapeId: shape.id, name: options.name ?? shape.name,
    position: best.position, rotationDeg: best.rotationDeg, depth: { mode: "mm", value: pocketDepth }, clearanceMm: options.clearanceMm,
    cornerRoundMm: 0, topFilletMm: 0, bottomFilletMm: 0 });
  const project = projectDocSchema.parse({ schemaVersion: PROJECT_SCHEMA_VERSION, name: options.name ?? shape.name,
    shapes: [shape], spec, cutouts: [cutout], fingerHoles: best.holes });
  const deck = infillTopZ(spec), floor = deck - pocketDepth, plane = spec.heightUnits * HEIGHT_UNIT_MM;
  return { project, summary: {
    gridX: spec.gridX, gridY: spec.gridY, heightUnits: spec.heightUnits,
    dimensionsMm: { widthMm: binFootprintMm(spec.gridX), lengthMm: binFootprintMm(spec.gridY), heightToRimMm: plane,
      totalHeightMm: binTotalHeightMm(spec.heightUnits, spec.lip === "standard") },
    objectDimensionsMm: { widthMm: obb.widthMm, lengthMm: obb.heightMm }, rotationDeg: best.rotationDeg,
    pocketPositionMm: best.position, pocketDepthMm: pocketDepth, floorZMm: floor, deckZMm: deck,
    objectTopZMm: floor + (options.objectHeightMm ?? options.objectDepthMm), stackingPlaneZMm: plane,
    stackingClearanceMm: plane - floor - (options.objectHeightMm ?? options.objectDepthMm),
    fingerPlacement: options.fingerAccess.placement,
    ...(best.holes[0] ? { fingerKind: best.holes[0].kind } : {}),
    fingerCentersMm: best.holes.map(hole => hole.center),
    warnings: best.warnings.map(issue => issue.message),
  } };
}

function applySampleBasedFingerAccess(args: {
  candidate: Candidate;
  shape: TracedShape;
  aligned: Outline;
  obb: ReturnType<typeof minAreaObb>;
  options: SvgBinOptions;
  pocketDepth: number;
  requestedDepth: number;
  lipIntrusion: number;
  shapeMap: Map<string, TracedShape>;
  normalized: (angle: number) => number;
}): Candidate {
  const { candidate, shape, aligned, obb, options, pocketDepth, requestedDepth, lipIntrusion, shapeMap, normalized } = args;
  const omit = (): Candidate => ({
    ...candidate,
    holes: [],
    warnings: [
      ...candidate.warnings,
      { severity: "warning", code: "finger-access-omitted", message: AUTO_FINGER_OMITTED_WARNING },
    ],
  });

  // Skip shallow pockets (tool stands proud), multi-part outlines, and compact bulky shapes
  // matching published samples without finger access (e.g. tape measure, tray insert).
  if (options.fingerAccess.depthMm === undefined && pocketDepth < 6) return omit();
  if (shape.outlineMm.length > 1) return omit();
  const aspectRatio = obb.widthMm / Math.max(obb.heightMm, EPSILON);
  if (aspectRatio < 1.5 && obb.heightMm >= 75) return omit();

  // Include interior holes in scanline intervals so hollow/island regions split into multiple
  // intervals rather than appearing as a continuous solid cross-section.
  const rings = aligned.flatMap(part => [part.outer, ...part.holes]);
  const obbBounds = outlineBounds(aligned);
  const centerX = (obbBounds.minX + obbBounds.maxX) / 2;
  const deltaRot = candidate.rotationDeg - obb.angleDeg;
  const topFilletMm = requestedDepth >= 2 ? 1 : 0;

  const basePlacement = parseCutoutPlacement({
    id: "svg-pocket",
    shapeId: shape.id,
    name: options.name ?? shape.name,
    position: candidate.position,
    rotationDeg: candidate.rotationDeg,
    depth: { mode: "mm", value: pocketDepth },
    clearanceMm: options.clearanceMm,
    cornerRoundMm: 0,
    topFilletMm: 0,
    bottomFilletMm: 0,
  });
  const basePlacedOutline = transformOutlinePlacement(shape.outlineMm, basePlacement);

  // Rule 1: One crossing oblong-deep-scoop perpendicular to the OBB long axis across a
  // single continuous graspable section (matches bessey, gerber, mouldline, wire-strippers, ryobi).
  const autoSlotDia = pocketDepth >= 35 ? 30 : pocketDepth >= 18 ? 24 : 22;
  const slotDia = options.fingerAccess.diameterMm
    ?? Math.min(autoSlotDia, Math.max(14, Math.floor(obb.widthMm * 0.6)));
  const targetOverhang = Math.min(12, Math.max(8, pocketDepth * 0.45));
  const minOverhang = pocketDepth >= 20 ? 7.5 : 5.5;
  const slotRot = Math.round(normalized(deltaRot + 90) * 100) / 100;

  const sampleWidths: number[] = [];
  for (let i = -14; i <= 14; i++) {
    const x = centerX + (i / 40) * obb.widthMm;
    const intervals = solidIntervals(rings, "x", x);
    if (intervals.length === 1) sampleWidths.push(intervals[0][1] - intervals[0][0]);
  }
  sampleWidths.sort((a, b) => a - b);
  const medianWidth = sampleWidths.length ? sampleWidths[Math.floor(sampleWidths.length / 2)] : 0;

  interface SlotCandidate {
    hole: FingerHole;
    overhang: number;
    absT: number;
    flareRatio: number;
    warnings: ValidationIssue[];
  }

  const findBestCrossingSlot = (scan: {
    maxStationIndex: number;
    minCenterWidth: number;
    minEndMarginMm: number;
  }): SlotCandidate | null => {
    let bestSlot: SlotCandidate | null = null;
    for (let i = -scan.maxStationIndex; i <= scan.maxStationIndex; i++) {
      const t = i * 0.025;
      const x = centerX + t * obb.widthMm;
      if (scan.minEndMarginMm > 0 && (x - obbBounds.minX < scan.minEndMarginMm || obbBounds.maxX - x < scan.minEndMarginMm)) {
        continue;
      }
      const band = bandCrossExtent(rings, x, slotDia * 0.3);
      if (!band || band.maxIntervals !== 1) continue;
      if (band.centerWidth < scan.minCenterWidth) continue;
      const flareRatio = band.bandWidth / Math.max(band.centerWidth, EPSILON);
      if (band.bandWidth > band.centerWidth * 1.45 + 4) continue;

      const clearedBandWidth = band.bandWidth + 2 * options.clearanceMm;
      const minLength = Math.max(slotDia + MIN_OBLONG_DEEP_SCOOP_SPAN_MM, clearedBandWidth + 2 * minOverhang);
      const desiredLength = Math.max(minLength, clearedBandWidth + 2 * targetOverhang);
      const alignedCenter = { x, y: (band.minY + band.maxY) / 2 };
      const rotatedCenter = rotate(alignedCenter, deltaRot);
      const center = { x: rotatedCenter.x + candidate.position.x, y: rotatedCenter.y + candidate.position.y };
      if (!connectedToPocket(basePlacedOutline, center, slotDia / 2 + options.clearanceMm)) continue;

      const testSlot = (lengthMm: number): { hole: FingerHole; warnings: ValidationIssue[] } | null => {
        const roundedLen = roundHalfMm(lengthMm);
        if (roundedLen < slotDia + MIN_OBLONG_DEEP_SCOOP_SPAN_MM - EPSILON) return null;
        const parsed = fingerHoleSchema.safeParse({
          id: "svg-finger-1",
          center,
          diameterMm: slotDia,
          lengthMm: roundedLen,
          rotationDeg: slotRot,
          kind: "oblong-deep-scoop",
          depthMm: requestedDepth,
          topFilletMm,
          bottomFilletMm: 0,
        });
        if (!parsed.success) return null;
        const hole = parsed.data;
        if (!fingerHoleFitsInterior(hole, candidate.spec, lipIntrusion)) return null;
        if (fingerHoleCutsInteriorIsland(basePlacedOutline, hole)) return null;
        const issues = [...validateBinSpec(candidate.spec).issues, ...validateLayout(candidate.spec, [basePlacement], shapeMap, [hole])];
        if (issues.some(issue => issue.severity === "error" || PROTECTED_LAYOUT_CODES.has(issue.code))) return null;
        return { hole, warnings: issues.filter(issue => issue.severity === "warning") };
      };

      let chosen = testSlot(desiredLength);
      if (!chosen && desiredLength > minLength + EPSILON) {
        if (testSlot(minLength)) {
          let lo = minLength;
          let hi = desiredLength;
          for (let step = 0; step < 12; step++) {
            const mid = (lo + hi) / 2;
            if (testSlot(mid)) lo = mid;
            else hi = mid;
          }
          chosen = testSlot(Math.floor(lo * 2) / 2);
        }
      }
      if (!chosen) continue;

      const overhang = ((chosen.hole.lengthMm ?? slotDia) - clearedBandWidth) / 2;
      if (overhang < minOverhang - 0.25) continue;

      const slotCand: SlotCandidate = {
        hole: chosen.hole,
        overhang,
        absT: Math.abs(t),
        flareRatio,
        warnings: chosen.warnings,
      };
      const isBetter = !bestSlot
        || Math.floor(slotCand.overhang) > Math.floor(bestSlot.overhang)
        || (Math.floor(slotCand.overhang) === Math.floor(bestSlot.overhang) && (
          slotCand.absT < bestSlot.absT - 1e-6
          || (Math.abs(slotCand.absT - bestSlot.absT) <= 1e-6 && slotCand.flareRatio < bestSlot.flareRatio)
        ));
      if (isBetter) bestSlot = slotCand;
    }
    return bestSlot;
  };

  const primarySlot = findBestCrossingSlot({
    maxStationIndex: shape.outlineMm.some(part => part.holes.length > 0) ? 14 : 10,
    minCenterWidth: Math.max(4, medianWidth * 0.45),
    minEndMarginMm: 0,
  });

  if (primarySlot) {
    return {
      ...candidate,
      holes: [primarySlot.hole],
      warnings: primarySlot.warnings,
    };
  }

  // Rule 2: Fallback to one end deep-scoop when a crossing slot does not fit the bin width
  // (matches klein-voltage-tester in 1x4 and stapler in 5x2). Never inflates the bin footprint.
  if (aspectRatio >= 1.8) {
    const autoScoopDia = Math.min(26, Math.max(20, Math.round(Math.min(obb.heightMm * 0.85, 22 + Math.max(0, pocketDepth - 18) * 0.25))));
    const scoopDia = options.fingerAccess.diameterMm ?? autoScoopDia;
    const scoopRadius = scoopDia / 2;
    const outlineBox = rotatedBounds(shape.outlineMm.flatMap(part => part.outer), candidate.rotationDeg);

    interface EndCandidate {
      position: Point;
      hole: FingerHole;
      tipOffsetRank: number;
      tipWidth: number;
      warnings: ValidationIssue[];
    }
    let bestEnd: EndCandidate | null = null;

    for (const sign of [1, -1] as const) {
      const tipX = sign > 0 ? obbBounds.maxX : obbBounds.minX;
      const sampleX = tipX - sign * Math.min(10, obb.widthMm * 0.08);
      const intervals = solidIntervals(rings, "x", sampleX);
      if (intervals.length !== 1) continue;
      const tipWidth = intervals[0][1] - intervals[0][0];
      if (tipWidth < 6) continue;
      const midY = (intervals[0][0] + intervals[0][1]) / 2;

      // Try placing the end scoop slightly past the tip first, then flush, then slightly
      // inset (leaving at least ~6 mm of open dish past the tip, matching klein-voltage-tester).
      const tipOffsets = [0.15, 0, -0.15];
      for (let tipOffsetRank = 0; tipOffsetRank < tipOffsets.length; tipOffsetRank++) {
        const offsetFrac = tipOffsets[tipOffsetRank];
        const pastTipClear = scoopRadius + offsetFrac * scoopDia;
        if (pastTipClear < 6 - EPSILON) continue;
        const alignedCenter = { x: tipX + sign * (offsetFrac * scoopDia), y: midY };
        const rotCenter = rotate(alignedCenter, deltaRot);
        const env = {
          minX: Math.min(outlineBox.minX - options.clearanceMm, rotCenter.x - scoopRadius),
          maxX: Math.max(outlineBox.maxX + options.clearanceMm, rotCenter.x + scoopRadius),
          minY: Math.min(outlineBox.minY - options.clearanceMm, rotCenter.y - scoopRadius),
          maxY: Math.max(outlineBox.maxY + options.clearanceMm, rotCenter.y + scoopRadius),
        };
        const shiftedPos = { x: -(env.minX + env.maxX) / 2, y: -(env.minY + env.maxY) / 2 };

        let matched = false;
        for (const pos of [candidate.position, shiftedPos]) {
          const holeCenter = { x: rotCenter.x + pos.x, y: rotCenter.y + pos.y };
          const shiftedPlacement = parseCutoutPlacement({
            id: "svg-pocket",
            shapeId: shape.id,
            name: options.name ?? shape.name,
            position: pos,
            rotationDeg: candidate.rotationDeg,
            depth: { mode: "mm", value: pocketDepth },
            clearanceMm: options.clearanceMm,
            cornerRoundMm: 0,
            topFilletMm: 0,
            bottomFilletMm: 0,
          });
          const placed = transformOutlinePlacement(shape.outlineMm, shiftedPlacement);
          if (!connectedToPocket(placed, holeCenter, scoopRadius + options.clearanceMm)) continue;
          const parsed = fingerHoleSchema.safeParse({
            id: "svg-finger-1",
            center: holeCenter,
            diameterMm: scoopDia,
            kind: "deep-scoop",
            depthMm: requestedDepth,
            topFilletMm,
            bottomFilletMm: 0,
          });
          if (!parsed.success) continue;
          const hole = parsed.data;
          if (!fingerHoleFitsInterior(hole, candidate.spec, lipIntrusion)) continue;
          if (fingerHoleCutsInteriorIsland(placed, hole)) continue;
          const issues = [...validateBinSpec(candidate.spec).issues, ...validateLayout(candidate.spec, [shiftedPlacement], shapeMap, [hole])];
          if (issues.some(issue => issue.severity === "error" || PROTECTED_LAYOUT_CODES.has(issue.code))) continue;
          const cand: EndCandidate = {
            position: pos,
            hole,
            tipOffsetRank,
            tipWidth,
            warnings: issues.filter(issue => issue.severity === "warning"),
          };
          const better = !bestEnd
            || cand.tipOffsetRank < bestEnd.tipOffsetRank
            || (cand.tipOffsetRank === bestEnd.tipOffsetRank && cand.tipWidth > bestEnd.tipWidth);
          if (better) bestEnd = cand;
          matched = true;
          break;
        }
        if (matched) break;
      }
    }

    if (bestEnd) {
      return {
        ...candidate,
        position: bestEnd.position,
        holes: [bestEnd.hole],
        warnings: bestEnd.warnings,
      };
    }

    // Rule 3: Fallback to an outer or narrow-shaft crossing slot (up to ±42.5% along the long
    // axis) when neither a central crossing slot nor an end scoop fits — e.g. long stepped tools
    // like a desoldering pump in a narrow 1U bin whose plunger shaft has ample side clearance.
    const outerSlot = findBestCrossingSlot({
      maxStationIndex: 17,
      minCenterWidth: 4,
      minEndMarginMm: Math.max(4, slotDia * 0.35),
    });
    if (outerSlot) {
      return {
        ...candidate,
        holes: [outerSlot.hole],
        warnings: outerSlot.warnings,
      };
    }
  }

  return omit();
}
