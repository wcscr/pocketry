import { pocketDepths, pocketSectionOutlines, resolvePlacedPocketDepth, type CutoutPlacement, type TracedShape } from "./cutout";
import { hasSmoothBase } from "./peg-bottom";
import { pocketDepthChangePatch } from "./pocket-depth-change";
import { BASE_HEIGHT } from "./standard";
import type { BinSpec } from "./types";

export const THROUGH_MAGNET_HINT = "This pocket goes through the base. Use standard magnets if you need mounting holes.";
export const THROUGH_MAGNET_CONFLICT = "A through pocket can cut away the magnet retainers. Keep a 7 mm floor or use standard magnets.";
export const REFINED_MAGNET_FLOOR = `Refined magnets need a ${BASE_HEIGHT} mm floor. Raise the pocket floor or use standard magnets.`;

export function refinedMagnetsActive(spec: BinSpec): boolean {
  return !hasSmoothBase(spec) && spec.magnetHoles && spec.magnetStyle === "refined";
}

/** Check the parts that actually cut the bin. A raised rigid source can have a
 * finite floor even when its depth mode says "through". */
export function refinedMagnetPocketConflict(spec: BinSpec, pocket: CutoutPlacement, shape: TracedShape | undefined): string | null {
  if (!shape || pocket.role === "hole" || pocket.depthPending) return null;
  const depths = pocketDepths(pocket);
  const sections = pocketSectionOutlines(pocket, shape);
  for (const [i, depth] of depths.entries()) {
    const { floorZ } = resolvePlacedPocketDepth(spec, depth, sections[i] ?? shape, pocket);
    if (floorZ === null) return THROUGH_MAGNET_CONFLICT;
    if (floorZ < BASE_HEIGHT - 1e-8) return REFINED_MAGNET_FLOOR;
  }
  return null;
}

/** Use the same conversion as the editor, including the finite source of a tilted pocket. */
export function throughChoiceConflict(spec: BinSpec, pocket: CutoutPlacement, shape: TracedShape, section: 0 | 1): string | null {
  if (!refinedMagnetsActive(spec) || pocket.role === "hole") return null;
  const patch = pocketDepthChangePatch(spec, shape, pocket, { mode: "through" }, section);
  return refinedMagnetPocketConflict(spec, { ...pocket, ...patch, depthPending: undefined }, shape);
}
