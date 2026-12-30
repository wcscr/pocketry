import type { BinSpec } from "@shared/gridfinity/types";
import { binLengthMm, binWidthMm } from "@shared/gridfinity/bin-size";
import { BASE_TOP_RADIUS } from "@shared/gridfinity/standard";
import {
  insetLidError,
  LID_REVEAL_MM,
  LID_ROOF_MM,
  LID_SKIRT_MM,
  recessedBorder,
} from "@shared/gridfinity/recessed-border";
import type { Kernel } from "@/lib/manifold/kernel";
import { roundedRectPolygon } from "./profiles";

/** Roof on the bed. The skirt lands on the floor of the recess. The outside
 * wall stops short of the decorative band, even when fully seated. */
export function buildInsetLid(kernel: Kernel, spec: BinSpec, strip = false) {
  const error = insetLidError(spec);
  if (error) throw new Error(error);
  const { arena, CrossSection, Manifold } = kernel;
  const { edge, depth } = recessedBorder(spec)!;
  const { headroomMm, clearanceMm } = spec.recessedBorder!.lid!;
  const w = binWidthMm(spec),
    l = binLengthMm(spec);
  const section = (inset: number, radius: number) =>
    arena.track(new CrossSection([roundedRectPolygon(w - 2 * inset, l - 2 * inset, radius, 96)]));
  const outer = section(0, BASE_TOP_RADIUS);
  const roof = arena.track(outer.extrude(LID_ROOF_MM));
  const shell = arena.track(outer.subtract(section(LID_SKIRT_MM, BASE_TOP_RADIUS - LID_SKIRT_MM)));
  const guide = edge + clearanceMm;
  // The bin wall's inside corners keep the full 3.75 mm radius. Offset from
  // that actual opening, including around the corners.
  const skirt = arena.track(
    section(guide, BASE_TOP_RADIUS - clearanceMm).subtract(
      section(guide + LID_SKIRT_MM, BASE_TOP_RADIUS - clearanceMm - LID_SKIRT_MM),
    ),
  );
  const wall = (ring: typeof outer, height: number) =>
    arena.track(arena.track(ring.extrude(height)).translate([0, 0, LID_ROOF_MM]));
  let solid = arena.track(
    Manifold.union([roof, wall(shell, headroomMm - LID_REVEAL_MM), wall(skirt, headroomMm + depth)]),
  );
  if (strip) {
    // Span the shorter axis so both opposing guides engage in a single print.
    const size: [number, number, number] = [
      w >= l ? 14 : w + 2,
      w >= l ? l + 2 : 14,
      2 * (headroomMm + depth + LID_ROOF_MM + 1),
    ];
    solid = arena.track(solid.intersect(arena.track(Manifold.cube(size, true))));
  }
  if (solid.isEmpty() || solid.status() !== "NoError") throw new Error("Could not build the inset lid.");
  return solid;
}
