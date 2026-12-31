import { cellCenterMm, footprintOuterRingMm, occupiedCells } from "../shared/gridfinity/footprint";
import {
  BASE_BOTTOM_RADIUS, GRID_DIMENSIONS_MM, baseBottomDimensionsMm, binFootprintMm,
  gridPitchMm, standardCellSpan,
} from "../shared/gridfinity/standard";
import type { BinSpec } from "../shared/gridfinity/types";

/** Describe gaps inside the footprint, excluding the diagram's spare border. */
function describeGaps(spec: BinSpec): string {
  if (spec.footprint.kind !== "custom") return "";
  const { gridX, gridY } = spec;
  const occupied = new Set(spec.footprint.cells.map(({ x, y }) => y * gridX + x));
  const unit = spec.gridPitch === "full" ? "cell" : `${gridPitchMm(spec.gridPitch)} mm cell`;
  const gaps: string[] = [];
  // Model rows run northward. Read the drawing from the top left.
  for (let y = gridY - 1; y >= 0; y--) {
    const row = y === gridY - 1 ? "the top row" : y === 0 ? "the bottom row" : `row ${gridY - y} from the top`;
    for (let x = 0; x < gridX; x++) {
      if (occupied.has(y * gridX + x)) continue;
      const start = x;
      while (x + 1 < gridX && !occupied.has(y * gridX + x + 1)) x++;
      const count = x - start + 1;
      const singular = count === 1;
      const edge = start === 0 ? "leftmost" : x === gridX - 1 ? "rightmost" : null;
      const which = edge
        ? singular ? `the ${edge} ${unit}` : `the ${count} ${edge} ${unit}s`
        : singular ? `${unit} ${start + 1} from the left` : `${unit}s ${start + 1} through ${x + 1} from the left`;
      gaps.push(`In ${row}, ${which} ${singular ? "is" : "are"} open`);
    }
  }
  return gaps.length ? ". " + gaps.join(". ") + "." : "";
}

/** A top view in millimeters, shared by the catalog thumbnail and the design page. */
export function sampleFootprint(spec: BinSpec) {
  if (spec.flatBottom || spec.pegBottom || spec.arbitrarySizeMm) return null;

  const unit = GRID_DIMENSIONS_MM;
  const pitch = gridPitchMm(spec.gridPitch);
  const width = standardCellSpan(spec.gridX, spec.gridPitch);
  const length = standardCellSpan(spec.gridY, spec.gridPitch);
  // Align the upper left corner to a grid intersection. Keep a full spare cell
  // on all four sides, even when the last row or column is only partly used.
  const viewWidth = (Math.ceil(width) + 2) * unit;
  const viewHeight = (Math.ceil(length) + 2) * unit;
  const cx = unit + width * unit / 2;
  const cy = unit + length * unit / 2;
  const outline = footprintOuterRingMm(spec, 24)
    .map(({ x, y }) => `${(cx + x).toFixed(2)},${(cy - y).toFixed(2)}`).join(" ");
  const side = baseBottomDimensionsMm(binFootprintMm(1, spec.gridPitch));
  const feet = occupiedCells(spec).map(cell => {
    const { x, y } = cellCenterMm(spec, cell);
    return `<rect x="${cx + x - side / 2}" y="${cy - y - side / 2}" width="${side}" height="${side}" rx="${BASE_BOTTOM_RADIUS}"/>`;
  });
  const custom = spec.footprint.kind === "custom";
  const span = `${width} × ${length} cells${custom ? " overall" : ""}`;
  const description = `${feet.length} ${spec.gridPitch}-pitch ${feet.length === 1 ? "foot" : "feet"} spanning ${span} on a ${unit} mm grid`
    + describeGaps(spec);
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${viewWidth} ${viewHeight}">
  <title>${description}</title>
  <defs>
    <pattern id="grid" width="${unit}" height="${unit}" patternUnits="userSpaceOnUse">
      <rect x="1" y="1" width="${unit - 2}" height="${unit - 2}" rx="3" fill="#edf1f1" stroke="#94a5aa"/>
    </pattern>
  </defs>
  <rect width="100%" height="100%" fill="url(#grid)"/>
  <polygon points="${outline}" fill="#fff0d9" fill-opacity=".45" stroke="#913c12" stroke-width="1.4"/>
  <g fill="#c77446">${feet.join("")}</g>
</svg>`;
  return { svg, span, description, pitch, pitchName: spec.gridPitch, count: feet.length, viewWidth, viewHeight };
}
