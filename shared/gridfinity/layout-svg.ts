import { convexHull } from "../geometry/obb";
import { dedupeRing, ringBounds, signedArea } from "../geometry/rings";
import type { Outline, Point, Ring } from "../geometry/types";
import { binLengthMm, binWidthMm } from "./bin-size";
import { dividerStripRings } from "./compartments";
import {
  effectiveFingerHoleDepthMm,
  fingerHoleFootprintRing,
  placementFootprint,
  pocketDepths,
  pocketName,
  pocketOccupiedOutline,
  resolvePocketDepth,
  type CutoutPlacement,
} from "./cutout";
import { footprintInsetRingMm, footprintOuterRingMm } from "./footprint";
import { hardwareSymbol } from "./hardware-symbols";
import { sectionObjectCell } from "./object-pose";
import { pegBottomExtensionMm } from "./peg-bottom";
import { pocketInsertionAxis } from "./pocket-insertion";
import { hasPocketTilt } from "./pocket-orientation";
import type { ProjectDoc } from "./project";
import { projectLayoutIssues } from "./project-validation";
import { hasRigidPocket, rigidPocketCells } from "./rigid-pocket";
import {
  binHeightMm,
  binTotalHeightMm,
  binWallThicknessMm,
  STACKING_LIP_DEPTH,
} from "./standard";
import type { ValidationIssue } from "./validate";
import { wallSlantExtraSizeMm, wallSlantHeightMm, wallSlantOutlineMm } from "./wall-slant";

const MAX_RING_POINTS = 256;
const MAX_TOTAL_POINTS = 16_000;
const MAX_PERIMETER_WORK = 16_000_000;
const EXTRA_BOUNDS_CAP_MM = 250;
const MARGIN_MM = 8;
const FOOTER_MM = 9;
const HEADER_PAD_X_MM = 3;
const HEADER_CHAR_WIDTH_RATIO = 0.62;
const IDENTITY_PLACEMENT = { position: { x: 0, y: 0 }, rotationDeg: 0, mirrored: false } as const;

// XML 1.0 forbids control characters outside #x9, #xA, #xD and noncharacters #xFFFE/#xFFFF.
// eslint-disable-next-line no-control-regex
const XML_FORBIDDEN_CHARS = /[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F-\u0084\u0086-\u009F\uFFFE\uFFFF]/g;

function sanitizeXmlText(value: string): string {
  // Strip forbidden XML 1.0 characters and unpaired UTF-16 surrogates.
  const clean = value.replace(XML_FORBIDDEN_CHARS, "");
  let result = "";
  for (let i = 0; i < clean.length; i++) {
    const code = clean.charCodeAt(i);
    if (code >= 0xd800 && code <= 0xdbff) {
      const next = clean.charCodeAt(i + 1);
      if (next >= 0xdc00 && next <= 0xdfff) {
        result += clean[i] + clean[i + 1];
        i++;
      }
      continue;
    }
    if (code >= 0xdc00 && code <= 0xdfff) continue;
    result += clean[i];
  }
  return result;
}

function escapeXml(value: string): string {
  return sanitizeXmlText(value)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&apos;");
}

function fmt(value: number): string {
  const rounded = Math.round(value * 100) / 100;
  return Object.is(rounded, -0) ? "0" : String(rounded);
}

function downsampleRing(ring: Ring, maxPoints: number): Ring {
  if (ring.length <= maxPoints || maxPoints < 3) return ring;
  const out: Ring = [];
  const step = ring.length / maxPoints;
  for (let i = 0; i < maxPoints; i++) {
    out.push(ring[Math.floor(i * step)]);
  }
  return out;
}

function ringToSubpath(ring: Ring, budget: { remaining: number }): { path: string; omitted: boolean } {
  if (ring.length < 3) return { path: "", omitted: false };
  if (budget.remaining < 3) return { path: "", omitted: true };
  const sampled = downsampleRing(ring, Math.min(MAX_RING_POINTS, budget.remaining));
  budget.remaining -= sampled.length;
  let d = `M${fmt(sampled[0].x)} ${fmt(-sampled[0].y)}`;
  for (let i = 1; i < sampled.length; i++) {
    d += `L${fmt(sampled[i].x)} ${fmt(-sampled[i].y)}`;
  }
  return { path: `${d}Z`, omitted: false };
}

function outlineToPath(
  outline: Outline,
  budget: { remaining: number },
  dedupe = false,
): { path: string; omittedRings: number; totalRings: number } {
  const parts: string[] = [];
  const seen = dedupe ? new Set<string>() : null;
  let omittedRings = 0;
  let totalRings = 0;
  for (const shape of outline) {
    if (shape.outer.length >= 3) {
      totalRings++;
      const outer = ringToSubpath(shape.outer, budget);
      if (outer.omitted) omittedRings++;
      else if (outer.path && (!seen || !seen.has(outer.path))) {
        seen?.add(outer.path);
        parts.push(outer.path);
      }
    }
    for (const hole of shape.holes) {
      if (hole.length < 3) continue;
      totalRings++;
      const inner = ringToSubpath(hole, budget);
      if (inner.omitted) omittedRings++;
      else if (inner.path && (!seen || !seen.has(inner.path))) {
        seen?.add(inner.path);
        parts.push(inner.path);
      }
    }
  }
  return { path: parts.join(" "), omittedRings, totalRings };
}

/** Downsample an open polyline to at most `maxPoints` (>= 2), always preserving both endpoints. */
export function downsampleOpenPolyline(points: readonly Point[], maxPoints: number): Point[] {
  if (points.length <= maxPoints) return points.slice();
  if (maxPoints <= 2) return [points[0], points[points.length - 1]];
  const out: Point[] = [points[0]];
  const lastIndex = points.length - 1;
  for (let i = 1; i < maxPoints - 1; i++) {
    out.push(points[Math.round((i * lastIndex) / (maxPoints - 1))]);
  }
  out.push(points[lastIndex]);
  return out;
}

