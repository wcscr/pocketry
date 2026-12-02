import { z } from "zod";
import { binSpecSchema } from "./types";
import { cutoutPlacementSchema } from "./cutout";
import { binMaterialsSchema } from "./materials";
import { surfaceTextSchema } from "./surface-text";

const compartments = binSpecSchema.in.shape.compartments.unwrap().shape;
const materials = binMaterialsSchema.shape;
const nonempty = (value: object) => Object.keys(value).length > 0;

export const svgRefSchema = z.string()
  .regex(/^[a-zA-Z0-9][a-zA-Z0-9 _.-]{0,120}\.[sS][vV][gG]$/, "Expected a single .svg filename without paths.")
  .refine(value => !value.includes(".."), "Paths are not allowed.")
  .meta({ not: { pattern: "\\.\\." } })
  .describe("Single-segment .svg filename directly inside the connected library folder.");

export const pocketDepthEditSchema = z.discriminatedUnion("mode", [
  z.strictObject({
    mode: z.literal("mm"),
    value: z.number().finite().positive().max(280).describe("Pocket depth in millimeters below the top infill surface."),
  }),
  z.strictObject({
    mode: z.literal("remaining"),
    floorThicknessMm: z.number().finite().min(0).max(280).describe("Solid floor thickness left from z = 0 in millimeters."),
  }),
  z.strictObject({
    mode: z.literal("through"),
  }),
]);

const pocketPositionSchema = z.strictObject({
  x: z.number().finite().min(-672).max(672),
  y: z.number().finite().min(-672).max(672),
}).describe("Bin-local millimeter position (y-up, origin at bin center).");

export const projectEditSchema = z.discriminatedUnion("type", [
  z.strictObject({
    type: z.literal("set_compartments"),
    settings: z.strictObject({
      enabled: z.boolean().optional(),
      rows: compartments.rows.removeDefault().optional(),
      columns: compartments.columns.removeDefault().optional(),
      dividerThicknessMm: compartments.dividerThicknessMm.removeDefault().optional().describe("Divider thickness in millimeters."),
      scoop: compartments.scoop.removeDefault().optional(),
    }).refine(nonempty, "Provide at least one compartment setting.").meta({ minProperties: 1 }),
  }),
  z.strictObject({
    type: z.literal("add_svg_pocket"),
    svgRef: svgRefSchema,
    widthMm: z.number().finite().positive().max(672).optional()
      .describe("Real artwork width in millimeters when the SVG lacks physical units."),
    name: z.string().trim().min(1).max(80).optional()
      .describe("Optional pocket name. Defaults to the SVG filename stem."),
    positionMm: pocketPositionSchema.optional(),
    rotationDeg: z.number().finite().min(-360).max(360).optional()
      .describe("CCW rotation in degrees in the y-up bin frame (default 0)."),
    clearanceMm: cutoutPlacementSchema.in.shape.clearanceMm.removeDefault().optional()
      .describe("Per-side fit offset in millimeters (default 0.3)."),
    depth: pocketDepthEditSchema.describe("Pocket depth specification (mm, remaining floor, or through)."),
  }),
  z.strictObject({
    type: z.literal("update_pocket"),
    pocketId: z.string().min(1).max(128),
    settings: z.strictObject({
      positionMm: pocketPositionSchema.optional(),
      rotationDeg: z.number().finite().min(-360).max(360).optional()
        .describe("CCW rotation in degrees in the y-up bin frame."),
      clearanceMm: cutoutPlacementSchema.in.shape.clearanceMm.removeDefault().optional()
        .describe("Per-side offset in millimeters. Positive expands the pocket and negative contracts it."),
      depth: pocketDepthEditSchema.optional()
        .describe("Replacement depth for a non-split pocket."),
    }).refine(nonempty, "Provide at least one pocket setting.").meta({ minProperties: 1 }),
  }),
  z.strictObject({
    type: z.literal("set_pocket_clearance"),
    pocketId: z.string().min(1).max(128),
    clearanceMm: cutoutPlacementSchema.in.shape.clearanceMm.removeDefault()
      .describe("Per-side offset in millimeters. Positive expands the pocket and negative contracts it."),
  }),
  z.strictObject({
    type: z.literal("set_label_text"),
    labelId: z.string().min(1).max(128),
    text: surfaceTextSchema.shape.text.describe("Printable wording for an existing surface label. Keeps its font, symbol, size, and attachment."),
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
