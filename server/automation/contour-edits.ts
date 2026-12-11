import { OUTER_RING, type Outline, type Point, type Ring } from "../../shared/geometry/types";
import { ensureOrientation, ringArea } from "../../shared/geometry/rings";
import { simplifyRing } from "../../shared/geometry/simplify";
import { changeContourRole } from "../../client/src/lib/geometry/contour-role";
import { buildOutline, normalizeOutline, outlineRings } from "../../client/src/lib/geometry/outline";
import { ringsCrossOrTouch } from "../../client/src/lib/geometry/svg-import";
import {
  alignShapeUpright,
  suggestSymmetryAxis,
  symmetrizeShape,
  type SymmetryAxis,
  type SymmetrySide,
} from "../../client/src/lib/geometry/symmetry";
import { withKernel } from "../../client/src/lib/manifold/runtime";
import { LibraryError } from "../../shared/project-library/format";

import { MAX_CONTOUR_EDITS, MAX_CONTOUR_VERTICES, MAX_CONTOUR_SHAPES, withinContourInputBudget } from "./contour-budget";
/** Minimum enclosed ring area in mm^2, strictly above svg-bin's 1e-7 mm^2 guard. */
export const MIN_CONTOUR_AREA_MM2 = 1e-6;

export interface IndexedVertex {
  i: number;
  x: number;
  y: number;
}

export interface IndexedContour {
  contourIndex: number;
  outer: IndexedVertex[];
  holes: IndexedVertex[][];
}

export type TraceContourEdit =
  | {
      type: "replace_span";
      contourIndex: number;
      holeIndex?: number;
      fromIndex: number;
      toIndex: number;
      points: Point[];
    }
  | {
      type: "delete_vertices";
      contourIndex: number;
      holeIndex?: number;
      indices: number[];
    }
  | {
      type: "move_vertex";
      contourIndex: number;
      holeIndex?: number;
      index: number;
      point: Point;
    }
  | {
      type: "insert_vertex";
      contourIndex: number;
      holeIndex?: number;
      afterIndex: number;
      point: Point;
    }
  | {
      type: "add_contour";
      points: Point[];
      role?: "pocket" | "hole";
    }
  | {
      type: "remove_contour";
      contourIndex: number;
      holeIndex?: number;
    }
  | {
      type: "set_contour_role";
      contourIndex: number;
      holeIndex?: number;
      role: "pocket" | "hole";
    }
  | {
      type: "apply_symmetry";
      contourIndex: number;
      side?: SymmetrySide;
      axis?: SymmetryAxis;
      alignUpright?: boolean;
    }
  | {
      type: "simplify";
      contourIndex?: number;
      toleranceMm: number;
    };

export interface ApplyContourEditsResult {
  outline: Outline;
  crossesItself: boolean;
  warnings: string[];
}

function round1(value: number): number {
  return Math.round(value * 10) / 10;
}

/** Serialize an Outline into compact 0-based indexed working-pixel vertex lists. */
export function serializeOutlineVertices(outline: Outline): IndexedContour[] {
  return outline.map((shape, contourIndex) => ({
    contourIndex,
    outer: shape.outer.map((p, i) => ({ i, x: round1(p.x), y: round1(p.y) })),
    holes: shape.holes.map(hole => hole.map((p, i) => ({ i, x: round1(p.x), y: round1(p.y) }))),
  }));
}

function assertFinitePoint(point: Point, editIndex: number, label: string): Point {
  if (!Number.isFinite(point.x) || !Number.isFinite(point.y)) {
    throw new LibraryError("validation", `Edit ${editIndex}: ${label} must have finite x and y coordinates.`, { editIndex });
  }
  return { x: point.x, y: point.y };
}

