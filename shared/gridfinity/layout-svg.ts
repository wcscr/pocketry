import { ringBounds } from "../geometry/rings";
import type { Outline, Ring } from "../geometry/types";
import { binLengthMm, binWidthMm } from "./bin-size";
import { dividerStripRings } from "./compartments";
import {
  fingerHoleFootprintRing,
  placementFootprint,
  pocketDepths,
  pocketName,
  pocketOccupiedOutline,
} from "./cutout";
import { footprintInsetRingMm, footprintOuterRingMm } from "./footprint";
import { hardwareSymbol } from "./hardware-symbols";
import { pegBottomExtensionMm } from "./peg-bottom";
import { hasPocketTilt } from "./pocket-orientation";
import type { ProjectDoc } from "./project";
import { projectLayoutIssues } from "./project-validation";
import { hasRigidPocket } from "./rigid-pocket";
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
const EXTRA_BOUNDS_CAP_MM = 250;
const MARGIN_MM = 8;
const HEADER_MM = 8;
const FOOTER_MM = 9;
const IDENTITY_PLACEMENT = { position: { x: 0, y: 0 }, rotationDeg: 0, mirrored: false } as const;

// XML 1.0 forbids control characters outside #x9, #xA, #xD and noncharacters #xFFFE/#xFFFF.
// eslint-disable-next-line no-control-regex
const XML_FORBIDDEN_CHARS = /[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F-\u0084\u0086-\u009F\uFFFE\uFFFF]/g;

