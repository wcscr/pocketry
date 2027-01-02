import { binWidthMm, binLengthMm } from "./bin-size";
import { hasSmoothBase } from "./peg-bottom";
import { z } from "zod";
import { objectGroupSchema } from "./object-groups";
import { curveOutlineSchema } from "../geometry/curve-schema";
import { normalizeCurves, sampleCurves } from "../geometry/curves";
import { hasPocketTilt, pocketAxis, pocketMouthBasis, rotatePocketVector } from "./pocket-orientation";
import { resolvePocketSplit } from "./pocket-split";
import { profileAlongX, profileBottomSchema, profileFloorSegments, profileFootprint, profilePrisms, hasProfileRotation } from "./profile-bottom";
import { objectRotationSchema } from "./object-pose";
import { hasRigidPocket, rigidPocketFootprint, rigidPocketOccupiedFootprint } from "./rigid-pocket";

import { ensureOrientation, mapRing, pointInRing, ringBounds, ringCentroid } from "../geometry/rings";
import {
  HOLE_ORIENTATION,
  OUTER_ORIENTATION,
  type Bounds,
  type Outline,
  type Point,
} from "../geometry/types";
import {
  BASE_HEIGHT,
  binFootprintMm,
  binTotalHeightMm,
  D_WALL,
  R_F2,
} from "./standard";
import {
  footprintInteriorRingMm,
  signedDistanceToFootprintRing,
  type BinFootprint,
} from "./footprint";
import { MAX_GRID, type BinSpec } from "./types";
import { edgeRiseMm, infillTopZ as resolveInfillTopZ, type FillHeightSpec } from "./fill";

/**
 * The cutout model: traced shapes placed into a bin as pockets. Pure data and
 * pure math — no WASM — shared by the 2D editor, the validation rules, and
 * the geometry worker, so placement can never mean different things in
 * different places.
 *
 * ## Coordinate frames (the mirrored-STL prevention, stated once)
 *
 * - **Shape-local** (`TracedShape.outlineMm`): millimetres, **y-up**, origin
 *   at the shape's bbox centre. Produced exactly once, at Add-to-bin time,
 *   by `toModelSpace` (the app's single px→mm + Y-flip) plus a translation.
 * - **Bin-local** (`CutoutPlacement.position`): millimetres, y-up, origin at
 *   the bin centre — identical to the manifold build frame's XY, so
 *   placement maths and build maths are the same numbers. `rotationDeg` is
 *   CCW-positive in this frame.
 * - The 2D editor's SVG view is y-down; that flip is **view-only** and lives
 *   solely in {@link binToCanvas} / {@link canvasToBin}.
 *
 * Finger access features are independent bin-local objects in the project document.
 * `CutoutPlacement.fingerHoles` remains only as an import bridge for project
 * schemas 1–6; current UI and geometry never attach holes to a tool pocket.
 */

// ---------------------------------------------------------------------------
// Schemas
// ---------------------------------------------------------------------------

export const vec2Schema = z.object({
  x: z.number().finite(),
  y: z.number().finite(),
});

const ringSchema = z.array(vec2Schema).min(3);

const shapeSchema = z.object({
  outer: ringSchema,
  holes: z.array(ringSchema),
});

export const outlineSchema = z.array(shapeSchema).min(1);

export const boundsSchema = z.object({
  minX: z.number().finite(),
  minY: z.number().finite(),
  maxX: z.number().finite(),
  maxY: z.number().finite(),
});

/** A traced or directly drawn outline, normalised into the shape-local mm frame. */
export const tracedShapeObjectSchema = z
  .object({
    id: z.string().min(1),
    name: z.string().min(1),
    /** Full-resolution outline; vertex budgets are applied at build time. */
    outlineMm: outlineSchema,
    /** Editable source; outlineMm is its sampled geometry for the solid kernel. */
    curvesMm: curveOutlineSchema.min(1).optional(),
    /** Bbox of `outlineMm` (centred, so roughly symmetric around 0). */
    bboxMm: boundsSchema,
    pointCount: z.number().int().positive(),
    /**
     * Scale the trace was captured at. `null` marks a shape that somehow
     * bypassed the calibration gate — validation rejects it unless it was
     * authored directly in millimetres (`source: "basic-shape"`).
     */
    sourceMmPerPx: z.number().positive().nullable(),
    /** Absent on older traces. Basic shapes are authored in mm, without a pixel scale. */
    source: z.enum(["trace", "basic-shape"]).optional(),
    /** Margin already baked into the trace, before placement scaling. Absent in older projects. */
    traceMarginMm: z.number().finite().min(0).max(5).optional(),
  })
  .strict();

/** Authored curves are authoritative at every import/worker boundary. Rebuild
 * disposable samples and metadata rather than trusting a stale saved cache. */
export function restoreTracedShapeCurves<T extends z.infer<typeof tracedShapeObjectSchema>>(shape: T, ctx: z.RefinementCtx): T {
  if (!shape.curvesMm) return shape;
  try {
    const curvesMm = normalizeCurves(shape.curvesMm);
    const outlineMm = sampleCurves(curvesMm);
    const points = outlineMm.flatMap(s => [s.outer, ...s.holes]).flat();
    const bboxMm = points.reduce((b, p) => ({ minX: Math.min(b.minX, p.x), minY: Math.min(b.minY, p.y),
      maxX: Math.max(b.maxX, p.x), maxY: Math.max(b.maxY, p.y) }),
    { minX: Infinity, minY: Infinity, maxX: -Infinity, maxY: -Infinity });
    return { ...shape, curvesMm, outlineMm, bboxMm, pointCount: points.length };
  } catch (error) {
    ctx.addIssue({ code: z.ZodIssueCode.custom, path: ["curvesMm"], message: error instanceof Error ? error.message : "Invalid curves." });
    return z.NEVER;
  }
}

export const tracedShapeSchema = tracedShapeObjectSchema.transform(restoreTracedShapeCurves);
export type TracedShape = z.infer<typeof tracedShapeSchema>;

export const depthSpecSchema = z.discriminatedUnion("mode", [
  z.object({ mode: z.literal("through"),
    /** Finite authored object retained when floor protection is disabled. */
    sourceDepthMm: z.number().positive().optional(),
  }).strict(),
  /** Extrusion distance along the original outline normal. Upright pockets
   * initially measure this down from the infill top. */
  z.object({ mode: z.literal("mm"), value: z.number().positive() }).strict(),
  /** Absolute material left below the pocket, from the bin's bottom (z = 0). */
  z
    .object({
      mode: z.literal("remaining"),
      floorThicknessMm: z.number().min(0),
      /** Unclipped extrusion retained during rigid edits; the floor is a bin-space limit. */
      sourceDepthMm: z.number().positive().optional(),
    })
    .strict(),
]);

export type DepthSpec = z.infer<typeof depthSpecSchema>;

/** Shape-local points defining the split line; its ends resolve on the current
 * outline after contour edits. Version 16 supports one straight boundary;
 * a future polyline uses this same representation with intermediate vertices.
 * Sections are left/right of the directed boundary, before placement/mirroring.
 */
export const pocketSplitSchema = z.object({
  boundary: z.array(vec2Schema).length(2),
  depths: z.tuple([depthSpecSchema, depthSpecSchema]),
}).strict();
export type PocketSplit = z.infer<typeof pocketSplitSchema>;
export type PocketSectionIndex = 0 | 1;

export const MIN_FINGER_HOLE_DIAMETER_MM = 6;
/** Round openings can span the widest supported bin; edits use the current bin width. */
export const MAX_FINGER_HOLE_DIAMETER_MM = binFootprintMm(MAX_GRID);
/** Slots retain their existing width ceiling and rotated mouth-fit limits. */
export const MAX_FINGER_SLOT_WIDTH_MM = 80;
const FINGER_ACCESS_BIN_ALLOWANCE = 1.05;
/** A slot can span the largest supported bin diagonally; edits fit the current bin. */
export const MAX_FINGER_SLOT_LENGTH_MM = Math.hypot(
  binFootprintMm(MAX_GRID), binFootprintMm(MAX_GRID),
) * FINGER_ACCESS_BIN_ALLOWANCE;

/**
 * A draggable finger-access feature. Straight holes are vertical cylinders
 * cut to the pocket floor; round scoops are spherical dishes cut from the top;
 * deep scoops descend through straight vertical walls and finish in a rounded
 * bottom. The oblong variant stores its midpoint, overall length and rotation
 * so its two end handles can resize it. Flat-ended scoops have a rectangular
 * mouth and cylindrical bottom with planar ends. Every hole is positioned directly in
 * the bin frame, independently from tool-pocket transforms.
 */
/** Explicit project-local design membership; ordinary copies remain independent. */
export const designLinkSchema = z.object({
  id: z.string().min(1),
  tilt: z.boolean().default(false),
}).strict();

