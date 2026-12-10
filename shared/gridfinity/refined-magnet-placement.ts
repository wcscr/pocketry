// SPDX-License-Identifier: GPL-3.0-only
// Placement for Pocketry’s Gridfinity Extended side-entry port. See NOTICE.
import type { RefinedMagnetSettings } from "./construction";
import { cellCenterMm, occupiedCells, type FootprintSpec } from "./footprint";

export const REFINED_ENTRY_LENGTH_MM = 8;
export const REFINED_RELEASE_EXTENSION_MM = 2.5;

/** Shared by the mesh cutter and the editor's magnet roof check. */
export function* refinedMagnetPlacements(grid: FootprintSpec, settings: RefinedMagnetSettings) {
  if (grid.gridPitch && grid.gridPitch !== "full") return;
  const cells = occupiedCells(grid), occupied = new Set(cells.map(c => `${c.x},${c.y}`));
  for (const cell of cells) {
    const center = cellCenterMm(grid, cell);
    for (const [sx, sy] of [[1, 1], [-1, 1], [-1, -1], [1, -1]] as const) {
      if (settings.cornerOnly && (occupied.has(`${cell.x + sx},${cell.y}`) || occupied.has(`${cell.x},${cell.y + sy}`))) continue;
      const rightAngle = sx === 1 ? sy === 1 ? 90 : 0 : sy === 1 ? 180 : 270;
      const angle = rightAngle - (settings.sideAccess === "left" ? 90 : 0);
      yield { x: center.x + 13 * sx, y: center.y + 13 * sy, angle };
    }
  }
}
