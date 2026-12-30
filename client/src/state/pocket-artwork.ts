import type { BinDoc } from "@shared/gridfinity/history";
import { transformPointPlacement, untransformPointPlacement, type CutoutPlacement } from "@shared/gridfinity/cutout";
import { normalizeSurfaceTextRotation, type SurfaceText } from "@shared/gridfinity/surface-text";

/** Mark offsets rotate with their host, while the heading can be pinned to
 * the bin. Mirroring the object must never reverse the actual glyphs. */
function move(label: SurfaceText, from: CutoutPlacement, to: CutoutPlacement): SurfaceText {
  const delta = to.rotationDeg - from.rotationDeg;
  // Reflect the anchor in the pocket's local frame, never the lettering.
  const local = untransformPointPlacement(label.position, from);
  const position = transformPointPlacement(local, to);
  return {
    ...label,
    position,
    rotationDeg: label.pocket?.upright ? label.rotationDeg : normalizeSurfaceTextRotation(label.rotationDeg + delta),
  };
}

export function followPocketArtwork(before: BinDoc, after: BinDoc): BinDoc {
  if (before.cutouts === after.cutouts || !after.spec.surfaceTexts.some((l) => l.pocket)) return after;
  const surfaceTexts = after.spec.surfaceTexts.map((label) => {
    if (!label.pocket) return label;
    const from = before.cutouts.find((c) => c.id === label.pocket!.id);
    const to = after.cutouts.find((c) => c.id === label.pocket!.id);
    const previous = before.spec.surfaceTexts.find((l) => l.id === label.id);
    // A footprint resize can already translate both pockets and artwork.
    if (
      !from ||
      !to ||
      !previous ||
      previous.position.x !== label.position.x ||
      previous.position.y !== label.position.y ||
      (from.position.x === to.position.x && from.position.y === to.position.y && from.rotationDeg === to.rotationDeg
        && from.mirrored === to.mirrored)
    )
      return label;
    return move(label, from, to);
  });
  return { ...after, spec: { ...after.spec, surfaceTexts } };
}

export function copyPocketArtwork(doc: BinDoc, copies: [string, CutoutPlacement][]) {
  const extra = copies.flatMap(([sourceId, copy]) =>
    doc.spec.surfaceTexts
      .filter((l) => l.pocket?.id === sourceId)
      .map((l) => ({
        ...move(l, doc.cutouts.find((c) => c.id === sourceId)!, copy),
        id: crypto.randomUUID(),
        pocket: { ...l.pocket!, id: copy.id },
      })),
  );
  if (!extra.length) return doc.spec;
  return { ...doc.spec, surfaceTexts: [...doc.spec.surfaceTexts, ...extra] };
}