export const fingerHoleSchema = z
  .object({
    id: z.string().min(1),
    designLink: designLinkSchema.optional(),
    placementGroup: objectGroupSchema.optional(),
    /** Optional display name; older projects use a numbered label. */
    name: z.string().trim().min(1).optional(),
    /** Bin-local mm, y-up, origin at the bin centre. */
    center: vec2Schema,
    diameterMm: z.number().finite().min(MIN_FINGER_HOLE_DIAMETER_MM).max(MAX_FINGER_HOLE_DIAMETER_MM).default(18),
    // `oblong-scoop` accepts saves made by the short-lived directed-trough
    // prototype and normalizes them to the corrected vertical deep scoop.
    kind: z
      .enum([
        "straight",
        "scoop",
        "deep-scoop",
        "oblong-deep-scoop",
        "flat-ended-scoop",
        "oblong-straight",
        "flat-ended-straight",
        "oblong-scoop",
      ])
      .default("straight"),
    /** Requested top-to-bottom depth, independent of the opening shape. */
    depthMm: z.number().min(1).max(120).default(12),
    /** Rounds the hole wall outward into the bin's top surface. */
    topFilletMm: z.number().min(0).max(5).default(0),
    /** Used by flat bottoms; retained while a curved bottom is selected. */
    bottomFilletMm: z.number().min(0).max(6).default(0),
    /** Plan-view corner radius for flat-ended slots; absent means sharp corners. */
    cornerRoundMm: z.number().min(0).max(40).optional(),
    /** Compatibility only; removed with the directed-trough prototype. */
    reachMm: z.number().min(1).max(120).optional(),
    /** Compatibility only; removed with the directed-trough prototype. */
    directionDeg: z.number().finite().optional(),
    /** Overall end-to-end mouth length; used by elongated finger access. */
    lengthMm: z.number().finite().min(6).max(MAX_FINGER_SLOT_LENGTH_MM).optional(),
    /** CCW mouth rotation in the bin-local y-up frame. */
    rotationDeg: z.number().finite().optional(),
    /** Remembers the slot ends while the opening is temporarily round. */
    slotEnds: z.enum(["rounded", "flat"]).optional(),
  })
  .strict()
  .superRefine((hole, context) => {
    if (["oblong-deep-scoop", "flat-ended-scoop", "oblong-straight", "flat-ended-straight"].includes(hole.kind) &&
        hole.diameterMm > MAX_FINGER_SLOT_WIDTH_MM) {
      context.addIssue({ code: z.ZodIssueCode.too_big, origin: "number", maximum: MAX_FINGER_SLOT_WIDTH_MM,
        inclusive: true, path: ["diameterMm"], message: "Slot width cannot exceed 80 mm." });
    }
  })
  .transform(({ reachMm: _reach, directionDeg: _direction, kind, ...hole }) => ({
    ...hole,
    kind: kind === "oblong-scoop" ? ("deep-scoop" as const) : kind,
  }));

export type FingerHole = z.infer<typeof fingerHoleSchema>;

/** Default top-surface round for newly created pockets and finger access features. */
export const DEFAULT_TOP_EDGE_FILLET_MM = 1;
export const DEFAULT_OBLONG_DEEP_SCOOP_LENGTH_MM = 36;
export const MIN_OBLONG_DEEP_SCOOP_SPAN_MM = 2;

type FingerAccessBinSpec = Pick<BinSpec, "gridX" | "gridY" | "gridPitch"> & Partial<Pick<BinSpec, "arbitrarySizeMm">> & FillHeightSpec;

function fingerAccessBinBounds(spec: FingerAccessBinSpec, hole: FingerHole) {
  const allowance = isElongatedFingerHole(hole) ? FINGER_ACCESS_BIN_ALLOWANCE : 1;
  return {
    x: binWidthMm(spec) * allowance,
    y: binLengthMm(spec) * allowance,
  };
}

function fingerAccessMouthFits(hole: FingerHole, bounds: { x: number; y: number }): boolean {
  const angle = (hole.rotationDeg ?? 0) * Math.PI / 180;
  const c = Math.abs(Math.cos(angle));
  const s = Math.abs(Math.sin(angle));
  const length = elongatedFingerHoleEndpoints(hole).lengthMm;
  const width = hole.diameterMm;
  return hasFlatFingerHoleEnds(hole)
    ? length * c + width * s <= bounds.x + 1e-9 && length * s + width * c <= bounds.y + 1e-9
    : (length - width) * c + width <= bounds.x + 1e-9 && (length - width) * s + width <= bounds.y + 1e-9;
}

/** Both mouth extents grow monotonically with either dimension, including capsule minimum length. */
function maximumFingerAccessDimension(
  hole: FingerHole,
  bounds: { x: number; y: number },
  dimension: "diameterMm" | "lengthMm",
): number {
  // Round access follows Width (X), including bins whose Length (Y) is shorter.
  // Placement and wall checks remain separate from this editing limit.
  if (!isElongatedFingerHole(hole)) {
    return dimension === "diameterMm" ? bounds.x : MAX_FINGER_SLOT_LENGTH_MM;
  }
  let low = MIN_FINGER_HOLE_DIAMETER_MM;
  let high = dimension === "diameterMm" ? MAX_FINGER_SLOT_WIDTH_MM
    : Math.min(MAX_FINGER_SLOT_LENGTH_MM, Math.hypot(bounds.x, bounds.y));
  for (let i = 0; i < 32; i++) {
    const mid = (low + high) / 2;
    if (fingerAccessMouthFits({ ...hole, [dimension]: mid }, bounds)) low = mid;
    else high = mid;
  }
  // Round down, never beyond the allowance. Hundredths also match numeric fields.
  return Math.floor((low + 1e-7) * 100) / 100;
}

export function maximumFingerAccessDepth(spec: FingerAccessBinSpec): number {
  const top = resolvePocketDepth(spec, { mode: "through" }).infillTopZ;
  return Math.min(120, top);
}

/** Editing limits for the nominal mouth, before edge rounding; position validation stays separate. */
export function fingerHoleSizeLimits(hole: FingerHole, spec: FingerAccessBinSpec) {
  const bounded = clampFingerHoleToBin(hole, spec);
  const bounds = fingerAccessBinBounds(spec, bounded);
  return {
    depthMm: maximumFingerAccessDepth(spec),
    diameterMm: maximumFingerAccessDimension(bounded, bounds, "diameterMm"),
    lengthMm: maximumFingerAccessDimension(bounded, bounds, "lengthMm"),
  };
}

/** Used on explicit geometry edits and bin resizing, never while opening an older project. */
export function clampFingerHoleToBin(hole: FingerHole, spec: FingerAccessBinSpec): FingerHole {
  const bounds = fingerAccessBinBounds(spec, hole);
  const depth = effectiveFingerHoleDepthMm(hole);
  const maximumDepth = maximumFingerAccessDepth(spec);
  let bounded = { ...hole, depthMm: depth > maximumDepth ? maximumDepth : hole.depthMm };
  // First fit the width at the shortest possible length, then fit the requested length.
  // Dormant slot length on round holes remains untouched for reversible shape changes.
  bounded.diameterMm = Math.min(hole.diameterMm,
    maximumFingerAccessDimension({ ...bounded, lengthMm: MIN_FINGER_HOLE_DIAMETER_MM }, bounds, "diameterMm"));
  if (hole.kind === "scoop" && bounded.diameterMm !== hole.diameterMm) {
    bounded = { ...bounded, kind: "deep-scoop", depthMm: Math.min(depth, maximumDepth) };
  }
  if (isElongatedFingerHole(bounded)) {
    const maximum = maximumFingerAccessDimension(bounded, bounds, "lengthMm");
    if ((hole.lengthMm ?? DEFAULT_OBLONG_DEEP_SCOOP_LENGTH_MM) > maximum) bounded.lengthMm = maximum;
  }
  return bounded.diameterMm === hole.diameterMm && bounded.depthMm === hole.depthMm &&
    bounded.lengthMm === hole.lengthMm && bounded.kind === hole.kind ? hole : bounded;
}

/**
 * A spherical dish cut down from the top surface. Placed on the pocket's
 * edge it ramps a fingertip under the tool; deeper than the pocket floor is
 * legal and often the point.
 */
/** Schema-v1 compatibility only; current scoops use `fingerHoleSchema`. */
const legacyScoopSpecSchema = z
  .object({
    /** Shape-local mm, same frame as `outlineMm`. */
    center: vec2Schema,
    /** Rim diameter of the dish at the top surface. */
    diameterMm: z.number().min(10).max(80).default(30),
    /** Dish depth below the top surface; clamped to diameter/2 at build. */
    depthMm: z.number().min(1).max(30).default(12),
  })
  .strict();

/**
 * The depth the scoop actually cuts. A spherical cap deeper than its own
 * radius would overhang inward (unprintable upside down); the build clamps
 * to a hemisphere, and validation must judge the same number.
 */
export function effectiveScoopDepthMm(
  scoop: Pick<FingerHole, "diameterMm" | "depthMm">,
): number {
  return Math.min(scoop.depthMm, scoop.diameterMm / 2);
}

/**
 * Total top-to-bottom depth of a deep scoop. Shallow cuts use a circular
 * segment that preserves the opening width; deeper cuts add vertical walls.
 */
export function effectiveDeepScoopDepthMm(
  scoop: Pick<FingerHole, "diameterMm" | "depthMm">,
): number {
  return scoop.depthMm;
}

/** Actual cutting depth shared by controls, geometry, and floor validation. */
export function effectiveFingerHoleDepthMm(hole: FingerHole): number {
  if (hole.kind === "scoop") return effectiveScoopDepthMm(hole);
  if (hole.kind === "deep-scoop" || hole.kind === "oblong-deep-scoop") {
    return effectiveDeepScoopDepthMm(hole);
  }
  return hole.depthMm;
}

/** True when any placed feature requires solid bin fill (excludes retained-material `role: "hole"` objects). */
export function hasSolidFillCutouts(
  cutouts: readonly Pick<CutoutPlacement, "role">[],
  fingerHoles: readonly unknown[],
): boolean {
  return cutouts.some(c => c.role !== "hole") || fingerHoles.length > 0;
}

export function effectiveFingerHoleTopFilletMm(hole: FingerHole): number {
  return Math.min(hole.topFilletMm, effectiveFingerHoleDepthMm(hole) / 2);
}

export function effectiveFingerHoleBottomFilletMm(hole: FingerHole): number {
  return Math.min(hole.bottomFilletMm, maximumFingerHoleBottomFilletMm(hole));
}