function polylineToSubpath(points: Point[], closed: boolean, budget: { remaining: number }): { path: string; omitted: boolean } {
  const minPts = closed ? 3 : 2;
  if (points.length < minPts) return { path: "", omitted: false };
  if (budget.remaining < minPts) return { path: "", omitted: true };
  const limit = Math.min(MAX_RING_POINTS, budget.remaining);
  const sampled = closed
    ? downsampleRing(points, limit)
    : downsampleOpenPolyline(points, limit);
  budget.remaining -= sampled.length;
  let d = `M${fmt(sampled[0].x)} ${fmt(-sampled[0].y)}`;
  for (let i = 1; i < sampled.length; i++) {
    d += `L${fmt(sampled[i].x)} ${fmt(-sampled[i].y)}`;
  }
  return { path: closed ? `${d}Z` : d, omitted: false };
}

function polylinesToPath(
  polylines: ReadonlyArray<{ points: Point[]; closed: boolean }>,
  budget: { remaining: number },
): { path: string; omittedRings: number; totalRings: number } {
  const parts: string[] = [];
  let omittedRings = 0;
  let totalRings = 0;
  for (const poly of polylines) {
    if (poly.points.length < (poly.closed ? 3 : 2)) continue;
    totalRings++;
    const sub = polylineToSubpath(poly.points, poly.closed, budget);
    if (sub.omitted) omittedRings++;
    else if (sub.path) parts.push(sub.path);
  }
  return { path: parts.join(" "), omittedRings, totalRings };
}

function simplifyCollinearClosedRing(ring: Ring): Ring {
  if (ring.length <= 3) return ring;
  const out: Point[] = [];
  const n = ring.length;
  for (let i = 0; i < n; i++) {
    const prev = ring[(i - 1 + n) % n];
    const curr = ring[i];
    const next = ring[(i + 1) % n];
    const dx1 = curr.x - prev.x;
    const dy1 = curr.y - prev.y;
    const dx2 = next.x - curr.x;
    const dy2 = next.y - curr.y;
    const len1 = Math.hypot(dx1, dy1);
    const len2 = Math.hypot(dx2, dy2);
    if (len1 < 1e-5 || len2 < 1e-5) continue;
    const cross = dx1 * dy2 - dy1 * dx2;
    const dot = dx1 * dx2 + dy1 * dy2;
    if (Math.abs(cross) < 1e-4 * len1 * len2 && dot > 0) continue;
    out.push(curr);
  }
  return out.length >= 3 ? out : ring;
}

type UnionPerimeterResult =
  | { kind: "closed"; outline: Outline }
  | { kind: "fallback"; polylines: Array<{ points: Point[]; closed: boolean }> };

interface PerimeterBudget {
  remaining: number;
  limited: boolean;
}

function reservePerimeterWork(budget: PerimeterBudget, cost: number): boolean {
  if (cost <= budget.remaining) {
    budget.remaining -= cost;
    return true;
  }
  budget.limited = true;
  return false;
}

/**
 * Extract only the outer (and hole) perimeter of a union of convex 2D cells so
 * multi-cell rigid pockets can be drawn without internal shared chords.
 * If the export cannot afford the union, the caller draws the original cells.
 */
