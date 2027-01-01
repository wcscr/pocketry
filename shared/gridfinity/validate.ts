import { borderError, recessedBorder, resolveBorderCutout } from "./recessed-border";
import { compartmentLabelTabPlacements, compartmentLayoutError } from "./compartments";
import { binWidthMm, binLengthMm } from "./bin-size";
import { refinedMagnetFingerConflict, refinedMagnetPocketConflict, refinedMagnetsActive } from "./refined-magnet-compatibility";
import { DEFAULT_REFINED_MAGNETS, MIN_REFINED_MAGNET_ROOF_MM, REFINED_MAGNET_HEIGHT_ALLOWANCE_MM } from "./construction";
import { hasSmoothBase, ultim8PegCenters } from "./peg-bottom";
import { hasPocketTilt, pocketAxis } from "./pocket-orientation";
import { hasRigidPocket } from "./rigid-pocket";
import { pocketInsertionError } from "./pocket-insertion";
import { pocketColorAxis } from "./pocket-color";
import {
  distanceToSegment,
  ringBounds,
  pointInRing,
} from "../geometry/rings";
import type { Bounds, Outline, Point, Ring } from "../geometry/types";
import {
  edgeForWall,
  footprintInteriorRingMm,
  footprintOuterRingMm,
  isBoundaryEdge,
  signedDistanceToFootprintRing,
  resolveBoundaryRun,
} from "./footprint";
import {
  effectiveFingerHoleDepthMm,
  defaultPocketFloorThicknessMm,
  fingerHoleFootprintRing,
  hasSolidFillCutouts,
  placementFootprint,
  pocketName,
  resolvePlacedPocketDepth,
  pocketOccupiedOutline,
  pocketLayoutAllowanceMm,
  resolvePocketDepth,
  pocketDepths,
  signedDistanceToInterior,
  type CutoutPlacement,
  type FingerHole,
  type TracedShape,
} from "./cutout";
import {
  BASE_HEIGHT,
  BASE_PROFILE_HEIGHT,
  binHeightMm,
  binWallHeightMm,
  D_DIV,
  D_WALL,
  gridPitchMm,
  STACKING_LIP_DEPTH,
  STACKING_LIP_SUPPORT_HEIGHT_MM,
  TAB_SUPPORT_HEIGHT_MM,
} from "./standard";
import type { BinSpec } from "./types";
import { infillHeightMm } from "./fill";
import { resolvePocketSplit } from "./pocket-split";
import { wallSlantPointMm, wallSlantExtraSizeMm, wallSlantCloses, wallSlantHeightMm } from "./wall-slant";
import { boundaryLabelTabProfileMm, labelTabRecessMm, labelTabFrontRimHeightMm, labelTabRequestedHeightMm, labelTabWidthMm } from "./label-tab";
import { labelTabTopZ } from "./label-tab-surfaces";

/**
 * Pure validation of a bin specification — no WASM, cheap enough to run on
 * every keystroke. Schema-level shape errors (non-integer grid, unsupported
 * height step, or out-of-range size) are zod's job in `types.ts`; this module
 * judges *geometry* that is representable but unwise or unbuildable.
 *
 * Severity contract (from the plan): errors block export, warnings do not.
 * The issue list will grow substantially with cutouts (out-of-bounds,
 * wall-breach, lip-collision, …); keep codes kebab-case and stable, because
 * the UI will key off them.
 */

export type IssueSeverity = "error" | "warning";

export interface ValidationIssue {
  code: string;
  severity: IssueSeverity;
  message: string;
  /** Cutout(s) the issue is about, for per-cutout highlighting in the editor. */
  cutoutIds?: string[];
  /** Independent finger access object(s) the issue is about. */
  fingerHoleIds?: string[];
  /** Surface label(s) the issue is about, including symbol-only labels. */
  surfaceTextIds?: string[];
  remainingMm?: number;
  artworkFitScale?: number;
  /** A separately printable label and the control that can fix its issue. */
  snapLabel?: { index: number; control: "wording" | "socket" | "face" };
}

export interface ValidationResult {
  issues: ValidationIssue[];
  /** True when nothing blocks building/exporting this spec. */
  ok: boolean;
}

/**
 * Conservative depth check for floor colors reaching an underside recess.
 * The ordinary underside rises to the bridge at BASE_PROFILE_HEIGHT;
 * full-pitch screw bores can reach BASE_HEIGHT. Actual exposure
 * also depends on where the pocket overlaps those features, so this is a
 * warning, not a claim that every affected pocket has an exposed color face.
 * Pass zero when coloring is disabled. Use the selected direction's vertical
 * reach; an interior lining can also reach recesses beside a through opening.
 */
