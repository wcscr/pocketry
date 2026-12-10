import { rectOverlapsRing, ringBounds } from "../geometry/rings";
import { DEFAULT_REFINED_MAGNETS, MIN_REFINED_MAGNET_ROOF_MM, REFINED_MAGNET_HEIGHT_ALLOWANCE_MM } from "./construction";
import { signedDistanceToFootprintRing } from "./footprint";
import { refinedMagnetPlacements, REFINED_ENTRY_LENGTH_MM, REFINED_RELEASE_EXTENSION_MM } from "./refined-magnet-placement";
import {
  effectiveFingerHoleDepthMm, fingerHoleCircularSegments, fingerHoleFootprintRing, pocketDepths,
  pocketSectionOutlines, resolvePlacedPocketDepth, resolvePocketDepth, type CutoutPlacement, type FingerHole, type TracedShape,
} from "./cutout";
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

const FINGER_MAGNET_CONFLICT = "This finger opening leaves too little roof over a refined magnet pocket. Move it or reduce its depth.";

function depthAboveMagnetRoof(spec: BinSpec): number {
  const settings = spec.refinedMagnet ?? DEFAULT_REFINED_MAGNETS;
  const cavityTop = settings.captiveHeightMm + settings.thicknessMm + REFINED_MAGNET_HEIGHT_ALLOWANCE_MM;
  return resolvePocketDepth(spec, { mode: "through" }).infillTopZ - (cavityTop + MIN_REFINED_MAGNET_ROOF_MM);
}

/**
 * Maximum depth at this opening, or null when it clears all mounting hardware.
 * Reserve the full mouth of a scoop so changing its bottom shape is safe.
 * The bore, side entry and optional narrow removal slot each have their own footprint.
 */
export function refinedFingerDepthLimit(spec: BinSpec, hole: FingerHole): number | null {
  const settings = spec.refinedMagnet ?? DEFAULT_REFINED_MAGNETS;
  const depthLimit = depthAboveMagnetRoof(spec);
  const segments = fingerHoleCircularSegments(hole, 64, 0.01);
  const ring = fingerHoleFootprintRing(hole, { position: { x: 0, y: 0 }, rotationDeg: 0, mirrored: false }, segments);
  const bounds = ringBounds(ring)!;
  // Cover the error between sampled arcs and the real mouth. Top rounding
  // expands only the part of the opening within the fillet depth of the surface.
  const padding = hole.diameterMm / 2 * (1 - Math.cos(Math.PI / segments))
    + (depthLimit < hole.topFilletMm ? hole.topFilletMm : 0);
  const radius = settings.diameterMm / 2;
  for (const mount of refinedMagnetPlacements(spec, settings)) {
    const reach = Math.max(REFINED_ENTRY_LENGTH_MM, radius + REFINED_RELEASE_EXTENSION_MM) + padding;
    if (mount.x < bounds.minX - reach || mount.x > bounds.maxX + reach ||
        mount.y < bounds.minY - reach || mount.y > bounds.maxY + reach) continue;
    const angle = mount.angle * Math.PI / 180;
    const dx = Math.round(Math.cos(angle)), dy = Math.round(Math.sin(angle));
    const overlapsChannel = (length: number, halfWidth: number) => {
      const endX = mount.x + length * dx, endY = mount.y + length * dy;
      const halfX = Math.abs(dy) * halfWidth + padding, halfY = Math.abs(dx) * halfWidth + padding;
      return rectOverlapsRing({
        minX: Math.min(mount.x, endX) - halfX, maxX: Math.max(mount.x, endX) + halfX,
        minY: Math.min(mount.y, endY) - halfY, maxY: Math.max(mount.y, endY) + halfY,
      }, ring, bounds);
    };
    if (signedDistanceToFootprintRing(mount, ring) >= -radius - padding ||
        overlapsChannel(REFINED_ENTRY_LENGTH_MM, radius) ||
        (settings.easyRelease === "auto" && overlapsChannel(-radius - REFINED_RELEASE_EXTENSION_MM, 1))) {
      return depthLimit;
    }
  }
  return null;
}

export function refinedMagnetFingerConflict(spec: BinSpec, hole: FingerHole): string | null {
  if (effectiveFingerHoleDepthMm(hole) <= depthAboveMagnetRoof(spec) + 1e-8) return null;
  return refinedFingerDepthLimit(spec, hole) === null ? null : FINGER_MAGNET_CONFLICT;
}

export function fingerMagnetDepthHint(limit: number): string {
  if (limit < 1) return "Move this finger opening away from the refined magnet pocket to give it enough depth.";
  const depth = Math.floor((limit + 1e-8) * 100) / 100;
  return `Keep this opening at ${depth} mm deep or less to leave a roof over the refined magnet pocket. Move it to cut deeper.`;
}