export function maximumFingerHoleBottomFilletMm(hole: FingerHole): number {
  return Math.min(6, hole.depthMm / 2, hole.diameterMm / 2,
    isElongatedFingerHole(hole) ? elongatedFingerHoleEndpoints(hole).lengthMm / 2 : Infinity);
}

export function hasFlatFingerHoleBottom(hole: Pick<FingerHole, "kind">): boolean {
  return hole.kind === "straight" || hole.kind === "oblong-straight" || hole.kind === "flat-ended-straight";
}

export function hasFlatFingerHoleEnds(hole: Partial<Pick<FingerHole, "kind">>): boolean {
  return hole.kind === "flat-ended-scoop" || hole.kind === "flat-ended-straight";
}

export function maximumFingerHoleCornerRoundMm(hole: FingerHole): number {
  return Math.min(hole.diameterMm, elongatedFingerHoleEndpoints(hole).lengthMm) / 2;
}

export function effectiveFingerHoleCornerRoundMm(hole: FingerHole): number {
  return hasFlatFingerHoleEnds(hole)
    ? Math.min(hole.cornerRoundMm ?? 0, maximumFingerHoleCornerRoundMm(hole))
    : 0;
}

export interface FingerAccessOptions {
  shape: "round" | "slot";
  bottom: "curved" | "flat";
  ends: "rounded" | "flat";
}

/** Orthogonal editor choices over the versioned, backward-compatible cutter types. */
export function fingerAccessOptions(hole: FingerHole): FingerAccessOptions {
  return {
    shape: isElongatedFingerHole(hole) ? "slot" : "round",
    bottom: hasFlatFingerHoleBottom(hole) ? "flat" : "curved",
    ends: isElongatedFingerHole(hole)
      ? hasFlatFingerHoleEnds(hole) ? "flat" : "rounded"
      : hole.slotEnds ?? "rounded",
  };
}

/** Changes geometry choices without overwriting requested dimensions or edge radii. */
export function fingerAccessOptionsPatch(
  hole: FingerHole,
  change: Partial<FingerAccessOptions>,
): Pick<FingerHole, "kind" | "slotEnds" | "depthMm"> {
  const { shape, bottom, ends } = { ...fingerAccessOptions(hole), ...change };
  const kind = shape === "round"
    ? bottom === "flat" ? "straight" : "deep-scoop"
    : ends === "flat"
      ? bottom === "flat" ? "flat-ended-straight" : "flat-ended-scoop"
      : bottom === "flat" ? "oblong-straight" : "oblong-deep-scoop";
  return { kind, slotEnds: ends, depthMm: effectiveFingerHoleDepthMm(hole) };
}

/** Circular-segment radius preserving the opening width at shallow depths. */
export function flatEndedScoopRadiusMm(
  hole: Pick<FingerHole, "diameterMm" | "depthMm">,
): number {
  const halfWidth = hole.diameterMm / 2;
  const depth = Math.min(hole.depthMm, halfWidth);
  return (halfWidth * halfWidth + depth * depth) / (2 * depth);
}

/** Whether the hole has independently editable length and rotation. */
export function isElongatedFingerHole(hole: Pick<FingerHole, "kind">): boolean {
  return hole.kind === "oblong-deep-scoop" || hole.kind === "oblong-straight" || hasFlatFingerHoleEnds(hole);
}

/** Flat ends can be closer together than the channel width. */
export function minimumFingerHoleLengthMm(hole: Pick<FingerHole, "kind" | "diameterMm">): number {
  return hasFlatFingerHoleEnds(hole)
    ? MIN_FINGER_HOLE_DIAMETER_MM
    : hole.diameterMm + MIN_OBLONG_DEEP_SCOOP_SPAN_MM;
}

export interface ElongatedFingerHoleEndpoints {
  /** Centres of the end caps or flat end faces in shape-local mm. */
  start: Point;
  end: Point;
  /** Effective overall end-to-end mouth length. */
  lengthMm: number;
}

/** Shape-local end handles: cap centres for oblongs, end faces for flat ends. */
export function elongatedFingerHoleEndpoints(
  hole: Pick<
    FingerHole,
    "center" | "diameterMm" | "lengthMm" | "rotationDeg"
  > & Partial<Pick<FingerHole, "kind">>,
): ElongatedFingerHoleEndpoints {
  const minimumLength = minimumFingerHoleLengthMm({ ...hole, kind: hole.kind ?? "oblong-deep-scoop" });
  const lengthMm = Math.min(
    MAX_FINGER_SLOT_LENGTH_MM,
    Math.max(hole.lengthMm ?? DEFAULT_OBLONG_DEEP_SCOOP_LENGTH_MM, minimumLength),
  );
  const halfSpan = (lengthMm - (hasFlatFingerHoleEnds(hole) ? 0 : hole.diameterMm)) / 2;
  const radians = ((hole.rotationDeg ?? 0) * Math.PI) / 180;
  const dx = halfSpan * Math.cos(radians);
  const dy = halfSpan * Math.sin(radians);
  return {
    start: { x: hole.center.x - dx, y: hole.center.y - dy },
    end: { x: hole.center.x + dx, y: hole.center.y + dy },
    lengthMm,
  };
}

/**
 * Moves one elongated scoop end while the opposite end stays fixed. This is shared by
 * the editor and tests so endpoint dragging, resizing and rotation are one
 * operation with one source of truth.
 */
export function resizeElongatedFingerHoleFromEndpoint(
  hole: FingerHole,
  endpoint: "start" | "end",
  dragged: Point,
  spec?: FingerAccessBinSpec,
): FingerHole {
  const current = elongatedFingerHoleEndpoints(hole);
  const fixed = endpoint === "start" ? current.end : current.start;
  let dx = endpoint === "start" ? fixed.x - dragged.x : dragged.x - fixed.x;
  let dy = endpoint === "start" ? fixed.y - dragged.y : dragged.y - fixed.y;
  let span = Math.hypot(dx, dy);
  if (span < 1e-9) {
    const radians = ((hole.rotationDeg ?? 0) * Math.PI) / 180;
    dx = Math.cos(radians);
    dy = Math.sin(radians);
    span = 1;
  }
  const capLength = hasFlatFingerHoleEnds(hole) ? 0 : hole.diameterMm;
  const clampedSpan = Math.min(
    MAX_FINGER_SLOT_LENGTH_MM - capLength,
    Math.max(minimumFingerHoleLengthMm(hole) - capLength, span),
  );
  const ux = dx / span;
  const uy = dy / span;
  const start = endpoint === "start"
    ? { x: fixed.x - ux * clampedSpan, y: fixed.y - uy * clampedSpan }
    : fixed;
  const end = endpoint === "end"
    ? { x: fixed.x + ux * clampedSpan, y: fixed.y + uy * clampedSpan }
    : fixed;
  const rotationDeg =
    ((Math.atan2(end.y - start.y, end.x - start.x) * 180) / Math.PI + 360) % 360;
  const resized = {
    ...hole,
    center: { x: (start.x + end.x) / 2, y: (start.y + end.y) / 2 },
    lengthMm: clampedSpan + capLength,
    rotationDeg,
  };
  if (!spec) return resized;
  const bounded = clampFingerHoleToBin(resized, spec);
  const boundedSpan = elongatedFingerHoleEndpoints(bounded).lengthMm -
    (hasFlatFingerHoleEnds(bounded) ? 0 : bounded.diameterMm);
  const direction = endpoint === "end" ? 1 : -1;
  return { ...bounded, center: {
    x: fixed.x + direction * ux * boundedSpan / 2,
    y: fixed.y + direction * uy * boundedSpan / 2,
  } };
}

/**
 * Resizes a mouth from its radial/width handle. Round holes keep their centre
 * fixed. Oblong holes keep both cap centres fixed, so changing width does not
 * unexpectedly change either end position. Flat-ended scoops retain their length.
 */
export function resizeFingerHoleFromWidthHandle(
  hole: FingerHole,
  dragged: Point,
  spec?: FingerAccessBinSpec,
): FingerHole {
  if (!isElongatedFingerHole(hole)) {
    const diameterMm = Math.min(
      spec ? fingerHoleSizeLimits(hole, spec).diameterMm : MAX_FINGER_HOLE_DIAMETER_MM,
      Math.max(
        MIN_FINGER_HOLE_DIAMETER_MM,
        2 * Math.hypot(dragged.x - hole.center.x, dragged.y - hole.center.y),
      ),
    );
    // Legacy spherical dishes keep their current depth when explicitly resized.
    return { ...hole, diameterMm, depthMm: effectiveFingerHoleDepthMm(hole),
      kind: hole.kind === "scoop" ? "deep-scoop" : hole.kind };
  }

  const endpoints = elongatedFingerHoleEndpoints(hole);
  const span = Math.hypot(
    endpoints.end.x - endpoints.start.x,
    endpoints.end.y - endpoints.start.y,
  );
  const radians = ((hole.rotationDeg ?? 0) * Math.PI) / 180;
  const normal = { x: -Math.sin(radians), y: Math.cos(radians) };
  const signedDistance =
    (dragged.x - hole.center.x) * normal.x +
    (dragged.y - hole.center.y) * normal.y;
  const bounds = spec ? fingerAccessBinBounds(spec, hole) : null;
  const maximumWidth = !spec || !bounds ? MAX_FINGER_SLOT_WIDTH_MM
    : hasFlatFingerHoleEnds(hole) ? fingerHoleSizeLimits(hole, spec).diameterMm
      : Math.max(MIN_FINGER_HOLE_DIAMETER_MM, Math.min(
          bounds.x - span * Math.abs(Math.cos(radians)),
          bounds.y - span * Math.abs(Math.sin(radians)),
        ));
  const diameterMm = Math.min(
    MAX_FINGER_SLOT_WIDTH_MM, Math.floor((maximumWidth + 1e-7) * 100) / 100,
    hasFlatFingerHoleEnds(hole) ? MAX_FINGER_SLOT_WIDTH_MM : MAX_FINGER_SLOT_LENGTH_MM - span,
    Math.max(MIN_FINGER_HOLE_DIAMETER_MM, 2 * Math.abs(signedDistance)),
  );
  return {
    ...hole,
    diameterMm,
    depthMm: hole.depthMm,
    lengthMm: hasFlatFingerHoleEnds(hole) ? endpoints.lengthMm : span + diameterMm,
  };
}