export function validatePocketFloorMaterials(
  spec: BinSpec,
  cutouts: readonly CutoutPlacement[],
  shapesById: ReadonlyMap<string, TracedShape>,
  floorColorThicknessMm: number,
): ValidationIssue[] {
  if (hasSmoothBase(spec) || spec.fill !== "solid" || !Number.isFinite(floorColorThicknessMm) || floorColorThicknessMm <= 0) return [];

  const hasScrewBores = spec.screwHoles && spec.gridPitch === "full";
  const undersideHeightMm = hasScrewBores ? BASE_HEIGHT : BASE_PROFILE_HEIGHT;
  const recess = hasScrewBores ? "the screw holes" : "the recesses between the base feet";
  const issues: ValidationIssue[] = [];
  for (const cutout of cutouts) {
    if (cutout.depthPending || cutout.role === "hole") continue;
    const shape = shapesById.get(cutout.shapeId);
    const axis = pocketColorAxis(cutout);
    const interior = cutout.colorCoverage === "interior";
    const hasWallColor = interior || Math.hypot(axis.x, axis.y) > 1e-6;
    const objectUp = pocketColorAxis({ ...cutout, colorFloorAxis: "z" }).z;
    const verticalReach = floorColorThicknessMm * (interior
      ? Math.sqrt(Math.max(0, 1 - objectUp * objectUp)) + objectUp
      : axis.z);
    for (const depth of pocketDepths(cutout)) {
      const { floorZ, depthMm } = shape ? resolvePlacedPocketDepth(spec, depth, shape, cutout) : resolvePocketDepth(spec, depth);
      const lowestSurface = depth.mode === "through" && hasWallColor ? 0 : floorZ;
      if (!shape || lowestSurface === null || lowestSurface < 0 ||
          (lowestSurface === 0 && !hasWallColor) ||
          (depth.mode !== "through" && (depthMm === null || depthMm <= 0))) continue;
      if (lowestSurface - verticalReach > undersideHeightMm + 1e-6) continue;
      issues.push({
        code: "floor-color-on-underside",
        severity: "warning",
        cutoutIds: [cutout.id],
        message:
          `“${pocketName(cutout, shape)}”: ${hasWallColor ? "Pocket" : "Floor"} color may show on the underside. ` +
          `The ${floorColorThicknessMm.toFixed(2)} mm color layer reaches ${recess}. ` +
          `Reduce pocket depth, increase the remaining floor, or use a thinner color layer.`,
      });
      break;
    }
  }
  return issues;
}

/** Print beds this side of a Voron 350 top out around here. */
const FOOTPRINT_WARN_MM = 260;

