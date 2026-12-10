// SPDX-License-Identifier: GPL-3.0-only
// Adapted from Gridfinity Extended by ostat, revision 94d5a3e2d39e0b90894c042a255fc487cfcc9197.
// Arucious ported the Extended geometry to Pocketry's Manifold kernel in December 2026.
// The crush profile uses Pocketry’s existing Gridfinity Rebuilt (MIT) ribbed circle.
// See NOTICE and client/public/licenses/GridfinityExtended-GPL-3.0.txt. Native Manifold port:
// side-entry magnets with a retaining skin and optional removal relief. Pocketry's
// existing foot profile is retained; this is not an Extended mesh.
import type { Manifold } from "manifold-3d";
import { DEFAULT_REFINED_MAGNETS, REFINED_MAGNET_HEIGHT_ALLOWANCE_MM, type RefinedMagnetSettings } from "@shared/gridfinity/construction";
import { refinedMagnetPlacements, REFINED_ENTRY_LENGTH_MM, REFINED_RELEASE_EXTENSION_MM } from "@shared/gridfinity/refined-magnet-placement";
import type { Kernel } from "../manifold/runtime";
import { ribbedCirclePolygon } from "./profiles";
import type { GridSize } from "./base";

/** Local +X side entry and -X extraction access. The skin remains under the
 * magnet; easy release opens only a small tool-access strip beside it. */
export function refinedMagnetCutter(kernel: Kernel, settings: RefinedMagnetSettings = DEFAULT_REFINED_MAGNETS,
  segments = 64): Manifold {
  const { arena, Manifold, CrossSection } = kernel;
  const radius = settings.diameterMm / 2;
  const cavityHeight = settings.thicknessMm + REFINED_MAGNET_HEIGHT_ALLOWANCE_MM;
  const top = settings.captiveHeightMm + cavityHeight;
  const section = arena.track(new CrossSection([ribbedCirclePolygon(radius, radius - settings.crushDepthMm, 8, segments)]));
  const bore = arena.track(arena.track(section.extrude(cavityHeight)).translate([0, 0, settings.captiveHeightMm]));
  const entry = arena.track(arena.track(Manifold.cube([REFINED_ENTRY_LENGTH_MM, settings.diameterMm, cavityHeight]))
    .translate([0, -radius, settings.captiveHeightMm]));
  const pieces = [bore, entry];
  if (settings.easyRelease === "auto") {
    // Two-millimetre removal slot, rounded in plan; its roof slopes down at
    // the outer end instead of leaving an unsupported horizontal recess.
    const end = radius + REFINED_RELEASE_EXTENSION_MM;
    const start = radius * .4;
    const rectangle = arena.track(arena.track(CrossSection.square([end - 1 - start, 2])).translate([start, -1]));
    const cap = arena.track(arena.track(CrossSection.circle(1, segments)).translate([end - 1, 0]));
    const releaseSection = arena.track(rectangle.add(cap));
    let relief = arena.track(arena.track(releaseSection.extrude(top + .01)).translate([0, 0, -.01]));
    const slope = top / REFINED_RELEASE_EXTENSION_MM, norm = Math.hypot(slope, 1);
    relief = arena.track(relief.trimByPlane([-slope / norm, 0, -1 / norm], -slope * end / norm));
    pieces.push(arena.track(relief.rotate([0, 0, 180])));
  }
  return arena.track(Manifold.union(pieces));
}

/** Corner-only means exposed convex corners, including connected custom masks.
 * Each entry points toward an exposed side of its own socket. */
export function refinedMagnetCutters(kernel: Kernel, grid: GridSize,
  settings: RefinedMagnetSettings, segments: number): Manifold | null {
  if (grid.gridPitch && grid.gridPitch !== "full") return null;
  const { arena, Manifold } = kernel;
  const cluster = refinedMagnetCutter(kernel, settings, segments);
  const pieces: Manifold[] = [];
  for (const { x, y, angle } of refinedMagnetPlacements(grid, settings)) {
    pieces.push(arena.track(arena.track(cluster.rotate([0, 0, angle])).translate([x, y, 0])));
  }
  return pieces.length ? arena.track(Manifold.union(pieces)) : null;
}