function extractConvexUnionPerimeter(outline: Outline, budget: PerimeterBudget): UnionPerimeterResult | null {
  if (outline.length <= 1) return null;
  if (!reservePerimeterWork(budget, outline.length)) return null;
  const edgeCount = outline.reduce((sum, cell) => sum + cell.outer.length, 0);
  // Account for preparing each edge and testing it against every cell's bounds.
  // Charge clipping and sorting separately, only for cells that overlap.
  if (!reservePerimeterWork(budget, edgeCount * (1 + outline.length))) return null;
  // Each segment can require forward and reverse searches and a front insertion.
  const maxSegments = Math.floor(Math.sqrt(budget.remaining / 3));
  const cells: Array<{
    ring: Ring;
    box: Box2D;
    edges: Array<{ qx: number; qy: number; ex: number; ey: number }>;
  }> = [];
  for (const shape of outline) {
    const clean = dedupeRing(shape.outer, 1e-5);
    if (clean.length < 3) continue;
    const area = signedArea(clean);
    if (Math.abs(area) <= 1e-8) continue;
    const ccw = area > 0 ? clean : clean.slice().reverse();
    const box = ringBounds(ccw);
    if (!box) continue;
    const edges: Array<{ qx: number; qy: number; ex: number; ey: number }> = [];
    for (let k = 0; k < ccw.length; k++) {
      const a = ccw[k];
      const b = ccw[(k + 1) % ccw.length];
      const len = Math.hypot(b.x - a.x, b.y - a.y);
      if (len < 1e-6) continue;
      edges.push({ qx: a.x, qy: a.y, ex: (b.x - a.x) / len, ey: (b.y - a.y) / len });
    }
    if (edges.length >= 3) cells.push({ ring: ccw, box, edges });
  }
  if (cells.length <= 1) return null;

  const segs: Array<{ a: Point; b: Point }> = [];
  for (let i = 0; i < cells.length; i++) {
    const ring = cells[i].ring;
    for (let k = 0; k < ring.length; k++) {
      if (segs.length > maxSegments) {
        budget.limited = true;
        return null;
      }
      const a = ring[k];
      const b = ring[(k + 1) % ring.length];
      const dx = b.x - a.x;
      const dy = b.y - a.y;
      const len = Math.hypot(dx, dy);
      if (len < 1e-5) continue;
      const dHatX = dx / len;
      const dHatY = dy / len;
      const edgeBox: Box2D = {
        minX: Math.min(a.x, b.x),
        maxX: Math.max(a.x, b.x),
        minY: Math.min(a.y, b.y),
        maxY: Math.max(a.y, b.y),
      };

      const covered: Array<[number, number]> = [];
      for (let j = 0; j < cells.length; j++) {
        if (j === i || !boxesOverlap(edgeBox, cells[j].box, 1e-3)) continue;
        if (!reservePerimeterWork(budget, cells[j].edges.length)) return null;
        let tIn = 0;
        let tOut = 1;
        let covers = true;
        for (const edge of cells[j].edges) {
          const crossDir = edge.ex * dHatY - edge.ey * dHatX;
          const dist = edge.ex * (a.y - edge.qy) - edge.ey * (a.x - edge.qx);
          if (Math.abs(crossDir) < 1e-7) {
            if (dist < -1e-4) {
              covers = false;
              break;
            }
            if (dist <= 1e-4) {
              const dot = edge.ex * dHatX + edge.ey * dHatY;
              // Opposite direction = shared interior chord (covered). Same direction = coincident outer edge (keep once via j < i).
              if (dot > 0 && j > i) {
                covers = false;
                break;
              }
            }
          } else {
            const denom = crossDir * len;
            const t = -dist / denom;
            if (denom > 0) tIn = Math.max(tIn, t);
            else tOut = Math.min(tOut, t);
            if (tOut <= tIn + 1e-6) {
              covers = false;
              break;
            }
          }
        }
        if (covers && tOut > tIn + 1e-6) {
          covered.push([Math.max(0, tIn), Math.min(1, tOut)]);
        }
      }

      if (covered.length === 0) {
        segs.push({ a, b });
        continue;
      }
      if (!reservePerimeterWork(budget, covered.length * (1 + Math.ceil(Math.log2(covered.length))))) return null;
      covered.sort((u, v) => u[0] - v[0]);
      let cursor = 0;
      for (const [start, end] of covered) {
        if (start > cursor && (start - cursor) * len > 1e-3) {
          segs.push({
            a: { x: a.x + dx * cursor, y: a.y + dy * cursor },
            b: { x: a.x + dx * start, y: a.y + dy * start },
          });
        }
        if (end > cursor) cursor = end;
      }
      if (cursor < 1 && (1 - cursor) * len > 1e-3) {
        segs.push({
          a: { x: a.x + dx * cursor, y: a.y + dy * cursor },
          b,
        });
      }
    }
  }
  if (segs.length === 0) return null;
  if (!reservePerimeterWork(budget, 3 * segs.length ** 2)) return null;

  // Chain directed perimeter segments into closed loops (and open polylines only if any numerical gap remains).
  const CHAIN_TOL_SQ = 1e-2 * 1e-2;
  const distSq = (u: Point, v: Point) => (u.x - v.x) ** 2 + (u.y - v.y) ** 2;
  const used = new Uint8Array(segs.length);
  const closedRings: Ring[] = [];
  const openChains: Point[][] = [];

  for (let startIdx = 0; startIdx < segs.length; startIdx++) {
    if (used[startIdx]) continue;
    used[startIdx] = 1;
    const chain: Point[] = [segs[startIdx].a, segs[startIdx].b];
    let closed = false;

    while (true) {
      const tail = chain[chain.length - 1];
      if (chain.length >= 3 && distSq(tail, chain[0]) <= CHAIN_TOL_SQ) {
        chain.pop();
        closed = true;
        break;
      }
      let bestIdx = -1;
      let bestDist = CHAIN_TOL_SQ;
      for (let i = 0; i < segs.length; i++) {
        if (used[i]) continue;
        const d = distSq(tail, segs[i].a);
        if (d <= bestDist) {
          bestDist = d;
          bestIdx = i;
        }
      }
      if (bestIdx === -1) break;
      used[bestIdx] = 1;
      chain.push(segs[bestIdx].b);
    }

    if (!closed) {
      while (true) {
        const head = chain[0];
        let bestIdx = -1;
        let bestDist = CHAIN_TOL_SQ;
        for (let i = 0; i < segs.length; i++) {
          if (used[i]) continue;
          const d = distSq(segs[i].b, head);
          if (d <= bestDist) {
            bestDist = d;
            bestIdx = i;
          }
        }
        if (bestIdx === -1) break;
        used[bestIdx] = 1;
        chain.unshift(segs[bestIdx].a);
        if (chain.length >= 3 && distSq(chain[chain.length - 1], chain[0]) <= CHAIN_TOL_SQ) {
          chain.pop();
          closed = true;
          break;
        }
      }
    }

    if (closed && chain.length >= 3) {
      closedRings.push(simplifyCollinearClosedRing(chain));
    } else if (chain.length >= 2) {
      openChains.push(chain);
    }
  }

  const totalArea = closedRings.reduce((sum, ring) => sum + signedArea(ring), 0);
  if (openChains.length === 0 && closedRings.length > 0 && totalArea > 1e-4) {
    return { kind: "closed", outline: closedRings.map(outer => ({ outer, holes: [] })) };
  }
  return {
    kind: "fallback",
    polylines: [
      ...closedRings.map(points => ({ points, closed: true })),
      ...openChains.map(points => ({ points, closed: false })),
    ],
  };
}

/**
 * Compute a rigid pocket's opening at the fill surface (`surfaceZ`), matching
 * its insertion mode (`vertical`, `axis`, or finite slice) with one hull per
 * convex cell (never emitting duplicate overlapping rings).
 */
function rigidPocketSurfaceOpening(outline: Outline, cutout: CutoutPlacement, surfaceZ: number): Outline {
  const axis = pocketInsertionAxis(cutout);
  return rigidPocketCells(outline, cutout, surfaceZ).flatMap(cell => {
    const points = cutout.insertionMode === "vertical"
      ? cell.vertices.filter(v => v.z <= surfaceZ).map(({ x, y }) => ({ x, y }))
        .concat(sectionObjectCell(cell, surfaceZ).map(({ x, y }) => ({ x, y })))
      : cutout.insertionMode === "axis" && axis.z >= 0.01
        ? cell.vertices.filter(v => v.z <= surfaceZ).map(v => ({
            x: v.x + axis.x * (surfaceZ - v.z) / axis.z,
            y: v.y + axis.y * (surfaceZ - v.z) / axis.z,
          })).concat(sectionObjectCell(cell, surfaceZ).map(({ x, y }) => ({ x, y })))
        : sectionObjectCell(cell, surfaceZ).map(({ x, y }) => ({ x, y }));
    const outer = convexHull(points);
    return outer.length >= 3 && signedArea(outer) > 1e-8 ? [{ outer, holes: [] }] : [];
  });
}

interface Box2D {
  minX: number;
  minY: number;
  maxX: number;
  maxY: number;
}

function outlineBounds(outline: Outline): Box2D | null {
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (const shape of outline) {
    for (const point of shape.outer) {
      if (point.x < minX) minX = point.x;
      if (point.x > maxX) maxX = point.x;
      if (point.y < minY) minY = point.y;
      if (point.y > maxY) maxY = point.y;
    }
  }
  return Number.isFinite(minX) ? { minX, minY, maxX, maxY } : null;
}

