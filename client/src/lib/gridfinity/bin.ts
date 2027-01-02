import { binWidthMm, binLengthMm } from "@shared/gridfinity/bin-size";
import { validateLayout, type ValidationIssue } from "@shared/gridfinity/validate";
import { buildSurfaceTexts, type SurfaceTextPart } from "./surface-text";
import { buildSnapLabels, buildSnapSockets, type SnapLabelPart } from "./snap-label";
import { validateTiltedSolids } from "./validate-tilted-solids";
import { validateRetainedMaterial } from "./validate-retained-material";
import { validateInsertionPaths, type PocketInsertionPath } from "./validate-insertion-paths";
// Type-only import: the kernel is injected (see `Kernel` in ../manifold/runtime).
import type { CrossSection, Manifold } from "manifold-3d";

import type {
  CutoutPlacement,
  FingerHole,
  TracedShape,
} from "@shared/gridfinity/cutout";
import {
  FINGER_HOLE_PREVIEW_CHORD_TOLERANCE_MM,
  FINGER_HOLE_EXPORT_CHORD_TOLERANCE_MM,
  pocketName,
} from "@shared/gridfinity/cutout";
import {
  BASE_HEIGHT,
  BASE_TOP_RADIUS,
  binHeightMm,
  binTotalHeightMm,
  D_WALL,
  binWallThicknessMm,
} from "@shared/gridfinity/standard";
import type { BinSpec } from "@shared/gridfinity/types";
import { usesSubBinLabelTabs } from "@shared/gridfinity/label-tab";
import { wallSlantExtraSizeMm, wallSlantPointMm, wallSlantCloses, wallSlantHeightMm } from "@shared/gridfinity/wall-slant";
import { edgeRiseMm, infillHeightMm } from "@shared/gridfinity/fill";
export { infillHeightMm } from "@shared/gridfinity/fill";

import type { Kernel } from "@/lib/manifold/runtime";

import { buildBottomFillet, buildCompartments, buildClosingWallFillet, buildDividerTopRegion } from "./compartments";
import { buildBase } from "./base";
import { buildPegBottom } from "./peg-bottom";
import { pegBottomExtensionMm } from "@shared/gridfinity/peg-bottom";
import {
  buildCutoutCutters,
  buildFingerHoleCutters,
  type CutoutBuildReport,
} from "./cutouts";
import { channelProfile } from "./channel-profile";
import { holeOptionsFromSpec } from "./holes";
import { buildLabelTab, buildLabelTabFrontRimRegion, buildLabelTabBackgroundRegion } from "./label-tab";
import { roundedRectPolygon } from "./profiles";
import { footprintOuterSection } from "./footprint-section";
import { buildStackingLip, buildWallRing, buildWallSection } from "./wall";

/**
 * Bin assembly: base + wall + lip + optional infill, ported from upstream
 * `bin_render()` / `bin_render_infill()` in src/core/bin.scad @ 910e22d8.
 *
 * `buildBinParts` returns the pieces individually — the multicolor hook from
 * the plan: 3MF can express multiple objects, so keeping `{base, wall, lip,
 * infill}` apart costs nothing now and saves a restructuring later. Parts may
 * overlap (the infill spans the full footprint, the lip's support overlaps
 * the wall band, both as upstream builds them); `buildBin` fuses them for the
 * single-object export.
 *
 * Frame: XY-centred, z = 0 at the bottom of the base, z = `heightUnits·7` at
 * the nominal rim, lip above that.
 */

export interface BuildQuality {
  /** Base segments per full circle. Multiple of 8, ≥ 16; round access may use more. */
  circularSegments: number;
  /** Maximum radial chord error for round finger access; defaults to preview tolerance. */
  fingerHoleChordToleranceMm?: number;
  /**
   * Max vertices per cutout ring before offsetting (see cutouts.ts).
   * Optional so quality objects in older call sites stay valid; the cutter
   * builder falls back to the preview budget.
   */
  cutoutVertexBudget?: number;
  /**
   * Maximum vertical distance between sampled pocket-fillet bands. Preview
   * builds can use coarser bands; export retains the fabrication-quality
   * 0.1 mm profile independently of the eventual slicer layer height.
   */
  filletProfileStepMm?: number;
}

/** Coarse arcs and fillet bands for a responsive interactive preview. */
export const PREVIEW_QUALITY: BuildQuality = {
  circularSegments: 24,
  fingerHoleChordToleranceMm: FINGER_HOLE_PREVIEW_CHORD_TOLERANCE_MM,
  cutoutVertexBudget: 100,
  filletProfileStepMm: 0.5,
};

