import type { BinSpec } from "./types";
import type { CutoutPlacement } from "./cutout";
import { infillHeightMm } from "./fill";
import { D_WALL, STACKING_LIP_DEPTH } from "./standard";
import { binWidthMm, binLengthMm } from "./bin-size";
import { hasPocketTilt } from "./pocket-orientation";

export const DEFAULT_RECESSED_BORDER: NonNullable<BinSpec["recessedBorder"]> = { enabled: false, widthMm: 5, depthMm: 8, fullDepth: false };

/** Width starts at the visible opening. Depth starts at the actual fill surface. */
export function recessedBorder(spec: BinSpec): { inset: number; depth: number; lowerFill: number; width: number } | null {
  const setting = spec.recessedBorder;
  if (spec.fill !== "solid" || !setting?.enabled) return null;
  const fill = infillHeightMm(spec);
  const depth = setting.fullDepth ? fill : Math.min(fill, setting.depthMm);
  const inset = (spec.lip === "standard" ? STACKING_LIP_DEPTH : D_WALL) + setting.widthMm;
  return { inset, depth, lowerFill: fill - depth, width: setting.widthMm };
}

/** Validate before calling the kernel. The offset can also collapse a narrow custom footprint. */
export function borderError(spec: BinSpec): string | null {
  const border = recessedBorder(spec);
  if (!border) return null;
  if (spec.wallSlant?.angleDeg) return "Use upright walls or turn off the recessed border.";
  if (border.depth <= 0) return "Increase bin height to leave solid fill above the base for the recessed border.";
  if (2 * border.inset >= Math.min(binWidthMm(spec), binLengthMm(spec)))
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
