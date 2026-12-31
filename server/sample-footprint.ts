import { cellCenterMm, footprintOuterRingMm, occupiedCells } from "../shared/gridfinity/footprint";
import {
  BASE_BOTTOM_RADIUS, GRID_DIMENSIONS_MM, baseBottomDimensionsMm, binFootprintMm,
  gridPitchMm, standardCellSpan,
} from "../shared/gridfinity/standard";
import type { BinSpec } from "../shared/gridfinity/types";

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
  const description = `${feet.length} ${spec.gridPitch}-pitch ${feet.length === 1 ? "foot" : "feet"} spanning ${span} on a ${unit} mm grid`;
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
