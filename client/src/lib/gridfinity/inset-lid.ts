import type { BinSpec } from "@shared/gridfinity/types";
import { binLengthMm, binWidthMm } from "@shared/gridfinity/bin-size";
import { BASE_TOP_RADIUS } from "@shared/gridfinity/standard";
import {
  insetLidError,
  LID_REVEAL_MM,
  LID_ROOF_MM,
  LID_ENGRAVING_MM,
  LID_SKIRT_MM,
  recessedBorder,
} from "@shared/gridfinity/recessed-border";
import type { Kernel } from "@/lib/manifold/kernel";
import { artworkOutline } from "@shared/gridfinity/artwork";
import { normalizeOutline, outlineBounds } from "@/lib/geometry/outline";
import { buildContactLid } from "./lid-contact";
import { roundedRectPolygon } from "./profiles";

/** Roof on the bed. Only the ribbed variant seats directly on the rim. */
export function buildInsetLid(kernel: Kernel, spec: BinSpec, strip = false) {
  const error = insetLidError(spec);
  if (error) throw new Error(error);
  const { arena, CrossSection, Manifold } = kernel;
  const { edge, channelDepth: depth, floor } = recessedBorder(spec)!;
  const { headroomMm, clearanceMm } = spec.recessedBorder!.lid!;
  const w = binWidthMm(spec),
    l = binLengthMm(spec);
  const section = (inset: number, radius: number) =>
    arena.track(new CrossSection([roundedRectPolygon(w - 2 * inset, l - 2 * inset, radius, 96)]));
  const outer = section(0, BASE_TOP_RADIUS);
  let roof = arena.track(outer.extrude(LID_ROOF_MM));
  const engraving = spec.recessedBorder!.lid!.engraving;
  if (engraving && !strip) {
    const outline = normalizeOutline(artworkOutline(engraving.artwork.data));
    const bounds = outlineBounds(outline);
    if (!bounds) throw new Error("The lid logo has no printable area.");
    const scale = engraving.widthMm / (bounds.maxX - bounds.minX);
    const height = (bounds.maxY - bounds.minY) * scale;
    if (!Number.isFinite(height) || height < 0.2 || engraving.widthMm > w - 2 * BASE_TOP_RADIUS || height > l - 2 * BASE_TOP_RADIUS)
      throw new Error("Resize the logo to fit inside the lid corners.");
    const cx = (bounds.maxX + bounds.minX) / 2;
    const cy = (bounds.maxY + bounds.minY) / 2;
    // The finished lid flips about X. Mirror Y for the build plate and
    // reverse the reflected rings to preserve positive outer winding.
    const paths = outline.flatMap(s => [s.outer, ...s.holes]).map(ring =>
      ring.map(p => [(p.x - cx) * scale, (cy - p.y) * scale] as [number, number]).reverse());
    const mark = arena.track(new CrossSection(paths, "NonZero"));
    if (mark.isEmpty()) throw new Error("The lid logo has no printable area.");
    const cutter = arena.track(arena.track(mark.extrude(LID_ENGRAVING_MM + 0.1)).translate([0, 0, -0.1]));
    roof = arena.track(roof.subtract(cutter));
  }
  const { contactRibs } = spec.recessedBorder!.lid!;
  let solid;
  if (contactRibs) {
    solid = buildContactLid(kernel, spec, roof, outer);
  } else {
    const shell = arena.track(outer.subtract(section(LID_SKIRT_MM, BASE_TOP_RADIUS - LID_SKIRT_MM)));
    const guide = edge + clearanceMm;
    // The bin wall's inside corners keep the full 3.75 mm radius. Offset from
    // that actual opening, including around the corners.
    const outside = section(guide, BASE_TOP_RADIUS - clearanceMm);
    const inside = section(guide + LID_SKIRT_MM, BASE_TOP_RADIUS - clearanceMm - LID_SKIRT_MM);
    const skirt = arena.track(outside.subtract(inside));
    const wall = (ring: typeof outer, height: number) =>
      arena.track(arena.track(ring.extrude(height)).translate([0, 0, LID_ROOF_MM]));
    const straight = headroomMm + depth - floor;
    const parts = [roof, wall(shell, headroomMm - LID_REVEAL_MM), wall(skirt, straight)];
    if (floor) {
      // The channel chamfer contracts along both axes at the corners. Ease
      // the outside of the skirt there while keeping a flat seating face.
      const taper = arena.track(outside.extrude(floor, 0, 0, [
        1 - floor / (w - 2 * guide), 1 - floor / (l - 2 * guide),
      ]));
      const tip = arena.track(taper.subtract(arena.track(inside.extrude(floor))));
      parts.push(arena.track(tip.translate([0, 0, LID_ROOF_MM + straight])));
    }
    solid = arena.track(Manifold.union(parts));
  }
  if (strip) {
    // Span the shorter axis so both opposing guides engage in a single print.
    const stripWidth = contactRibs ? 18 : 14;
    const size: [number, number, number] = [
      w >= l ? stripWidth : w + 2,
      w >= l ? l + 2 : stripWidth,
      2 * (headroomMm + depth + LID_ROOF_MM + 1),
    ];
    solid = arena.track(solid.intersect(arena.track(Manifold.cube(size, true))));
  }
  if (solid.isEmpty() || solid.status() !== "NoError") throw new Error("Could not build the inset lid.");
  return solid;
}