const cutoutPlacementInputSchema = z
  .object({
    id: z.string().min(1),
    shapeId: z.string().min(1),
    /** Hole objects retain material wherever their volume overlaps a pocket. */
    role: z.literal("hole").optional(),
    designLink: designLinkSchema.optional(),
    placementGroup: objectGroupSchema.optional(),
    /** Keep the last resolved millimeter depth when the border is disabled. */
    matchBorderDepth: z.boolean().optional(),
    /** Unadjusted depths and mouth anchor retained for reversible fill edits. */
    fillHeightReference: z.object({
      topZ: z.number().finite(),
      position: vec2Schema,
      depth: depthSpecSchema,
      splitDepths: z.tuple([depthSpecSchema, depthSpecSchema]).optional(),
    }).strict().optional(),
    /** Placement-local name; absent on older pockets that use the source name. */
    name: z.string().trim().min(1).optional(),
    /** Bin-local mm, y-up, origin at the bin centre. */
    position: vec2Schema,
    /** Vertical translation from the original top-plane anchor, in mm. */
    zOffsetMm: z.number().finite().min(-300).max(300).optional(),
    /** Lowest point of a rigid pocket. Absent on legacy surface-anchored pockets. */
    elevationMm: z.number().finite().min(0).max(300).optional(),
    /** Optional upward clearance; absent preserves the finite authored pocket. */
    insertionMode: z.enum(["axis", "vertical"]).optional(),
    /** Local object axis for axial insertion; absent retains the original Z axis. */
    insertionAxis: z.enum(["x", "y", "z"]).optional(),
    /** Missing coverage and axis preserve legacy bin-vertical floor coloring. */
    colorCoverage: z.enum(["floor", "interior"]).optional(),
    colorFloorAxis: z.enum(["insertion", "vertical", "x", "y", "z"]).optional(),
    /** CCW-positive in the y-up bin frame. */
    rotationDeg: z.number().finite().default(0),
    /** X/Y orientation in the authored frame; Z heading remains rotationDeg. */
    tilt: objectRotationSchema.pick({ xDeg: true, yDeg: true }).optional(),
    mirrored: z.boolean().default(false),
    /** Independent placement scale; 1 = the traced silhouette's true size. */
    scaleX: z.number().finite().min(0.05).max(20).default(1),
    scaleY: z.number().finite().min(0.05).max(20).default(1),
    /** Editor preference for subsequent mouse/numeric resizing. */
    aspectRatioLocked: z.boolean().default(true),
    depth: depthSpecSchema.default({
      mode: "remaining",
      floorThicknessMm: BASE_HEIGHT,
    }),
    /** An arrangeable outline awaiting a user's depth choice; never cut or print it. */
    depthPending: z.literal(true).optional(),
    split: pocketSplitSchema.optional(),
    profileBottom: profileBottomSchema.optional(),
    /** Free X/Y rotation of a profile object, independent of ordinary pocket tilt. */
    profileRotation: objectRotationSchema.pick({ xDeg: true, yDeg: true }).optional(),
    /** Signed per-edge fit adjustment after scaling: negative shrinks, positive grows. */
    clearanceMm: z.number().min(-5).max(5).default(0),
    /** 2D rounding of vertical pocket edges (offset −r then +r). */
    cornerRoundMm: z.number().min(0).max(5).default(1),
    /** Round-over radius where the pocket wall meets the top surface. */
    topFilletMm: z.number().min(0).max(5).default(0),
    /** Bottom-edge fillet radius; clamped to depth/2 at build time. */
    bottomFilletMm: z.number().min(0).max(6).default(R_F2),
    /** Project schemas 1–6 only; current holes live at project level. */
    fingerHoles: z.array(fingerHoleSchema).default([]),
    /** Schema-v1 compatibility; normalized into a scoop finger access below. */
    scoop: legacyScoopSpecSchema.nullable().optional(),
  })
  .strict()
  .superRefine((pocket, context) => {
    if (pocket.insertionMode && pocket.elevationMm === undefined) {
      context.addIssue({ code: z.ZodIssueCode.custom, path: ["insertionMode"],
        message: "Insertion clearance requires a rigid pocket elevation." });
    }
  });

/**
 * Normalizes schema-v1's one-off `scoop` into the schema-v2 per-hole model.
 * New documents never retain the legacy field, while old autosaves and files
 * load without losing geometry.
 */
export const cutoutPlacementSchema = cutoutPlacementInputSchema.transform(
  ({ scoop, ...placement }) => {
    if (!scoop) return placement;
    const ids = new Set(placement.fingerHoles.map((hole) => hole.id));
    let id = "legacy-scoop";
    let suffix = 2;
    while (ids.has(id)) id = `legacy-scoop-${suffix++}`;
    return {
      ...placement,
      fingerHoles: [
        ...placement.fingerHoles,
        {
          id,
          kind: "scoop" as const,
          ...scoop,
          topFilletMm: 0,
          bottomFilletMm: 0,
        },
      ],
    };
  },
);

export type CutoutPlacement = z.infer<typeof cutoutPlacementSchema>;
export type CutoutPlacementInput = z.input<typeof cutoutPlacementSchema>;

/** Pocket labels belong to placements; the source shape remains shared geometry. */
export function pocketName(
  cutout: Pick<CutoutPlacement, "name">,
  shape: Pick<TracedShape, "name"> | undefined | null,
): string {
  return cutout.name ?? shape?.name ?? "Missing shape";
}

/** The original depth is retained for removing a split; only active depths cut. */
export function pocketDepths(cutout: Pick<CutoutPlacement, "depth" | "split"> & Partial<Pick<CutoutPlacement, "profileBottom">>): readonly DepthSpec[] {
  if (cutout.profileBottom) return [{ mode: "remaining", floorThicknessMm: cutout.profileBottom.elevationMm }];
  return cutout.split?.depths ?? [cutout.depth];
}

/** True when the pocket cuts at least one floor that can carry a bottom fillet. */
export function hasPocketFloor(cutout: CutoutPlacement): boolean {
  if (cutout.profileBottom) return false;
  if (hasRigidPocket(cutout)) return true;
  return pocketDepths(cutout).some(depth => depth.mode !== "through");
}

/** Resolve the section-specific outline used by tilted split seats (matching the exporter). */
export function pocketSectionOutlines(
  cutout: Pick<CutoutPlacement, "depth" | "split" | "profileBottom">,
  shape?: Pick<TracedShape, "outlineMm"> | null,
): Array<Pick<TracedShape, "outlineMm"> | null> {
  const activeDepths = pocketDepths(cutout);
  if (!shape) return activeDepths.map(() => null);
  if (cutout.split && !cutout.profileBottom) {
    const split = resolvePocketSplit(shape.outlineMm, cutout.split.boundary);
    if (!split.error && split.regions) {
      const regions = split.regions;
      return activeDepths.map((_, index) => ({ outlineMm: regions[index] ?? shape.outlineMm }));
    }
  }
  return activeDepths.map(() => shape);
}

/** Maximum top-edge fillet radius the exporter can honor without clamping. */
export function maximumPocketTopFilletMm(
  spec: FillHeightSpec,
  cutout: CutoutPlacement,
  shape?: Pick<TracedShape, "outlineMm"> | null,
): number {
  if (cutout.profileBottom) return 0;
  const activeDepths = pocketDepths(cutout);
  if (hasRigidPocket(cutout)) {
    const realTop = resolvePocketDepth(spec, cutout.depth).infillTopZ;
    const dimensions = activeDepths.map(depth =>
      depth.mode === "mm" ? depth.value : depth.sourceDepthMm ?? (depth.mode === "remaining" ? realTop - depth.floorThicknessMm : realTop),
    );
    const resolved = shape
      ? activeDepths.map(depth => resolvePlacedPocketDepth(spec, depth, shape, cutout))
      : activeDepths.map(depth => resolvePocketDepth(spec, depth));
    const lowestFloor = Math.min(...resolved.map(pocket => pocket.floorZ ?? 0));
    return Math.min(5, ...dimensions.map(depth => Math.max(0, depth) / 2), Math.max(0, realTop - lowestFloor) / 2);
  }
  if ((hasPocketTilt(cutout) || (cutout.zOffsetMm ?? 0) !== 0) && shape) {
    const sectionShapes = pocketSectionOutlines(cutout, shape);
    const resolved = activeDepths.map((depth, index) =>
      resolvePlacedPocketDepth(spec, depth, sectionShapes[index] ?? shape, cutout),
    );
    const activeSeats = resolved.filter(pocket => pocket.floorZ === null || pocket.floorZ < pocket.infillTopZ);
    if (!activeSeats.length) return 0;
    const verticalDepth = Math.min(...activeSeats.map(pocket =>
      pocket.highestFloorZ === null
        ? Infinity
        : pocket.infillTopZ - (pocket.highestFloorZ < pocket.infillTopZ ? pocket.highestFloorZ : pocket.floorZ!),
    ));
    const crossingSeat = activeSeats.some(pocket => pocket.highestFloorZ !== null && pocket.highestFloorZ >= pocket.infillTopZ);
    const axialDepth = crossingSeat ? Math.min(...activeSeats.map(pocket => pocket.axialDepthMm ?? Infinity)) : Infinity;
    return Math.min(5, Math.max(0, verticalDepth) / 2, Math.max(0, axialDepth) / 2);
  }
  const depths = activeDepths.map(depth => resolvePocketDepth(spec, depth).depthMm ?? Infinity);
  const shallowest = Math.min(...depths);
  return Math.min(5, shallowest === Infinity ? 5 : Math.max(0, shallowest) / 2);
}

