import { BASE_TOP_RADIUS } from "@shared/gridfinity/standard";
import { binWidthMm, binLengthMm } from "@shared/gridfinity/bin-size";
import type { BinSpec } from "@shared/gridfinity/types";
import { roundedRectPolygon } from "./profiles";
import type { CrossSection } from "manifold-3d";
import type { Kernel } from "@/lib/manifold/kernel";
import type { recessedBorder } from "@shared/gridfinity/recessed-border";

/** A rectangular channel has two independently eased ends. Build both
 * profiles from the same straight sections used for the bin and material masks.
 * At the floor the opening contracts and the island expands, at the rim the
 * directions reverse. Extruding from the straight section keeps seams exact. */
export function channelProfile(
  kernel: Kernel,
  border: NonNullable<ReturnType<typeof recessedBorder>>,
  floorZ: number,
  spec: BinSpec,
  island: CrossSection,
) {
  const { arena, Manifold, CrossSection } = kernel;
  // Use the same corner resolution as the mating lid and the printed 1U gauge.
  const w = binWidthMm(spec) - 2 * border.edge, l = binLengthMm(spec) - 2 * border.edge;
  const opening = arena.track(new CrossSection([
    roundedRectPolygon(w, l, Math.min(BASE_TOP_RADIUS, w / 2, l / 2), 96),
  ]));
  function shape(section: CrossSection, side: number) {
    // Carry the opening cutter past the rim. Ending it exactly at the rim
    // can leave a zero-thickness cap when summed chamfer heights round down.
    // Continue the same slope so the opening at the rim stays unchanged.
    const overrun = side > 0 ? 0.02 : 0;
    const { min, max } = section.bounds();
    const taper = (h: number, spread: number) => arena.track(section.extrude(h, 0, 0, [
      1 + 2 * spread / (max[0] - min[0]), 1 + 2 * spread / (max[1] - min[1]),
    ]));
    const start = floorZ + border.floor;
    const straight = (side > 0 ? border.channelDepth : border.depth) - border.floor - border.opening;
    const pieces = [arena.track(arena.track(section.extrude(straight + (border.opening ? 0 : overrun))).translate([0, 0, start]))];
    if (border.floor) {
      const down = arena.track(taper(border.floor, -side * border.floor).mirror([0, 0, 1]));
      pieces.push(arena.track(down.translate([0, 0, start])));
    }
    if (border.opening) {
      const height = border.opening + overrun;
      const up = taper(height, side * height);
      pieces.push(arena.track(up.translate([0, 0, start + straight])));
    }
    return arena.track(Manifold.union(pieces));
  }
  return { opening: shape(opening, 1), island: shape(island, -1) };
}
