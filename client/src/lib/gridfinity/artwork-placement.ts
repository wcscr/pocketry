import type { Point, Outline } from "@shared/geometry/types";
import {
  pocketSectionOutlines,
  transformPointPlacement,
  type CutoutPlacement,
  type TracedShape,
} from "@shared/gridfinity/cutout";
import { hasPocketTilt, rotatePocketVector } from "@shared/gridfinity/pocket-orientation";
import { mapOutline, outlineBounds } from "@/lib/geometry/outline";

/** Use the selected half of a stepped floor, including mirrored placements. */
export function seatCenter(pocket: CutoutPlacement, section: 0 | 1, shapes: readonly TracedShape[]): Point {
  if (!pocket.split) return pocket.position;
  const shape = shapes.find((s) => s.id === pocket.shapeId);
  const region = pocketSectionOutlines(pocket, shape)[section];
  const bounds = region && outlineBounds(region.outlineMm);
  if (!bounds) return pocket.position;
  return transformPointPlacement({ x: (bounds.minX + bounds.maxX) / 2, y: (bounds.minY + bounds.maxY) / 2 }, pocket);
}

/** Project the plane used by artworkFloor onto Layout without rotating its heading twice. */
export function projectArtwork(outline: Outline, center: Point, pocket?: CutoutPlacement): Outline {
  if (!pocket || !hasPocketTilt(pocket)) return outline;
  const a = (-pocket.rotationDeg * Math.PI) / 180;
  const u = rotatePocketVector({ x: Math.cos(a), y: Math.sin(a), z: 0 }, pocket);
  const v = rotatePocketVector({ x: -Math.sin(a), y: Math.cos(a), z: 0 }, pocket);
  return mapOutline(outline, (point) => {
    const x = point.x - center.x,
      y = point.y - center.y;
    return { x: center.x + x * u.x + y * v.x, y: center.y + x * u.y + y * v.y };
  });
}
