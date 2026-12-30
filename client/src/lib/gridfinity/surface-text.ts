import type { BinLayout, BuildQuality } from "./bin";
import { artworkFloor } from "./artwork-floor";
import { artworkOutline } from "@shared/gridfinity/artwork";
import type { CrossSection, Manifold } from "manifold-3d";
import { FontLoader } from "three/examples/jsm/loaders/FontLoader.js";
import sans from "three/examples/fonts/droid/droid_sans_regular.typeface.json";
import sansBold from "three/examples/fonts/droid/droid_sans_bold.typeface.json";
import mono from "three/examples/fonts/droid/droid_sans_mono_regular.typeface.json";
import helvetiker from "three/examples/fonts/helvetiker_regular.typeface.json";
import helvetikerBold from "three/examples/fonts/helvetiker_bold.typeface.json";
import { normalizeSurfaceTextRotation, surfaceTextName, surfaceTextRaisedHeight, surfaceTextSurface, surfaceTextSymbolGap, type SurfaceText } from "@shared/gridfinity/surface-text";
import { hardwareSymbolOutline } from "@shared/gridfinity/hardware-symbols";
import type { Outline, Ring } from "@shared/geometry/types";
import type { BinSpec } from "@shared/gridfinity/types";
import type { ValidationIssue } from "@shared/gridfinity/validate";
import { infillTopZ } from "@shared/gridfinity/fill";
import {
  labelTabSurfaces, labelTabTopZ, labelTabWritingArea, pointInLabelTabWritingArea, pointOnLabelTab,
} from "@shared/gridfinity/label-tab-surfaces";
import { normalizeOutline, outlineBounds } from "@/lib/geometry/outline";
import type { Kernel } from "@/lib/manifold/runtime";
import { surfaceTextPrintabilityIssue } from "./surface-text-printability";

const loader = new FontLoader();
const fonts = {
  sans: loader.parse(sans), "sans-bold": loader.parse(sansBold), mono: loader.parse(mono),
  helvetiker: loader.parse(helvetiker), "helvetiker-bold": loader.parse(helvetikerBold),
};

export function surfaceTextZ(spec: BinSpec, label?: SurfaceText): number {
  return surfaceTextSurface(spec, label) === "label-tab" ? labelTabTopZ(spec) : infillTopZ(spec);
}

/** Start on the first free shelf that fits the wording, with a small edge margin,
 * centred on the part of the shelf clear of the stacking lip's overhang.
 * Returns null when no free shelf can fit the label. */
export function tryPlaceSurfaceTextOnTab(
  spec: BinSpec,
  label: SurfaceText,
  options?: { targetKey?: string; preserveRotation?: boolean },
): SurfaceText | null {
  const targetKey = options?.targetKey;
  const preserveRotation = options?.preserveRotation === true;
  const previousTab = surfaceTextSurface(spec, label) === "label-tab"
    ? labelTabSurfaces(spec).find(surface => label.orphanedTab ? surface.key === label.orphanedTab.key : pointOnLabelTab(label.position, surface))
    : undefined;
  const previousDirection = previousTab?.textRotationDeg ?? label.orphanedTab?.rotationDeg ?? 0;
  if (label.orphanedTab) {
    const { orphanedTab: _anchor, ...placed } = label;
    label = placed;
  }
  const surfaces = labelTabSurfaces(spec);
  for (const surface of surfaces) {
    if (targetKey && surface.key !== targetKey) continue;
    if (!targetKey && spec.surfaceTexts.some(other => other.id !== label.id && !other.orphanedTab && surfaceTextSurface(spec, other) === "label-tab" && pointOnLabelTab(other.position, surface))) continue;
    const area = labelTabWritingArea(spec, surface, surfaceTextRaisedHeight(label));
    if (!area) continue;
    const { bounds } = area;
    const position = { x: (bounds.minX + bounds.maxX) / 2, y: (bounds.minY + bounds.maxY) / 2 };
    if (!pointInLabelTabWritingArea(position, surface, area)) continue;
    const rotationDeg = preserveRotation
      ? label.rotationDeg
      : targetKey
        ? normalizeSurfaceTextRotation(label.rotationDeg + surface.textRotationDeg - previousDirection)
        : surface.textRotationDeg;
    const placed = { ...label, surface: "label-tab" as const, position, rotationDeg };
    if (targetKey) return placed;
    const textBounds = outlineBounds(surfaceTextOutline(placed))!;
    const scale = Math.min(1, (bounds.maxX - bounds.minX - 2) / (textBounds.maxX - textBounds.minX),
      (bounds.maxY - bounds.minY - 2) / (textBounds.maxY - textBounds.minY));
    if (label.sizeMm * scale < 2) continue;
    const fitted = { ...placed, sizeMm: label.sizeMm * scale,
      ...(label.symbol ? { symbolSizeMm: (label.symbolSizeMm ?? label.sizeMm) * scale,
        symbolGapMm: surfaceTextSymbolGap(label) * scale } : {}) };
    if (fitted.symbolSizeMm !== undefined && fitted.symbolSizeMm < 2) continue;
    if (surfaceTextOutline(fitted).every(shape => shape.outer.every(point => pointInLabelTabWritingArea(point, surface, area)))) return fitted;
  }
  return null;
}

