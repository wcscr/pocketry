import { z } from "zod";
import { binSpecSchema } from "./types";
import {
  cutoutPlacementSchema,
  MAX_FINGER_SLOT_LENGTH_MM,
  MAX_FINGER_SLOT_WIDTH_MM,
  MIN_FINGER_HOLE_DIAMETER_MM,
} from "./cutout";
import { binMaterialsSchema } from "./materials";
import { surfaceTextSchema } from "./surface-text";

const specShape = binSpecSchema.in.shape;
const compartments = specShape.compartments.unwrap().shape;
const materials = binMaterialsSchema.shape;
const nonempty = (value: object) => Object.keys(value).length > 0;

export const fingerAccessKindSchema = z.enum([
  "straight",
  "scoop",
  "deep-scoop",
  "oblong-straight",
  "oblong-deep-scoop",
  "flat-ended-straight",
  "flat-ended-scoop",
]);

export const svgRefSchema = z.string()
  .regex(/^[a-zA-Z0-9][a-zA-Z0-9 _.-]{0,120}\.[sS][vV][gG]$/, "Expected a single .svg filename without paths.")
  .refine(value => !value.includes(".."), "Paths are not allowed.")
  .meta({ not: { pattern: "\\.\\." } })
  .describe("Library-root .svg filename.");

export const pocketDepthEditSchema = z.discriminatedUnion("mode", [
  z.strictObject({
    mode: z.literal("mm"),
    value: z.number().finite().positive().max(280).describe("Depth below fill surface (mm)."),
  }),
  z.strictObject({
    mode: z.literal("remaining"),
    floorThicknessMm: z.number().finite().min(0).max(280).describe("Remaining floor from z=0 (mm)."),
  }),
  z.strictObject({
    mode: z.literal("through"),
  }),
]);

const pocketPositionSchema = z.strictObject({
  x: z.number().finite().min(-672).max(672),
  y: z.number().finite().min(-672).max(672),
}).describe("Bin-local mm (y-up, center origin).");

