import type { CutoutPlacement, TracedShape } from "@shared/gridfinity/cutout";

/** Trace margin is already part of the source. Placement offset applies after scale. */
export function clearanceSummary(
  shape: Pick<TracedShape, "traceMarginMm" | "source">,
  placement: Pick<CutoutPlacement, "clearanceMm" | "scaleX" | "scaleY" | "role">,
): string {
  const scaled = placement.scaleX !== 1 || placement.scaleY !== 1;
  const signed = (mm: number) => `${mm > 0 ? "+" : ""}${mm.toFixed(2)} mm`;
  const trace = shape.source === "basic-shape" ? "" : shape.traceMarginMm === undefined ? "Trace margin unknown · "
    : `Trace ${signed(shape.traceMarginMm)}${scaled ? " before scaling" : ""} · `;
  const offset = placement.role === "hole" ? "Kept outline offset" : "Extra";
  return `${trace}${offset} ${signed(placement.clearanceMm)} per edge${scaled ? " after scaling" : ""}`;
}