export function validateBinSpec(spec: BinSpec): ValidationResult {
  const issues: ValidationIssue[] = [];
  const problem = borderError(spec);
  if (problem) issues.push({ code: "invalid-border", severity: "error", message: problem });
  const compartmentError = compartmentLayoutError(spec);
  if (compartmentError) issues.push({ code: "invalid-compartments", severity: "error", message: compartmentError });
  const wallHeight = binWallHeightMm(spec.heightUnits);
  if (refinedMagnetsActive(spec)) {
    const settings = spec.refinedMagnet ?? DEFAULT_REFINED_MAGNETS;
    if (spec.gridPitch !== "full") issues.push({ code: "refined-magnet-pitch", severity: "error",
      message: "Refined side-entry magnets require full 42 mm sockets." });
    if (spec.screwHoles || spec.magnetCrushRibs) issues.push({ code: "refined-magnet-conflict", severity: "error",
      message: "Refined magnets cannot be combined with screw bores or standard crush ribs. Use the refined crush-depth setting instead." });
    const roof = BASE_PROFILE_HEIGHT - settings.captiveHeightMm - settings.thicknessMm - REFINED_MAGNET_HEIGHT_ALLOWANCE_MM;
    if (roof < MIN_REFINED_MAGNET_ROOF_MM - 1e-6) issues.push({ code: "refined-magnet-roof", severity: "error",
      message: `The refined cavity leaves ${roof.toFixed(2)} mm below the top of the foot. Keep at least ${MIN_REFINED_MAGNET_ROOF_MM} mm by reducing cavity or retaining-skin height.` });
  }
  const heightLabel = spec.arbitrarySizeMm ? `${binHeightMm(spec.heightUnits).toFixed(1)} mm` : `${spec.heightUnits}u`;
  if (spec.pegBottom?.underside === "flat" && (spec.fill === "none" || spec.lip === "standard" || spec.labelTab || spec.surfaceTexts.length)) {
    issues.push({ code: "pegs-up-overhang", severity: "warning", message: "Pegs-up printing places the top face on the bed. The cavity, lip, label tab or raised text can leave bridges or reduce bed contact. Inspect overhangs and first-layer contact in your slicer." });
  }
  if (spec.pegBottom && ultim8PegCenters(spec).length === 0) {
    issues.push({ code: "no-ultim8-pegs", severity: "error",
      message: "This footprint has no room for Wham Bam Systems ULTIM8-compatible pegs. Enlarge it or choose another bottom." });
  }

  if (spec.wallSlant) {
    if (wallSlantCloses(spec)) issues.push({ code: "slanted-wall-closure", severity: "warning",
      message: `The slanted wall meets the vertical wall before the requested height. The body is clipped to a support wedge (${wallSlantHeightMm(spec).toFixed(1)} mm tall). Features above the intersection are clipped.` });
    if (spec.lip === "standard") issues.push({ code: "slanted-wall-lip", severity: "error",
      message: "Slanted walls need a flush rim; turn off the stacking lip." });
    if (wallHeight <= 0) issues.push({ code: "slanted-wall-height", severity: "error",
      message: "Increase bin height above 1u to slant its walls." });
  }

  if (spec.lip === "standard" && wallHeight < STACKING_LIP_SUPPORT_HEIGHT_MM) {
    issues.push({
      code: "lip-support-clipped",
      severity: "warning",
      message:
        `A ${heightLabel} bin leaves only ${wallHeight.toFixed(1)} mm of wall; ` +
        `the stacking lip's ${STACKING_LIP_SUPPORT_HEIGHT_MM} mm support is clipped ` +
        `and the lip will be weaker than the spec intends.`,
    });
  }

  if (spec.fill === "solid") {
    const fillHeight = infillHeightMm(spec);
    if (fillHeight <= 0 && !spec.arbitrarySizeMm) {
      issues.push({
        code: "no-infill-space",
        severity: "warning",
        message:
          `A ${heightLabel} bin has no room above the ${BASE_HEIGHT} mm base ` +
          `for solid fill; the bin will build as if fill were "none".`,
      });
    }
  }

  for (const [axis, cells] of [
    ["x", spec.gridX],
    ["y", spec.gridY],
  ] as const) {
    const topOffset = wallSlantExtraSizeMm(spec);
    const span = (axis === "x" ? binWidthMm(spec) : binLengthMm(spec)) + Math.abs(topOffset[axis]);
    const pitchMm = gridPitchMm(spec.gridPitch);
    if (span > FOOTPRINT_WARN_MM) {
      issues.push({
        code: "large-footprint",
        severity: "warning",
        message:
          spec.wallSlant
            ? `${cells} ${spec.gridPitch}-pitch cells along ${axis} span ${span.toFixed(1)} mm including the slanted body — check it fits the print bed.`
            : spec.arbitrarySizeMm
              ? `${span.toFixed(1)} mm along ${axis} — check it fits the print bed.`
              : `${cells} ${spec.gridPitch}-pitch cells along ${axis} is ${span.toFixed(1)} mm (${cells} × ${pitchMm} − gap) — check it fits the print bed.`,
      });
    }
  }

  if (!hasSmoothBase(spec) && spec.gridPitch !== "full" && (spec.magnetHoles || spec.screwHoles)) {
    issues.push({
      code: "fractional-grid-holes",
      severity: "warning",
      message:
        "Magnet and screw holes are not supported on half/quarter-grid sockets yet — the holes are ignored.",
    });
  }

  if (spec.labelTab && labelTabRecessMm(spec) > 0 && labelTabTopZ(spec) - BASE_HEIGHT <= TAB_SUPPORT_HEIGHT_MM) {
    issues.push({ code: "label-tab-recess", severity: "error",
      message: "The label tab recess leaves too little height above the floor. Reduce the recess or increase bin height." });
  }

  if (
    spec.labelTab &&
    (labelTabRecessMm(spec) > 0 ? labelTabTopZ(spec) : binHeightMm(spec.heightUnits)) - labelTabRequestedHeightMm(spec) < BASE_HEIGHT
  ) {
    issues.push({
      code: "label-tab-clipped",
      severity: "warning",
      message: spec.wallSlant || labelTabRecessMm(spec) > 0
        ? "The height and recess leave too little wall for the full label tab; its depth is reduced to stay above the base."
        : `A ${heightLabel} bin is shorter than the ${labelTabRequestedHeightMm(spec).toFixed(1)} mm ` +
          `label tab — the tab reaches down into the base and will look truncated.`,
    });
  }

  if (spec.labelTab?.edge && !(spec.fill === "none" && spec.labelTab.scope === "compartments") && !isBoundaryEdge(spec, spec.labelTab.edge)) {
    issues.push({
      code: "label-tab-edge-missing",
      severity: "error",
      message: "The selected label-tab edge is no longer part of the bin footprint.",
    });
  }

  const labelProfiles = spec.fill === "none" && spec.labelTab?.scope === "compartments"
    ? compartmentLabelTabPlacements(spec).map(tab => tab.profile)
    : [boundaryLabelTabProfileMm(spec)];
  if (labelProfiles.some(profile => profile?.supportLimited)) {
    issues.push({ code: "label-tab-overhang", severity: "warning",
      message: "The wall leans too far to support the label underside at its normal angle. Reduce the slant or check supports in your slicer." });
  }

  return { issues, ok: issues.every((issue) => issue.severity !== "error") };
}

/**
 * Footprint strip the label tab hangs over, in bin-frame mm — or null
 * without a tab. Exported for the layout editor to paint later; validation
 * uses it to warn when a pocket mouth sits in the tab's shadow.
 */
export function labelTabStripMm(spec: BinSpec): Bounds | null {
  const tab = spec.labelTab;
  if (!tab) return null;
  const profile = boundaryLabelTabProfileMm(spec);
  if (!profile) return null;

  const edge = tab.edge ?? edgeForWall(spec, tab.wall);
  const run = resolveBoundaryRun(spec, edge);
  if (!run) return null;
  const horizontal = edge.side === "north" || edge.side === "south";
  const chord = run.lengthMm - 2 * D_WALL;
  const length = tab.width === "full" ? chord : Math.min(labelTabWidthMm(spec), chord);
  const alongStart =
    tab.width === "left"
      ? -chord / 2
      : tab.width === "right"
        ? chord / 2 - length
        : -length / 2;
  const alongEnd = alongStart + length;
  const midpoint = {
    x: (run.start.x + run.end.x) / 2,
    y: (run.start.y + run.end.y) / 2,
  };
  if (edge.side === "north") midpoint.y -= D_WALL;
  else if (edge.side === "south") midpoint.y += D_WALL;
  else if (edge.side === "east") midpoint.x -= D_WALL;
  else midpoint.x += D_WALL;
  const localCorners: Point[] = [
    { x: alongStart, y: 0 },
    { x: alongEnd, y: 0 },
    { x: alongEnd, y: -profile.depthMm },
    { x: alongStart, y: -profile.depthMm },
  ];
  const angle = edge.side === "north" ? 0 : edge.side === "east" ? -90 : edge.side === "south" ? 180 : 90;
  const radians = angle * Math.PI / 180;
  const corners = localCorners.map((point) => ({
    x: midpoint.x + point.x * Math.cos(radians) - point.y * Math.sin(radians),
    y: midpoint.y + point.x * Math.sin(radians) + point.y * Math.cos(radians),
  }));
  // The tab is sheared together with the wall. Its footprint sweeps between
  // the lower edge of the tab and the rim, so warn over that full XY extent.
  const topZ = binHeightMm(spec.heightUnits) - labelTabRecessMm(spec);
  const sweptCorners = [topZ - profile.heightMm, topZ + labelTabFrontRimHeightMm(spec)]
    .flatMap(z => corners.map(point => wallSlantPointMm(spec, point, z)));
  return {
    minX: Math.min(...sweptCorners.map(point => point.x)),
    maxX: Math.max(...sweptCorners.map(point => point.x)),
    minY: Math.min(...sweptCorners.map(point => point.y)),
    maxY: Math.max(...sweptCorners.map(point => point.y)),
  };
}

