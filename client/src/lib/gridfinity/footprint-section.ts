import { borderError, recessedBorder } from "@shared/gridfinity/recessed-border";
import type { BinSpec } from "@shared/gridfinity/types";
import type { CrossSection } from "manifold-3d";

import {
  footprintInteriorRingMm,
  footprintOuterRingMm,
  type FootprintSpec,
} from "@shared/gridfinity/footprint";

import type { Kernel } from "@/lib/manifold/runtime";

/** Use one offset for the solid, printable colors and the surface test.
 * A concave footprint may leave several raised sections on a common base. */
export function raisedSection(kernel: Kernel, spec: BinSpec, segments: number): CrossSection {
  const border = recessedBorder(spec);
  const error = borderError(spec);
  if (error || !border) throw new Error(error ?? "Enable the recessed border.");
  const outer = footprintOuterSection(kernel, spec, segments);
  const raised = kernel.arena.track(outer.offset(-border.inset, "Round", 2, segments));
  if (raised.isEmpty()) throw new Error("Reduce the recessed border width to leave a raised surface.");
  return raised;
}

function sectionFromRing(kernel: Kernel, ring: ReturnType<typeof footprintOuterRingMm>): CrossSection {
  return kernel.arena.track(
    new kernel.CrossSection([
      ring.map(({ x, y }) => [x, y] as [number, number]),
    ]),
  );
}

export function footprintOuterSection(
  kernel: Kernel,
  spec: FootprintSpec,
  circularSegments: number,
): CrossSection {
  return sectionFromRing(kernel, footprintOuterRingMm(spec, circularSegments));
}

export function footprintInteriorSection(
  kernel: Kernel,
  spec: FootprintSpec,
  circularSegments: number,
): CrossSection {
  return sectionFromRing(kernel, footprintInteriorRingMm(spec, circularSegments));
}