function resolveTargetRing(
  outline: Outline,
  contourIndex: number,
  holeIndex: number | undefined,
  editIndex: number,
): { ring: Ring; replace: (next: Ring) => void } {
  if (!Number.isInteger(contourIndex) || contourIndex < 0 || contourIndex >= outline.length) {
    throw new LibraryError(
      "validation",
      `Edit ${editIndex}: contourIndex ${contourIndex} is out of range (0..${Math.max(0, outline.length - 1)}).`,
      { editIndex },
    );
  }
  const shape = outline[contourIndex];
  if (holeIndex === undefined) {
    return {
      ring: shape.outer,
      replace: (next) => { shape.outer = next; },
    };
  }
  if (!Number.isInteger(holeIndex) || holeIndex < 0 || holeIndex >= shape.holes.length) {
    throw new LibraryError(
      "validation",
      `Edit ${editIndex}: holeIndex ${holeIndex} is out of range for contour ${contourIndex} (${shape.holes.length} holes).`,
      { editIndex },
    );
  }
  return {
    ring: shape.holes[holeIndex],
    replace: (next) => { shape.holes[holeIndex] = next; },
  };
}

function countOutlineVertices(outline: Outline): number {
  let total = 0;
  for (const shape of outline) {
    total += shape.outer.length;
    for (const hole of shape.holes) total += hole.length;
  }
  return total;
}

function cloneOutline(outline: Outline): Outline {
  return outline.map(shape => ({
    outer: shape.outer.map(p => ({ x: p.x, y: p.y })),
    holes: shape.holes.map(hole => hole.map(p => ({ x: p.x, y: p.y }))),
  }));
}

/** Preserve ring vertices while removing boundaries that would change role in an even-odd SVG. */
export function resolveEditedOutline(outline: Outline, crossesItself: boolean): Outline {
  if (crossesItself || (outline.length === 1 && outline[0].holes.length === 0)) return outline;
  return buildOutline(outlineRings(outline), new Set(outline.map(shape => shape.outer)));
}

/**
 * Apply an ordered batch of contour edits in working-pixel coordinates,
 * preserving Pocketry's orientation invariant via `normalizeOutline`.
 */