/** Start on the first free shelf that fits the wording, with a small edge margin,
 * centred on the part of the shelf clear of the stacking lip's overhang.
 * Only newly created/explicitly retargeted labels move; saved positions stay intact. */
export function placeSurfaceTextOnTab(spec: BinSpec, label: SurfaceText, targetKey?: string): SurfaceText {
  return tryPlaceSurfaceTextOnTab(spec, label, { targetKey })
    ?? (targetKey ? label : spec.fill === "none" ? { ...label, surface: "label-tab" } : label);
}

/** Same outlines serve the layout and Manifold extrusion; never silently replace glyphs. */
function wordingOutline(label: SurfaceText): { outline: Outline; leadingSpaceMm: number } {
  if (label.artwork) {
    const source = artworkOutline(label.artwork.data);
    const bounds = outlineBounds(source)!;
    const k = label.widthMm! / (bounds.maxX - bounds.minX);
    if (!Number.isFinite(k) || (bounds.maxY - bounds.minY) * k > 672) throw new Error("Invalid logo dimensions.");
    const scale = (ring: Ring) => ring.map(p => ({x:(p.x-bounds.minX)*k,y:(p.y-bounds.minY)*k}));
    return { outline:normalizeOutline(source.map(s => ({outer:scale(s.outer),holes:s.holes.map(scale)}))), leadingSpaceMm:0 };
  }
  if (label.symbol && !label.text.trim()) return { outline: [], leadingSpaceMm: 0 };
  const selectedFont = label.font;
  const font = typeof selectedFont === "string" ? fonts[selectedFont] : loader.parse({
    // FontLoader memoizes paths on glyph objects. Keep that cache out of saved data.
    glyphs: Object.fromEntries([...new Set(label.text)].filter(key => Object.prototype.hasOwnProperty.call(selectedFont.glyphs, key))
      .map(key => {
        const glyph = selectedFont.glyphs[key];
        return [key, { ...glyph, x_min: 0, x_max: glyph.ha }];
      })),
    familyName: selectedFont.name, resolution: selectedFont.resolution,
    ascender: selectedFont.resolution, descender: 0, underlinePosition: 0, underlineThickness: 0,
    boundingBox: { xMin: 0, yMin: 0, xMax: selectedFont.resolution, yMax: selectedFont.resolution }, original_font_information: {},
  });
  for (const char of label.text) {
    if (!Object.prototype.hasOwnProperty.call(font.data.glyphs, char)) {
      throw new Error(`The label “${label.text}” contains an unsupported character: ${char}`);
    }
  }
  // Spaces have advance widths but no outline. Bounds-based alignment must not
  // cancel the spacing the user deliberately typed before the first glyph.
  const leadingSpaceMm = [...label.text.match(/^\s*/u)![0]].reduce((width, char) =>
    width + font.data.glyphs[char].ha * label.sizeMm / font.data.resolution, 0);
  const shapes = font.generateShapes(label.text, label.sizeMm);
  const outline = normalizeOutline(shapes.map(shape => {
    const points = shape.extractPoints(12);
    const ring = (items: { x: number; y: number }[]) => {
      const result = items.map(({ x, y }) => ({ x, y }));
      if (result.length > 1 && result[0].x === result.at(-1)!.x && result[0].y === result.at(-1)!.y) result.pop();
      return result;
    };
    return { outer: ring(points.shape), holes: points.holes.map(ring) };
  }));
  return { outline, leadingSpaceMm };
}