/** Actual top-edge fillet radius built by the exporter. */
export function effectivePocketTopFilletMm(
  spec: FillHeightSpec,
  cutout: CutoutPlacement,
  shape?: Pick<TracedShape, "outlineMm"> | null,
): number {
  return Math.min(cutout.topFilletMm, maximumPocketTopFilletMm(spec, cutout, shape));
}

/** Per-section maximum bottom-edge fillet radius (0 for through cuts or profile bottoms). */
export function maximumPocketSectionBottomFilletMm(
  spec: FillHeightSpec,
  cutout: CutoutPlacement,
  depth: DepthSpec,
  shape?: Pick<TracedShape, "outlineMm"> | null,
  sectionIndex?: number,
): number {
  if (cutout.profileBottom) return 0;
  if (hasRigidPocket(cutout)) {
    const realTop = resolvePocketDepth(spec, depth).infillTopZ;
    const dim = depth.mode === "mm" ? depth.value : depth.sourceDepthMm ?? (depth.mode === "remaining" ? realTop - depth.floorThicknessMm : realTop);
    return Math.min(6, Math.max(0, dim) / 2);
  }
  if ((hasPocketTilt(cutout) || (cutout.zOffsetMm ?? 0) !== 0) && shape) {
    const sectionShape = sectionIndex !== undefined
      ? (pocketSectionOutlines(cutout, shape)[sectionIndex] ?? shape)
      : shape;
    const resolved = resolvePlacedPocketDepth(spec, depth, sectionShape, cutout);
    if (resolved.floorZ === null) return 0;
    return Math.min(6, Math.max(0, resolved.axialDepthMm ?? 0) / 2);
  }
  const resolved = resolvePocketDepth(spec, depth);
  if (resolved.floorZ === null) return 0;
  return Math.min(6, Math.max(0, resolved.depthMm ?? 0) / 2);
}

/** Actual bottom-edge fillet radius for one section. */
export function effectivePocketSectionBottomFilletMm(
  spec: FillHeightSpec,
  cutout: CutoutPlacement,
  depth: DepthSpec,
  shape?: Pick<TracedShape, "outlineMm"> | null,
  sectionIndex?: number,
): number {
  return Math.min(cutout.bottomFilletMm, maximumPocketSectionBottomFilletMm(spec, cutout, depth, shape, sectionIndex));
}

/** Minimum effective bottom-edge fillet across all floor-bearing sections (0 if through-only or profile-bottom). */
export function effectivePocketBottomFilletMm(
  spec: FillHeightSpec,
  cutout: CutoutPlacement,
  shape?: Pick<TracedShape, "outlineMm"> | null,
): number {
  if (!hasPocketFloor(cutout)) return 0;
  const sectionShapes = pocketSectionOutlines(cutout, shape);
  const limits = pocketDepths(cutout)
    .map((depth, index) => ({ depth, index }))
    .filter(({ depth }) => hasRigidPocket(cutout) || depth.mode !== "through")
    .map(({ depth, index }) => maximumPocketSectionBottomFilletMm(spec, cutout, depth, sectionShapes[index] ?? shape));
  return Math.min(cutout.bottomFilletMm, ...limits);
}

function pointToSegmentDistSq(px: number, py: number, ax: number, ay: number, bx: number, by: number): number {
  const dx = bx - ax;
  const dy = by - ay;
  const lenSq = dx * dx + dy * dy;
  if (lenSq === 0) return (px - ax) ** 2 + (py - ay) ** 2;
  const t = Math.max(0, Math.min(1, ((px - ax) * dx + (py - ay) * dy) / lenSq));
  const cx = ax + t * dx;
  const cy = ay + t * dy;
  return (px - cx) ** 2 + (py - cy) ** 2;
}

function signedDistanceToPart(part: Outline[number], px: number, py: number): number {
  let inside = pointInRing(part.outer, { x: px, y: py });
  if (inside) {
    for (const hole of part.holes) {
      if (pointInRing(hole, { x: px, y: py })) {
        inside = false;
        break;
      }
    }
  }
  let minDistSq = Infinity;
  const scanRing = (ring: readonly Point[]) => {
    for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
      const dSq = pointToSegmentDistSq(px, py, ring[j].x, ring[j].y, ring[i].x, ring[i].y);
      if (dSq < minDistSq) minDistSq = dSq;
    }
  };
  scanRing(part.outer);
  for (const hole of part.holes) scanRing(hole);
  const dist = Math.sqrt(minDistSq);
  return inside ? dist : -dist;
}

function partMaxInscribedRadiusMm(part: Outline[number], precision = 1e-4): number {
  const bounds = ringBounds(part.outer);
  if (!bounds) return 0;
  const width = bounds.maxX - bounds.minX;
  const height = bounds.maxY - bounds.minY;
  const cellSize = Math.min(width, height);
  if (cellSize <= 0) return 0;

  type Cell = { x: number; y: number; h: number; d: number; max: number };
  const makeCell = (x: number, y: number, h: number): Cell => {
    const d = signedDistanceToPart(part, x, y);
    return { x, y, h, d, max: d + h * Math.SQRT2 };
  };

  // Max-heap ordered by cell.max (branch-and-bound pole of inaccessibility).
  const heap: Cell[] = [];
  const push = (cell: Cell) => {
    heap.push(cell);
    let idx = heap.length - 1;
    while (idx > 0) {
      const parent = (idx - 1) >> 1;
      if (heap[parent].max >= heap[idx].max) break;
      const tmp = heap[parent];
      heap[parent] = heap[idx];
      heap[idx] = tmp;
      idx = parent;
    }
  };
  const pop = (): Cell | undefined => {
    if (!heap.length) return undefined;
    const top = heap[0];
    const last = heap.pop()!;
    if (heap.length) {
      heap[0] = last;
      let idx = 0;
      while (true) {
        const left = idx * 2 + 1;
        const right = left + 1;
        let largest = idx;
        if (left < heap.length && heap[left].max > heap[largest].max) largest = left;
        if (right < heap.length && heap[right].max > heap[largest].max) largest = right;
        if (largest === idx) break;
        const tmp = heap[idx];
        heap[idx] = heap[largest];
        heap[largest] = tmp;
        idx = largest;
      }
    }
    return top;
  };

  const h0 = cellSize / 2;
  for (let x = bounds.minX; x < bounds.maxX; x += cellSize) {
    for (let y = bounds.minY; y < bounds.maxY; y += cellSize) {
      push(makeCell(x + h0, y + h0, h0));
    }
  }

  let bestD = -Infinity;
  const centroid = ringCentroid(part.outer);
  if (centroid) bestD = Math.max(bestD, signedDistanceToPart(part, centroid.x, centroid.y));
  bestD = Math.max(bestD, signedDistanceToPart(part, (bounds.minX + bounds.maxX) / 2, (bounds.minY + bounds.maxY) / 2));

  let iterations = 0;
  while (heap.length > 0 && iterations++ < 4096) {
    const cell = pop()!;
    if (cell.d > bestD) bestD = cell.d;
    if (cell.max - bestD <= precision) break;
    const h = cell.h / 2;
    if (h <= precision / 2) continue;
    for (const [dx, dy] of [[-h, -h], [h, -h], [-h, h], [h, h]] as const) {
      const child = makeCell(cell.x + dx, cell.y + dy, h);
      if (child.d > bestD) bestD = child.d;
      if (child.max > bestD + precision) push(child);
    }
  }
  return Math.max(0, bestD);
}

/** Maximum inscribed disk radius (mm) across all parts of a 2D outline. */
export function outlineMaxInscribedRadiusMm(outline: Outline, outwardClearanceMm = 0): number {
  let maxRadius = 0;
  for (const part of outline) {
    // Positive clearance closes any hole whose own inscribed radius <= clearance.
    const activeHoles = outwardClearanceMm > 0
      ? part.holes.filter(hole => partMaxInscribedRadiusMm({ outer: hole, holes: [] }) > outwardClearanceMm)
      : part.holes;
    maxRadius = Math.max(maxRadius, partMaxInscribedRadiusMm({ outer: part.outer, holes: activeHoles }));
  }
  return maxRadius;
}

/** Maximum surviving opening radius after applying placement scale and clearanceMm. */
export function maximumPocketOpeningRadiusMm(
  shape: Pick<TracedShape, "outlineMm">,
  cutout: Pick<CutoutPlacement, "mirrored" | "scaleX" | "scaleY" | "clearanceMm">,
): number {
  const scaled = transformOutlinePlacement(shape.outlineMm, {
    position: { x: 0, y: 0 },
    rotationDeg: 0,
    mirrored: cutout.mirrored,
    scaleX: cutout.scaleX,
    scaleY: cutout.scaleY,
  });
  return outlineMaxInscribedRadiusMm(scaled, Math.max(0, cutout.clearanceMm)) + cutout.clearanceMm;
}

export function parseCutoutPlacement(input: unknown): CutoutPlacement {
  return cutoutPlacementSchema.parse(input);
}

// ---------------------------------------------------------------------------
// Placement transform
// ---------------------------------------------------------------------------