export async function applyContourEdits(
  initialOutline: Outline,
  edits: readonly TraceContourEdit[],
  options: { mmPerPx: number; fromSvg?: boolean },
): Promise<ApplyContourEditsResult> {
  if (!Number.isFinite(options.mmPerPx) || options.mmPerPx <= 0) {
    throw new LibraryError("validation", "A positive calibrated mmPerPx scale is required to edit contours.");
  }
  if (edits.length > MAX_CONTOUR_EDITS) {
    throw new LibraryError("validation", `At most ${MAX_CONTOUR_EDITS} contour edits are allowed per batch.`);
  }
  if (!initialOutline.length) {
    throw new LibraryError("validation", "Source outline has no closed contours to edit.");
  }
  // Saved SVGs may have more holes than an inline request. Bound their vertices
  // together with the edits before cloning, independent of the inline format.
  if (initialOutline.length > MAX_CONTOUR_SHAPES ||
      !withinContourInputBudget(undefined, edits, MAX_CONTOUR_VERTICES - countOutlineVertices(initialOutline))) {
    throw new LibraryError("resource-limit", "Source outline and edits exceed contour or vertex limits.");
  }
  let current = cloneOutline(initialOutline);
  if (options.fromSvg && edits.length > 0) {
    // Index a saved file exactly as a no-edit preview would. Inline callers
    // already provide the indexed rings and expect their input order to hold.
    const normalized = normalizeOutline(current);
    current = resolveEditedOutline(normalized, ringsCrossOrTouch(outlineRings(normalized)));
  }

  for (let editIndex = 0; editIndex < edits.length; editIndex++) {
    const edit = edits[editIndex];
    switch (edit.type) {
      case "replace_span": {
        const target = resolveTargetRing(current, edit.contourIndex, edit.holeIndex, editIndex);
        const n = target.ring.length;
        if (!Number.isInteger(edit.fromIndex) || edit.fromIndex < 0 || edit.fromIndex >= n) {
          throw new LibraryError("validation", `Edit ${editIndex}: fromIndex ${edit.fromIndex} is out of range (0..${n - 1}).`, { editIndex });
        }
        if (!Number.isInteger(edit.toIndex) || edit.toIndex < 0 || edit.toIndex >= n) {
          throw new LibraryError("validation", `Edit ${editIndex}: toIndex ${edit.toIndex} is out of range (0..${n - 1}).`, { editIndex });
        }
        const replacement = edit.points.map((p, idx) => assertFinitePoint(p, editIndex, `points[${idx}]`));
        let nextRing: Ring;
        if (edit.fromIndex <= edit.toIndex) {
          nextRing = [
            ...target.ring.slice(0, edit.fromIndex),
            ...replacement,
            ...target.ring.slice(edit.toIndex + 1),
          ];
        } else {
          // Wrap-around cyclic stretch: removes [fromIndex..n-1] and [0..toIndex] inclusive.
          nextRing = [
            ...replacement,
            ...target.ring.slice(edit.toIndex + 1, edit.fromIndex),
          ];
        }
        if (nextRing.length < 3) {
          throw new LibraryError(
            "validation",
            `Edit ${editIndex}: replace_span would leave fewer than 3 vertices (${nextRing.length}).`,
            { editIndex },
          );
        }
        target.replace(nextRing);
        break;
      }

      case "delete_vertices": {
        const target = resolveTargetRing(current, edit.contourIndex, edit.holeIndex, editIndex);
        const n = target.ring.length;
        const removeSet = new Set<number>();
        for (const idx of edit.indices) {
          if (!Number.isInteger(idx) || idx < 0 || idx >= n) {
            throw new LibraryError("validation", `Edit ${editIndex}: vertex index ${idx} is out of range (0..${n - 1}).`, { editIndex });
          }
          removeSet.add(idx);
        }
        const nextRing = target.ring.filter((_, i) => !removeSet.has(i));
        if (nextRing.length < 3) {
          throw new LibraryError(
            "validation",
            `Edit ${editIndex}: delete_vertices would leave fewer than 3 vertices (${nextRing.length}).`,
            { editIndex },
          );
        }
        target.replace(nextRing);
        break;
      }

      case "move_vertex": {
        const target = resolveTargetRing(current, edit.contourIndex, edit.holeIndex, editIndex);
        const n = target.ring.length;
        if (!Number.isInteger(edit.index) || edit.index < 0 || edit.index >= n) {
          throw new LibraryError("validation", `Edit ${editIndex}: vertex index ${edit.index} is out of range (0..${n - 1}).`, { editIndex });
        }
        const nextPoint = assertFinitePoint(edit.point, editIndex, "point");
        const nextRing = target.ring.slice();
        nextRing[edit.index] = nextPoint;
        target.replace(nextRing);
        break;
      }

      case "insert_vertex": {
        const target = resolveTargetRing(current, edit.contourIndex, edit.holeIndex, editIndex);
        const n = target.ring.length;
        if (!Number.isInteger(edit.afterIndex) || edit.afterIndex < 0 || edit.afterIndex >= n) {
          throw new LibraryError("validation", `Edit ${editIndex}: afterIndex ${edit.afterIndex} is out of range (0..${n - 1}).`, { editIndex });
        }
        const nextPoint = assertFinitePoint(edit.point, editIndex, "point");
        const nextRing = [
          ...target.ring.slice(0, edit.afterIndex + 1),
          nextPoint,
          ...target.ring.slice(edit.afterIndex + 1),
        ];
        target.replace(nextRing);
        break;
      }

      case "add_contour": {
        if (current.length >= MAX_CONTOUR_SHAPES) {
          throw new LibraryError("resource-limit", `Edit ${editIndex}: contour count exceeds ${MAX_CONTOUR_SHAPES}.`, { editIndex });
        }
        if (edit.points.length < 3) {
          throw new LibraryError("validation", `Edit ${editIndex}: add_contour requires at least 3 points.`, { editIndex });
        }
        const pts = edit.points.map((p, idx) => assertFinitePoint(p, editIndex, `points[${idx}]`));
        if (Math.abs(ringArea(pts)) <= 1e-4) {
          throw new LibraryError("validation", `Edit ${editIndex}: add_contour ring has zero enclosed area.`, { editIndex });
        }
        const oriented = ensureOrientation(pts, 1);
        const role = edit.role ?? "pocket";
        if (role === "pocket") {
          current = [...current, { outer: oriented, holes: [] }];
        } else {
          const prepped: Outline = [
            ...current.map(shape => ({
              outer: ensureOrientation(shape.outer, 1),
              holes: shape.holes.map(h => ensureOrientation(h, -1)),
            })),
            { outer: oriented, holes: [] },
          ];
          const newIndex = prepped.length - 1;
          try {
            current = await withKernel(kernel =>
              changeContourRole(kernel, prepped, { shapeIndex: newIndex, ringIndex: OUTER_RING }, "hole"),
            );
          } catch (cause) {
            throw new LibraryError(
              "validation",
              `Edit ${editIndex}: ${cause instanceof Error ? cause.message : "Failed to add hole contour."}`,
              { editIndex },
            );
          }
        }
        break;
      }

      case "remove_contour": {
        if (!Number.isInteger(edit.contourIndex) || edit.contourIndex < 0 || edit.contourIndex >= current.length) {
          throw new LibraryError(
            "validation",
            `Edit ${editIndex}: contourIndex ${edit.contourIndex} is out of range (0..${current.length - 1}).`,
            { editIndex },
          );
        }
        if (edit.holeIndex === undefined) {
          if (current.length <= 1) {
            throw new LibraryError("validation", `Edit ${editIndex}: cannot remove the only remaining contour.`, { editIndex });
          }
          current = current.filter((_, idx) => idx !== edit.contourIndex);
        } else {
          const shape = current[edit.contourIndex];
          if (!Number.isInteger(edit.holeIndex) || edit.holeIndex < 0 || edit.holeIndex >= shape.holes.length) {
            throw new LibraryError(
              "validation",
              `Edit ${editIndex}: holeIndex ${edit.holeIndex} is out of range for contour ${edit.contourIndex}.`,
              { editIndex },
            );
          }
          shape.holes = shape.holes.filter((_, idx) => idx !== edit.holeIndex);
        }
        break;
      }

      case "set_contour_role": {
        if (!Number.isInteger(edit.contourIndex) || edit.contourIndex < 0 || edit.contourIndex >= current.length) {
          throw new LibraryError(
            "validation",
            `Edit ${editIndex}: contourIndex ${edit.contourIndex} is out of range (0..${current.length - 1}).`,
            { editIndex },
          );
        }
        const ringIndex = edit.holeIndex ?? OUTER_RING;
        if (edit.holeIndex !== undefined) {
          const holes = current[edit.contourIndex].holes;
          if (!Number.isInteger(edit.holeIndex) || edit.holeIndex < 0 || edit.holeIndex >= holes.length) {
            throw new LibraryError(
              "validation",
              `Edit ${editIndex}: holeIndex ${edit.holeIndex} is out of range for contour ${edit.contourIndex}.`,
              { editIndex },
            );
          }
        }
        const prepped: Outline = current.map(shape => ({
          outer: ensureOrientation(shape.outer, 1),
          holes: shape.holes.map(h => ensureOrientation(h, -1)),
        }));
        try {
          current = await withKernel(kernel =>
            changeContourRole(kernel, prepped, { shapeIndex: edit.contourIndex, ringIndex }, edit.role),
          );
        } catch (cause) {
          throw new LibraryError(
            "validation",
            `Edit ${editIndex}: ${cause instanceof Error ? cause.message : "Failed to change contour role."}`,
            { editIndex },
          );
        }
        break;
      }

      case "apply_symmetry": {
        if (!Number.isInteger(edit.contourIndex) || edit.contourIndex < 0 || edit.contourIndex >= current.length) {
          throw new LibraryError(
            "validation",
            `Edit ${editIndex}: contourIndex ${edit.contourIndex} is out of range (0..${current.length - 1}).`,
            { editIndex },
          );
        }
        const shape = current[edit.contourIndex];
        const axis: SymmetryAxis = edit.axis
          ? {
              start: assertFinitePoint(edit.axis.start, editIndex, "axis.start"),
              end: assertFinitePoint(edit.axis.end, editIndex, "axis.end"),
            }
          : suggestSymmetryAxis(shape.outer);
        const side: SymmetrySide = edit.side ?? "average";
        const sym = symmetrizeShape(shape, axis, side);
        if (sym.error || !sym.shape) {
          throw new LibraryError("validation", `Edit ${editIndex}: ${sym.error ?? "Symmetry failed."}`, { editIndex });
        }
        let nextShape = sym.shape;
        if (edit.alignUpright) {
          const aligned = alignShapeUpright(nextShape, axis);
          if (aligned.error || !aligned.shape) {
            throw new LibraryError("validation", `Edit ${editIndex}: ${aligned.error ?? "Alignment failed."}`, { editIndex });
          }
          nextShape = aligned.shape;
        }
        current[edit.contourIndex] = nextShape;
        break;
      }

      case "simplify": {
        if (!Number.isFinite(edit.toleranceMm) || edit.toleranceMm <= 0 || edit.toleranceMm > 5) {
          throw new LibraryError("validation", `Edit ${editIndex}: toleranceMm must be between 0 and 5 mm.`, { editIndex });
        }
        const tolPx = edit.toleranceMm / options.mmPerPx;
        if (edit.contourIndex !== undefined) {
          if (!Number.isInteger(edit.contourIndex) || edit.contourIndex < 0 || edit.contourIndex >= current.length) {
            throw new LibraryError(
              "validation",
              `Edit ${editIndex}: contourIndex ${edit.contourIndex} is out of range (0..${current.length - 1}).`,
              { editIndex },
            );
          }
          const shape = current[edit.contourIndex];
          current[edit.contourIndex] = {
            outer: simplifyRing(shape.outer, tolPx),
            holes: shape.holes.map(h => simplifyRing(h, tolPx)),
          };
        } else {
          current = current.map(shape => ({
            outer: simplifyRing(shape.outer, tolPx),
            holes: shape.holes.map(h => simplifyRing(h, tolPx)),
          }));
        }
        break;
      }
    }

    if (countOutlineVertices(current) > MAX_CONTOUR_VERTICES) {
      throw new LibraryError(
        "resource-limit",
        `Edit ${editIndex}: outline exceeded the ${MAX_CONTOUR_VERTICES} vertex limit.`,
        { editIndex },
      );
    }
  }

  const normalized = normalizeOutline(current);
  if (!normalized.length) {
    throw new LibraryError("validation", "Contour edits collapsed the outline to zero enclosed area.");
  }
  const crossesItself = ringsCrossOrTouch(outlineRings(normalized));
  const mm2PerPx2 = options.mmPerPx * options.mmPerPx;
  const hasZeroArea = normalized.some(shape => {
    const outerAreaMm2 = ringArea(shape.outer) * mm2PerPx2;
    if (!(outerAreaMm2 > MIN_CONTOUR_AREA_MM2)) return true;
    let holesAreaMm2 = 0;
    for (const hole of shape.holes) {
      const holeAreaMm2 = ringArea(hole) * mm2PerPx2;
      if (!(holeAreaMm2 > MIN_CONTOUR_AREA_MM2)) return true;
      holesAreaMm2 += holeAreaMm2;
    }
    return !(outerAreaMm2 - holesAreaMm2 > MIN_CONTOUR_AREA_MM2);
  });
  if (hasZeroArea && !crossesItself) {
    throw new LibraryError("validation", "Contour edits produced a zero-area pocket or hole. Keep each contour enclosing positive area.");
  }
  const warnings: string[] = [];
  if (crossesItself) {
    warnings.push(
      "Edited contour crosses or touches itself or another contour. Fix the crossing before saving the SVG for bin design.",
    );
  }
  return { outline: normalized, crossesItself, warnings };
}
