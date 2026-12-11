export const MAX_CONTOUR_VERTICES = 20_000;
export const MAX_CONTOUR_EDITS = 32;
export const MAX_CONTOUR_SHAPES = 128;
export const MAX_CONTOUR_HOLES = 64;

function record(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/** Bound work before Zod parses vertex objects, the service copies them or the worker clones a source.
 * The nested schema handles shape and point validity after this inexpensive length check. */
export function withinContourInputBudget(contours: unknown, edits: unknown, budget = MAX_CONTOUR_VERTICES): boolean {
  if (Array.isArray(contours)) {
    if (contours.length > MAX_CONTOUR_SHAPES) return false;
    for (const shape of contours) {
      if (!record(shape)) continue;
      if (Array.isArray(shape.outer)) budget -= shape.outer.length;
      if (budget < 0) return false;
      if (Array.isArray(shape.holes)) {
        if (shape.holes.length > MAX_CONTOUR_HOLES) return false;
        for (const ring of shape.holes) {
          if (Array.isArray(ring)) budget -= ring.length;
          if (budget < 0) return false;
        }
      }
    }
  }
  if (Array.isArray(edits)) {
    if (edits.length > MAX_CONTOUR_EDITS) return false;
    for (const edit of edits) {
      if (!record(edit)) continue;
      if (Array.isArray(edit.points)) budget -= edit.points.length;
      if (edit.point !== undefined) budget--;
      if (edit.axis !== undefined) budget -= 2;
      if (budget < 0) return false;
    }
  }
  return budget >= 0;
}