/** Fine arcs for export (~0.004 mm corner sag). */
export const EXPORT_QUALITY: BuildQuality = {
  circularSegments: 64,
  fingerHoleChordToleranceMm: FINGER_HOLE_EXPORT_CHORD_TOLERANCE_MM,
  cutoutVertexBudget: 600,
  filletProfileStepMm: 0.1,
};

import { raisedSection, footprintInteriorSection } from "./footprint-section";
import { borderError, recessedBorder } from "@shared/gridfinity/recessed-border";
import { MULTICOLOR_BORDER_WIDTH_MM } from "@shared/gridfinity/materials";
export {
  MULTICOLOR_FLOOR_THICKNESS_MM, MULTICOLOR_RIM_THICKNESS_MM,
  MULTICOLOR_BORDER_WIDTH_MM, MULTICOLOR_BORDER_MAX_WIDTH_MM,
  MULTICOLOR_MIN_THICKNESS_MM, MULTICOLOR_FLOOR_MAX_THICKNESS_MM,
  MULTICOLOR_RIM_MAX_THICKNESS_MM,
} from "@shared/gridfinity/materials";

export interface BinParts {
  /** Integral hollow-bin dividers and scoop ramps, in the bin material. */
  compartments: Manifold | null;
  /** Sockets/flat slab at z ∈ [0, 7]; peg roots and shafts extend below zero. */
  base: Manifold;
  /** Wall ring and optional floor fillet, z ∈ [7, units·7]. `null` for 1u bins. */
  wall: Manifold | null;
  /** Stacking lip swept around the rim. `null` when `spec.lip` is "none". */
  lip: Manifold | null;
  /** Solid interior fill. `null` unless `spec.fill` is "solid" with room. */
  infill: Manifold | null;
}

/** Deform a body part above the fixed base along the selected bin axis. */
function slantBodyPart(kernel: Kernel, solid: Manifold, spec: BinSpec): Manifold {
  if (!spec.wallSlant || spec.wallSlant.angleDeg === 0) return solid;
  if (wallSlantCloses(spec)) return clipClosingSlant(kernel, shearBodyPart(kernel, solid, spec), spec, 0);
  if (spec.wallSlant.side && spec.wallSlant.side !== "both") {
    return kernel.arena.track(solid.warp(vertex => {
      const point = wallSlantPointMm(spec, { x: vertex[0], y: vertex[1] }, vertex[2]);
      vertex[0] = point.x;
      vertex[1] = point.y;
    }));
  }
  return shearBodyPart(kernel, solid, spec);
}

function shearBodyPart(kernel: Kernel, solid: Manifold, spec: BinSpec): Manifold {
  const slope = Math.tan(spec.wallSlant!.angleDeg * Math.PI / 180);
  const x = spec.wallSlant!.axis === "x" ? slope : 0;
  const y = spec.wallSlant!.axis === "y" ? slope : 0;
  return kernel.arena.track(solid.transform([
    1, 0, 0, 0, 0, 1, 0, 0, x, y, 1, 0,
    -x * BASE_HEIGHT, -y * BASE_HEIGHT, 0, 1,
  ]));
}

/** Keep the inward-leaning envelope on the material side of the upright wall. */
function clipClosingSlant(kernel: Kernel, solid: Manifold, spec: BinSpec, insetMm: number): Manifold {
  const slant = spec.wallSlant!;
  const sign = slant.side === "positive" ? 1 : -1;
  const half = (slant.axis === "x" ? binWidthMm(spec) : binLengthMm(spec)) / 2;
  const normal: [number, number, number] = slant.axis === "x" ? [sign, 0, 0] : [0, sign, 0];
  return kernel.arena.track(solid.trimByPlane(normal, -half + insetMm));
}

