import { z } from "zod";
import type { Outline } from "../geometry/types";
import type { CutoutPlacement } from "./cutout";
import { canMatchBorder, recessedBorder } from "./recessed-border";
import type { BinSpec } from "./types";
import type { BinMaterials } from "./materials";
import type { SurfaceText } from "./surface-text";

// A bounded, immutable outline string keeps undo entries cheap. Never store or
// render SVG markup from projects. Validate coordinates again on file import.
const parsed = new Map<string, Outline>();
const point = z
  .object({ x: z.number().finite().min(-10000).max(10000), y: z.number().finite().min(-10000).max(10000) })
  .strict();
const ring = z.array(point).min(3).max(10000);
const outline = z
  .array(z.object({ outer: ring, holes: z.array(ring).max(512) }).strict())
  .min(1)
  .max(512);
export function artworkOutline(data: string): Outline {
  const cached = parsed.get(data);
  if (cached) return cached;
  if (data.length > 500000) throw new Error("Simplify this logo before importing.");
  const result = outline.parse(JSON.parse(data));
  for (const part of result) {
    for (const points of [part.outer, ...part.holes]) {
      const twiceArea = points.reduce((sum, p, i) => {
        const next = points[(i + 1) % points.length];
        return sum + p.x * next.y - p.y * next.x;
      }, 0);
      if (Math.abs(twiceArea) < 1e-12) throw new Error("Use closed outlines with a nonzero area.");
    }
  }
  if (parsed.size >= 16) parsed.delete(parsed.keys().next().value!);
  parsed.set(data, result);
  return result;
}
export const artworkSchema = z
  .object({
    name: z.string().trim().min(1).max(150),
    data: z.string().refine((value) => {
      try {
        artworkOutline(value);
        return true;
      } catch {
        return false;
      }
    }, "Invalid logo outline. Simplify the SVG and retry."),
  })
  .strict();
export type Artwork = z.infer<typeof artworkSchema>;

/** Matched floors share the channel material only while the link is active. */
export function artworkColor(
  label: SurfaceText, spec: BinSpec, m: BinMaterials, fallback: string, cutouts: readonly CutoutPlacement[],
): string {
  if (label.ink !== "surface") return label.ink ?? spec.textColor ?? fallback;
  if (label.pocket) {
    const host = cutouts.find(c => c.id === label.pocket?.id);
    if (host?.matchBorderDepth && canMatchBorder(host) && recessedBorder(spec) && m.recessFloorColor) {
      return m.recessFloorColor;
    }
    return m.colorPocketFloors ? m.pocketFloorColor : m.binColor;
  }
  if (label.surface === "label-tab") return m.labelBackgroundColor ?? m.binColor;
  if (spec.recessedBorder?.enabled) return m.raisedTopColor ?? (m.colorStackingRim ? m.stackingRimColor : m.binColor);
  return m.binColor;
}