/** One optional symbol precedes vertically centered wording; text-only layout is unchanged. */
export function surfaceTextOutline(label: SurfaceText): Outline {
  let { outline, leadingSpaceMm } = wordingOutline(label);
  if (label.symbol) {
    const symbolSize = label.symbolSizeMm ?? label.sizeMm;
    const scale = (ring: Ring) => ring.map(p => ({ x: p.x * symbolSize, y: p.y * symbolSize }));
    const symbol = hardwareSymbolOutline(label.symbol, label.symbolRotationDeg).map(shape => ({ outer: scale(shape.outer), holes: shape.holes.map(scale) }));
    const symbolBounds = outlineBounds(symbol)!;
    const textBounds = outlineBounds(outline);
    if (textBounds) {
      const dx = symbolBounds.maxX + surfaceTextSymbolGap(label) + leadingSpaceMm - textBounds.minX;
      const dy = (symbolBounds.minY + symbolBounds.maxY - textBounds.minY - textBounds.maxY) / 2;
      const offset = (ring: Ring) => ring.map(p => ({ x: p.x + dx, y: p.y + dy }));
      outline = outline.map(shape => ({ outer: offset(shape.outer), holes: shape.holes.map(offset) }));
    }
    outline = [...symbol, ...outline];
  }
  // Complex system fonts can produce hundreds of thousands of points. Avoid
  // spreading them into function arguments, which exceeds browser stack limits.
  const bounds = outlineBounds(outline);
  if (!bounds) throw new Error("Enter some visible text or choose a symbol.");
  const cx = (bounds.minX + bounds.maxX) / 2;
  const cy = (bounds.minY + bounds.maxY) / 2;
  const angle = label.rotationDeg * Math.PI / 180;
  const transform = (ring: { x: number; y: number }[]) => ring.map(p => ({
    x: (p.x - cx) * Math.cos(angle) - (p.y - cy) * Math.sin(angle) + label.position.x,
    y: (p.x - cx) * Math.sin(angle) + (p.y - cy) * Math.cos(angle) + label.position.y,
  }));
  return outline.map(shape => ({ outer: transform(shape.outer), holes: shape.holes.map(transform) }));
}

export interface SurfaceTextPart { label: SurfaceText; solid: Manifold; z: number; remainingMm?: number }

/** Code for a label that cannot be built where it is; the rest of the bin still builds. */
export const SURFACE_TEXT_ISSUE_CODE = "surface-text-placement";
/** Labels on tabs when no usable tab exists; fixed in Construction, not by moving text. */
export const SURFACE_TEXT_NEEDS_TAB_CODE = "surface-text-needs-tab";
export const SURFACE_TEXT_ISSUE_CODES: ReadonlySet<string> = new Set([SURFACE_TEXT_ISSUE_CODE, SURFACE_TEXT_NEEDS_TAB_CODE]);

/**
 * Build raised text or the material that replaces a shallow volume at the surface.
 *
 * A label that cannot be placed is skipped and reported as an error issue
 * instead of failing the whole build: the preview keeps showing the bin, and
 * export stays blocked because error issues block every printable export.
 */
