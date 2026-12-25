import { DEFAULT_BIN_MATERIALS } from "@shared/gridfinity/materials";
import { PROJECT_SCHEMA_VERSION, type ProjectDoc } from "@shared/gridfinity/project";
import { parseBinSpec } from "@shared/gridfinity/types";
import { createBasicPocket } from "./basic-shape";

/** A T-shaped channel splits a square into three islands. A shorter notch
 * reaches only one edge, and the ordinary pockets retain independent depths. */
export function recessedExample(): ProjectDoc {
  const spec = parseBinSpec({ gridX: 2, gridY: 2, heightUnits: 4, fill: "solid",
    recessedBorder: { enabled: true, widthMm: 5, depthMm: 8, fullDepth: false } });
  const doc: ProjectDoc = { schemaVersion: PROJECT_SCHEMA_VERSION, spec,
    materials: { ...DEFAULT_BIN_MATERIALS, binColor: "#304260", stackingRimColor: "#b5ded6", pocketFloorColor: "#304260" },
    shapes: [], cutouts: [], fingerHoles: [] };
  const rect = (name: string, x: number, y: number, w: number, h: number, depth?: number) => {
    const { shape, cutout } = createBasicPocket("rectangle", { x, y }, { x: x + w, y: y + h }, "rect-" + doc.shapes.length)!;
    doc.shapes.push({ ...shape, name });
    doc.cutouts.push({ ...cutout, depth: { mode: "mm", value: depth ?? 8 },
      ...(depth === undefined && { matchBorderDepth: true }) });
  };
  rect("Cross channel", -36, -8, 72, 8);
  rect("Branch channel", -4, -1, 8, 37);
  rect("Edge notch", -36, -25, 12, 8);
  rect("Interior pocket", -10, -28, 20, 14, 6);
  rect("Shallow pocket", -27, 9, 15, 15, 4);
  rect("Deep pocket", 12, 5, 15, 24, 7);
  return doc;
}