function sanitizeXmlText(value: string): string {
  // Strip forbidden XML 1.0 characters and unpaired UTF-16 surrogates.
  let clean = value.replace(XML_FORBIDDEN_CHARS, "");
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

function outlineToPath(outline: Outline, budget: { remaining: number }): { path: string; omittedRings: number; totalRings: number } {
  const parts: string[] = [];
  let omittedRings = 0;
  let totalRings = 0;
  for (const shape of outline) {
    if (shape.outer.length >= 3) {
      totalRings++;
      const outer = ringToSubpath(shape.outer, budget);
      if (outer.omitted) omittedRings++;
      else if (outer.path) parts.push(outer.path);
    }
    for (const hole of shape.holes) {
      if (hole.length < 3) continue;
      totalRings++;
      const inner = ringToSubpath(hole, budget);
      if (inner.omitted) omittedRings++;
      else if (inner.path) parts.push(inner.path);
    }
  }
  return { path: parts.join(" "), omittedRings, totalRings };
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
  const outerBox = (outerRing.length >= 3 ? ringBounds(outerRing) : null) ?? fallbackBox;
  const bounds: Box2D = { ...outerBox };
  const boundsLimit: Box2D = {
    minX: outerBox.minX - EXTRA_BOUNDS_CAP_MM,
    maxX: outerBox.maxX + EXTRA_BOUNDS_CAP_MM,
    minY: outerBox.minY - EXTRA_BOUNDS_CAP_MM,
    maxY: outerBox.maxY + EXTRA_BOUNDS_CAP_MM,
  };
  if (topOuterRing && topOuterRing.length >= 3) {
    expandBoundsClamped(bounds, boundsLimit, ringBounds(topOuterRing));
  }

  // Match the 2D editor: draw normal pockets before hole masks so masks stay visible over enclosing pockets.
  const renderedCutouts = cutouts.flatMap(cutout => {
    const shape = shapesById.get(cutout.shapeId);
    if (!shape) return [];
    const openingOutline = (hasRigidPocket(cutout) && cutout.insertionMode === "vertical") || cutout.profileBottom
      ? pocketOccupiedOutline(shape, cutout, spec)
      : placementFootprint(shape, cutout).outline;
    const shaftOutline = hasPocketTilt(cutout) && !hasRigidPocket(cutout)
      ? pocketOccupiedOutline(shape, cutout, spec)
      : null;
    const box = outlineBounds(openingOutline);
    expandBoundsClamped(bounds, boundsLimit, box);
    if (shaftOutline) expandBoundsClamped(bounds, boundsLimit, outlineBounds(shaftOutline));
    return [{ cutout, shape, openingOutline, shaftOutline, box }];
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

  // Convert y-up bin bounds [minY, maxY] to y-down SVG bounds [-maxY, -minY].
  const svgLeft = bounds.minX - MARGIN_MM;
  const svgRight = bounds.maxX + MARGIN_MM;
  const svgTop = -bounds.maxY - MARGIN_MM - HEADER_MM;
  const svgBottom = -bounds.minY + MARGIN_MM + FOOTER_MM;
  const viewWidth = Math.max(40, svgRight - svgLeft);
  const viewHeight = Math.max(40, svgBottom - svgTop);

  const budget = { remaining: Math.max(0, options.maxTotalPoints ?? MAX_TOTAL_POINTS) };
  const outer = ringToSubpath(outerRing, budget);
  const interior = ringToSubpath(interiorRing, budget);
  const topOuter = topOuterRing ? ringToSubpath(topOuterRing, budget) : { path: "", omitted: false };
  const lip = lipRing ? ringToSubpath(lipRing, budget) : { path: "", omitted: false };

  let omittedEnvelopeRings = Number(outer.omitted) + Number(interior.omitted) + Number(topOuter.omitted) + Number(lip.omitted);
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
    const estWidth = caption.length * fontSize * 0.62;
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
  for (const { cutout, shape, openingOutline, shaftOutline, box } of renderedCutouts) {
    const opening = outlineToPath(openingOutline, budget);
    const shaft = shaftOutline ? outlineToPath(shaftOutline, budget) : null;
    const omittedForCutout = opening.omittedRings + (shaft?.omittedRings ?? 0);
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
    const truncNote = partiallyOmitted ? ` · ${omittedForCutout} ring${omittedForCutout === 1 ? "" : "s"} omitted (point budget)` : "";
    const tip = `${isMask ? "Hole mask: " : ""}${name} (${cutout.id}) · ${depthNote} · clearance ${fmt(cutout.clearanceMm)} mm${truncNote}`;
    bodyLines.push(`    <g data-pocket-id="${escapeXml(cutout.id)}" data-shape-id="${escapeXml(cutout.shapeId)}" data-role="${cutout.role ?? "pocket"}"${partiallyOmitted ? ' data-truncated="true"' : ""}>`);
    if (shaft?.path) {
      bodyLines.push(`      <path d="${shaft.path}" data-shaft-envelope="true" fill="none" stroke="#64748b" stroke-width="0.3" stroke-dasharray="1.6 1.2"><title>Conservative shaft extent below the opening and through the rim</title></path>`);
    }
    bodyLines.push(`      <path d="${opening.path}" fill="${fill}"${isMask ? ' fill-opacity="0.88"' : ""} fill-rule="evenodd" stroke="${stroke}" stroke-width="${hasError ? "0.55" : "0.45"}"${isMask || partiallyOmitted ? ' stroke-dasharray="1.5 1"' : ""}><title>${escapeXml(tip)}</title></path>`);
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
      const tip = `Finger access (${hole.id}) · ${hole.kind} · Ø${fmt(hole.diameterMm)} mm · depth ${fmt(hole.depthMm)} mm`;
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
  const validationStatus = errorCount > 0
    ? `${errorCount} error${errorCount === 1 ? "" : "s"}${warningCount > 0 ? `, ${warningCount} warn` : ""}`
    : warningCount > 0
      ? `${warningCount} warning${warningCount === 1 ? "" : "s"}`
      : "OK";
  const statusLabel = truncated
    ? `TRUNCATED: ${omittedParts.join(", ")} omitted (point budget)${errorCount > 0 || warningCount > 0 ? ` · ${validationStatus}` : ""}`
    : validationStatus;
  const subtitleText = `${fmt(dims.widthMm)}×${fmt(dims.lengthMm)}×${heightSummary} · ${gridLabel} · ${spec.fill === "solid" ? "solid" : "hollow"} · ${statusLabel}`;

  const lines: string[] = [];
  lines.push(
    `<svg xmlns="http://www.w3.org/2000/svg" width="${fmt(viewWidth)}mm" height="${fmt(viewHeight)}mm" viewBox="${fmt(svgLeft)} ${fmt(svgTop)} ${fmt(viewWidth)} ${fmt(viewHeight)}" font-family="system-ui, -apple-system, sans-serif"${truncated ? ' data-truncated="true"' : ""}>`,
  );
  lines.push(`  <title>${escapeXml(titleText)} — 2D layout preview</title>`);
  lines.push(`  <desc>${escapeXml(subtitleText)}</desc>`);
  if (interior.path && dividers.length > 0) {
    lines.push(`  <defs><clipPath id="bin-interior"><path d="${interior.path}"/></clipPath></defs>`);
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
