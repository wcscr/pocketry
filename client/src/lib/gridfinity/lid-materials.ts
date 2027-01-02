import type { BinSpec } from "@shared/gridfinity/types";
import type { BinMaterials } from "@shared/gridfinity/materials";
import { LID_ROOF_MM, recessedBorder } from "@shared/gridfinity/recessed-border";
import type { Kernel } from "../manifold/kernel";
import { extractPrintableMeshData } from "../mesh/mesh-data";
import { writeThreeMf, type ThreeMfObject } from "../mesh/threemf";
import { buildInsetLid } from "./inset-lid";
import { buildWallSection } from "./wall";

/** In print orientation the reveal ends at the shoulder. Keep the entire
 * tapered guide and its contact ribs in body material. */
export function buildLidParts(kernel: Kernel, spec: BinSpec, thicknessMm?: number) {
  const solid = buildInsetLid(kernel, spec);
  const border = recessedBorder(spec)!;
  if (!border.bandOnLid || !thicknessMm) return { body: solid, band: null };
  const { arena } = kernel;
  const { headroomMm } = spec.recessedBorder!.lid!;
  const height = Math.min(thicknessMm, headroomMm);
  const ring = buildWallSection(kernel, spec, 96, border.edge);
  const band = arena.track(arena.track(ring.extrude(height))
    .translate([0, 0, LID_ROOF_MM + headroomMm - height]));
  return { body: arena.track(solid.subtract(band)), band };
}

/** Keep both materials registered as parts of a single roof-down print. */
export function writeLidThreeMf(kernel: Kernel, spec: BinSpec, materials: BinMaterials) {
  const { body, band } = buildLidParts(kernel, spec,
    materials.colorStackingRim ? materials.stackingRimThicknessMm : undefined);
  const objects: ThreeMfObject[] = [{
    name: "Inset lid", mesh: extractPrintableMeshData(kernel, body),
    material: { name: "Lid body", displayColor: materials.binColor as `#${string}` },
  }];
  if (band) objects.push({
    name: "Lid reveal", mesh: extractPrintableMeshData(kernel, band),
    material: { name: "Lid reveal", displayColor: materials.stackingRimColor as `#${string}` },
  });
  return writeThreeMf(objects, { title: "Inset lid", assemble: true });
}
