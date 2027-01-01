import type { BinSpec } from "./types";
import type { CutoutPlacement } from "./cutout";
import { infillHeightMm } from "./fill";
import { D_WALL, STACKING_LIP_DEPTH } from "./standard";
import { binWidthMm, binLengthMm } from "./bin-size";
import { hasPocketTilt } from "./pocket-orientation";

export const DEFAULT_RECESSED_BORDER = { enabled: false, widthMm: 5, depthMm: 8, fullDepth: false };

/** Applied when creating a flush channel. Existing files omit these values. */
export const DEFAULT_CHANNEL_CHAMFER_MM = 0.4;

/** Width starts at the visible opening. Depth starts at the actual fill surface. */
export function recessedBorder(spec: BinSpec) {
  const setting = spec.recessedBorder;
  if (spec.fill !== "solid" || !setting?.enabled) return null;
  const fill = infillHeightMm(spec);
  const depth = setting.fullDepth ? fill : Math.min(fill, setting.depthMm);
  const flush = spec.lip === "none" && spec.footprint.kind === "rectangle"
    && spec.fillHeightPercent === 100 && setting.edgeWidthMm !== undefined;
  const edge = flush ? setting.edgeWidthMm! : D_WALL;
  const opening = flush ? setting.openingChamferMm ?? 0 : 0;
  const floor = flush ? setting.floorChamferMm ?? 0 : 0;
  const allowance = setting.widthMm + (edge - D_WALL) + opening;
  const inset = (spec.lip === "standard" ? STACKING_LIP_DEPTH : edge) + setting.widthMm;
  return { inset, opening, floor, topInset: inset + opening, depth, lowerFill: fill - depth, width: setting.widthMm, edge, allowance, flush };
}

/** Validate before calling the kernel. The offset can also collapse a narrow custom footprint. */
export function borderError(spec: BinSpec): string | null {
  const border = recessedBorder(spec);
  if (!border) return null;
  if (spec.wallSlant?.angleDeg) return "Use upright walls or turn off the recessed border.";
  if (border.flush && border.width < 1.2) return "Use a channel at least 1.2 mm wide to clear the rounded edge corners.";
  if (border.depth <= 0) return "Increase bin height to leave solid fill above the base for the recessed border.";
  if (border.opening + border.floor >= border.depth)
    return "Reduce the chamfers to leave a straight section between the opening and floor.";
  if (border.opening > border.edge - 0.8)
    return "Reduce the opening chamfer to leave at least 0.8 mm of flat rim.";
  if (border.floor && border.width - 2 * border.floor < 1.2 - 1e-6)
    return "Reduce the floor chamfer or widen the channel to leave 1.2 mm of flat floor.";
  if (2 * border.topInset >= Math.min(binWidthMm(spec), binLengthMm(spec)))
    return "Reduce the recessed border width or enlarge the bin to leave a raised surface.";
  return null;
}

/** Only surface-anchored, flat pockets have a single vertical floor. */
export function canMatchBorder(c: CutoutPlacement): boolean {
  return !c.role && !c.split && !c.profileBottom && !c.depthPending && c.elevationMm === undefined
    && !c.zOffsetMm && !hasPocketTilt(c) && !c.insertionMode;
}

/** A real fixed depth is stored as well as the link so disabling the channel
 * leaves an ordinary, printable pocket even in a restored history entry. */
export function resolveBorderCutout(spec: BinSpec, c: CutoutPlacement): CutoutPlacement {
  if (!c.matchBorderDepth) return c;
  if (!canMatchBorder(c)) return { ...c, matchBorderDepth: undefined };
  const depth = recessedBorder(spec)?.depth;
  if (!depth) return c;
  if (c.depth.mode === "mm" && c.depth.value === depth && !c.fillHeightReference) return c;
  return { ...c, depth: { mode: "mm", value: depth }, fillHeightReference: undefined };
}

/** Inverted print. Heights refer to the inside ceiling and the bin's top plane. */
export const LID_ROOF_MM = 2;
export const LID_ENGRAVING_MM = 0.4;
export const LID_TOOL_MARGIN_MM = 3;
export const LID_SKIRT_MM = 1.6;
export const LID_REVEAL_MM = 0.6;
/** The ribbed guide keeps this gap except at the zero-clearance rib tips. */
export const LID_GUIDE_GAP_MM = 0.2;
export const DEFAULT_INSET_LID = { headroomMm: 29, clearanceMm: 0.35 };

/** Keep the plain skirt setting available when a user switches off ribs. */
export function newInsetLid(spec: BinSpec) {
  const floor = recessedBorder(spec)?.floor ?? 0;
  const clearanceMm = Math.min(1, Math.max(DEFAULT_INSET_LID.clearanceMm, Number((floor + 0.05).toFixed(2))));
  const lid = { ...DEFAULT_INSET_LID, clearanceMm };
  if (!spec.recessedBorder) return lid;
  const ribbed = { ...lid, contactRibs: true };
  const candidate = { ...spec, recessedBorder: { ...spec.recessedBorder, lid: ribbed } };
  return insetLidError(candidate) ? lid : ribbed;
}

/** Require space for separated walls, a round inner corner, and a free inner flank. */
export function insetLidError(spec: BinSpec): string | null {
  const border = recessedBorder(spec);
  const lid = spec.recessedBorder?.lid;
  if (!border?.flush || !lid) return "Enable a flush rectangular edge and inset lid.";
  const error = borderError(spec);
  if (error) return error;
  if (lid.loadedHeightMm !== undefined && lid.loadedHeightMm >= lid.headroomMm)
    return "Increase the inside height so the roof clears the tallest object.";
  if (border.edge < 2.4) return "Use an edge at least 2.4 mm wide for an inset lid.";
  if (border.depth < 2 || border.depth > 12) return "Use a recess depth from 2 to 12 mm for an inset lid.";
  if (lid.contactRibs) {
    if (border.floor > 0.8)
      return "Reduce the floor chamfer to 0.8 mm or less so the tapered guide can seat fully.";
    if (border.width < 4 || border.depth < 5)
      return "Contact ribs need a channel at least 4 mm wide and 5 mm deep. Enlarge it or turn off contact ribs.";
    if (Math.min(binWidthMm(spec), binLengthMm(spec)) - 2 * border.edge < 24)
      return "Allow at least 24 mm between opposite edge bands for contact ribs.";
  } else if (border.floor > lid.clearanceMm) {
    return "Increase plain lid clearance to at least the floor chamfer or reduce the chamfer.";
  } else if (border.width < LID_SKIRT_MM + 2 * lid.clearanceMm + 1)
    return "Widen the recessed channel or reduce lid clearance.";
  if (Math.min(binWidthMm(spec), binLengthMm(spec)) < 2 * (border.inset + 2))
    return "Allow at least 4 mm of raised surface between opposite channels.";
  return null;
}