// ---------------------------------------------------------------------------
// Layout validation (cutouts)
// ---------------------------------------------------------------------------

/** How far the stacking lip's tip protrudes past the interior boundary. */
const LIP_INTRUSION_MM = STACKING_LIP_DEPTH - D_WALL; // 1.65

/** Six slicer layers at 0.2 mm — below this a pocket floor flexes. */
const MIN_FLOOR_MM = 1.2;

interface PlacedCutout {
  cutout: CutoutPlacement;
  shape: TracedShape;
  outline: Outline;
  /** Finger access and scoop rims — cut at exact size, no fit clearance. */
  features: Ring[];
  /** Outline rings plus feature rings: everything this placement removes. */
  rings: Ring[];
  bounds: Bounds;
  label: string;
}

/**
 * Validates cutout placements against the bin — pure and cheap enough to run
 * on every drag frame. Vertex checks against the interior are *exact*: the
 * interior rounded rectangle is convex, so a polygon lies inside iff all of
 * its vertices do.
 *
 * Rule inventory follows the design doc: out-of-bounds, wall-breach,
 * lip-collision, thin-material, cutout-overlap, too-deep / too-shallow,
 * floor-too-thin (+ floor-in-base with magnet holes), through-island, and
 * uncalibrated-scale as defence-in-depth behind the Add-to-bin gate.
 */