function expandBoundsUnclamped(target: Box2D, box: Box2D | null): void {
  if (!box) return;
  target.minX = Math.min(target.minX, box.minX);
  target.maxX = Math.max(target.maxX, box.maxX);
  target.minY = Math.min(target.minY, box.minY);
  target.maxY = Math.max(target.maxY, box.maxY);
}

function expandBoundsClamped(target: Box2D, limit: Box2D, box: Box2D | null): void {
  if (!box) return;
  target.minX = Math.min(target.minX, Math.max(limit.minX, box.minX));
  target.maxX = Math.max(target.maxX, Math.min(limit.maxX, box.maxX));
  target.minY = Math.min(target.minY, Math.max(limit.minY, box.minY));
  target.maxY = Math.max(target.maxY, Math.min(limit.maxY, box.maxY));
}

function boxesOverlap(a: Box2D, b: Box2D, pad = 0): boolean {
  return a.minX - pad < b.maxX && a.maxX + pad > b.minX && a.minY - pad < b.maxY && a.maxY + pad > b.minY;
}

function truncateLabel(text: string, maxChars: number): string {
  return text.length <= maxChars ? text : `${text.slice(0, maxChars - 1)}…`;
}

function chooseScaleBarMm(binWidthMm: number): number {
  if (binWidthMm >= 160) return 50;
  if (binWidthMm >= 70) return 20;
  return 10;
}

/** Fit a header block within `maxWidthMm` by scaling down to `minFontSize` and wrapping on spaces if still wider. */
function layoutHeaderLines(
  text: string,
  maxFontSize: number,
  minFontSize: number,
  maxWidthMm: number,
): { fontSize: number; lines: string[] } {
  const usableWidth = Math.max(20, maxWidthMm);
  const singleLineSize = usableWidth / Math.max(1, text.length * HEADER_CHAR_WIDTH_RATIO);
  if (singleLineSize >= minFontSize) {
    return { fontSize: Math.min(maxFontSize, singleLineSize), lines: [text] };
  }
  const fontSize = minFontSize;
  const maxChars = Math.max(12, Math.floor(usableWidth / (fontSize * HEADER_CHAR_WIDTH_RATIO)));
  const words = text.split(/\s+/).filter(Boolean);
  const wrapped: string[] = [];
  let current = "";
  for (const word of words) {
    if (!current) {
      current = word;
    } else if (current.length + 1 + word.length <= maxChars) {
      current += ` ${word}`;
    } else {
      wrapped.push(current);
      current = word;
    }
  }
  if (current) wrapped.push(current);
  // If any unbroken token still exceeds maxWidthMm, shrink fontSize to fit the widest wrapped line.
  const longest = Math.max(1, ...wrapped.map(line => line.length));
  const finalSize = Math.min(fontSize, usableWidth / (longest * HEADER_CHAR_WIDTH_RATIO));
  return { fontSize: finalSize, lines: wrapped };
}

export interface LayoutSvgOptions {
  /** Precomputed validation issues to avoid redundant layout checks. */
  issues?: readonly ValidationIssue[];
  /** Maximum total polygon vertices emitted across the SVG (defaults to 16,000). */
  maxTotalPoints?: number;
  /** Lower the shared work limit for rigid-pocket perimeter detail. */
  maxPerimeterWork?: number;
}

/**
 * Render a pure 2D top-down SVG layout preview of a Pocketry bin (no WASM).
 * Bin-local coordinates (+X East, +Y North) map to SVG (+X right, -Y up).
 */