export function buildSurfaceTexts(kernel: Kernel, spec: BinSpec, body: Manifold, layout?: BinLayout | null, quality?: BuildQuality): { parts: SurfaceTextPart[]; issues: ValidationIssue[] } {
  const { arena, CrossSection } = kernel;
  const supports = new Map<number, ReturnType<typeof body.slice>>();
  const labels = spec.surfaceTexts;
  const tabsAvailable = !labels.some(label => surfaceTextSurface(spec, label) === "label-tab") || labelTabSurfaces(spec).length > 0;
  const occupied: { label: SurfaceText; solid: Manifold; cap: Manifold; z: number }[] = [];
  const parts: SurfaceTextPart[] = [];
  const issues: ValidationIssue[] = [];
  const report = (label: SurfaceText, message: string) => {
    issues.push({ code: SURFACE_TEXT_ISSUE_CODE, severity: "error", message, surfaceTextIds: [label.id] });
  };
  const needsTab: SurfaceText[] = [];
  for (const label of labels) {
    let z = surfaceTextZ(spec, label);
    const onTab = surfaceTextSurface(spec, label) === "label-tab";
    if (onTab && !label.pocket && !tabsAvailable) {
      needsTab.push(label);
      continue;
    }
    if (onTab && label.orphanedTab) {
      report(label, `Text “${surfaceTextName(label)}” no longer has its original label tab. Restore that tab or move the label onto another tab in Layout.`);
      continue;
    }
    try {
      if (label.pocket && !quality) throw new Error("Rebuild the pocket before placing artwork.");
      const seat = label.pocket && quality ? artworkFloor(kernel, spec, layout ?? null, quality, label, body) : null;
      if (seat) z = seat.z;
      const work = seat?.body ?? body;
      const level = seat ? 0 : z;
      const local = seat ? { ...label, position: {x:0,y:0} } : label;
      const rings = surfaceTextOutline(local).flatMap(shape => [shape.outer, ...shape.holes]);
      const section = arena.track(new CrossSection(rings.map(ring => ring.map(p => [p.x, p.y] as [number, number])), "NonZero"));
      let support = seat ? undefined : supports.get(z);
      if (!support) {
        support = arena.track(work.slice(level - 0.00001));
        if (!seat) supports.set(z, support);
      }
      const exposed = seat || label.style === "deboss" || label.artwork
        ? arena.track(support.subtract(arena.track(work.slice(level+0.00001)))) : support;
      const usable = seat ? arena.track(exposed.intersect(seat.area)) : exposed;
      if (arena.track(section.subtract(usable)).area() > 0.001) {
        report(label, seat ? "Artwork must fit on the selected pocket floor. Recenter, resize or move it."
          : onTab ? `Text “${surfaceTextName(label)}” must fit on a label tab, clear of openings. Move it onto a tab in Layout or reduce its size.`
          : `Text “${surfaceTextName(label)}” must fit on the flat surface, clear of pockets and openings. Move it or reduce its size.`);
        // Offer only a shape that fits at this anchor. Shrinking cannot
        // repair a position over an opening, so allow retargeting instead.
        if (!onTab && !label.symbol) {
          const size = label.widthMm ?? label.sizeMm;
          for (let k = 0.95; k * size >= (label.artwork ? 0.2 : 2); k *= 0.85) {
            const [x,y] = [local.position.x,local.position.y];
            const candidate = arena.track(arena.track(section.scale(k)).translate([x*(1-k),y*(1-k)]));
            if (arena.track(candidate.subtract(usable)).area() <= 0.00001) {
              issues[issues.length-1].artworkFitScale = k;
              break;
            }
          }
        }
        continue;
      }
      const inset = label.style === "inset", deboss = label.style === "deboss";
      const down = inset || deboss;
      const extrude = (height:number, base:number) => arena.track(arena.track(section.extrude(height)).translate([0,0,base]));
      const localPrism = extrude(label.heightMm, level - (down ? label.heightMm : 0));
      const prism = seat ? seat.world(localPrism) : localPrism;
      const bodyOverlap = arena.track(prism.intersect(body));
      if (down && prism.volume() - bodyOverlap.volume() > 0.00001) {
        report(label, deboss ? "Engraving breaks through the surface. Reduce the depth or move it."
          : `Inset text “${surfaceTextName(label)}” exceeds the material below it. Reduce the inset depth or move it.`);
        continue;
      }
      const warning = (code:string, message:string, remainingMm?:number) =>
        issues.push({code, message, severity:"warning", surfaceTextIds:[label.id], remainingMm});
      let remainingMm: number | undefined;
      if (deboss) {
        // Find the first void anywhere below the ink, including screw and magnet holes.
        const bottom = work.boundingBox().min[2] - 1;
        const voids = arena.track(extrude(level-bottom-0.0001,bottom).subtract(work));
        const left = level - voids.boundingBox().max[2] - label.heightMm;
        if (!Number.isFinite(left) || left <= 0.00001) {
          report(label, "Engraving breaks through the surface. Reduce the depth or move it.");
          continue;
        }
        remainingMm = left;
        if (left < 1.2 - 0.00001) warning("artwork-thin-floor",
          `“${surfaceTextName(label)}” leaves only ${left.toFixed(2)} mm below the engraving. Aim for 1.2 mm.`, left);
      } else if (seat && !inset) {
        warning("artwork-seating", `“${surfaceTextName(label)}” rises ${label.heightMm} mm above the pocket floor and may interfere with seating. Choose Deboss or Inset for a flat seat.`);
      }
      if ((!down && bodyOverlap.volume() > 0.001) ||
          occupied.some(other => arena.track(prism.intersect(other.solid)).volume() > 0.001 ||
            ((down || other.label.style === "inset" || other.label.style === "deboss") && Math.abs(z - other.z) < 1e-5 &&
              arena.track((seat ? seat.world(extrude(0.01,0)) : extrude(0.01,z)).intersect(other.cap)).volume() > 0.00001))) {
        report(label, `Text “${surfaceTextName(label)}” overlaps another label or the bin walls. Move it or reduce its size.`);
        continue;
      }
      // Match the actual cap of a rotated/slanted tab to avoid a seam.
      const solid = down ? bodyOverlap : onTab
        ? arena.track(arena.track(arena.track(section.extrude(label.heightMm + 0.001)).translate([0, 0, z - 0.001])).subtract(body))
        : prism;
      if (solid.status() !== "NoError" || solid.isEmpty()) {
        report(label, `Could not build text “${surfaceTextName(label)}”.`);
        continue;
      }
      const printabilityIssue = surfaceTextPrintabilityIssue(label, section);
      if (printabilityIssue) issues.push(printabilityIssue);
      occupied.push({ label, solid, cap: seat ? seat.world(extrude(0.01,0)) : extrude(0.01,z), z });
      parts.push({ label, solid, z, remainingMm });
    } catch (cause) {
      // Unsupported glyphs and empty wording throw from the outline builder.
      report(label, cause instanceof Error ? cause.message : `Could not build text “${surfaceTextName(label)}”.`);
    }
  }
  if (needsTab.length) {
    // One Construction fix covers every stranded label, so report them together.
    const names = `Text “${surfaceTextName(needsTab[0])}”${needsTab.length > 1 ? ` and ${needsTab.length - 1} more label${needsTab.length > 2 ? "s" : ""}` : ""}`;
    const verb = needsTab.length > 1 ? "need" : "needs";
    let message;
    if (spec.labelTab) {
      const rimConsumesShelf = spec.labelTab.frontRim && labelTabSurfaces({ ...spec,
        labelTab: { ...spec.labelTab, frontRim: false } }).length > 0;
      message = `${names} ${verb} a label tab with a usable writing surface. ${rimConsumesShelf
        ? "Increase Tab depth or turn off Front rim in Construction."
        : "Reduce Recess, increase bin height, or choose another label-tab placement."}`;
    } else {
      message = `${names} ${verb} a label tab. ${spec.fill === "none"
        ? "Enable label tabs in Construction. Hollow bins place text on label tabs."
        : "Enable label tabs or change its Surface to Bin surface."}`;
    }
    issues.unshift({ code: SURFACE_TEXT_NEEDS_TAB_CODE, severity: "error", message, surfaceTextIds: needsTab.map(label => label.id) });
  }
  return { parts, issues };
}