export function validateLayout(
  spec: BinSpec,
  cutouts: readonly CutoutPlacement[],
  shapesById: ReadonlyMap<string, TracedShape>,
  fingerHoles: readonly FingerHole[] = [],
): ValidationIssue[] {
  const issues: ValidationIssue[] = [];
  if (cutouts.length === 0 && fingerHoles.length === 0) return issues;
  if (spec.pegBottom?.underside === "flat" && (fingerHoles.length > 0 || cutouts.some(c => pocketDepths(c).some(d => d.mode !== "through") || hasRigidPocket(c) || hasPocketTilt(c)))) {
    issues.push({ code: "pegs-up-pocket-roof", severity: "warning", message: "With pegs up, blind pockets and finger access print as pocket roofs. Bridge across the shortest span and inspect pocket overhangs in your slicer; some pocket shapes may need supports." });
  }

  if (spec.fill !== "solid" && hasSolidFillCutouts(cutouts, fingerHoles)) {
    issues.push({
      code: "cutouts-require-solid-fill",
      severity: "error",
      message: "Cutouts need material to cut into — switch the bin to solid fill.",
    });
  }
  if (spec.wallSlant && fingerHoles.length) issues.push({
    code: "slanted-wall-finger-access", severity: "error",
    message: "Separate finger access is not yet supported with slanted walls.",
    fingerHoleIds: fingerHoles.map(hole => hole.id),
  });

  const placed: PlacedCutout[] = [];
  for (const source of cutouts) {
    const cutout = resolveBorderCutout(spec, source);
    const shape = shapesById.get(cutout.shapeId);
    if (!shape) {
      issues.push({
        code: "missing-shape",
        severity: "error",
        message: `Cutout ${cutout.id} references a shape that no longer exists.`,
        cutoutIds: [cutout.id],
      });
      continue;
    }
    if (shape.sourceMmPerPx === null && shape.source !== "basic-shape") {
      issues.push({
        code: "uncalibrated-scale",
        severity: "error",
        message:
          `“${pocketName(cutout, shape)}” was traced without a scale — its real size is unknown. ` +
          `Re-trace with a calibration.`,
        cutoutIds: [cutout.id],
      });
    }

    if (refinedMagnetsActive(spec)) {
      const conflict = refinedMagnetPocketConflict(spec, cutout, shape);
      if (conflict) issues.push({ code: "refined-magnet-pocket", severity: "error", cutoutIds: [cutout.id],
        message: `“${pocketName(cutout, shape)}”: ${conflict}` });
    }
    const insertionError = pocketInsertionError(cutout);
    if (insertionError) {
      issues.push({ code: "invalid-pocket-insertion", severity: "error", cutoutIds: [cutout.id],
        message: `“${pocketName(cutout, shape)}”: ${insertionError}` });
      continue;
    }
    if (!hasRigidPocket(cutout) && hasPocketTilt(cutout) && pocketAxis(cutout).z < 0.01) {
      issues.push({ code: "invalid-pocket-tilt", severity: "error", cutoutIds: [cutout.id], message: `“${pocketName(cutout, shape)}”: Reduce the combined tilt so the pocket can exit through the top.` });
      continue;
    }
    const { outline, features } = hasRigidPocket(cutout) && cutout.insertionMode === "vertical"
      ? { outline: pocketOccupiedOutline(shape,cutout,spec), features: [] }
      : placementFootprint(shape, cutout);
    const rings: Ring[] = [];
    let bounds: Bounds | null = null;
    const addBounds = (b: Bounds | null) => {
      if (!b) return;
      bounds = bounds
        ? {
            minX: Math.min(bounds.minX, b.minX),
            minY: Math.min(bounds.minY, b.minY),
            maxX: Math.max(bounds.maxX, b.maxX),
            maxY: Math.max(bounds.maxY, b.maxY),
          }
        : b;
    };
    for (const s of outline) {
      rings.push(s.outer, ...s.holes);
      addBounds(ringBounds(s.outer));
    }
    for (const feature of features) {
      rings.push(feature);
      addBounds(ringBounds(feature));
    }
    if (!bounds) continue;
    placed.push({ cutout, shape, outline, features, rings, bounds, label: pocketName(cutout, shape) });
  }

  for (const p of placed) {
    issues.push(...validateAgainstBin(spec, p));
    if (p.cutout.role !== "hole" && hasPocketTilt(p.cutout) && !spec.wallSlant) {
      const occupied = pocketOccupiedOutline(p.shape, p.cutout, spec);
      const allowance = pocketLayoutAllowanceMm(p.cutout);
      if (occupied.some(s => s.outer.some(point => signedDistanceToInterior(point, spec) < allowance))) {
        issues.push({ code: "tilted-pocket-envelope", severity: "warning", cutoutIds: [p.cutout.id],
          message: `“${p.label}”: The tilted shaft approaches a wall below the opening. Check the 3D preview; export checks the actual cavity.` });
      }
    }
  }
  for (let i = 0; i < placed.length; i++) {
    for (let j = i + 1; j < placed.length; j++) {
      const issue = validatePair(placed[i], placed[j]);
      if (issue) issues.push(issue);
    }
  }

  for (const [index, hole] of fingerHoles.entries()) {
    issues.push(...validateFingerHoleAgainstBin(spec, hole, index));
  }

  // A pocket mouth under the label tab: legal geometry, but the tab shadows
  // the opening and the tool may not come out past it.
  const outerTabStrip = labelTabStripMm(spec);
  const tabStrips = spec.fill === "none" && spec.labelTab?.scope === "compartments"
    ? compartmentLabelTabPlacements(spec).map(tab => {
      const angle = tab.rotation * Math.PI / 180;
      const corners = [tab.start, tab.start + tab.length].flatMap(x => [0, -tab.depth].map(y => ({
        x: tab.x + x * Math.cos(angle) - y * Math.sin(angle), y: tab.y + x * Math.sin(angle) + y * Math.cos(angle),
      })));
      const swept = [labelTabTopZ(spec) - tab.profile.heightMm, labelTabTopZ(spec) + labelTabFrontRimHeightMm(spec)]
        .flatMap(z => corners.map(point => wallSlantPointMm(spec, point, z)));
      return { minX: Math.min(...swept.map(p => p.x)), maxX: Math.max(...swept.map(p => p.x)),
        minY: Math.min(...swept.map(p => p.y)), maxY: Math.max(...swept.map(p => p.y)) };
    }) : outerTabStrip ? [outerTabStrip] : [];
  if (tabStrips.length) {
    for (const p of placed) {
      if (p.cutout.role === "hole") continue;
      const overlaps = tabStrips.some(tabStrip =>
        p.bounds.minX < tabStrip.maxX && p.bounds.maxX > tabStrip.minX &&
        p.bounds.minY < tabStrip.maxY && p.bounds.maxY > tabStrip.minY);
      if (overlaps) {
        issues.push({
          code: "label-tab-shadow",
          severity: "warning",
          cutoutIds: [p.cutout.id],
          message: `“${p.label}” sits under the label tab — the tab may block inserting or removing the tool.`,
        });
      }
    }
  }
  return issues;
}

/** A connection depends on the expanded opening, independently of depth matching. */
export function hasBorderConnection(spec: BinSpec, cutouts: readonly CutoutPlacement[],
  shapes: ReadonlyMap<string, TracedShape>): boolean {
  const border = recessedBorder(spec);
  if (!border) return false;
  const boundary = spec.footprint.kind === "custom" ? footprintInteriorRingMm(spec) : null;
  return cutouts.some(c => {
    const shape = shapes.get(c.shapeId);
    if (c.role || !shape || c.depthPending) return false;
    const outline = hasRigidPocket(c) && c.insertionMode === "vertical"
      ? pocketOccupiedOutline(shape, c, spec) : placementFootprint(shape, c).outline;
    const limit = border.topInset - D_WALL + pocketLayoutAllowanceMm(c) + 1e-6;
    return outline.some(({outer}) => boundary ? ringSignedClearance(outer, boundary) <= limit
      : outer.some(point => signedDistanceToInterior(point, spec) <= limit));
  });
}