/**
 * Applies a placement to a shape-local outline: **scale → mirror → rotate
 * → translate**, then re-enforces the ring orientation invariant (mirroring
 * negates signed area, and downstream offsetting depends on outer-positive /
 * hole-negative winding).
 *
 * This is the single source of truth used by the editor rendering, the
 * validation rules, and the worker's cutter builder.
 */
export type PlacementTransform = Pick<
  CutoutPlacement,
  "position" | "rotationDeg" | "mirrored"
> & Partial<Pick<CutoutPlacement, "scaleX" | "scaleY" | "tilt" | "zOffsetMm" | "profileBottom" | "profileRotation" | "elevationMm" | "depth" | "split" | "insertionMode" | "insertionAxis">>;

/** Applies scale → mirror → rotate → translate to one shape-local point. */
export function transformPointPlacement(
  point: Point,
  placement: PlacementTransform,
): Point {
  if (hasPocketTilt(placement) && !hasRigidPocket(placement)) {
    const basis = pocketMouthBasis(placement);
    const x = point.x * (placement.scaleX ?? 1) * (placement.mirrored ? -1 : 1);
    const y = point.y * (placement.scaleY ?? 1);
    const axis = pocketAxis(placement);
    const offset = (placement.zOffsetMm ?? 0) / Math.max(0.01, axis.z);
    return { x: placement.position.x + basis.x.x * x + basis.y.x * y - axis.x * offset, y: placement.position.y + basis.x.y * x + basis.y.y * y - axis.y * offset };
  }
  const radians = (placement.rotationDeg * Math.PI) / 180;
  const cos = Math.cos(radians);
  const sin = Math.sin(radians);
  const scaledX = point.x * (placement.scaleX ?? 1);
  const x = placement.mirrored ? -scaledX : scaledX;
  const y = point.y * (placement.scaleY ?? 1);
  return {
    x: placement.position.x + x * cos - y * sin,
    y: placement.position.y + x * sin + y * cos,
  };
}

/** Inverse of {@link transformPointPlacement}: bin-local → shape-local. */
export function untransformPointPlacement(
  point: Point,
  placement: PlacementTransform,
): Point {
  if (hasPocketTilt(placement) && !hasRigidPocket(placement)) {
    const basis = pocketMouthBasis(placement);
    const axis = pocketAxis(placement);
    const offset = (placement.zOffsetMm ?? 0) / Math.max(0.01, axis.z);
    const dx = point.x - placement.position.x + axis.x * offset, dy = point.y - placement.position.y + axis.y * offset;
    const determinant = basis.x.x * basis.y.y - basis.y.x * basis.x.y;
    return { x: (dx * basis.y.y - dy * basis.y.x) / determinant / (placement.scaleX ?? 1) * (placement.mirrored ? -1 : 1), y: (dy * basis.x.x - dx * basis.x.y) / determinant / (placement.scaleY ?? 1) };
  }
  const radians = (placement.rotationDeg * Math.PI) / 180;
  const cos = Math.cos(radians);
  const sin = Math.sin(radians);
  const dx = point.x - placement.position.x;
  const dy = point.y - placement.position.y;
  const x = dx * cos + dy * sin;
  const y = -dx * sin + dy * cos;
  const unmirroredX = placement.mirrored ? -x : x;
  return {
    x: unmirroredX / (placement.scaleX ?? 1),
    y: y / (placement.scaleY ?? 1),
  };
}

export function transformOutlinePlacement(
  outlineMm: Outline,
  placement: PlacementTransform,
): Outline {
  if (placement.profileBottom) return profileFootprint(outlineMm, placement);
  if (hasRigidPocket(placement) && placement.depth) return rigidPocketFootprint(outlineMm, placement as CutoutPlacement);
  const transformPoint = (point: Point) => transformPointPlacement(point, placement);
  return outlineMm.map((shape) => ({
    outer: ensureOrientation(mapRing(shape.outer, transformPoint), OUTER_ORIENTATION),
    holes: shape.holes.map((hole) =>
      ensureOrientation(mapRing(hole, transformPoint), HOLE_ORIENTATION),
    ),
  }));
}

// ---------------------------------------------------------------------------
// Placement resizing
// ---------------------------------------------------------------------------

export type PocketResizeHandle =
  | "n"
  | "ne"
  | "e"
  | "se"
  | "s"
  | "sw"
  | "w"
  | "nw";

const MIN_POCKET_SCALE = 0.05;
const MAX_POCKET_SCALE = 20;

function clampPocketScale(value: number): number {
  return Math.min(MAX_POCKET_SCALE, Math.max(MIN_POCKET_SCALE, value));
}

function resizeHandlePoint(bounds: Bounds, handle: PocketResizeHandle): Point {
  const centerX = (bounds.minX + bounds.maxX) / 2;
  const centerY = (bounds.minY + bounds.maxY) / 2;
  return {
    x: handle.includes("w")
      ? bounds.minX
      : handle.includes("e")
        ? bounds.maxX
        : centerX,
    y: handle.includes("s")
      ? bounds.minY
      : handle.includes("n")
        ? bounds.maxY
        : centerY,
  };
}

function oppositeResizeHandle(handle: PocketResizeHandle): PocketResizeHandle {
  const opposite: Record<PocketResizeHandle, PocketResizeHandle> = {
    n: "s",
    ne: "sw",
    e: "w",
    se: "nw",
    s: "n",
    sw: "ne",
    w: "e",
    nw: "se",
  };
  return opposite[handle];
}

/**
 * Resizes one placed pocket from an oriented edge/corner handle. The opposite
 * handle remains fixed; `fromCenter` (Option/Alt in the editor) fixes the
 * bounds centre instead. Rotation and mirroring remain unchanged.
 */
export function resizeCutoutPlacementFromHandle(
  placement: CutoutPlacement,
  localBounds: Bounds,
  handle: PocketResizeHandle,
  draggedBinPoint: Point,
  fromCenter = false,
): CutoutPlacement {
  if (placement.profileBottom) {
    // The plan-view handles edit slot length and thickness independently. The
    // source's upright dimension never changes during a horizontal resize.
    const profile = placement.profileBottom, alongX = profileAlongX(profile);
    const virtual = { ...placement, profileBottom: undefined, tilt: undefined, zOffsetMm: undefined,
      mirrored: false, scaleX: 1, scaleY: 1, aspectRatioLocked: false };
    const resized = resizeCutoutPlacementFromHandle(virtual, localBounds, handle, draggedBinPoint, fromCenter);
    const lengthScale = alongX ? placement.scaleX : placement.scaleY;
    const nextScale = clampPocketScale(lengthScale * (alongX ? resized.scaleX : resized.scaleY));
    const widthMm = Math.max(0.1, Math.min(300, profile.widthMm * (alongX ? resized.scaleY : resized.scaleX)));
    const anchor = fromCenter ? { x: (localBounds.minX + localBounds.maxX) / 2, y: (localBounds.minY + localBounds.maxY) / 2 }
      : resizeHandlePoint(localBounds, oppositeResizeHandle(handle));
    const fixed = transformPointPlacement(anchor, virtual);
    const moved = transformPointPlacement(anchor, { ...virtual, position: { x: 0, y: 0 },
      scaleX: alongX ? nextScale / lengthScale : widthMm / profile.widthMm,
      scaleY: alongX ? widthMm / profile.widthMm : nextScale / lengthScale });
    return { ...placement, position: { x: fixed.x - moved.x, y: fixed.y - moved.y },
      ...(alongX ? { scaleX: nextScale } : { scaleY: nextScale }), profileBottom: { ...profile, widthMm } };
  }
  const moving = resizeHandlePoint(localBounds, handle);
  const anchor = fromCenter
    ? {
        x: (localBounds.minX + localBounds.maxX) / 2,
        y: (localBounds.minY + localBounds.maxY) / 2,
      }
    : resizeHandlePoint(localBounds, oppositeResizeHandle(handle));
  const anchorBin = transformPointPlacement(anchor, placement);

  const localVector = untransformPointPlacement(
    { x: draggedBinPoint.x - anchorBin.x, y: draggedBinPoint.y - anchorBin.y },
    { ...placement, position: { x: 0, y: 0 }, zOffsetMm: 0, scaleX: 1, scaleY: 1 },
  );
  const basis = { x: moving.x - anchor.x, y: moving.y - anchor.y };
  const changesX = handle.includes("e") || handle.includes("w");
  const changesY = handle.includes("n") || handle.includes("s");

  let scaleX = placement.scaleX;
  let scaleY = placement.scaleY;
  if (placement.aspectRatioLocked) {
    let factor: number;
    if (changesX && changesY) {
      const startVector = {
        x: basis.x * placement.scaleX,
        y: basis.y * placement.scaleY,
      };
      const lengthSq = startVector.x ** 2 + startVector.y ** 2;
      factor =
        lengthSq > 0
          ? (localVector.x * startVector.x + localVector.y * startVector.y) /
            lengthSq
          : 1;
    } else if (changesX && basis.x !== 0) {
      factor = localVector.x / basis.x / placement.scaleX;
    } else if (changesY && basis.y !== 0) {
      factor = localVector.y / basis.y / placement.scaleY;
    } else {
      factor = 1;
    }
    const minFactor = Math.max(
      MIN_POCKET_SCALE / placement.scaleX,
      MIN_POCKET_SCALE / placement.scaleY,
    );
    const maxFactor = Math.min(
      MAX_POCKET_SCALE / placement.scaleX,
      MAX_POCKET_SCALE / placement.scaleY,
    );
    factor = Math.min(maxFactor, Math.max(minFactor, factor));
    scaleX = placement.scaleX * factor;
    scaleY = placement.scaleY * factor;
  } else {
    if (changesX && basis.x !== 0) {
      scaleX = clampPocketScale(localVector.x / basis.x);
    }
    if (changesY && basis.y !== 0) {
      scaleY = clampPocketScale(localVector.y / basis.y);
    }
  }

  const withoutTranslation = transformPointPlacement(anchor, {
    tilt: placement.tilt,
    zOffsetMm: placement.zOffsetMm,
    position: { x: 0, y: 0 },
    rotationDeg: placement.rotationDeg,
    mirrored: placement.mirrored,
    scaleX,
    scaleY,
  });
  return {
    ...placement,
    position: {
      x: anchorBin.x - withoutTranslation.x,
      y: anchorBin.y - withoutTranslation.y,
    },
    scaleX,
    scaleY,
  };
}