export const projectEditSchema = z.discriminatedUnion("type", [
  z.strictObject({
    type: z.literal("set_bin_spec"),
    settings: z.strictObject({
      gridX: specShape.gridX.optional().describe("Width cells (rectangular grid bins)."),
      gridY: specShape.gridY.optional().describe("Depth cells (rectangular grid bins)."),
      heightUnits: specShape.heightUnits.optional().describe("Height in 7 mm units (0.5u steps)."),
      lip: specShape.lip.removeDefault().optional(),
      fill: specShape.fill.removeDefault().optional(),
      fillHeightPercent: specShape.fillHeightPercent.removeDefault().optional().describe("Solid fill height % (1-100)."),
      wallThicknessMm: specShape.wallThicknessMm.removeDefault().optional().describe("Hollow wall mm, or null for auto."),
    }).refine(nonempty, "Provide at least one bin specification setting.").meta({ minProperties: 1 }),
  }),
  z.strictObject({
    type: z.literal("set_compartments"),
    settings: z.strictObject({
      enabled: z.boolean().optional(),
      rows: compartments.rows.removeDefault().optional(),
      columns: compartments.columns.removeDefault().optional(),
      dividerThicknessMm: compartments.dividerThicknessMm.removeDefault().optional().describe("Divider thickness (mm)."),
      scoop: compartments.scoop.removeDefault().optional(),
    }).refine(nonempty, "Provide at least one compartment setting.").meta({ minProperties: 1 }),
  }),
  z.strictObject({
    type: z.literal("add_svg_pocket"),
    svgRef: svgRefSchema,
    widthMm: z.number().finite().positive().max(672).optional().describe("Artwork width mm if SVG is unitless."),
    name: z.string().trim().min(1).max(80).optional(),
    positionMm: pocketPositionSchema.optional(),
    rotationDeg: z.number().finite().min(-360).max(360).optional().describe("CCW deg (default 0)."),
    clearanceMm: cutoutPlacementSchema.in.shape.clearanceMm.removeDefault().optional().describe("Per-side mm (default 0.3)."),
    depth: pocketDepthEditSchema,
  }),
  z.strictObject({
    type: z.literal("update_pocket"),
    pocketId: z.string().min(1).max(128),
    settings: z.strictObject({
      positionMm: pocketPositionSchema.optional(),
      rotationDeg: z.number().finite().min(-360).max(360).optional().describe("CCW deg."),
      clearanceMm: cutoutPlacementSchema.in.shape.clearanceMm.removeDefault().optional().describe("Per-side mm."),
      depth: pocketDepthEditSchema.optional().describe("Non-split depth."),
    }).refine(nonempty, "Provide at least one pocket setting.").meta({ minProperties: 1 }),
  }),
  z.strictObject({
    type: z.literal("remove_pocket"),
    pocketId: z.string().min(1).max(128),
  }),
  z.strictObject({
    type: z.literal("add_finger_access"),
    name: z.string().trim().min(1).max(80).optional(),
    centerMm: pocketPositionSchema,
    kind: fingerAccessKindSchema.optional().describe("Default straight."),
    diameterMm: z.number().finite().min(MIN_FINGER_HOLE_DIAMETER_MM).max(MAX_FINGER_SLOT_WIDTH_MM).optional().describe("Diameter/width mm (default 18)."),
    depthMm: z.number().finite().min(1).max(120).optional().describe("Depth mm (default 12)."),
    lengthMm: z.number().finite().min(MIN_FINGER_HOLE_DIAMETER_MM).max(MAX_FINGER_SLOT_LENGTH_MM).optional().describe("Slot mouth length mm."),
    rotationDeg: z.number().finite().min(-360).max(360).optional().describe("CCW deg (default 0)."),
    topFilletMm: z.number().finite().min(0).max(5).optional(),
    bottomFilletMm: z.number().finite().min(0).max(6).optional(),
  }),
  z.strictObject({
    type: z.literal("update_finger_access"),
    fingerId: z.string().min(1).max(128),
    settings: z.strictObject({
      name: z.string().trim().min(1).max(80).optional(),
      centerMm: pocketPositionSchema.optional(),
      kind: fingerAccessKindSchema.optional(),
      diameterMm: z.number().finite().min(MIN_FINGER_HOLE_DIAMETER_MM).max(MAX_FINGER_SLOT_WIDTH_MM).optional(),
      depthMm: z.number().finite().min(1).max(120).optional(),
      lengthMm: z.number().finite().min(MIN_FINGER_HOLE_DIAMETER_MM).max(MAX_FINGER_SLOT_LENGTH_MM).optional(),
      rotationDeg: z.number().finite().min(-360).max(360).optional(),
      topFilletMm: z.number().finite().min(0).max(5).optional(),
      bottomFilletMm: z.number().finite().min(0).max(6).optional(),
    }).refine(nonempty, "Provide at least one finger-access setting.").meta({ minProperties: 1 }),
  }),
  z.strictObject({
    type: z.literal("remove_finger_access"),
    fingerId: z.string().min(1).max(128),
  }),
  z.strictObject({
    type: z.literal("set_pocket_clearance"),
    pocketId: z.string().min(1).max(128),
    clearanceMm: cutoutPlacementSchema.in.shape.clearanceMm.removeDefault().describe("Per-side mm (+ expands, - contracts)."),
  }),
  z.strictObject({
    type: z.literal("set_label_text"),
    labelId: z.string().min(1).max(128),
    text: surfaceTextSchema.shape.text.describe("Printable label wording."),
  }),
  z.strictObject({
    type: z.literal("set_materials"),
    settings: z.strictObject({
      binColor: materials.binColor.optional(),
      pocketFloorColor: materials.pocketFloorColor.optional(),
      stackingRimColor: materials.stackingRimColor.optional(),
      labelBackgroundColor: materials.labelBackgroundColor.removeDefault().optional(),
      colorPocketFloors: materials.colorPocketFloors.optional(),
      colorStackingRim: materials.colorStackingRim.optional(),
      colorDividerTops: materials.colorDividerTops.removeDefault().optional(),
      colorSubBinLabelFrontEdges: materials.colorSubBinLabelFrontEdges.removeDefault().optional(),
    }).refine(nonempty, "Provide at least one material setting.").meta({ minProperties: 1 }),
  }),
]);

export const MAX_PROJECT_EDITS = 16;
export type ProjectEdit = z.infer<typeof projectEditSchema>;
