import { OUTER_RING, type Outline, type Point, type Ring } from "../../shared/geometry/types";
import { distanceToSegment, ensureOrientation, ringArea } from "../../shared/geometry/rings";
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

export type SuspectSegmentKind = "fold-back" | "sharp-reversal" | "nub";

export interface SuspectSegmentHint {
  kind: SuspectSegmentKind;
  contourIndex: number;
  holeIndex?: number;
  fromIndex: number;
  toIndex: number;
  boundsPx: { x: number; y: number; width: number; height: number };
  detail: string;
}

export const MAX_SUSPECT_SEGMENTS = 16;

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

function pointDist(a: Point, b: Point): number {
  return Math.hypot(b.x - a.x, b.y - a.y);
}

function segmentToSegmentDist(a1: Point, a2: Point, b1: Point, b2: Point): number {
  return Math.min(
    distanceToSegment(a1, b1, b2),
    distanceToSegment(a2, b1, b2),
    distanceToSegment(b1, a1, a2),
    distanceToSegment(b2, a1, a2),
  );
}

function cyclicIndices(n: number, fromIndex: number, toIndex: number): number[] {
  const result: number[] = [];
  let idx = fromIndex;
  while (true) {
    result.push(idx);
    if (idx === toIndex || result.length >= n) break;
    idx = (idx + 1) % n;
  }
  return result;
}

function spanBoundsPx(ring: Ring, fromIndex: number, toIndex: number, padPx = 16): { x: number; y: number; width: number; height: number } {
  const n = ring.length;
  const before = (fromIndex - 1 + n) % n;
  const after = (toIndex + 1) % n;
  const indices = [before, ...cyclicIndices(n, fromIndex, toIndex), after];
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (const idx of indices) {
    const p = ring[idx];
    if (p.x < minX) minX = p.x;
    if (p.y < minY) minY = p.y;
    if (p.x > maxX) maxX = p.x;
    if (p.y > maxY) maxY = p.y;
  }
  const x = Math.max(0, Math.floor(minX - padPx));
  const y = Math.max(0, Math.floor(minY - padPx));
  const width = Math.max(16, Math.ceil(maxX + padPx) - x);
  const height = Math.max(16, Math.ceil(maxY + padPx) - y);
  return { x, y, width, height };
}

/**
 * Scan an outline in working pixels for common tracing defects — zero-width
 * shadow fold-backs, sharp spikes/reversals, and small isolated nubs — and
 * return vertex index spans plus padded working-pixel crop bounds.
 */
