import { binFootprintMm, binHeightMm, gridPitchMm, type GridPitch } from "./standard";
import type { BinSpec } from "./types";

export interface BinSizeSpec {
  gridX: number;
  gridY: number;
  gridPitch?: GridPitch;
  arbitrarySizeMm?: { width: number; length: number } | null;
}

/** A saved notch preference takes effect only on standard full-pitch Gridfinity rims. */
export function supportsLipNotches(spec: Pick<BinSizeSpec, "gridPitch" | "arbitrarySizeMm"> & { lip?: BinSpec["lip"] }): boolean {
  return spec.lip !== "none" && (spec.gridPitch ?? "full") === "full" && !spec.arbitrarySizeMm;
}

/** Actual outer size, without the Gridfinity gap being applied to explicit mm sizes. */
export function binWidthMm(spec: BinSizeSpec): number {
  return spec.arbitrarySizeMm?.width ?? binFootprintMm(spec.gridX, spec.gridPitch);
}
export function binLengthMm(spec: BinSizeSpec): number {
  return spec.arbitrarySizeMm?.length ?? binFootprintMm(spec.gridY, spec.gridPitch);
}

/** Enter mm mode without moving pockets or changing the body. Grid choices are retained. */
export function arbitrarySizePatch(spec: BinSpec): Partial<BinSpec> | null {
  if (spec.footprint.kind !== "rectangle") return null;
  return { arbitrarySizeMm: { width: binWidthMm(spec), length: binLengthMm(spec) },
    flatBottom: !spec.pegBottom, autoFlatBottom: !spec.pegBottom && (spec.autoFlatBottom || !spec.flatBottom),
    magnetHoles: false, magnetCrushRibs: false, screwHoles: false };
}

/** Return the exact grid cell count for a physical mm span at `gridPitch`, or null if non-integral. */
export function gridCellsForMm(sizeMm: number, gridPitch: GridPitch): number | null {
  const exact = (sizeMm + 0.5) / gridPitchMm(gridPitch);
  const cells = Math.round(exact);
  return cells >= 1 && Math.abs(exact - cells) <= 1e-7 ? cells : null;
}

/** Return to an exactly representable grid, undoing only the automatically applied flat bottom. */
export function gridSizeFromArbitrary(spec: BinSpec, gridPitch: GridPitch): Pick<BinSpec, "gridX" | "gridY" | "gridPitch" | "arbitrarySizeMm" | "flatBottom" | "autoFlatBottom"> | null {
  const gridX = gridCellsForMm(binWidthMm(spec), gridPitch);
  const gridY = gridCellsForMm(binLengthMm(spec), gridPitch);
  if (gridX === null || gridY === null || spec.heightUnits < 1 || Math.abs(binHeightMm(spec.heightUnits) / 3.5 - Math.round(binHeightMm(spec.heightUnits) / 3.5)) > 1e-7) return null;
  return { gridX, gridY, gridPitch, arbitrarySizeMm: null,
    flatBottom: spec.autoFlatBottom ? false : spec.flatBottom, autoFlatBottom: false };
}
