// SPDX-License-Identifier: GPL-3.0-only
// Adapted from Gridfinity Extended by ostat, revision 94d5a3e2d39e0b90894c042a255fc487cfcc9197.
// Arucious ported the Extended rim to Pocketry's Manifold geometry (2026-12-05).
// The pad_oversize bevel and clearance come from Jamie (vector76), MIT; see NOTICE.
// See NOTICE and client/public/licenses/GridfinityExtended-GPL-3.0.txt. Native Manifold port
// of per-cell receiving cavities in the stacking lip. Pocketry's existing foot profile
// and lip height are retained; this is not an Extended mesh.
import type { Manifold } from "manifold-3d";
import { cellCenterMm, occupiedCells } from "@shared/gridfinity/footprint";
import { binHeightMm, binTotalHeightMm, BASE_PROFILE_HEIGHT, BASE_TOP_RADIUS, STACKING_LIP_DEPTH } from "@shared/gridfinity/standard";
import type { Kernel } from "../manifold/runtime";
import type { WallSpec } from "./wall";
import { footprintOuterSection } from "./footprint-section";
import { roundedRectPolygon } from "./profiles";

/** Replace the upper continuous rim with cell-by-cell receiving relief.
 * Like Extended's frame_cavity/pad_oversize, rounded cell corners leave webs
 * where grid boundaries meet the perimeter. Native lower support and all standard foot dimensions
 * are preserved; the upper female taper has at least 0.25 mm radial clearance. */
export function notchedStackingLip(kernel: Kernel, spec: WallSpec, ordinary: Manifold, segments: number): Manifold {
  const { arena, Manifold } = kernel;
  const rim = binHeightMm(spec.heightUnits), top = binTotalHeightMm(spec.heightUnits, true);
  const start = rim + 2.5;
  const outer = footprintOuterSection(kernel, spec, segments);
  const inset = STACKING_LIP_DEPTH - .7;
  const inner = arena.track(outer.offset(-inset, "Round", 2, segments));
  const band = arena.track(outer.subtract(inner));
  const upper = arena.track(arena.track(band.extrude(top - start + .01)).translate([0, 0, start - .01]));
  const receiving: Manifold[] = [];
  const r0 = BASE_TOP_RADIUS - (BASE_PROFILE_HEIGHT - 2.6) + .25 - .01;
  const height = top - start + .51;
  const rings = [roundedRectPolygon(34 + 2 * r0, 34 + 2 * r0, r0, segments),
    roundedRectPolygon(34 + 2 * (r0 + height), 34 + 2 * (r0 + height), r0 + height, segments)];
  const cavity = arena.track(Manifold.hull(rings.flatMap((ring, i) => ring.map(([x, y]) => [x, y, start - .01 + i * height] as [number, number, number]))));
  for (const cell of occupiedCells(spec)) {
    const center = cellCenterMm(spec, cell);
    receiving.push(arena.track(cavity.translate([center.x, center.y, 0])));
  }
  const lower = arena.track(ordinary.trimByPlane([0, 0, -1], -start));
  const cutUpper = arena.track(upper.subtract(arena.track(Manifold.union(receiving))));
  return arena.track(lower.add(cutUpper));
}