// ---------------------------------------------------------------------------
// Placement footprint (outline + finger-access rims)
// ---------------------------------------------------------------------------

/** A CCW `segments`-gon approximating the circle, for validation geometry. */
export function circleRing(center: Point, radiusMm: number, segments = 24): Point[] {
  const ring: Point[] = [];
  for (let i = 0; i < segments; i++) {
    const angle = (2 * Math.PI * i) / segments;
    ring.push({
      x: center.x + radiusMm * Math.cos(angle),
      y: center.y + radiusMm * Math.sin(angle),
    });
  }
  return ring;
}

/** A CCW capsule between two cap centres, including both semicircular ends. */
export function capsuleRing(
  start: Point,
  end: Point,
  radiusMm: number,
  segments = 24,
): Point[] {
  const angle = Math.atan2(end.y - start.y, end.x - start.x);
  const halfSegments = Math.max(4, Math.ceil(segments / 2));
  const ring: Point[] = [];
  for (let index = 0; index <= halfSegments; index++) {
    const theta = angle - Math.PI / 2 + (Math.PI * index) / halfSegments;
    ring.push({
      x: end.x + radiusMm * Math.cos(theta),
      y: end.y + radiusMm * Math.sin(theta),
    });
  }
  for (let index = 0; index <= halfSegments; index++) {
    const theta = angle + Math.PI / 2 + (Math.PI * index) / halfSegments;
    ring.push({
      x: start.x + radiusMm * Math.cos(theta),
      y: start.y + radiusMm * Math.sin(theta),
    });
  }
  return ring;
}

/** CCW, centred rectangle with circular corners inside its nominal dimensions. */
export function roundedRectangleRing(
  width: number,
  height: number,
  radius: number,
  segments = 24,
): Point[] {
  const hx = width / 2;
  const hy = height / 2;
  const r = Math.max(0, Math.min(radius, hx, hy));
  if (r === 0) return [{ x: -hx, y: -hy }, { x: hx, y: -hy }, { x: hx, y: hy }, { x: -hx, y: hy }];
  const steps = Math.max(2, Math.ceil(segments / 4));
  const ring: Point[] = [];
  for (let corner = 0; corner < 4; corner++) {
    const cx = (corner < 2 ? 1 : -1) * (hx - r);
    const cy = (corner === 0 || corner === 3 ? -1 : 1) * (hy - r);
    for (let i = 0; i <= steps; i++) {
      const angle = (corner - 1 + i / steps) * Math.PI / 2;
      const point = { x: cx + r * Math.cos(angle), y: cy + r * Math.sin(angle) };
      const previous = ring[ring.length - 1];
      if (!previous || Math.hypot(point.x - previous.x, point.y - previous.y) > 1e-9) ring.push(point);
    }
  }
  if (Math.hypot(ring[0].x - ring[ring.length - 1].x, ring[0].y - ring[ring.length - 1].y) < 1e-9) ring.pop();
  return ring;
}

export const FINGER_HOLE_PREVIEW_CHORD_TOLERANCE_MM = 0.05;
export const FINGER_HOLE_EXPORT_CHORD_TOLERANCE_MM = 0.01;

/**
 * Resolve round-opening tessellation from maximum radial chord error (sagitta),
 * r * (1 - cos(PI / n)). Larger openings get more segments; requested quality
 * remains a minimum. Multiples of eight preserve cardinal points and match
 * the kernel's sphere/cylinder subdivisions. Slots keep their existing quality.
 */
export function fingerHoleCircularSegments(
  hole: FingerHole,
  minimumSegments = 24,
  maxChordErrorMm = 0.025,
): number {
  if (isElongatedFingerHole(hole)) return minimumSegments;
  if (!Number.isFinite(maxChordErrorMm) || maxChordErrorMm <= 0) {
    throw new Error("Finger access chord tolerance must be a positive finite distance.");
  }
  // Include the outward rim rounding so its widest circle is smooth too.
  const radius = hole.diameterMm / 2 + effectiveFingerHoleTopFilletMm(hole);
  const required = Math.PI / Math.acos(1 - Math.min(1, maxChordErrorMm / radius));
  return Math.ceil(Math.max(minimumSegments, required) / 8) * 8;
}

/** Plan-view rim used by rendering and validation; geometry may supply its own resolved quality. */
export function fingerHoleFootprintRing(
  hole: FingerHole,
  placement: PlacementTransform,
  segments = fingerHoleCircularSegments(hole),
): Point[] {
  const local = isElongatedFingerHole(hole)
    ? (() => {
        const { start, end } = elongatedFingerHoleEndpoints(hole);
        if (hasFlatFingerHoleEnds(hole)) {
          const radians = ((hole.rotationDeg ?? 0) * Math.PI) / 180;
          return roundedRectangleRing(elongatedFingerHoleEndpoints(hole).lengthMm,
            hole.diameterMm, effectiveFingerHoleCornerRoundMm(hole), segments).map(({ x, y }) => ({
              x: hole.center.x + x * Math.cos(radians) - y * Math.sin(radians),
              y: hole.center.y + x * Math.sin(radians) + y * Math.cos(radians),
            }));
        }
        return capsuleRing(start, end, hole.diameterMm / 2, segments);
      })()
    : circleRing(hole.center, hole.diameterMm / 2, segments);
  return ensureOrientation(
    mapRing(local, (point) => transformPointPlacement(point, placement)),
    OUTER_ORIENTATION,
  );
}

export interface PlacementFootprint {
  /** The tool outline in bin-local mm. */
  outline: Outline;
  /**
   * Straight-hole and scoop rims in bin-local mm, as CCW rings. Kept apart
   * from the outline because rules apply the fit clearance to the outline
   * only — features are cut at their exact diameter.
   */
  features: Point[][];
}

/**
 * Conservative allowance for synchronous layout checks and packing. These
 * operate on the traced rings without kernel offsets, so inward clearance
 * cannot be credited as extra room (it can split or erase thin features).
 * The actual cutter and fit template apply the full signed clearance.
 */
export function pocketLayoutAllowanceMm(
  cutout: Pick<CutoutPlacement, "clearanceMm" | "topFilletMm"> & Partial<Pick<CutoutPlacement, "tilt" | "rotationDeg" | "profileBottom">>,
): number {
  if (cutout.profileBottom) return 0;
  return Math.max(0, cutout.clearanceMm) / Math.max(0.01, pocketAxis({ ...cutout, rotationDeg: cutout.rotationDeg ?? 0 }).z) + cutout.topFilletMm;
}

/**
 * Everything a tool-pocket placement occupies in the bin frame. The feature
 * array is retained as a compatibility shape but remains empty; independent
 * finger access features are measured separately.
 */
export function placementFootprint(
  shape: Pick<TracedShape, "outlineMm">,
  placement: Pick<
    CutoutPlacement,
    "position" | "rotationDeg" | "mirrored" | "fingerHoles"
  > & Partial<Pick<CutoutPlacement, "scaleX" | "scaleY" | "tilt" | "zOffsetMm" | "profileBottom" | "profileRotation">>,
  segments = 24,
): PlacementFootprint {
  return {
    outline: transformOutlinePlacement(shape.outlineMm, placement),
    // Legacy nested holes migrate to project-level objects before current
    // layout math runs.
    features: [],
  };
}

// ---------------------------------------------------------------------------
// Depth resolution
// ---------------------------------------------------------------------------

/** Default material left under a new pocket, measured from the actual underside. */
export function defaultPocketFloorThicknessMm(spec: Pick<BinSpec, "flatBottom"> & Partial<Pick<BinSpec, "pegBottom">>): number {
  return hasSmoothBase(spec) ? 2 : BASE_HEIGHT;
}

export interface ResolvedPocket {
  /** Absolute z of the pocket floor, or null for a through cut. */
  floorZ: number | null;
  /** Absolute z of the infill's top surface — where pockets start. */
  infillTopZ: number;
  /** Cutter top, above the lip so the pocket mouth is always open. */
  cutterTopZ: number;
  /** Pocket depth below the infill top, or null for a through cut. */
  depthMm: number | null;
}

/**
 * Turns a {@link DepthSpec} into absolute z values in the bin frame.
 *
 * The infill top uses the shared percentage-based fill height above the base.
 * `remaining` measures the floor from the
 * bin's bottom, so the default `BASE_HEIGHT` puts the pocket floor exactly on
 * top of the base. Geometric impossibilities (negative depth, floor above the
 * infill) are validation's job, not an exception here.
 */
export function resolvePocketDepth(
  spec: FillHeightSpec,
  depth: DepthSpec,
): ResolvedPocket {
  const infillTopZ = resolveInfillTopZ(spec);
  const cutterTopZ = binTotalHeightMm(spec.heightUnits, spec.lip === "standard") + edgeRiseMm(spec) + 1;

  let floorZ: number | null;
  switch (depth.mode) {
    case "through":
      floorZ = null;
      break;
    case "mm":
      floorZ = infillTopZ - depth.value;
      break;
    case "remaining":
      floorZ = depth.floorThicknessMm;
      break;
  }

  return {
    floorZ,
    infillTopZ,
    cutterTopZ,
    depthMm: floorZ === null ? null : infillTopZ - floorZ,
  };
}