function validateAgainstBin(spec: BinSpec, p: PlacedCutout): ValidationIssue[] {
  const issues: ValidationIssue[] = [];
  const { cutout, label } = p;
  if (cutout.depthPending) return [{
    code: "pocket-depth-needed", severity: "error", cutoutIds: [cutout.id],
    message: `“${label}”: Choose a pocket depth before exporting a printable bin.`,
  }];
  // A retained volume cannot cut a wall or floor. Its transform and source are
  // still validated above, and a missing depth must never silently drop it.
  // The geometry worker checks whether retained material connects to the bin.
  if (cutout.role === "hole") return [];

  const halfW = binWidthMm(spec) / 2;
  const halfL = binLengthMm(spec) / 2;
  const outerBoundary = spec.footprint.kind === "custom" ? footprintOuterRingMm(spec) : null;
  const outside = !spec.wallSlant && (outerBoundary
    ? p.rings.some((ring) => !ringInsideBoundary(ring, outerBoundary))
    : p.bounds.minX < -halfW ||
      p.bounds.maxX > halfW ||
      p.bounds.minY < -halfL ||
      p.bounds.maxY > halfL);
  if (outside) {
    issues.push({
      code: "out-of-bounds",
      severity: hasRigidPocket(cutout) ? "warning" : "error",
      cutoutIds: [cutout.id],
      message: `“${label}” extends past the bin's footprint.`,
    });
  }

  // Exact because the interior is convex: min over vertices is the polygon
  // min. The outline gets its fit clearance and top-surface round-over added.
  // `features` is an empty compatibility collection for legacy placements.
  const interiorBoundary = spec.footprint.kind === "custom"
    ? footprintInteriorRingMm(spec)
    : null;
  let minDistOutline = Infinity;
  for (const s of p.outline) {
    const d = interiorBoundary
      ? ringSignedClearance(s.outer, interiorBoundary)
      : Math.min(...s.outer.map((point) => signedDistanceToInterior(point, spec)));
    if (d < minDistOutline) minDistOutline = d;
  }
  let minDistFeature = Infinity;
  for (const feature of p.features) {
    const d = interiorBoundary
      ? ringSignedClearance(feature, interiorBoundary)
      : Math.min(...feature.map((point) => signedDistanceToInterior(point, spec)));
    if (d < minDistFeature) minDistFeature = d;
  }
  const outlineAllowance = pocketLayoutAllowanceMm(cutout);
  const wallMargin = spec.wallSlant ? Infinity : Math.min(minDistOutline - outlineAllowance, minDistFeature);

  const border = recessedBorder(spec);
  if (border && !cutout.matchBorderDepth && !cutout.role && wallMargin <= border.topInset - D_WALL + 1e-6) {
    issues.push({ code: "border-overlap", severity: "warning", cutoutIds: [cutout.id],
      message: `“${label}” opens into the recessed border. Check tool support or move the pocket inward.` });
  }
  if (wallMargin < (border?.edge ?? D_WALL) - D_WALL) {
    issues.push({
      code: "wall-breach",
      severity: hasRigidPocket(cutout) ? "warning" : "error",
      cutoutIds: [cutout.id],
      message: `“${label}” cuts into the bin wall once its ${outlineAllowance} mm combined clearance and top-edge round are added.`,
    });
  } else if (spec.lip === "standard" && wallMargin < LIP_INTRUSION_MM) {
    issues.push({
      code: "lip-collision",
      severity: "warning",
      cutoutIds: [cutout.id],
      message: `“${label}” is legal at depth but fouls the stacking lip's ${STACKING_LIP_DEPTH} mm overhang at the rim.`,
    });
  } else if (wallMargin < D_DIV + ((border?.edge ?? D_WALL) - D_WALL)) {
    issues.push({
      code: "thin-material",
      severity: "warning",
      cutoutIds: [cutout.id],
      message: `“${label}” leaves less than ${D_DIV} mm of material against the wall.`,
    });
  }

  if (cutout.profileBottom || hasRigidPocket(cutout)) {
    const minimum = defaultPocketFloorThicknessMm(spec);
    const sourceElevation = cutout.profileBottom?.elevationMm ?? cutout.elevationMm!;
    const depths = pocketDepths(cutout);
    // A minimum-floor cut can safely retain a source below the protected base.
    const elevation = Math.min(...depths.map(d => d.mode === "remaining"
      ? Math.max(sourceElevation, d.floorThicknessMm) : sourceElevation));
    const through = depths.some(d => d.mode === "through");
    if (!through && elevation < minimum) issues.push({
      code: "too-deep", severity: "error", cutoutIds: [cutout.id],
      message: `“${label}”: Raise the pocket to leave at least ${minimum} mm above the bin underside.`,
    });
    const top = resolvePocketDepth(spec, { mode: "through" }).infillTopZ;
    if (!through && elevation >= top) issues.push({
      code: "too-shallow", severity: "warning", cutoutIds: [cutout.id],
      message: `“${label}”: The pocket is above the fill surface; no pocket remains in the fill.`,
    });
    return issues;
  }
  const split = cutout.split ? resolvePocketSplit(p.shape.outlineMm, cutout.split.boundary) : null;
  if (split?.error) issues.push({
    code: "invalid-pocket-split", severity: "error", cutoutIds: [cutout.id],
    message: `“${label}”: ${split.error}`,
  });
  for (const [index, depth] of pocketDepths(cutout).entries()) {
    const label = cutout.split ? `${p.label} · Section ${index === 0 ? "A" : "B"}` : p.label;
    const region = split?.regions?.[index] ?? p.shape.outlineMm;
    const pocket = resolvePlacedPocketDepth(spec, depth, { outlineMm: region }, cutout);
    if (pocket.axialDepthMm !== null && pocket.axialDepthMm <= 0) issues.push({
      code: "too-shallow", severity: "error", cutoutIds: [cutout.id],
      message: `“${label}”: Increase depth or lower the floor to give the pocket a positive extrusion depth.`,
    });
    if (pocket.floorZ !== null) {
      if (pocket.floorZ < 0) {
        issues.push({
          code: "too-deep",
          severity: "error",
          cutoutIds: [cutout.id],
          message: `“${label}” is deeper than the bin itself.`,
        });
      } else if (pocket.depthMm !== null && pocket.depthMm <= 0) {
        const raisedSource = pocket.axialDepthMm !== null && pocket.axialDepthMm > 0;
        issues.push({
          code: "too-shallow",
          severity: raisedSource ? "warning" : "error",
          cutoutIds: [cutout.id],
          message: raisedSource
            ? `“${label}”: The pocket is above the fill surface; no pocket remains in the fill.`
            : `“${label}” has no depth — its floor sits at or above the fill surface.`,
        });
      } else {
        if (pocket.floorZ < MIN_FLOOR_MM) {
          issues.push({
            code: "floor-too-thin",
            severity: "warning",
            cutoutIds: [cutout.id],
            message: `“${label}” leaves a ${pocket.floorZ.toFixed(1)} mm floor — likely to flex or delaminate.`,
          });
        }
        if (!hasSmoothBase(spec) && spec.magnetHoles && spec.magnetStyle !== "refined" && pocket.floorZ < BASE_HEIGHT) {
          issues.push({
            code: "floor-in-base",
            severity: "warning",
            cutoutIds: [cutout.id],
            message: `“${label}” reaches into the base, where the magnet holes live.`,
          });
        }
      }
    } else {
      const region = split?.regions?.[index] ?? p.shape.outlineMm;
      const hasHoles = region.some((s) => s.holes.length > 0);
      if (hasHoles) {
        issues.push({
          code: "through-island",
          severity: "error",
          cutoutIds: [cutout.id],
          message:
            `“${label}” has interior holes: cutting it through leaves the island ` +
            `floating loose. Use a blind pocket instead.`,
        });
      }
    }
  }

  return issues;
}

