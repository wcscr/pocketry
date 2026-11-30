import { ringBounds } from "../geometry/rings";
import type { Outline, Ring } from "../geometry/types";
import { binLengthMm, binWidthMm } from "./bin-size";
import { dividerStripRings } from "./compartments";
import { fingerHoleFootprintRing, pocketDepths, pocketName, pocketOccupiedOutline } from "./cutout";
import { footprintInsetRingMm, footprintInteriorRingMm, footprintOuterRingMm } from "./footprint";
import type { ProjectDoc } from "./project";
import { projectLayoutIssues } from "./project-validation";
import { binHeightMm, STACKING_LIP_DEPTH } from "./standard";
import { surfaceTextName } from "./surface-text";
import type { ValidationIssue } from "./validate";

const MAX_RING_POINTS = 256;
const MAX_TOTAL_POINTS = 16_000;
const EXTRA_BOUNDS_CAP_MM = 250;
const MARGIN_MM = 8;
const HEADER_MM = 8;
const FOOTER_MM = 9;
const IDENTITY_PLACEMENT = { position: { x: 0, y: 0 }, rotationDeg: 0, mirrored: false } as const;

function escapeXml(value: string): string {
  return value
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

function ringToSubpath(ring: Ring, budget: { remaining: number }): string {
  if (ring.length < 3 || budget.remaining < 3) return "";
  const sampled = downsampleRing(ring, Math.min(MAX_RING_POINTS, budget.remaining));
  budget.remaining -= sampled.length;
  let d = `M${fmt(sampled[0].x)} ${fmt(-sampled[0].y)}`;
  for (let i = 1; i < sampled.length; i++) {
    d += `L${fmt(sampled[i].x)} ${fmt(-sampled[i].y)}`;
  }
  return `${d}Z`;
}

function outlineToPath(outline: Outline, budget: { remaining: number }): string {
  const parts: string[] = [];
  for (const shape of outline) {
    const outer = ringToSubpath(shape.outer, budget);
    if (outer) parts.push(outer);
    for (const hole of shape.holes) {
      const inner = ringToSubpath(hole, budget);
      if (inner) parts.push(inner);
    }
  }
  return parts.join(" ");
}

function outlineBounds(outline: Outline): { minX: number; minY: number; maxX: number; maxY: number } | null {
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

function expandBoundsClamped(
  target: { minX: number; minY: number; maxX: number; maxY: number },
  limit: { minX: number; minY: number; maxX: number; maxY: number },
  box: { minX: number; minY: number; maxX: number; maxY: number } | null,
): void {
  if (!box) return;
  target.minX = Math.min(target.minX, Math.max(limit.minX, box.minX));
  target.maxX = Math.max(target.maxX, Math.min(limit.maxX, box.maxX));
  target.minY = Math.min(target.minY, Math.max(limit.minY, box.minY));
  target.maxY = Math.max(target.maxY, Math.min(limit.maxY, box.maxY));
}

function truncateLabel(text: string, maxChars: number): string {
  return text.length <= maxChars ? text : `${text.slice(0, maxChars - 1)}…`;
}

function chooseScaleBarMm(binWidthMm: number): number {
  if (binWidthMm >= 160) return 50;
  if (binWidthMm >= 70) return 20;
  return 10;
}

export interface LayoutSvgOptions {
  /** Precomputed validation issues to avoid redundant layout checks. */
  issues?: readonly ValidationIssue[];
  /** Maximum total polygon vertices emitted across the SVG (defaults to 16,000). */
  maxTotalPoints?: number;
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
  const interiorRing = footprintInteriorRingMm(spec);
  const lipRing = spec.lip === "standard" ? footprintInsetRingMm(spec, STACKING_LIP_DEPTH) : null;
  const dividers = dividerStripRings(spec);

  const dims = {
    widthMm: binWidthMm(spec),
    lengthMm: binLengthMm(spec),
    heightMm: binHeightMm(spec.heightUnits),
  };
  const fallbackBox = { minX: -dims.widthMm / 2, maxX: dims.widthMm / 2, minY: -dims.lengthMm / 2, maxY: dims.lengthMm / 2 };
  const outerBox = (outerRing.length >= 3 ? ringBounds(outerRing) : null) ?? fallbackBox;
  const bounds = { ...outerBox };
  const boundsLimit = {
    minX: outerBox.minX - EXTRA_BOUNDS_CAP_MM,
    maxX: outerBox.maxX + EXTRA_BOUNDS_CAP_MM,
    minY: outerBox.minY - EXTRA_BOUNDS_CAP_MM,
    maxY: outerBox.maxY + EXTRA_BOUNDS_CAP_MM,
  };

  const renderedCutouts = cutouts.flatMap(cutout => {
    const shape = shapesById.get(cutout.shapeId);
    if (!shape) return [];
    const outline = pocketOccupiedOutline(shape, cutout, spec);
    const box = outlineBounds(outline);
    expandBoundsClamped(bounds, boundsLimit, box);
    return [{ cutout, shape, outline, box }];
  });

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

  // Convert y-up bin bounds [minY, maxY] to y-down SVG bounds [-maxY, -minY].
  const svgLeft = bounds.minX - MARGIN_MM;
  const svgRight = bounds.maxX + MARGIN_MM;
  const svgTop = -bounds.maxY - MARGIN_MM - HEADER_MM;
  const svgBottom = -bounds.minY + MARGIN_MM + FOOTER_MM;
  const viewWidth = Math.max(40, svgRight - svgLeft);
  const viewHeight = Math.max(40, svgBottom - svgTop);

  const budget = { remaining: Math.max(0, options.maxTotalPoints ?? MAX_TOTAL_POINTS) };
  const outerPath = ringToSubpath(outerRing, budget);
  const interiorPath = ringToSubpath(interiorRing, budget);
  const lipPath = lipRing ? ringToSubpath(lipRing, budget) : "";

  let omittedDividers = 0;
  let omittedPockets = 0;
  let omittedFingers = 0;
  const bodyLines: string[] = [];

  // Bin body, interior, lip intrusion, and compartments
  bodyLines.push(`  <g id="bin-envelope">`);
  if (outerPath) {
    bodyLines.push(`    <path d="${outerPath}" fill="${spec.fill === "solid" ? "#e2e8f0" : "#f1f5f9"}" stroke="#1e293b" stroke-width="0.6"/>`);
  }
  if (interiorPath) {
    bodyLines.push(`    <path d="${interiorPath}" fill="${spec.fill === "solid" ? "#eef2f6" : "#ffffff"}" stroke="#64748b" stroke-width="0.35"/>`);
  }
  if (lipPath) {
    bodyLines.push(`    <path d="${lipPath}" fill="none" stroke="#94a3b8" stroke-width="0.3" stroke-dasharray="1.6 1.2"><title>Stacking lip intrusion (${fmt(STACKING_LIP_DEPTH)} mm from outer edge)</title></path>`);
  }
  if (dividers.length > 0 && interiorPath) {
    bodyLines.push(`    <g id="compartments" clip-path="url(#bin-interior)">`);
    for (const ring of dividers) {
      const d = ringToSubpath(ring, budget);
      if (d) bodyLines.push(`      <path d="${d}" fill="#cbd5e1" stroke="#475569" stroke-width="0.25"/>`);
      else omittedDividers++;
    }
    bodyLines.push(`    </g>`);
  }
  bodyLines.push(`  </g>`);

  // Tool pockets
  bodyLines.push(`  <g id="pockets">`);
  for (const { cutout, shape, outline, box } of renderedCutouts) {
    const d = outlineToPath(outline, budget);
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
    if (!d) {
      omittedPockets++;
      const tip = `${name} (${cutout.id}) · outline omitted (point budget) · ${depthNote}`;
      bodyLines.push(`    <g data-pocket-id="${escapeXml(cutout.id)}" data-shape-id="${escapeXml(cutout.shapeId)}" data-truncated="true">`);
      if (box) {
        bodyLines.push(`      <rect x="${fmt(box.minX)}" y="${fmt(-box.maxY)}" width="${fmt(Math.max(0.5, box.maxX - box.minX))}" height="${fmt(Math.max(0.5, box.maxY - box.minY))}" fill="#fef3c7" fill-opacity="0.7" stroke="#d97706" stroke-width="0.5" stroke-dasharray="1.5 1"><title>${escapeXml(tip)}</title></rect>`);
        const cx = (box.minX + box.maxX) / 2;
        const cy = -(box.minY + box.maxY) / 2;
        const span = Math.min(box.maxX - box.minX, box.maxY - box.minY);
        const fontSize = Math.max(1.8, Math.min(3.0, span * 0.22));
        bodyLines.push(`      <text x="${fmt(cx)}" y="${fmt(cy + fontSize * 0.35)}" text-anchor="middle" font-size="${fmt(fontSize)}" fill="#92400e">${escapeXml(truncateLabel(name, 20))}</text>`);
      }
      bodyLines.push(`    </g>`);
      continue;
    }
    const fill = hasError ? "#fee2e2" : cutout.role === "hole" ? "#e2e8f0" : "#dbeafe";
    const stroke = hasError ? "#dc2626" : cutout.role === "hole" ? "#475569" : "#2563eb";
    const tip = `${name} (${cutout.id}) · ${depthNote} · clearance ${fmt(cutout.clearanceMm)} mm`;
    bodyLines.push(`    <g data-pocket-id="${escapeXml(cutout.id)}" data-shape-id="${escapeXml(cutout.shapeId)}">`);
    bodyLines.push(`      <path d="${d}" fill="${fill}" fill-rule="evenodd" stroke="${stroke}" stroke-width="${hasError ? "0.55" : "0.45"}"><title>${escapeXml(tip)}</title></path>`);
    if (box) {
      const cx = (box.minX + box.maxX) / 2;
      const cy = -(box.minY + box.maxY) / 2;
      const span = Math.min(box.maxX - box.minX, box.maxY - box.minY);
      const fontSize = Math.max(1.8, Math.min(3.0, span * 0.22));
      bodyLines.push(`      <text x="${fmt(cx)}" y="${fmt(cy + fontSize * 0.35)}" text-anchor="middle" font-size="${fmt(fontSize)}" fill="${hasError ? "#991b1b" : "#1e3a8a"}">${escapeXml(truncateLabel(name, 20))}</text>`);
    }
    bodyLines.push(`    </g>`);
  }
  bodyLines.push(`  </g>`);

  // Independent finger access
  if (renderedFingers.length > 0) {
    bodyLines.push(`  <g id="finger-access">`);
    for (const { hole, ring, box } of renderedFingers) {
      const d = ringToSubpath(ring, budget);
      if (!d) {
        omittedFingers++;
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
      const tip = `Finger access (${hole.id}) · ${hole.kind} · Ø${fmt(hole.diameterMm)} mm · depth ${fmt(hole.depthMm)} mm`;
      bodyLines.push(`    <g data-finger-id="${escapeXml(hole.id)}">`);
      bodyLines.push(`      <path d="${d}" fill="${fill}" fill-opacity="0.72" stroke="${stroke}" stroke-width="0.45" stroke-dasharray="1.4 0.8"><title>${escapeXml(tip)}</title></path>`);
      bodyLines.push(`    </g>`);
    }
    bodyLines.push(`  </g>`);
  }

  // Surface labels
  if (spec.surfaceTexts.length > 0) {
    bodyLines.push(`  <g id="labels">`);
    for (const label of spec.surfaceTexts) {
      const hasError = errorLabelIds.has(label.id);
      const text = surfaceTextName(label);
      const x = label.position.x;
      const y = -label.position.y;
      const rot = label.rotationDeg ? ` transform="rotate(${fmt(-label.rotationDeg)} ${fmt(x)} ${fmt(y)})"` : "";
      const color = hasError ? "#dc2626" : "#7c2d12";
      bodyLines.push(`    <g data-label-id="${escapeXml(label.id)}"${rot}>`);
      bodyLines.push(`      <circle cx="${fmt(x)}" cy="${fmt(y)}" r="0.6" fill="${color}"/>`);
      bodyLines.push(`      <text x="${fmt(x)}" y="${fmt(y + label.sizeMm * 0.35)}" text-anchor="middle" font-size="${fmt(Math.max(2, Math.min(label.sizeMm, 8)))}" fill="${color}">${escapeXml(truncateLabel(text, 32))}<title>Label (${escapeXml(label.id)}): ${escapeXml(text)}</title></text>`);
      bodyLines.push(`    </g>`);
    }
    bodyLines.push(`  </g>`);
  }

  const omittedParts: string[] = [];
  if (omittedPockets > 0) omittedParts.push(`${omittedPockets} pocket${omittedPockets === 1 ? "" : "s"}`);
  if (omittedFingers > 0) omittedParts.push(`${omittedFingers} finger access`);
  if (omittedDividers > 0) omittedParts.push(`${omittedDividers} divider${omittedDividers === 1 ? "" : "s"}`);
  const truncated = omittedParts.length > 0;

  const titleText = project.name?.trim() || "Pocketry bin";
  const gridLabel = spec.footprint.kind === "custom"
    ? `custom (${spec.footprint.cells.length} cells)`
    : `${spec.gridX}x${spec.gridY}`;
  const validationStatus = errorCount > 0
    ? `${errorCount} error${errorCount === 1 ? "" : "s"}${warningCount > 0 ? `, ${warningCount} warn` : ""}`
    : warningCount > 0
      ? `${warningCount} warning${warningCount === 1 ? "" : "s"}`
      : "OK";
  const statusLabel = truncated
    ? `TRUNCATED: ${omittedParts.join(", ")} omitted (point budget)${errorCount > 0 || warningCount > 0 ? ` · ${validationStatus}` : ""}`
    : validationStatus;
  const subtitleText = `${fmt(dims.widthMm)}×${fmt(dims.lengthMm)}×${fmt(dims.heightMm)} mm · ${gridLabel} · ${spec.fill === "solid" ? "solid" : "hollow"} · ${statusLabel}`;

  const lines: string[] = [];
  lines.push(
    `<svg xmlns="http://www.w3.org/2000/svg" width="${fmt(viewWidth)}mm" height="${fmt(viewHeight)}mm" viewBox="${fmt(svgLeft)} ${fmt(svgTop)} ${fmt(viewWidth)} ${fmt(viewHeight)}" font-family="system-ui, -apple-system, sans-serif"${truncated ? ' data-truncated="true"' : ""}>`,
  );
  lines.push(`  <title>${escapeXml(titleText)} — 2D layout preview</title>`);
  lines.push(`  <desc>${escapeXml(subtitleText)}</desc>`);
  if (interiorPath && dividers.length > 0) {
    lines.push(`  <defs><clipPath id="bin-interior"><path d="${interiorPath}"/></clipPath></defs>`);
  }
  lines.push(`  <rect x="${fmt(svgLeft)}" y="${fmt(svgTop)}" width="${fmt(viewWidth)}" height="${fmt(viewHeight)}" fill="#ffffff"/>`);

  // Header metadata bar
  const headerY = svgTop + 4.4;
  lines.push(`  <text x="${fmt(svgLeft + 3)}" y="${fmt(headerY)}" font-size="3.2" font-weight="600" fill="#0f172a">${escapeXml(truncateLabel(titleText, 36))}</text>`);
  lines.push(`  <text x="${fmt(svgLeft + 3)}" y="${fmt(headerY + 3.4)}" font-size="2.3" fill="${errorCount > 0 ? "#dc2626" : truncated ? "#b45309" : "#475569"}">${escapeXml(subtitleText)}</text>`);
  lines.push(...bodyLines);

  // Footer scale bar and coordinate reference
  const scaleMm = chooseScaleBarMm(dims.widthMm);
  const barX = svgLeft + 3;
  const barY = svgBottom - 3.6;
  lines.push(`  <g id="legend" font-size="2.2" fill="#475569">`);
  lines.push(`    <path d="M${fmt(barX)} ${fmt(barY - 1)}V${fmt(barY)}H${fmt(barX + scaleMm)}V${fmt(barY - 1)}" fill="none" stroke="#334155" stroke-width="0.4"/>`);
  lines.push(`    <text x="${fmt(barX + scaleMm + 1.5)}" y="${fmt(barY + 0.3)}">${scaleMm} mm · +X right, +Y up (North)</text>`);
  lines.push(`  </g>`);
  lines.push(`</svg>`);

  return `${lines.join("\n")}\n`;
}
