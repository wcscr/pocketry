import { compartmentsEnabled } from "@shared/gridfinity/compartments";
import type { BinSpec } from "@shared/gridfinity/types";

/** Describe hollow samples by their interior rather than their absent cutouts. */
export function hollowBinSummary(spec: BinSpec): string {
  const { rows, columns } = spec.compartments;
  return compartmentsEnabled(spec) && rows * columns > 1 ? `${rows * columns} compartments` : "Open interior";
}