function validateFingerHoleAgainstBin(
  spec: BinSpec,
  hole: FingerHole,
  index: number,
): ValidationIssue[] {
  const issues: ValidationIssue[] = [];
  const label = `Finger access ${index + 1}`;
  const ring = fingerHoleFootprintRing(
    hole,
    { position: { x: 0, y: 0 }, rotationDeg: 0, mirrored: false },
  );
  const bounds = ringBounds(ring);
  if (!bounds) return issues;
  const topAllowanceMm = hole.topFilletMm;

  const halfW = binWidthMm(spec) / 2;
  const halfL = binLengthMm(spec) / 2;
  const outerBoundary =
    spec.footprint.kind === "custom" ? footprintOuterRingMm(spec) : null;
  const outside = outerBoundary
    ? ringSignedClearance(ring, outerBoundary) < topAllowanceMm
    : bounds.minX - topAllowanceMm < -halfW ||
      bounds.maxX + topAllowanceMm > halfW ||
      bounds.minY - topAllowanceMm < -halfL ||
      bounds.maxY + topAllowanceMm > halfL;
  if (outside) {
    issues.push({
      code: "finger-hole-out-of-bounds",
      severity: "error",
      fingerHoleIds: [hole.id],
      message: `${label} extends past the bin's footprint.`,
    });
  }

  const interiorBoundary =
    spec.footprint.kind === "custom" ? footprintInteriorRingMm(spec) : null;
  const wallMargin =
    (interiorBoundary
      ? ringSignedClearance(ring, interiorBoundary)
      : Math.min(...ring.map((point) => signedDistanceToInterior(point, spec)))) -
    topAllowanceMm;
  if (wallMargin < (recessedBorder(spec)?.edge ?? D_WALL) - D_WALL) {
    issues.push({
      code: "finger-hole-wall-breach",
      severity: "error",
      fingerHoleIds: [hole.id],
      message: `${label} cuts into the bin wall.`,
    });
  } else if (spec.lip === "standard" && wallMargin < LIP_INTRUSION_MM) {
    issues.push({
      code: "finger-hole-lip-collision",
      severity: "warning",
      fingerHoleIds: [hole.id],
      message: `${label} fouls the stacking lip's ${STACKING_LIP_DEPTH} mm overhang.`,
    });
  } else if (wallMargin < D_DIV) {
    issues.push({
      code: "finger-hole-thin-material",
      severity: "warning",
      fingerHoleIds: [hole.id],
      message: `${label} leaves less than ${D_DIV} mm of material against the wall.`,
    });
  }

  if (refinedMagnetsActive(spec)) {
    const conflict = refinedMagnetFingerConflict(spec, hole);
    if (conflict) issues.push({ code: "refined-magnet-finger", severity: "error", fingerHoleIds: [hole.id], message: conflict });
  }

  const surface = resolvePocketDepth(spec, { mode: "mm", value: hole.depthMm });
  const cutDepth = effectiveFingerHoleDepthMm(hole);
  const bottomZ = surface.infillTopZ - cutDepth;
  if (bottomZ < 0) {
    issues.push({
      code: "finger-hole-too-deep",
      severity: "error",
      fingerHoleIds: [hole.id],
      message: `${label} is deeper than the bin itself.`,
    });
  } else if (bottomZ < MIN_FLOOR_MM) {
    issues.push({
      code: "finger-hole-floor-too-thin",
      severity: "warning",
      fingerHoleIds: [hole.id],
      message: `${label} leaves a ${bottomZ.toFixed(1)} mm floor — likely to flex or delaminate.`,
    });
  }
  return issues;
}