/** Separate outer and cavity envelopes close cleanly; no inverted warp or crossing faces. */
function closingWallPart(kernel: Kernel, spec: BinSpec, quality: BuildQuality,
  widthMm = binWallThicknessMm(spec), overhangMm = 0): Manifold {
  const { arena } = kernel;
  const section = footprintOuterSection(kernel, spec, quality.circularSegments);
  const outer = overhangMm > 0
    ? arena.track(section.offset(overhangMm, "Round", 2, quality.circularSegments)) : section;
  const inner = arena.track(outer.subtract(buildWallSection(kernel, spec, quality.circularSegments, widthMm, overhangMm)));
  const envelope = (profile: CrossSection, inset: number) => clipClosingSlant(kernel,
    shearBodyPart(kernel, arena.track(arena.track(profile.extrude(binHeightMm(spec.heightUnits) - BASE_HEIGHT))
      .translate([0, 0, BASE_HEIGHT])), spec), spec, inset);
  return arena.track(envelope(outer, -overhangMm).subtract(envelope(inner, widthMm)));
}

/** Outer dimensions of the bin a spec describes, without building it. */
export function binDimensionsMm(spec: BinSpec): {
  widthMm: number;
  lengthMm: number;
  heightToRimMm: number;
  totalHeightMm: number;
} {
  const slant = wallSlantExtraSizeMm(spec);
  const heightToRimMm = wallSlantHeightMm(spec) + edgeRiseMm(spec);
  return {
    widthMm: binWidthMm(spec) + Math.abs(slant.x),
    lengthMm: binLengthMm(spec) + Math.abs(slant.y),
    heightToRimMm,
    totalHeightMm: binTotalHeightMm(spec.heightUnits, spec.lip === "standard") -
      (binHeightMm(spec.heightUnits) - heightToRimMm) + pegBottomExtensionMm(spec),
  };
}

/** Builds the tagged parts of a bin, each tracked in `kernel.arena`. */
export function buildBinParts(
  kernel: Kernel,
  spec: BinSpec,
  quality: BuildQuality,
  throughCutters: readonly Manifold[] = [],
): BinParts {
  const error = borderError(spec);
  if (error) throw new Error(error);
  const { CrossSection, arena } = kernel;
  const segments = quality.circularSegments;

  const base = spec.pegBottom
    ? buildPegBottom(kernel, spec, segments, throughCutters)
    : spec.flatBottom
    ? arena.track(footprintOuterSection(kernel, spec, segments).extrude(Math.min(BASE_HEIGHT, binHeightMm(spec.heightUnits))))
    : buildBase(
        kernel,
        spec,
        segments,
        spec.gridPitch === "full" ? holeOptionsFromSpec(spec) : undefined,
      );
  const closes = wallSlantCloses(spec);
  const edge = recessedBorder(spec)?.edge ?? D_WALL;
  const wallSpec = edge > D_WALL ? { ...spec, fill: "none" as const, wallThicknessMm: edge } : spec;
  let wall = closes ? closingWallPart(kernel, spec, quality) : buildWallRing(kernel, wallSpec, segments);
  const lip = spec.lip === "standard"
    ? buildStackingLip(kernel, spec, segments, quality.filletProfileStepMm)
    : null;

  let infill: Manifold | null = null;
  const fillHeight = infillHeightMm(spec);
  if (spec.fill === "solid" && fillHeight > 0) {
    // Full footprint like upstream (minus their preview-only TOLLERANCE
    // shave): overlapping the wall is deliberate, the union dedupes it.
    const section = spec.footprint.kind === "custom"
      ? footprintOuterSection(kernel, spec, segments)
      : arena.track(
          new CrossSection([
            roundedRectPolygon(
              binWidthMm(spec),
              binLengthMm(spec),
              BASE_TOP_RADIUS,
              segments,
            ),
          ]),
        );
    const border = recessedBorder(spec);
    if (border) {
      const upper = raisedSection(kernel, spec, segments);
      const floorZ = BASE_HEIGHT + border.lowerFill;
      if (border.rise || border.opening || border.floor) {
        const profile = channelProfile(kernel, border, floorZ, spec, upper);
        const envelope = arena.track(arena.track(section.extrude(border.channelDepth)).translate([0, 0, floorZ]));
        const rim = arena.track(envelope.subtract(profile.opening));
        // Replace only the exposed upper ring. Keep the original wall below the channel.
        wall = wall && border.lowerFill > 0
          ? arena.track(arena.track(wall.trimByPlane([0, 0, -1], -floorZ)).add(rim))
          : rim;
        infill = profile.island;
      } else {
        infill = arena.track(arena.track(upper.extrude(border.depth)).translate([0, 0, floorZ]));
      }
      if (border.lowerFill > 0) {
        const lower = arena.track(arena.track(section.extrude(border.lowerFill)).translate([0, 0, BASE_HEIGHT]));
        infill = arena.track(lower.add(infill));
      }
    } else {
      infill = arena.track(arena.track(section.extrude(fillHeight)).translate([0, 0, BASE_HEIGHT]));
    }
  }

  // The label tab fuses into the wall part: it is wall material, and keeping
  // BinParts' tag set stable preserves the multicolor hook unchanged.
  const tab = buildLabelTab(kernel, spec, segments);
  if (tab) {
    const placedTab = closes ? slantBodyPart(kernel, tab, spec) : tab;
    wall = wall ? arena.track(wall.add(placedTab)) : placedTab;
  }

  const floorFillet = buildBottomFillet(kernel, spec, segments, quality.filletProfileStepMm);
  const compartmentPart = buildCompartments(kernel, spec, segments, closes ? floorFillet : null);
  if (floorFillet && !closes) {
    // Fuse before the single-wall warp so curved wall/fillet joins share
    // triangulation. Warping them separately can leave edge-only contact.
    wall = wall ? arena.track(wall.add(floorFillet)) : floorFillet;
  }
  let compartments = compartmentPart ? slantBodyPart(kernel, compartmentPart, spec) : null;
  if (closes) {
    const fixedWallFillet = buildClosingWallFillet(kernel, spec, segments, quality.filletProfileStepMm);
    if (fixedWallFillet) compartments = compartments ? arena.track(compartments.add(fixedWallFillet)) : fixedWallFillet;
  }
  if (compartments && spec.wallSlant) {
    // Single-wall warps are piecewise linear. Clip independently tessellated
    // scoop corners to the same body envelope used by full infill.
    const envelope = slantBodyPart(kernel, arena.track(arena.track(
      footprintOuterSection(kernel, spec, segments).extrude(binHeightMm(spec.heightUnits) - BASE_HEIGHT),
    ).translate([0, 0, BASE_HEIGHT])), spec);
    compartments = arena.track(compartments.intersect(envelope));
  }
  if (wall && !closes) wall = slantBodyPart(kernel, wall, spec);
  if (infill) infill = slantBodyPart(kernel, infill, spec);
  const slantedLip = lip ? slantBodyPart(kernel, lip, spec) : null;

  return { base, wall, lip: slantedLip, infill, compartments };
}

