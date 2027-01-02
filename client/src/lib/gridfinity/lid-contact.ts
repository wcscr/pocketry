import type { CrossSection, Manifold } from "manifold-3d";
import type { BinSpec } from "@shared/gridfinity/types";
import { binLengthMm, binWidthMm } from "@shared/gridfinity/bin-size";
import { LID_GUIDE_GAP_MM, LID_ROOF_MM, recessedBorder } from "@shared/gridfinity/recessed-border";
import { BASE_TOP_RADIUS } from "@shared/gridfinity/standard";
import type { Kernel } from "@/lib/manifold/kernel";
import { roundedRectPolygon } from "./profiles";

/** One centered contact on short runs. On long edges, keep a center pair for
 * the fit strip and space the other contacts symmetrically away from corners. */
function contactLayout(span: number) {
  if (span < 60) return { length: 5, flat: 1.5, offsets: [0] };
  if (span < 180) return { length: 10, flat: 4, offsets: [0] };
  const reach = span / 2 - 45;
  const count = Math.ceil(reach / 110);
  const offsets = Array.from({ length: 2 * count + 1 }, (_, i) => (i - count) * reach / count);
  return { length: 15, flat: 7, offsets };
}

/** The full projection lasts for 1.2 mm in Z. Ramp down in both directions
 * and blend the ends into the outer guide wall. The hull overlaps the guide. */
function ribPair(kernel: Kernel, span: number, halfOpening: number, z: number, rotation: number, interference: number) {
  const { arena, Manifold } = kernel;
  const { length, flat, offsets } = contactLayout(span);
  const points: [number, number, number][] = [];
  const wall = halfOpening - LID_GUIDE_GAP_MM;
  for (let x = -length / 2; x <= length / 2; x += 0.125) {
    const t = Math.max(0, (2 * Math.abs(x) - flat) / (length - flat));
    const rise = (LID_GUIDE_GAP_MM + interference) * (1 - t * t);
    for (const [height, scale] of [[1.2, 0], [1.6, 0.72], [2, 1], [3.2, 1], [3.6, 0.72], [4, 0]]) {
      points.push([x, wall + rise * scale, z + height]);
    }
    points.push([x, wall - 0.45, z + 1.2], [x, wall - 0.45, z + 4]);
  }
  const rib = arena.track(Manifold.hull(points));
  const ribs: Manifold[] = [];
  for (const offset of offsets) {
    const placed = arena.track(rib.translate([offset, 0, 0]));
    for (const angle of [rotation, rotation + 180]) ribs.push(arena.track(placed.rotate([0, 0, angle])));
  }
  return ribs;
}

/** Print roof down. The shoulder bears on the rim. The guide clears the
 * channel floor and has a 0.6 mm lead-in on both sides of the free end. */
export function buildContactLid(kernel: Kernel, spec: BinSpec, roof: Manifold, outer: CrossSection) {
  const { arena, Manifold, CrossSection } = kernel;
  const { edge, channelDepth: depth, width } = recessedBorder(spec)!;
  const w = binWidthMm(spec), l = binLengthMm(spec);
  const { headroomMm: height, ribInterferenceMm = 0 } = spec.recessedBorder!.lid!;
  const z = LID_ROOF_MM + height;
  const gap = LID_GUIDE_GAP_MM;
  const lead = 0.6;
  const straight = depth - gap - lead;
  const guideInset = edge + gap;
  const insideInset = edge + width - gap;
  const section = (inset: number, radius: number) =>
    arena.track(new CrossSection([roundedRectPolygon(w - 2 * inset, l - 2 * inset, radius, 96)]));
  const guide = section(guideInset, BASE_TOP_RADIUS - gap);
  const inside = section(insideInset, gap);
  const wall = (profile: CrossSection, h: number, start: number) =>
    arena.track(arena.track(arena.track(profile.subtract(inside)).extrude(h)).translate([0, 0, start]));
  const taper = (profile: CrossSection, inset: number, offset: number) =>
    arena.track(arena.track(profile.extrude(lead, 0, 0, [
      1 + 2 * offset / (w - 2 * inset), 1 + 2 * offset / (l - 2 * inset),
    ])).translate([0, 0, z + straight]));
  const tip = arena.track(taper(guide, guideInset, -lead).subtract(taper(inside, insideInset, lead)));
  return arena.track(Manifold.union([
    roof, wall(outer, height, LID_ROOF_MM), wall(guide, straight, z), tip,
    ...ribPair(kernel, w, l / 2 - edge, z, 0, ribInterferenceMm),
    ...ribPair(kernel, l, w / 2 - edge, z, 90, ribInterferenceMm),
  ]));
}