function ringInsideBoundary(ring: Ring, boundary: Ring): boolean {
  if (ring.some((point) => signedDistanceToFootprintRing(point, boundary) < -1e-7)) {
    return false;
  }
  for (let i = 0; i < ring.length; i++) {
    for (let j = 0; j < boundary.length; j++) {
      if (segmentsIntersect(
        ring[i],
        ring[(i + 1) % ring.length],
        boundary[j],
        boundary[(j + 1) % boundary.length],
      )) return false;
    }
  }
  return true;
}

function ringSignedClearance(ring: Ring, boundary: Ring): number {
  return ringInsideBoundary(ring, boundary)
    ? ringSeparation(ring, boundary)
    : -ringSeparation(ring, boundary);
}

/** Orientation-based proper segment intersection (touching counts). */
function segmentsIntersect(a1: Point, a2: Point, b1: Point, b2: Point): boolean {
  const cross = (o: Point, p: Point, q: Point) =>
    (p.x - o.x) * (q.y - o.y) - (p.y - o.y) * (q.x - o.x);
  const d1 = cross(b1, b2, a1);
  const d2 = cross(b1, b2, a2);
  const d3 = cross(a1, a2, b1);
  const d4 = cross(a1, a2, b2);
  if (((d1 > 0 && d2 < 0) || (d1 < 0 && d2 > 0)) &&
      ((d3 > 0 && d4 < 0) || (d3 < 0 && d4 > 0))) {
    return true;
  }
  return false;
}

function validatePair(a: PlacedCutout, b: PlacedCutout): ValidationIssue | null {
  if (a.cutout.role === "hole" || b.cutout.role === "hole") return null;
  // Projected solids can overlap while occupying different heights. The worker
  // checks their actual intersection, including buried and raised objects.
  if (hasRigidPocket(a.cutout) || hasRigidPocket(b.cutout)) return null;
  const edgeAllowance =
    pocketLayoutAllowanceMm(a.cutout) + pocketLayoutAllowanceMm(b.cutout);
  const warnGap = edgeAllowance + D_DIV;

  // Cheap reject: bboxes further apart than the warning threshold.
  const gapX = Math.max(
    a.bounds.minX - b.bounds.maxX,
    b.bounds.minX - a.bounds.maxX,
  );
  const gapY = Math.max(
    a.bounds.minY - b.bounds.maxY,
    b.bounds.minY - a.bounds.maxY,
  );
  if (Math.max(gapX, gapY) > warnGap) return null;

  // Edge crossings and containment mean the outlines themselves overlap.
  let overlapping = false;
  outer: for (const ringA of a.rings) {
    for (const ringB of b.rings) {
      const nA = ringA.length;
      const nB = ringB.length;
      for (let i = 0; i < nA; i++) {
        const a1 = ringA[i];
        const a2 = ringA[(i + 1) % nA];
        for (let j = 0; j < nB; j++) {
          if (segmentsIntersect(a1, a2, ringB[j], ringB[(j + 1) % nB])) {
            overlapping = true;
            break outer;
          }
        }
      }
    }
  }
  if (!overlapping) {
    // No crossings: one may still sit wholly inside the other.
    const aInB = b.outline.some((s) => pointInRing(s.outer, a.rings[0][0]));
    const bInA = a.outline.some((s) => pointInRing(s.outer, b.rings[0][0]));
    overlapping = aInB || bInA;
  }

  if (overlapping) {
    return {
      code: "cutout-overlap",
      severity: "warning",
      message: `“${a.label}” and “${b.label}” overlap. Their cuts will be combined.`,
      cutoutIds: [a.cutout.id, b.cutout.id],
    };
  }

  // Disjoint: measure the actual separation (vertex-to-edge both ways).
  let separation = Infinity;
  for (const ringA of a.rings) {
    for (const ringB of b.rings) {
      separation = Math.min(
        separation,
        ringSeparation(ringA, ringB),
        ringSeparation(ringB, ringA),
      );
      if (separation === 0) break;
    }
  }

  if (separation < edgeAllowance) {
    return {
      code: "cutout-overlap",
      severity: "warning",
      message: `“${a.label}” and “${b.label}” merge once their clearances and top-edge rounds are added.`,
      cutoutIds: [a.cutout.id, b.cutout.id],
    };
  }
  if (separation < warnGap) {
    return {
      code: "thin-material",
      severity: "warning",
      message: `“${a.label}” and “${b.label}” leave less than ${D_DIV} mm of material between them.`,
      cutoutIds: [a.cutout.id, b.cutout.id],
    };
  }
  return null;
}

function ringSeparation(from: Ring, to: Ring): number {
  let best = Infinity;
  const n = to.length;
  for (const point of from) {
    for (let i = 0; i < n; i++) {
      const d = distanceToSegment(point, to[i], to[(i + 1) % n]);
      if (d < best) best = d;
    }
  }
  return best;
}