export interface BinLayout {
  shapesById: ReadonlyMap<string, TracedShape>;
  cutouts: readonly CutoutPlacement[];
  fingerHoles: readonly FingerHole[];
}

export interface BinMaterialParts {
  /** Unclipped regions to subtract, avoiding coincident intermediate faces. */
  floorRegions: Manifold[];
  raisedTop: Manifold | null;
  recessFloor: Manifold | null;
  /** Main bin with every requested contrasting volume removed. */
  body: Manifold;
  /** Thin printable volumes below pocket floors or the interior floor of a hollow bin. */
  pocketFloors: Manifold | null;
  /** Printable lip/border, enabled divider tops and raised label-tab front edges. */
  stackingRim: Manifold | null;
  /** Printable layer beneath exposed label faces, excluding their raised frames. */
  labelBackground: Manifold | null;
}

export interface BuildBinWithCutoutsOptions {
  /** Enables a printable color layer below pocket floors or a hollow bin's floor. */
  floorInsertThicknessMm?: number;
  raisedTopThicknessMm?: number;
  recessFloorThicknessMm?: number;
  /** Enables an independent printable layer beneath exposed label-tab faces. */
  labelBackgroundThicknessMm?: number;
  /** Enables a non-overlapping printable lip crest or flush perimeter border. */
  rimInsertThicknessMm?: number;
  /** Inward color width for bins without a stacking lip; never adds material. */
  borderWidthMm?: number;
  /** Share the rim material and depth with internal divider tops. */
  colorDividerTops?: boolean;
  colorSubBinLabelFrontEdges?: boolean;
  /** Assemble a separate overlay for the 3D preview. */
  previewInstalledSnapLabels?: boolean;
}

/** Keep the color cutter clear of coincident wall and tab faces during CSG. */
const SLANTED_BORDER_MASK_OVERHANG_MM = 0.02;

/**
 * Builds a bin and subtracts the layout's pocket cutters from the fused
 * solid. When requested for multi-color export, thin floor and rim volumes
 * are clipped from that final solid and removed from the returned body so all
 * printable material objects remain watertight and non-overlapping.
 */