/** Initial access bottom sits 1 mm above the highest usable pocket floor. */
export function defaultFingerAccessDepthMm(
  spec: FillHeightSpec,
  cutouts: readonly Pick<CutoutPlacement, "depth" | "split" | "role">[],
): number {
  const { infillTopZ } = resolvePocketDepth(spec, { mode: "through" });
  let highestFloor: number | null = null;
  for (const cutout of cutouts) {
    if (cutout.role === "hole") continue;
    for (const depth of pocketDepths(cutout)) {
      const { floorZ, depthMm } = resolvePocketDepth(spec, depth);
      if (floorZ === null || floorZ < 0 || depthMm === null || depthMm <= 0) continue;
      highestFloor = Math.max(highestFloor ?? floorZ, floorZ);
    }
  }
  // No floor exists in an empty or through-only layout; retain the 12 mm fallback.
  const depthMm = highestFloor === null ? 12 : infillTopZ - highestFloor - 1;
  return Math.min(120, infillTopZ, Math.max(1, depthMm));
}

// ---------------------------------------------------------------------------
// Bin interior and view flip
// ---------------------------------------------------------------------------

export interface BinInterior {
  widthMm: number;
  lengthMm: number;
  /** Corner radius of the interior boundary (R_F2). */
  cornerRadiusMm: number;
}

type GridFootprintSpec = Pick<BinSpec, "gridX" | "gridY"> &
  Partial<Pick<BinSpec, "gridPitch" | "arbitrarySizeMm">> & { footprint?: BinFootprint };

/** The cavity footprint the pockets must stay inside. */
export function binInteriorMm(spec: GridFootprintSpec): BinInterior {
  return {
    widthMm: binWidthMm(spec) - 2 * D_WALL,
    lengthMm: binLengthMm(spec) - 2 * D_WALL,
    cornerRadiusMm: R_F2,
  };
}

/**
 * Signed distance from a bin-local point to the interior boundary; positive
 * inside. Exact for the rounded rectangle because it is convex — which is
 * also why per-vertex checks in validation are exact for whole polygons.
 */
export function signedDistanceToInterior(
  point: Point,
  spec: GridFootprintSpec,
): number {
  if (spec.footprint?.kind === "custom") {
    return signedDistanceToFootprintRing(point, footprintInteriorRingMm(spec));
  }
  const { widthMm, lengthMm, cornerRadiusMm } = binInteriorMm(spec);
  const halfW = widthMm / 2;
  const halfL = lengthMm / 2;
  const ax = Math.abs(point.x);
  const ay = Math.abs(point.y);

  const cornerX = halfW - cornerRadiusMm;
  const cornerY = halfL - cornerRadiusMm;
  if (ax > cornerX && ay > cornerY) {
    return cornerRadiusMm - Math.hypot(ax - cornerX, ay - cornerY);
  }
  return Math.min(halfW - ax, halfL - ay);
}

/**
 * Bin frame (y-up, centre origin) → 2D canvas frame (y-down, top-left
 * origin, content size = the bin footprint). The one and only view flip.
 */
export function binToCanvas(
  point: Point,
  spec: GridFootprintSpec,
): Point {
  return {
    x: point.x + binWidthMm(spec) / 2,
    y: binLengthMm(spec) / 2 - point.y,
  };
}

/** Inverse of {@link binToCanvas}. */
export function canvasToBin(
  point: Point,
  spec: GridFootprintSpec,
): Point {
  return {
    x: point.x - binWidthMm(spec) / 2,
    y: binLengthMm(spec) / 2 - point.y,
  };
}

/** Ignore floating-point residue at the bin underside (far below print precision). */
export const POCKET_DEPTH_EPSILON_MM = 1e-8;
const floorAtUnderside = (z: number): number => Math.abs(z) < POCKET_DEPTH_EPSILON_MM ? 0 : z;

/** Axial depth and actual lowest/highest floor for a tilted extrusion. The
 * remaining-floor mode reserves clearance for the local outline offset too. */
export function resolvePlacedPocketDepth(spec: Pick<BinSpec, "heightUnits" | "lip">, depth: DepthSpec, shape: Pick<TracedShape, "outlineMm">, cutout: CutoutPlacement): ResolvedPocket & { highestFloorZ: number | null; axialDepthMm: number | null } {
  const ordinary = resolvePocketDepth(spec, depth);
  if (hasRigidPocket(cutout)) {
    if (depth.mode === "through") return { ...ordinary, floorZ: cutout.elevationMm!, highestFloorZ: cutout.elevationMm!,
      axialDepthMm: depth.sourceDepthMm ?? ordinary.infillTopZ, depthMm: Math.max(0, ordinary.infillTopZ-cutout.elevationMm!) };
    const floorZ = depth.mode === "remaining" ? Math.max(cutout.elevationMm!, depth.floorThicknessMm) : cutout.elevationMm!;
    return { ...ordinary, floorZ, highestFloorZ: floorZ, axialDepthMm: depth.mode === "remaining" ? depth.sourceDepthMm ?? ordinary.depthMm : ordinary.depthMm,
      depthMm: Math.max(0, ordinary.infillTopZ - floorZ) };
  }
  if (cutout.profileBottom) {
    const floorZ = cutout.profileBottom.elevationMm;
    const segments = profileFloorSegments(shape.outlineMm, cutout);
    const highestFloorZ = hasProfileRotation(cutout)
      ? Math.max(floorZ, ...profilePrisms(shape.outlineMm, cutout).flatMap(c => c.vertices.map(p => p.z)))
      : Math.max(floorZ, ...segments.flatMap(s => [s.a.y, s.b.y]));
    return { ...ordinary, floorZ, highestFloorZ, axialDepthMm: null, depthMm: Math.max(0, ordinary.infillTopZ - floorZ) };
  }
  const offset = cutout.zOffsetMm ?? 0;
  if (!hasPocketTilt(cutout)) {
    const floorZ = ordinary.floorZ === null ? null : floorAtUnderside(ordinary.floorZ + offset);
    return { ...ordinary, floorZ, highestFloorZ: floorZ, axialDepthMm: ordinary.depthMm, depthMm: floorZ === null ? null : ordinary.infillTopZ - floorZ };
  }
  const axis = pocketAxis(cutout);
  let minZ = Infinity, maxZ = -Infinity;
  for (const part of shape.outlineMm) for (const p of part.outer) {
    const v = rotatePocketVector({ x: p.x * cutout.scaleX * (cutout.mirrored ? -1 : 1), y: p.y * cutout.scaleY, z: 0 }, cutout);
    minZ = Math.min(minZ, v.z); maxZ = Math.max(maxZ, v.z);
  }
  const allowance = Math.max(0, cutout.clearanceMm) * Math.sqrt(Math.max(0, 1 - axis.z ** 2));
  minZ -= allowance; maxZ += allowance;
  if (depth.mode === "through") return { ...ordinary, highestFloorZ: null, axialDepthMm: null };
  const axialDepthMm = depth.mode === "mm" ? depth.value : (ordinary.infillTopZ + minZ - depth.floorThicknessMm) / Math.max(0.01, axis.z);
  const floorZ = floorAtUnderside(ordinary.infillTopZ + offset + minZ - axialDepthMm * axis.z);
  const highestFloorZ = ordinary.infillTopZ + offset + maxZ - axialDepthMm * axis.z;
  return { ...ordinary, floorZ, highestFloorZ, axialDepthMm, depthMm: ordinary.infillTopZ - floorZ };
}

/** Conservative cavity envelope for packing and immediate layout checks.
 * Includes the full shaft from the floor through the rim, not only its mouth. */
export function pocketOccupiedOutline(shape: Pick<TracedShape, "outlineMm">, cutout: CutoutPlacement, spec: Pick<BinSpec, "heightUnits" | "lip">): Outline {
  if (hasRigidPocket(cutout)) {
    const depth = resolvePocketDepth(spec, cutout.depth);
    return cutout.insertionMode
      ? rigidPocketOccupiedFootprint(shape.outlineMm, cutout, depth.cutterTopZ, depth.infillTopZ)
      : rigidPocketFootprint(shape.outlineMm, cutout);
  }
  if (cutout.profileBottom) return profileFootprint(shape.outlineMm, cutout);
  if (!hasPocketTilt(cutout)) return placementFootprint(shape, cutout).outline;
  const axis = pocketAxis(cutout);
  const depths = pocketDepths(cutout).map(depth => resolvePlacedPocketDepth(spec, depth, shape, cutout));
  const lowest = Math.min(...depths.map(p => p.floorZ ?? 0));
  const top = depths[0].infillTopZ, rim = depths[0].cutterTopZ - 1;
  const mouth = placementFootprint(shape, cutout).outline;
  const points = mouth.flatMap(s => s.outer).flatMap(p => [lowest - top, rim - top].map(z => ({ x: p.x + axis.x * z / Math.max(0.01, axis.z), y: p.y + axis.y * z / Math.max(0.01, axis.z) })));
  const minX = Math.min(...points.map(p => p.x)), maxX = Math.max(...points.map(p => p.x));
  const minY = Math.min(...points.map(p => p.y)), maxY = Math.max(...points.map(p => p.y));
  return [{ outer: [{ x: minX, y: minY }, { x: maxX, y: minY }, { x: maxX, y: maxY }, { x: minX, y: maxY }], holes: [] }];
}