export function renderProjectLayoutSvg(
  project: Pick<ProjectDoc, "name" | "spec" | "shapes" | "cutouts" | "fingerHoles" | "materials">,
  options: LayoutSvgOptions = {},
): string {
  const { spec, shapes, cutouts, fingerHoles } = project;
  const issues = options.issues ?? projectLayoutIssues(project);
  const errorCutoutIds = new Set<string>();
  const errorFingerIds = new Set<string>();
  const errorLabelIds = new Set<string>();
  let errorCount = 0;
  let warningCount = 0;
  for (const issue of issues) {
    if (issue.severity === "error") {
      errorCount++;
      issue.cutoutIds?.forEach(id => errorCutoutIds.add(id));
      issue.fingerHoleIds?.forEach(id => errorFingerIds.add(id));
      issue.surfaceTextIds?.forEach(id => errorLabelIds.add(id));
    } else {
      warningCount++;
    }
  }

  const shapesById = new Map(shapes.map(shape => [shape.id, shape]));
  const outerRing = footprintOuterRingMm(spec);
  const wallMm = binWallThicknessMm(spec);
  const interiorRing = footprintInsetRingMm(spec, wallMm);
  const topOuterRing = spec.wallSlant && spec.wallSlant.angleDeg !== 0
    ? wallSlantOutlineMm(spec, outerRing, wallSlantHeightMm(spec))
    : null;
  const lipRing = spec.lip === "standard" ? footprintInsetRingMm(spec, STACKING_LIP_DEPTH) : null;
  const dividers = dividerStripRings(spec);

  // Match binDimensionsMm(spec) exactly so header dimensions agree with read_project.
  const slantExtra = wallSlantExtraSizeMm(spec);
  const heightToRimMm = wallSlantHeightMm(spec);
  const totalHeightMm = binTotalHeightMm(spec.heightUnits, spec.lip === "standard") -
    (binHeightMm(spec.heightUnits) - heightToRimMm) + pegBottomExtensionMm(spec);
  const dims = {
    widthMm: binWidthMm(spec) + Math.abs(slantExtra.x),
    lengthMm: binLengthMm(spec) + Math.abs(slantExtra.y),
    heightToRimMm,
    totalHeightMm,
  };
  const fallbackBox: Box2D = {
    minX: -dims.widthMm / 2,
    maxX: dims.widthMm / 2,
    minY: -dims.lengthMm / 2,
    maxY: dims.lengthMm / 2,
  };
  const binEnvelopeBox: Box2D = { ...((outerRing.length >= 3 ? ringBounds(outerRing) : null) ?? fallbackBox) };
  // Include the bin's full slanted rim before applying the 250 mm cap for misplaced objects.
  if (topOuterRing && topOuterRing.length >= 3) {
    expandBoundsUnclamped(binEnvelopeBox, ringBounds(topOuterRing));
  }
  const bounds: Box2D = { ...binEnvelopeBox };
  const boundsLimit: Box2D = {
    minX: binEnvelopeBox.minX - EXTRA_BOUNDS_CAP_MM,
    maxX: binEnvelopeBox.maxX + EXTRA_BOUNDS_CAP_MM,
    minY: binEnvelopeBox.minY - EXTRA_BOUNDS_CAP_MM,
    maxY: binEnvelopeBox.maxY + EXTRA_BOUNDS_CAP_MM,
  };

  const surfaceZ = resolvePocketDepth(spec, { mode: "through" }).infillTopZ;

  // Match the 2D editor: draw normal pockets before hole masks so masks stay visible over enclosing pockets.
  const renderedCutouts = cutouts.flatMap(cutout => {
    const shape = shapesById.get(cutout.shapeId);
    if (!shape) return [];
    const rigid = hasRigidPocket(cutout);
    const openingOutline = rigid
      ? rigidPocketSurfaceOpening(shape.outlineMm, cutout, surfaceZ)
      : cutout.profileBottom
        ? pocketOccupiedOutline(shape, cutout, spec)
        : placementFootprint(shape, cutout).outline;
    const showShaft = rigid
      ? (hasPocketTilt(cutout) || cutout.insertionMode === "axis" || openingOutline.length === 0)
      : hasPocketTilt(cutout);
    const shaftOutline = showShaft ? pocketOccupiedOutline(shape, cutout, spec) : null;
    const box = outlineBounds(openingOutline) ?? (shaftOutline ? outlineBounds(shaftOutline) : null);
    expandBoundsClamped(bounds, boundsLimit, box);
    if (shaftOutline) expandBoundsClamped(bounds, boundsLimit, outlineBounds(shaftOutline));
    return [{ cutout, shape, rigid, openingOutline, shaftOutline, box }];
  }).sort((a, b) => Number(a.cutout.role === "hole") - Number(b.cutout.role === "hole"));

  const renderedFingers = fingerHoles.map(hole => {
    const ring = fingerHoleFootprintRing(hole, IDENTITY_PLACEMENT);
    const box = ring.length >= 3 ? ringBounds(ring) : null;
    expandBoundsClamped(bounds, boundsLimit, box);
    return { hole, ring, box };
  });

  for (const label of spec.surfaceTexts) {
    expandBoundsClamped(bounds, boundsLimit, {
      minX: label.position.x,
      maxX: label.position.x,
      minY: label.position.y,
      maxY: label.position.y,
    });
  }

  const budget = { remaining: Math.max(0, options.maxTotalPoints ?? MAX_TOTAL_POINTS) };
  const perimeterBudget = {
    remaining: Math.min(options.maxPerimeterWork ?? MAX_PERIMETER_WORK, MAX_PERIMETER_WORK),
    limited: false,
  };
  const outer = ringToSubpath(outerRing, budget);
  const interior = ringToSubpath(interiorRing, budget);
  const topOuter = topOuterRing ? ringToSubpath(topOuterRing, budget) : { path: "", omitted: false };
  const lip = lipRing ? ringToSubpath(lipRing, budget) : { path: "", omitted: false };

  const omittedEnvelopeRings = Number(outer.omitted) + Number(interior.omitted) + Number(topOuter.omitted) + Number(lip.omitted);
  let omittedDividers = 0;
  let omittedPockets = 0;
  let partialPockets = 0;
  let omittedPocketRings = 0;
  let omittedFingers = 0;
  const bodyLines: string[] = [];

  // Bin body, interior, slanted rim, lip intrusion, and compartments
  bodyLines.push(`  <g id="bin-envelope">`);
  if (outer.path) {
    bodyLines.push(`    <path d="${outer.path}" fill="${spec.fill === "solid" ? "#e2e8f0" : "#f1f5f9"}" stroke="#1e293b" stroke-width="0.6"/>`);
  }
  if (interior.path) {
    bodyLines.push(`    <path d="${interior.path}" fill="${spec.fill === "solid" ? "#eef2f6" : "#ffffff"}" stroke="#64748b" stroke-width="0.35"><title>Interior cavity (${fmt(wallMm)} mm walls)</title></path>`);
  }
  if (topOuter.path) {
    bodyLines.push(`    <path d="${topOuter.path}" data-slanted-rim="true" fill="none" stroke="#2563eb" stroke-width="0.45" stroke-dasharray="2 1.2"><title>Slanted top rim (${fmt(spec.wallSlant!.angleDeg)}°)</title></path>`);
  }
  if (lip.path) {
    bodyLines.push(`    <path d="${lip.path}" fill="none" stroke="#94a3b8" stroke-width="0.3" stroke-dasharray="1.6 1.2"><title>Stacking lip intrusion (${fmt(STACKING_LIP_DEPTH)} mm from outer edge)</title></path>`);
  }
  if (dividers.length > 0 && interior.path) {
    bodyLines.push(`    <g id="compartments" clip-path="url(#bin-interior)">`);
    for (const ring of dividers) {
      const divider = ringToSubpath(ring, budget);
      if (divider.path) bodyLines.push(`      <path d="${divider.path}" fill="#cbd5e1" stroke="#475569" stroke-width="0.25"/>`);
      else if (divider.omitted) omittedDividers++;
    }
    bodyLines.push(`    </g>`);
  }
  bodyLines.push(`  </g>`);

  // Tool pockets (normal pockets first, then role="hole" masks on top).
  const placedCaptionBoxes: Box2D[] = [];
  const tryPlaceCaption = (box: Box2D | null, text: string, fillColor: string): string | null => {
    if (!box) return null;
    const width = box.maxX - box.minX;
    const height = box.maxY - box.minY;
    const span = Math.min(width, height);
    if (span < 4) return null;
    const caption = truncateLabel(text, 20);
    const fontSize = Math.max(1.8, Math.min(3.0, span * 0.22));
    const estWidth = caption.length * fontSize * HEADER_CHAR_WIDTH_RATIO;
    const estHeight = fontSize * 1.2;
    if (estWidth > width * 0.92 || estHeight > height * 0.92) return null;
    const cx = (box.minX + box.maxX) / 2;
    const cy = -(box.minY + box.maxY) / 2;
    const captionBox: Box2D = {
      minX: cx - estWidth / 2,
      maxX: cx + estWidth / 2,
      minY: cy - estHeight / 2,
      maxY: cy + estHeight / 2,
    };
    if (placedCaptionBoxes.some(existing => boxesOverlap(existing, captionBox, 0.8))) return null;
    placedCaptionBoxes.push(captionBox);
    return `      <text x="${fmt(cx)}" y="${fmt(cy + fontSize * 0.35)}" text-anchor="middle" font-size="${fmt(fontSize)}" fill="${fillColor}">${escapeXml(caption)}</text>`;
  };

  bodyLines.push(`  <g id="pockets">`);
  for (const { cutout, shape, rigid, openingOutline, shaftOutline, box } of renderedCutouts) {
    const openingPerimeter = rigid && openingOutline.length > 1
      ? extractConvexUnionPerimeter(openingOutline, perimeterBudget)
      : null;
    const opening = openingPerimeter?.kind === "closed"
      ? outlineToPath(openingPerimeter.outline, budget, true)
      : outlineToPath(openingOutline, budget, rigid);
    const openingStrokeFallback = openingPerimeter?.kind === "fallback"
      ? polylinesToPath(openingPerimeter.polylines, budget)
      : null;

    const shaftPerimeter = rigid && shaftOutline && shaftOutline.length > 1
      ? extractConvexUnionPerimeter(shaftOutline, perimeterBudget)
      : null;
    const shaft = !shaftOutline
      ? null
      : shaftPerimeter?.kind === "closed"
        ? outlineToPath(shaftPerimeter.outline, budget, true)
        : shaftPerimeter?.kind === "fallback"
          ? polylinesToPath(shaftPerimeter.polylines, budget)
          : outlineToPath(shaftOutline, budget, true);

    const omittedForCutout = opening.omittedRings + (openingStrokeFallback?.omittedRings ?? 0) + (shaft?.omittedRings ?? 0);
    const hasError = Boolean(cutout.depthPending) || errorCutoutIds.has(cutout.id);
    const name = pocketName(cutout, shape);
    const depthNote = cutout.depthPending
      ? "depth pending"
      : cutout.split
        ? `split (${pocketDepths(cutout).length} sections)`
        : cutout.depth.mode === "through"
          ? "through"
          : cutout.depth.mode === "mm"
            ? `${fmt(cutout.depth.value)} mm`
            : `${fmt(cutout.depth.floorThicknessMm)} mm floor`;

    // A finite rigid pocket above or below the fill surface has no surface opening; draw its shaft outline.
    if (!opening.path && opening.totalRings === 0 && shaft?.path) {
      const partiallyOmitted = (shaft.omittedRings ?? 0) > 0;
      if (partiallyOmitted) {
        partialPockets++;
        omittedPocketRings += shaft.omittedRings;
      }
      const tip = `${name} (${cutout.id}) · no opening at the fill surface · ${depthNote}`;
      bodyLines.push(`    <g data-pocket-id="${escapeXml(cutout.id)}" data-shape-id="${escapeXml(cutout.shapeId)}" data-role="${cutout.role ?? "pocket"}"${partiallyOmitted ? ' data-truncated="true"' : ""}>`);
      bodyLines.push(`      <path d="${shaft.path}" data-shaft-envelope="true" fill="none" stroke="${hasError ? "#dc2626" : "#64748b"}" stroke-width="0.45" stroke-dasharray="1.6 1.2"><title>${escapeXml(tip)}</title></path>`);
      const captionLine = tryPlaceCaption(box, name, hasError ? "#991b1b" : "#475569");
      if (captionLine) bodyLines.push(captionLine);
      bodyLines.push(`    </g>`);
      continue;
    }

    if (!opening.path) {
      omittedPockets++;
      const tip = `${name} (${cutout.id}) · outline omitted (point budget) · ${depthNote}`;
      bodyLines.push(`    <g data-pocket-id="${escapeXml(cutout.id)}" data-shape-id="${escapeXml(cutout.shapeId)}" data-role="${cutout.role ?? "pocket"}" data-truncated="true">`);
      if (box) {
        bodyLines.push(`      <rect x="${fmt(box.minX)}" y="${fmt(-box.maxY)}" width="${fmt(Math.max(0.5, box.maxX - box.minX))}" height="${fmt(Math.max(0.5, box.maxY - box.minY))}" fill="#fef3c7" fill-opacity="0.7" stroke="#d97706" stroke-width="0.5" stroke-dasharray="1.5 1"><title>${escapeXml(tip)}</title></rect>`);
        const captionLine = tryPlaceCaption(box, name, "#92400e");
        if (captionLine) bodyLines.push(captionLine);
      }
      bodyLines.push(`    </g>`);
      continue;
    }

    const partiallyOmitted = omittedForCutout > 0;
    if (partiallyOmitted) {
      partialPockets++;
      omittedPocketRings += omittedForCutout;
    }

    const isMask = cutout.role === "hole";
    const fill = hasError ? "#fee2e2" : isMask ? "#f8fafc" : "#dbeafe";
    const stroke = hasError ? "#dc2626" : partiallyOmitted ? "#d97706" : isMask ? "#059669" : "#2563eb";
    // Rigid pockets emit convex CCW cells whose overlap must union (nonzero); traced outlines use evenodd for interior holes.
    const fillRule = rigid ? "nonzero" : "evenodd";
    const strokeWidth = hasError ? "0.55" : "0.45";
    const dashAttr = isMask || partiallyOmitted ? ' stroke-dasharray="1.5 1"' : "";
    const truncNote = partiallyOmitted ? ` · ${omittedForCutout} ring${omittedForCutout === 1 ? "" : "s"} omitted (point budget)` : "";
    const tip = `${isMask ? "Hole mask: " : ""}${name} (${cutout.id}) · ${depthNote} · clearance ${fmt(cutout.clearanceMm)} mm${truncNote}`;
    bodyLines.push(`    <g data-pocket-id="${escapeXml(cutout.id)}" data-shape-id="${escapeXml(cutout.shapeId)}" data-role="${cutout.role ?? "pocket"}"${partiallyOmitted ? ' data-truncated="true"' : ""}>`);
    if (shaft?.path && shaft.path !== opening.path) {
      bodyLines.push(`      <path d="${shaft.path}" data-shaft-envelope="true" fill="none" stroke="#64748b" stroke-width="0.3" stroke-dasharray="1.6 1.2"><title>Conservative shaft extent below the opening and through the rim</title></path>`);
    }
    if (openingStrokeFallback) {
      bodyLines.push(`      <path d="${opening.path}" data-pocket-opening="true" fill="${fill}"${isMask ? ' fill-opacity="0.88"' : ""} fill-rule="${fillRule}" stroke="none"><title>${escapeXml(tip)}</title></path>`);
      if (openingStrokeFallback.path) {
        bodyLines.push(`      <path d="${openingStrokeFallback.path}" data-pocket-perimeter="true" fill="none" stroke="${stroke}" stroke-width="${strokeWidth}" stroke-linejoin="round" stroke-linecap="round"${dashAttr}/>`);
      }
    } else {
      bodyLines.push(`      <path d="${opening.path}" data-pocket-opening="true" fill="${fill}"${isMask ? ' fill-opacity="0.88"' : ""} fill-rule="${fillRule}" stroke="${stroke}" stroke-width="${strokeWidth}"${dashAttr}><title>${escapeXml(tip)}</title></path>`);
    }
    const captionLine = tryPlaceCaption(box, name, hasError ? "#991b1b" : isMask ? "#065f46" : "#1e3a8a");
    if (captionLine) bodyLines.push(captionLine);
    bodyLines.push(`    </g>`);
  }
  bodyLines.push(`  </g>`);

  // Independent finger access
  if (renderedFingers.length > 0) {
    bodyLines.push(`  <g id="finger-access">`);
    for (const { hole, ring, box } of renderedFingers) {
      const finger = ringToSubpath(ring, budget);
      if (!finger.path) {
        if (finger.omitted) omittedFingers++;
        const tip = `Finger access (${hole.id}) · outline omitted (point budget) · ${hole.kind} · Ø${fmt(hole.diameterMm)} mm`;
        bodyLines.push(`    <g data-finger-id="${escapeXml(hole.id)}" data-truncated="true">`);
        if (box) {
          bodyLines.push(`      <rect x="${fmt(box.minX)}" y="${fmt(-box.maxY)}" width="${fmt(Math.max(0.5, box.maxX - box.minX))}" height="${fmt(Math.max(0.5, box.maxY - box.minY))}" fill="#fef3c7" fill-opacity="0.7" stroke="#d97706" stroke-width="0.45" stroke-dasharray="1.4 0.8"><title>${escapeXml(tip)}</title></rect>`);
        }
        bodyLines.push(`    </g>`);
        continue;
      }
      const hasError = errorFingerIds.has(hole.id);
      const fill = hasError ? "#fee2e2" : "#d1fae5";
      const stroke = hasError ? "#dc2626" : "#059669";
      const tip = `Finger access (${hole.id}) · ${hole.kind} · Ø${fmt(hole.diameterMm)} mm · depth ${fmt(effectiveFingerHoleDepthMm(hole))} mm`;
      bodyLines.push(`    <g data-finger-id="${escapeXml(hole.id)}">`);
      bodyLines.push(`      <path d="${finger.path}" fill="${fill}" fill-opacity="0.72" stroke="${stroke}" stroke-width="0.45" stroke-dasharray="1.4 0.8"><title>${escapeXml(tip)}</title></path>`);
      bodyLines.push(`    </g>`);
    }
    bodyLines.push(`  </g>`);
  }

  // Surface labels (always draw printed label.text, with symbol fallback and object name in tooltip).
  if (spec.surfaceTexts.length > 0) {
    bodyLines.push(`  <g id="labels">`);
    for (const label of spec.surfaceTexts) {
      const hasError = errorLabelIds.has(label.id);
      const printedText = label.text.trim()
        ? label.text
        : label.symbol
          ? hardwareSymbol(label.symbol).name
          : label.text;
      const objectName = label.name?.trim();
      const tooltip = objectName && objectName !== printedText
        ? `Label (${label.id} · ${objectName}): ${printedText}`
        : `Label (${label.id}): ${printedText}`;
      const x = label.position.x;
      const y = -label.position.y;
      const rot = label.rotationDeg ? ` transform="rotate(${fmt(-label.rotationDeg)} ${fmt(x)} ${fmt(y)})"` : "";
      const color = hasError ? "#dc2626" : "#7c2d12";
      bodyLines.push(`    <g data-label-id="${escapeXml(label.id)}"${rot}>`);
      bodyLines.push(`      <circle cx="${fmt(x)}" cy="${fmt(y)}" r="0.6" fill="${color}"/>`);
      bodyLines.push(`      <text x="${fmt(x)}" y="${fmt(y + label.sizeMm * 0.35)}" text-anchor="middle" font-size="${fmt(Math.max(2, Math.min(label.sizeMm, 8)))}" fill="${color}">${escapeXml(truncateLabel(printedText, 32))}<title>${escapeXml(tooltip)}</title></text>`);
      bodyLines.push(`    </g>`);
    }
    bodyLines.push(`  </g>`);
  }

  const omittedParts: string[] = [];
  if (omittedEnvelopeRings > 0) omittedParts.push(`${omittedEnvelopeRings} envelope ring${omittedEnvelopeRings === 1 ? "" : "s"}`);
  if (omittedPockets > 0) omittedParts.push(`${omittedPockets} pocket${omittedPockets === 1 ? "" : "s"}`);
  if (partialPockets > 0) {
    omittedParts.push(`${partialPockets} partial pocket${partialPockets === 1 ? "" : "s"} (${omittedPocketRings} ring${omittedPocketRings === 1 ? "" : "s"})`);
  }
  if (omittedFingers > 0) omittedParts.push(`${omittedFingers} finger access`);
  if (omittedDividers > 0) omittedParts.push(`${omittedDividers} divider${omittedDividers === 1 ? "" : "s"}`);
  const truncated = omittedParts.length > 0;

  const titleText = sanitizeXmlText(project.name ?? "").trim() || "Pocketry bin";
  const gridLabel = spec.footprint.kind === "custom"
    ? `custom (${spec.footprint.cells.length} cells)`
    : `${spec.gridX}x${spec.gridY}`;
  const heightSummary = Math.abs(dims.totalHeightMm - dims.heightToRimMm) > 0.01
    ? `${fmt(dims.totalHeightMm)} mm overall (${fmt(dims.heightToRimMm)} mm rim)`
    : `${fmt(dims.totalHeightMm)} mm overall`;
  const dimsText = `${fmt(dims.widthMm)}×${fmt(dims.lengthMm)}×${heightSummary} · ${gridLabel} · ${spec.fill === "solid" ? "solid" : "hollow"}`;
  const validationStatus = errorCount > 0
    ? `${errorCount} error${errorCount === 1 ? "" : "s"}${warningCount > 0 ? `, ${warningCount} warn` : ""}`
    : warningCount > 0
      ? `${warningCount} warning${warningCount === 1 ? "" : "s"}`
      : "OK";
  const pointStatus = truncated
    ? `TRUNCATED: ${omittedParts.join(", ")} omitted (point budget)${errorCount > 0 || warningCount > 0 ? ` · ${validationStatus}` : ""}`
    : validationStatus;
  const statusLabel = perimeterBudget.limited ? `${pointStatus} · Complex pockets show cell edges` : pointStatus;
  const descText = `${dimsText} · ${statusLabel}`;

  // Convert y-up bin bounds [minY, maxY] to y-down SVG bounds [-maxY, -minY], sizing header dynamically so status never clips.
  const svgLeft = bounds.minX - MARGIN_MM;
  const svgRight = bounds.maxX + MARGIN_MM;
  const viewWidth = Math.max(40, svgRight - svgLeft);
  const headerMaxWidth = viewWidth - HEADER_PAD_X_MM * 2;
  const titleLayout = layoutHeaderLines(truncateLabel(titleText, 48), 3.1, 1.8, headerMaxWidth);
  const dimsLayout = layoutHeaderLines(dimsText, 2.2, 1.5, headerMaxWidth);
  const statusLayout = layoutHeaderLines(statusLabel, 2.2, 1.5, headerMaxWidth);

  const lineAdvance = (size: number) => size * 1.35;
  const headerHeightMm =
    2.0 +
    titleLayout.lines.length * lineAdvance(titleLayout.fontSize) +
    dimsLayout.lines.length * lineAdvance(dimsLayout.fontSize) +
    statusLayout.lines.length * lineAdvance(statusLayout.fontSize) +
    1.2;

  const svgTop = -bounds.maxY - MARGIN_MM - headerHeightMm;
  const svgBottom = -bounds.minY + MARGIN_MM + FOOTER_MM;
  const viewHeight = Math.max(40, svgBottom - svgTop);

  const lines: string[] = [];
  lines.push(
    `<svg xmlns="http://www.w3.org/2000/svg" width="${fmt(viewWidth)}mm" height="${fmt(viewHeight)}mm" viewBox="${fmt(svgLeft)} ${fmt(svgTop)} ${fmt(viewWidth)} ${fmt(viewHeight)}" font-family="system-ui, -apple-system, sans-serif"${truncated ? ' data-truncated="true"' : ""}>`,
  );
  lines.push(`  <title>${escapeXml(titleText)} — 2D layout preview</title>`);
  lines.push(`  <desc>${escapeXml(descText)}</desc>`);
  if (interior.path && dividers.length > 0) {
    lines.push(`  <defs><clipPath id="bin-interior"><path d="${interior.path}"/></clipPath></defs>`);
  }
  lines.push(`  <rect x="${fmt(svgLeft)}" y="${fmt(svgTop)}" width="${fmt(viewWidth)}" height="${fmt(viewHeight)}" fill="#ffffff"/>`);

  // Header metadata bar (dedicated lines for title, dimensions, and status — scaled/wrapped to stay within viewWidth).
  const headerX = svgLeft + HEADER_PAD_X_MM;
  let cursorY = svgTop + 2.0;
  lines.push(`  <g id="header">`);
  for (const line of titleLayout.lines) {
    cursorY += titleLayout.fontSize;
    lines.push(`    <text x="${fmt(headerX)}" y="${fmt(cursorY)}" font-size="${fmt(titleLayout.fontSize)}" font-weight="600" fill="#0f172a">${escapeXml(line)}</text>`);
    cursorY += titleLayout.fontSize * 0.35;
  }
  for (const line of dimsLayout.lines) {
    cursorY += dimsLayout.fontSize;
    lines.push(`    <text x="${fmt(headerX)}" y="${fmt(cursorY)}" font-size="${fmt(dimsLayout.fontSize)}" fill="#475569">${escapeXml(line)}</text>`);
    cursorY += dimsLayout.fontSize * 0.35;
  }
  const statusColor = errorCount > 0 ? "#dc2626" : truncated || warningCount > 0 ? "#b45309" : "#475569";
  for (const line of statusLayout.lines) {
    cursorY += statusLayout.fontSize;
    lines.push(`    <text x="${fmt(headerX)}" y="${fmt(cursorY)}" data-header-status="true" font-size="${fmt(statusLayout.fontSize)}" font-weight="${errorCount > 0 || truncated ? "600" : "400"}" fill="${statusColor}">${escapeXml(line)}</text>`);
    cursorY += statusLayout.fontSize * 0.35;
  }
  lines.push(`  </g>`);
  lines.push(...bodyLines);

  // Footer scale bar and coordinate reference
  const scaleMm = chooseScaleBarMm(dims.widthMm);
  const barX = svgLeft + HEADER_PAD_X_MM;
  const barY = svgBottom - 3.6;
  const footerText = `${scaleMm} mm · +X right, +Y up (North)`;
  const footerMaxTextWidth = Math.max(20, viewWidth - HEADER_PAD_X_MM * 2 - scaleMm - 1.5);
  const footerFontSize = Math.min(2.2, footerMaxTextWidth / Math.max(1, footerText.length * HEADER_CHAR_WIDTH_RATIO));
  lines.push(`  <g id="legend" font-size="${fmt(footerFontSize)}" fill="#475569">`);
  lines.push(`    <path d="M${fmt(barX)} ${fmt(barY - 1)}V${fmt(barY)}H${fmt(barX + scaleMm)}V${fmt(barY - 1)}" fill="none" stroke="#334155" stroke-width="0.4"/>`);
  lines.push(`    <text x="${fmt(barX + scaleMm + 1.5)}" y="${fmt(barY + 0.3)}">${footerText}</text>`);
  lines.push(`  </g>`);
  lines.push(`</svg>`);

  return `${lines.join("\n")}\n`;
}