export function buildBinWithCutouts(
  kernel: Kernel,
  spec: BinSpec,
  layout: BinLayout | null,
  quality: BuildQuality,
  options: BuildBinWithCutoutsOptions = {},
): {
  parts: BinParts;
  solid: Manifold;
  materialParts: BinMaterialParts | null;
  /** Original bin and individual labels for multipart 3MF exports. */
  bodySolid: Manifold;
  textParts: SurfaceTextPart[];
  artworkMetrics: { id: string; z: number; remainingMm?: number }[];
  snapLabelParts: SnapLabelPart[];
  installedSnapLabels: ReturnType<typeof buildSnapLabels>["installed"];
  cutoutReports: CutoutBuildReport[];
  validationIssues: ValidationIssue[];
} {
  const { Manifold, arena } = kernel;
  const builtCutouts = layout?.cutouts.length ? buildCutoutCutters(
    kernel, layout.shapesById, layout.cutouts, spec, quality,
    { floorInsertThicknessMm: options.floorInsertThicknessMm },
  ) : null;
  const base = buildBin(kernel, spec, quality, builtCutouts?.throughCutters);
  let solid = base.solid;
  let floorInserts: Manifold[] = [], floorRegions: Manifold[] = [];
  let reports: CutoutBuildReport[] = [];
  let validationIssues: ValidationIssue[] = [];
  let insertionPaths: PocketInsertionPath[] = [];
  if (layout && (layout.cutouts.length > 0 || layout.fingerHoles.length > 0)) {
    if (builtCutouts) {
      validationIssues = [
        ...(builtCutouts.validationIssues ?? []),
        ...validateLayout(spec, layout.cutouts, layout.shapesById, layout.fingerHoles)
          .filter(issue => issue.code === "invalid-pocket-insertion" || issue.code === "pocket-depth-needed"),
        ...validateTiltedSolids(kernel, spec, layout.cutouts, layout.shapesById, builtCutouts.cutterGroups ?? [], base.parts.wall, base.parts.lip, base.solid),
      ];
      floorInserts = builtCutouts.floorInserts;
      floorRegions = builtCutouts.floorRegions ?? floorInserts;
      reports = builtCutouts.reports;
      // A valid solid can still be missing a requested cut. Keep it in validation
      // until the outline is repaired, independently of overlap preferences.
      for (const report of reports) {
        if (!report.emptied) continue;
        const cutout = layout.cutouts.find(c => c.id === report.id);
        const shape = cutout && layout.shapesById.get(cutout.shapeId);
        if (!cutout || !shape) continue; // Missing sources have their own validation.
        validationIssues.push({
          code: "cutout-collapsed",
          severity: "error",
          cutoutIds: [report.id],
          message: `“${pocketName(cutout, shape)}” collapsed. Reduce outline corner rounding or increase clearance.`,
        });
      }
      insertionPaths = builtCutouts.insertionPaths ?? [];
    }
    const allCutters = [
      ...(builtCutouts?.cutters ?? []),
      ...buildFingerHoleCutters(kernel, layout.fingerHoles, spec, quality),
    ];
    if (allCutters.length > 0) {
      const cutter =
        allCutters.length === 1
          ? allCutters[0]
          : arena.track(Manifold.union(allCutters));
      solid = arena.track(base.solid.subtract(cutter));
    }
    validationIssues.push(...validateRetainedMaterial(kernel, solid, builtCutouts?.retainedGroups ?? [], layout.cutouts, layout.shapesById));
  }
  const snapSockets = buildSnapSockets(kernel, spec, solid);
  solid = snapSockets.body;
  validationIssues.push(...snapSockets.issues);
  const status = solid.status();
  if (status !== "NoError") {
    throw new Error(`buildBinWithCutouts: manifold reported ${status}`);
  }

  if (
    spec.fill === "none" &&
    options.floorInsertThicknessMm !== undefined &&
    Number.isFinite(options.floorInsertThicknessMm) &&
    options.floorInsertThicknessMm > 0
  ) {
    // The hollow floor is the exposed base top. Match the actual wall's inner
    // corners and custom footprint, then clip against the finished solid below
    // so screw holes, base recesses, and layout cuts remain open.
    const outer = footprintOuterSection(kernel, spec, quality.circularSegments);
    const wall = buildWallSection(kernel, spec, quality.circularSegments);
    let interior = arena.track(outer.subtract(wall));
    if ((spec.bottomFilletRadiusMm > 0 || spec.labelTab) && base.parts.wall) {
      // Slanted label supports can reach the floor even without a fillet.
      interior = arena.track(interior.subtract(arena.track(base.parts.wall.slice(BASE_HEIGHT))));
    }
    if (base.parts.compartments) {
      // Color only exposed floor, leaving the material under dividers and
      // scoop ramps in the body. This also avoids coincident color faces at
      // the ramps' tangent contact with the base.
      const occupiedFloor = arena.track(base.parts.compartments.slice(BASE_HEIGHT));
      interior = arena.track(interior.subtract(occupiedFloor));
    }
    const floorRegion = arena.track(
      arena.track(interior.extrude(options.floorInsertThicknessMm))
        .translate([0, 0, Math.min(BASE_HEIGHT, binHeightMm(spec.heightUnits)) - options.floorInsertThicknessMm]),
    );
    floorInserts = [...floorInserts, floorRegion];
    floorRegions = [...floorRegions, floorRegion];
  }

  // Inset text replaces original material before any floor, tab, or rim color is clipped.
  const { parts: marks, issues: textIssues } = spec.surfaceTexts.length
    ? buildSurfaceTexts(kernel, spec, solid, layout, quality) : { parts: [], issues: [] };
  const engravings = marks.filter(part => part.label.style === "deboss");
  if (engravings.length) solid = arena.track(Manifold.difference([solid, ...engravings.map(p => p.solid)]));
  const unletteredBody = solid;
  const artworkMetrics = marks.map(({ label, z, remainingMm }) => ({ id: label.id, z, remainingMm }));
  const textParts = marks.filter(part => part.label.style !== "deboss");
  validationIssues.push(...textIssues);
  // Expanded labels must clear the printed bin, including raised fixed lettering.
  // Inset lettering fills existing material and leaves the same exterior.
  const raisedParts = textParts.filter(part => part.label.style !== "inset").map(part => part.solid);
  const printedBody = raisedParts.length ? arena.track(Manifold.union([unletteredBody, ...raisedParts])) : unletteredBody;
  const { parts: snapLabelParts, issues: snapLabelIssues, installed: installedSnapLabels } = buildSnapLabels(
    kernel, spec, printedBody, quality.circularSegments, options.previewInstalledSnapLabels ? snapSockets.socketKeys : undefined);
  validationIssues.push(...snapLabelIssues);
  const insetParts = textParts.filter(part => part.label.style === "inset");
  if (insetParts.length) solid = arena.track(Manifold.difference([solid, ...insetParts.map(part => part.solid)]));

  let materialParts: BinMaterialParts | null = null;
  let pocketFloors: Manifold | null = null;
  if (floorInserts.length > 0) {
    const requestedFloors =
      floorInserts.length === 1
        ? floorInserts[0]
        : arena.track(Manifold.union(floorInserts));
    const clippedFloors = arena.track(requestedFloors.intersect(solid));
    if (!clippedFloors.isEmpty()) pocketFloors = clippedFloors;
  }

  let labelBackground: Manifold | null = null;
  let labelBackgroundRegion: Manifold | null = null;
  let rimRegion: Manifold | null = null;
  if (options.labelBackgroundThicknessMm !== undefined) {
    const region = buildLabelTabBackgroundRegion(kernel, spec, quality.circularSegments, options.labelBackgroundThicknessMm);
    if (region) {
      labelBackgroundRegion = slantBodyPart(kernel, region, spec);
      let clipped = arena.track(labelBackgroundRegion.intersect(solid));
      if (pocketFloors) clipped = arena.track(clipped.subtract(pocketFloors));
      if (!clipped.isEmpty()) labelBackground = clipped;
    }
  }

  const border = recessedBorder(spec);
  let stackingRim: Manifold | null = null;
  if (
    !border?.bandOnLid &&
    options.rimInsertThicknessMm !== undefined &&
    Number.isFinite(options.rimInsertThicknessMm) &&
    options.rimInsertThicknessMm > 0 &&
    wallSlantHeightMm(spec) >= binHeightMm(spec.heightUnits)
  ) {
    const topZ = binTotalHeightMm(spec.heightUnits, spec.lip === "standard") + edgeRiseMm(spec);
    // Without a lip, extend the color inward from the outer perimeter.
    // Extending the mask below the wall also supports 1u bins;
    // intersecting the finished solid preserves base profiles and all cutouts.
    let requestedRim = base.parts.lip
      ? arena.track(base.parts.lip.trimByPlane([0, 0, 1], topZ - options.rimInsertThicknessMm))
      : wallSlantCloses(spec)
      ? arena.track(closingWallPart(kernel, spec, quality,
          (options.borderWidthMm ?? MULTICOLOR_BORDER_WIDTH_MM) + SLANTED_BORDER_MASK_OVERHANG_MM,
          SLANTED_BORDER_MASK_OVERHANG_MM).trimByPlane([0, 0, 1], topZ - options.rimInsertThicknessMm))
      : slantBodyPart(kernel, arena.track(
          arena.track(buildWallSection(kernel, spec, quality.circularSegments,
            (options.borderWidthMm ?? MULTICOLOR_BORDER_WIDTH_MM) +
              (spec.wallSlant ? SLANTED_BORDER_MASK_OVERHANG_MM : 0),
            spec.wallSlant ? SLANTED_BORDER_MASK_OVERHANG_MM : 0)
            .extrude(options.rimInsertThicknessMm))
            .translate([0, 0, topZ - options.rimInsertThicknessMm]),
        ), spec);
    const colorLabelEdges = !usesSubBinLabelTabs(spec) || options.colorSubBinLabelFrontEdges;
    if (colorLabelEdges || !base.parts.lip) {
      const frontRims = buildLabelTabFrontRimRegion(kernel, spec, quality.circularSegments, options.rimInsertThicknessMm);
      if (frontRims) {
        const frontEdges = slantBodyPart(kernel, frontRims, spec);
        if (colorLabelEdges) {
          requestedRim = arena.track(requestedRim.add(frontEdges));
        } else {
          // A wide top band can cover these edges even without a separate
          // accent. Preserve the wall color where the shelf joins the wall.
          const wall = wallSlantCloses(spec) ? closingWallPart(kernel, spec, quality) : buildWallRing(kernel, spec, quality.circularSegments);
          const freeEdges = wall ? arena.track(frontEdges.subtract(wallSlantCloses(spec) ? wall : slantBodyPart(kernel, wall, spec))) : frontEdges;
          requestedRim = arena.track(requestedRim.subtract(freeEdges));
        }
      }
    }
    if (options.colorDividerTops) {
      const dividerTops = buildDividerTopRegion(kernel, spec, quality.circularSegments, options.rimInsertThicknessMm);
      if (dividerTops) requestedRim = arena.track(requestedRim.add(slantBodyPart(kernel, dividerTops, spec)));
    }
    rimRegion = requestedRim;
    let clippedRim = arena.track(requestedRim.intersect(solid));
    if (pocketFloors) {
      clippedRim = arena.track(clippedRim.subtract(pocketFloors));
    }
    // The face color takes precedence over unusually wide perimeter bands.
    // Use the same untrimmed face mask as the body subtraction so coincident
    // intermediate faces cannot leave color skins along a wide rim.
    if (labelBackground) clippedRim = arena.track(clippedRim.subtract(labelBackgroundRegion!));
    if (!clippedRim.isEmpty()) stackingRim = clippedRim;
  }

  // Partition the completed solid, including empty layouts. A matched pocket
  // contributes its floor, not its entire side lining, to the channel color.
  let raisedTop: Manifold | null = null;
  let recessFloor: Manifold | null = null;
  const floorLayer = options.recessFloorThicknessMm ?? options.floorInsertThicknessMm;
  const topLayer = options.raisedTopThicknessMm ?? options.rimInsertThicknessMm;
  if (border && (floorLayer || topLayer)) {
    const raised = raisedSection(kernel, spec, quality.circularSegments);
    const floorZ = BASE_HEIGHT + border.lowerFill;
    const topZ = floorZ + border.depth;
    if (floorLayer) {
      const interior = border.hasBand
        ? arena.track(footprintOuterSection(kernel, spec, quality.circularSegments)
          .subtract(buildWallSection(kernel, spec, quality.circularSegments, border.edge)))
        : footprintInteriorSection(kernel, spec, quality.circularSegments);
      let floor = arena.track(interior.subtract(raised));
      const matches = new Set(layout?.cutouts.filter(c => c.matchBorderDepth).map(c => c.id));
      for (const group of builtCutouts?.cutterGroups ?? []) {
        if (!matches.has(group.id)) continue;
        for (const cutter of group.cutters) {
          const slice = arena.track(cutter.slice(floorZ + Math.min(0.001, border.depth / 2)));
          floor = arena.track(floor.add(slice));
        }
      }
      const mask = arena.track(arena.track(floor.extrude(floorLayer)).translate([0, 0, floorZ - floorLayer]));
      let part = arena.track(mask.intersect(solid));
      if (labelBackground) part = arena.track(part.subtract(labelBackground));
      if (!part.isEmpty()) {
        recessFloor = part;
        if (pocketFloors) pocketFloors = arena.track(pocketFloors.subtract(mask));
        if (stackingRim) stackingRim = arena.track(stackingRim.subtract(mask));
      }
    }
    if (topLayer) {
      const thickness = Math.min(topLayer, border.depth);
      // Restrict color to the exposed plateau. A shallower tool floor must
      // not inherit the top color just because it is within the skin depth.
      let face = raised;
      for (const group of builtCutouts?.cutterGroups ?? []) {
        for (const cutter of group.cutters) {
          if (cutter.boundingBox().min[2] >= topZ - thickness) {
            const opening = arena.track(cutter.slice(topZ - Math.min(0.001, thickness / 2)));
            face = arena.track(face.subtract(opening));
          }
        }
      }
      if (!face.isEmpty()) {
        const mask = arena.track(arena.track(face.extrude(thickness)).translate([0, 0, topZ - thickness]));
        let part = arena.track(mask.intersect(solid));
        if (pocketFloors) part = arena.track(part.subtract(pocketFloors));
        if (labelBackground) part = arena.track(part.subtract(labelBackground));
        if (!part.isEmpty()) {
          raisedTop = part;
          if (stackingRim) stackingRim = arena.track(stackingRim.subtract(mask));
        }
      }
    }
  }
  const accents = [pocketFloors, stackingRim, labelBackground, raisedTop, recessFloor].filter(
    (part): part is Manifold => part !== null,
  );
  if (accents.length > 0) {
    // Unclipped masks avoid coincident intermediate faces where colors meet
    // a custom perimeter; the disjoint accent parts still come from the solid.
    const bodyCutters = [...floorRegions, ...(raisedTop ? [raisedTop] : []), ...(recessFloor ? [recessFloor] : []), ...(stackingRim ? [labelBackground ? rimRegion! : stackingRim] : []),
      ...(labelBackground ? [labelBackgroundRegion!] : [])];
    const body = arena.track(Manifold.difference([solid, ...bodyCutters]));
    if (
      body.status() !== "NoError" ||
      accents.some((part) => part.status() !== "NoError")
    ) {
      throw new Error("buildBinWithCutouts: multi-color material split failed");
    }
    materialParts = { body, pocketFloors, stackingRim, labelBackground, floorRegions, raisedTop, recessFloor };
  }

  const bodySolid = solid;
  if (layout) validationIssues.push(...validateInsertionPaths(kernel, printedBody, insertionPaths, layout.cutouts, layout.shapesById, raisedParts));
  return { parts: base.parts, solid: printedBody, bodySolid, textParts, artworkMetrics, snapLabelParts, installedSnapLabels, materialParts, cutoutReports: reports, validationIssues };
}

