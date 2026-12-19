import { serializeProjectFile, type ProjectDoc } from "@shared/gridfinity/project";
import type { BinSpec } from "@shared/gridfinity/types";

/** Keep readable names while removing path separators and unsafe filename characters. */
export function exportFilePart(value: string): string {
  return value.trim()
    .replace(/[^\p{L}\p{N}._-]+/gu, "-")
    .replace(/^[.-]+|[.-]+$/g, "")
    .slice(0, 80)
    .replace(/[.-]+$/g, "");
}

export function binSizeLabel(spec: BinSpec): string {
  if (spec.arbitrarySizeMm) return `${spec.arbitrarySizeMm.width}x${spec.arbitrarySizeMm.length}x${Number((spec.heightUnits * 7).toFixed(6))}mm`;
  return `${spec.gridX}x${spec.gridY}x${spec.heightUnits}${
    spec.gridPitch === "full" ? "" : `-${spec.gridPitch}`
  }${spec.footprint.kind === "custom" ? `-custom-${spec.footprint.cells.length}cell` : ""}`;
}

export interface ProjectExport {
  baseName: string;
  backup: Blob;
}

export function exportBaseName(
  spec: BinSpec,
  projectName: string | null,
  variant = "",
  date = new Date(),
): string {
  const pad = (value: number, width = 2) => String(value).padStart(width, "0");
  // Local date/time is recognizable beside the user's other downloads; include
  // milliseconds so repeated exports do not normally reuse a filename.
  const stamp = `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}_${pad(date.getHours())}-${pad(date.getMinutes())}-${pad(date.getSeconds())}-${pad(date.getMilliseconds(), 3)}`;
  return [
    exportFilePart(projectName ?? ""),
    `bin-${binSizeLabel(spec)}`,
    exportFilePart(variant),
    stamp,
  ].filter(Boolean).join("-");
}

export function prepareProjectExport(
  doc: ProjectDoc,
  projectName: string | null,
  variant = "",
  date = new Date(),
): ProjectExport {
  return {
    baseName: exportBaseName(doc.spec, projectName, variant, date),
    backup: new Blob([JSON.stringify(serializeProjectFile({ ...doc, ...(projectName?.trim() ? { name: projectName.trim().slice(0, 80) } : {}) }), null, 2)], { type: "application/json" }),
  };
}
