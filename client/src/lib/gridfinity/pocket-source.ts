import type { TracedShape } from "@shared/gridfinity/cutout";
import { generateOutlineSVG } from "@/lib/export/svg";
import { mapOutline, outlineBounds } from "@/lib/geometry/outline";

/** Preserve the original contour before placement, clearance and edge treatments.
 * Integer canvas dimensions keep SVG viewBox rounding out of physical scaling. */
export function pocketSourceSvg(shape: TracedShape): string {
  const bounds = outlineBounds(shape.outlineMm)!;
  const top = bounds.maxY,
    left = bounds.minX;
  const outline = mapOutline(shape.outlineMm, (p) => ({ x: p.x - left, y: top - p.y }));
  return generateOutlineSVG(outline, {
    width: Math.ceil(bounds.maxX - left),
    height: Math.ceil(top - bounds.minY),
    mmPerPx: 1,
    precision: 8,
    stroke: "none",
    fill: "black",
  });
}