/**
 * Preview section cut: keeps the half-space `axis ≤ offsetMm` so the camera
 * can look into the pockets. `trimByPlane(normal, offset)` keeps the side
 * the normal points toward, so keeping "below" means a negated normal and
 * offset.
 */
export function applySectionCut(
  kernel: Kernel,
  solid: Manifold,
  section: { axis: "x" | "y"; offsetMm: number },
): Manifold {
  const normal: [number, number, number] =
    section.axis === "x" ? [-1, 0, 0] : [0, -1, 0];
  return kernel.arena.track(solid.trimByPlane(normal, -section.offsetMm));
}

/** Builds a bin and fuses it into one watertight solid. */
export function buildBin(
  kernel: Kernel,
  spec: BinSpec,
  quality: BuildQuality,
  throughCutters: readonly Manifold[] = [],
): { parts: BinParts; solid: Manifold } {
  const { Manifold, arena } = kernel;
  const parts = buildBinParts(kernel, spec, quality, throughCutters);
  const present = [parts.base, parts.wall, parts.lip, parts.infill, parts.compartments].filter(
    (part): part is Manifold => part !== null,
  );
  const solid = arena.track(Manifold.union(present));

  const status = solid.status();
  if (status !== "NoError") {
    // A silent bad solid would surface as a corrupt print hours later; fail
    // loudly at build time instead.
    throw new Error(`buildBin: manifold reported ${status}`);
  }
  return { parts, solid };
}