export function detectSuspectSegments(outline: Outline, mmPerPx: number): SuspectSegmentHint[] {
  if (!Number.isFinite(mmPerPx) || mmPerPx <= 0) return [];
  const hints: Array<SuspectSegmentHint & { priority: number; magnitude: number }> = [];

  const analyzeRing = (ring: Ring, contourIndex: number, holeIndex?: number) => {
    const n = ring.length;
    if (n < 4) return;
    const covered = new Set<number>();

    const edgeLenMm = (i: number) => pointDist(ring[i], ring[(i + 1) % n]) * mmPerPx;
    const edgeUnit = (i: number): Point | null => {
      const a = ring[i];
      const b = ring[(i + 1) % n];
      const len = Math.hypot(b.x - a.x, b.y - a.y);
      return len > 1e-6 ? { x: (b.x - a.x) / len, y: (b.y - a.y) / len } : null;
    };

    // 1. Fold-backs: opposing non-adjacent edges running within a razor-thin corridor
    // (<= max(1.5 mm, 4 px)) over a bounded span (excludes real wide open gaps).
    const maxCorridorMm = Math.max(1.5, 4 * mmPerPx);
    const maxFoldSpan = Math.min(80, Math.floor(n / 2));
    const foldIntervals: Array<{ from: number; to: number; count: number; minDistMm: number }> = [];

    if (n <= 1200) {
      for (let i = 0; i < n; i++) {
        const lenI = edgeLenMm(i);
        if (lenI < 0.8) continue;
        const uI = edgeUnit(i);
        if (!uI) continue;
        for (let step = 2; step <= maxFoldSpan; step++) {
          const j = (i + step) % n;
          if (j === (i - 1 + n) % n) continue;
          const lenJ = edgeLenMm(j);
          if (lenJ < 0.8) continue;
          const uJ = edgeUnit(j);
          if (!uJ) continue;
          const dot = uI.x * uJ.x + uI.y * uJ.y;
          if (dot > -0.75) continue;
          const distMm = segmentToSegmentDist(ring[i], ring[(i + 1) % n], ring[j], ring[(j + 1) % n]) * mmPerPx;
          if (distMm > maxCorridorMm) continue;
          // Check that the enclosed span forms a thin fold-back rather than two sides of a wide tool.
          const spanIdx = cyclicIndices(n, (i + 1) % n, j);
          let spanPerimMm = 0;
          for (let k = 0; k + 1 < spanIdx.length; k++) {
            spanPerimMm += pointDist(ring[spanIdx[k]], ring[spanIdx[k + 1]]) * mmPerPx;
          }
          if (spanPerimMm < 2.0) continue;
          const subPoly = [ring[i], ...spanIdx.map(idx => ring[idx]), ring[(j + 1) % n]];
          const subAreaMm2 = Math.abs(ringArea(subPoly)) * mmPerPx * mmPerPx;
          const avgWidthMm = (2 * subAreaMm2) / Math.max(spanPerimMm, 1e-6);
          if (avgWidthMm > 2.2) continue;
          foldIntervals.push({ from: (i + 1) % n, to: j, count: spanIdx.length, minDistMm: distMm });
        }
      }
    }

    // Greedily retain largest non-overlapping fold-back spans.
    foldIntervals.sort((a, b) => b.count - a.count || a.minDistMm - b.minDistMm);
    for (const f of foldIntervals) {
      const idxs = cyclicIndices(n, f.from, f.to);
      if (idxs.some(idx => covered.has(idx))) continue;
      for (const idx of idxs) covered.add(idx);
      hints.push({
        kind: "fold-back",
        contourIndex,
        ...(holeIndex !== undefined ? { holeIndex } : {}),
        fromIndex: f.from,
        toIndex: f.to,
        boundsPx: spanBoundsPx(ring, f.from, f.to),
        detail: `Narrow fold-back span (${idxs.length} vertices, ~${round1(f.minDistMm)} mm separation).`,
        priority: 0,
        magnitude: idxs.length,
      });
    }

    // 2. Sharp reversals / spikes: turn angle >= 150 deg (dot <= -0.866) at a vertex with >= 1 mm edges.
    for (let i = 0; i < n; i++) {
      if (covered.has(i)) continue;
      const prev = (i - 1 + n) % n;
      const next = (i + 1) % n;
      const lenIn = edgeLenMm(prev);
      const lenOut = edgeLenMm(i);
      if (lenIn < 1.0 || lenOut < 1.0) continue;
      const uIn = edgeUnit(prev);
      const uOut = edgeUnit(i);
      if (!uIn || !uOut) continue;
      const dot = uIn.x * uOut.x + uIn.y * uOut.y;
      if (dot > -0.866) continue;
      const turnDeg = Math.round(Math.acos(Math.max(-1, Math.min(1, dot))) * (180 / Math.PI));
      covered.add(i);
      hints.push({
        kind: "sharp-reversal",
        contourIndex,
        ...(holeIndex !== undefined ? { holeIndex } : {}),
        fromIndex: prev,
        toIndex: next,
        boundsPx: spanBoundsPx(ring, prev, next),
        detail: `Sharp ${turnDeg}° reversal at vertex ${i} (edges ${round1(lenIn)} mm / ${round1(lenOut)} mm).`,
        priority: 1,
        magnitude: turnDeg,
      });
    }

    // 3. Isolated nubs / spurs: 1..6 consecutive vertices protruding 1.2..10 mm from a <= 8 mm chord.
    const nubCandidates: Array<{ from: number; to: number; peakMm: number; chordMm: number; count: number }> = [];
    for (let start = 0; start < n; start++) {
      for (let count = 1; count <= Math.min(6, n - 3); count++) {
        const end = (start + count - 1) % n;
        const idxs = cyclicIndices(n, start, end);
        if (idxs.some(idx => covered.has(idx))) continue;
        const before = (start - 1 + n) % n;
        const after = (end + 1) % n;
        const a = ring[before];
        const b = ring[after];
        const chordMm = pointDist(a, b) * mmPerPx;
        if (chordMm < 0.4 || chordMm > 8.0) continue;
        let pathMm = pointDist(a, ring[start]) * mmPerPx + pointDist(ring[end], b) * mmPerPx;
        for (let k = 0; k + 1 < idxs.length; k++) {
          pathMm += pointDist(ring[idxs[k]], ring[idxs[k + 1]]) * mmPerPx;
        }
        if (pathMm / chordMm < 1.75) continue;
        let peakMm = 0;
        for (const idx of idxs) {
          const d = distanceToSegment(ring[idx], a, b) * mmPerPx;
          if (d > peakMm) peakMm = d;
        }
        if (peakMm < 1.2 || peakMm > 10.0) continue;
        // Require a sharp entry or exit angle relative to the base chord (>= 65 deg, |dot| <= 0.422).
        const chordUnit = { x: (b.x - a.x) / Math.hypot(b.x - a.x, b.y - a.y), y: (b.y - a.y) / Math.hypot(b.x - a.x, b.y - a.y) };
        const entryUnit = edgeUnit(before);
        const exitUnit = edgeUnit(end);
        const entryDot = entryUnit ? entryUnit.x * chordUnit.x + entryUnit.y * chordUnit.y : 1;
        const exitDot = exitUnit ? exitUnit.x * chordUnit.x + exitUnit.y * chordUnit.y : 1;
        if (entryDot > 0.422 && exitDot > 0.422) continue;
        nubCandidates.push({ from: start, to: end, peakMm, chordMm, count });
      }
    }

    nubCandidates.sort((a, b) => b.peakMm - a.peakMm || a.count - b.count);
    for (const nub of nubCandidates) {
      const idxs = cyclicIndices(n, nub.from, nub.to);
      if (idxs.some(idx => covered.has(idx))) continue;
      for (const idx of idxs) covered.add(idx);
      hints.push({
        kind: "nub",
        contourIndex,
        ...(holeIndex !== undefined ? { holeIndex } : {}),
        fromIndex: nub.from,
        toIndex: nub.to,
        boundsPx: spanBoundsPx(ring, nub.from, nub.to),
        detail: `Protruding nub (~${round1(nub.peakMm)} mm across ${round1(nub.chordMm)} mm base).`,
        priority: 2,
        magnitude: nub.peakMm,
      });
    }
  };

  for (let c = 0; c < outline.length; c++) {
    analyzeRing(outline[c].outer, c);
    for (let h = 0; h < outline[c].holes.length; h++) {
      analyzeRing(outline[c].holes[h], c, h);
    }
  }

  hints.sort((a, b) => a.priority - b.priority || b.magnitude - a.magnitude || a.contourIndex - b.contourIndex || a.fromIndex - b.fromIndex);
  return hints.slice(0, MAX_SUSPECT_SEGMENTS).map(({ priority: _p, magnitude: _m, ...hint }) => hint);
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
