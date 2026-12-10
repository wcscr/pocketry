import { z } from "zod";
import { binSpecSchema } from "./types";
import {
  cutoutPlacementSchema,
  MAX_FINGER_SLOT_LENGTH_MM,
  MAX_FINGER_SLOT_WIDTH_MM,
  MIN_FINGER_HOLE_DIAMETER_MM,
} from "./cutout";
import { hardwareSymbolIdSchema } from "./hardware-symbols";
import { binMaterialsSchema } from "./materials";
import {
  MIN_LABEL_TAB_DEPTH_MM,
  MIN_LABEL_TAB_WIDTH_MM,
  TAB_DEPTH_MM,
  TAB_WIDTH_NOMINAL_MM,
} from "./standard";
import { surfaceTextSchema, textColorSchema } from "./surface-text";

const specShape = binSpecSchema.in.shape;
const compartments = specShape.compartments.unwrap().shape;
const materials = binMaterialsSchema.shape;
const pocketShape = cutoutPlacementSchema.in.shape;
const nonempty = (value: object) => Object.keys(value).length > 0;

export const builtinLabelFontSchema = z.enum([
  "sans",
  "sans-bold",
  "mono",
  "helvetiker",
  "helvetiker-bold",
]);

export const basicPocketShapeSchema = z.enum([
  "rectangle",
  "rounded-rectangle",
  "circle",
]);

export const labelTabWallEditSchema = z.enum([
  "north",
  "south",
  "east",
  "west",
  "auto",
]);

export const fingerAccessKindSchema = z.enum([
  "straight",
  "scoop",
  "deep-scoop",
  "oblong-straight",
  "oblong-deep-scoop",
  "flat-ended-straight",
  "flat-ended-scoop",
]);

const WINDOWS_RESERVED_NAME_RE = /^(?:[cC][oO][nN]|[pP][rR][nN]|[aA][uU][xX]|[nN][uU][lL]|[cC][oO][mM][1-9]|[lL][pP][tT][1-9]) *(?:\.|$)/;

export const svgRefSchema = z.string()
  .regex(/^[a-zA-Z0-9][a-zA-Z0-9 _.-]{0,120}\.[sS][vV][gG]$/, "Expected a single .svg filename without paths.")
  .refine(
    value => !value.includes("..") && !WINDOWS_RESERVED_NAME_RE.test(value),
    "Paths and reserved device names are not allowed.",
  )
  .meta({ not: { pattern: `\\.\\.|${WINDOWS_RESERVED_NAME_RE.source}` } })
  .describe("Root .svg filename.");

export const pocketDepthEditSchema = z.discriminatedUnion("mode", [
  z.strictObject({
    mode: z.literal("mm"),
    value: z.number().finite().positive().max(280),
  }),
  z.strictObject({
    mode: z.literal("remaining"),
    floorThicknessMm: z.number().finite().min(0).max(280),
  }),
  z.strictObject({
    mode: z.literal("through"),
  }),
]);

const pocketPositionSchema = z.strictObject({
  x: z.number().finite().min(-672).max(672),
  y: z.number().finite().min(-672).max(672),
});

export const projectEditSchema = z.discriminatedUnion("type", [
  z.strictObject({
    type: z.literal("set_bin_spec"),
    settings: z.strictObject({
      gridX: specShape.gridX.optional(),
      gridY: specShape.gridY.optional(),
      gridPitch: specShape.gridPitch.removeDefault().optional(),
      arbitrarySizeMm: specShape.arbitrarySizeMm.removeDefault().optional(),
      heightUnits: specShape.heightUnits.optional(),
      lip: specShape.lip.removeDefault().optional(),
      fill: specShape.fill.removeDefault().optional(),
      fillHeightPercent: specShape.fillHeightPercent.removeDefault().optional(),
      adjustFixedPocketDepths: z.boolean().optional(),
      wallThicknessMm: specShape.wallThicknessMm.removeDefault().optional(),
      flatBottom: z.boolean().optional(),
      magnetHoles: z.boolean().optional(),
      magnetStyle: specShape.magnetStyle,
      screwHoles: z.boolean().optional(),
      magnetCrushRibs: z.boolean().optional(),
    }).refine(nonempty, "Provide at least one bin specification setting.").meta({ minProperties: 1 }),
  }),
  z.strictObject({
    type: z.literal("set_compartments"),
    settings: z.strictObject({
      enabled: z.boolean().optional(),
      rows: compartments.rows.removeDefault().optional(),
      columns: compartments.columns.removeDefault().optional(),
      dividerThicknessMm: compartments.dividerThicknessMm.removeDefault().optional(),
      scoop: compartments.scoop.removeDefault().optional(),
    }).refine(nonempty, "Provide at least one compartment setting.").meta({ minProperties: 1 }),
  }),
  z.strictObject({
    type: z.literal("add_svg_pocket"),
    svgRef: svgRefSchema,
    widthMm: z.number().finite().positive().max(672).optional(),
    name: z.string().trim().min(1).max(80).optional(),
    positionMm: pocketPositionSchema.optional(),
    rotationDeg: z.number().finite().min(-360).max(360).optional(),
    clearanceMm: pocketShape.clearanceMm.removeDefault().optional(),
    cornerRoundMm: pocketShape.cornerRoundMm.removeDefault().optional(),
    topFilletMm: pocketShape.topFilletMm.removeDefault().optional(),
    bottomFilletMm: pocketShape.bottomFilletMm.removeDefault().optional(),
    depth: pocketDepthEditSchema,
  }),
  z.strictObject({
    type: z.literal("add_basic_pocket"),
    shape: basicPocketShapeSchema,
    widthMm: z.number().finite().min(1).max(670).optional(),
    lengthMm: z.number().finite().min(1).max(670).optional(),
    diameterMm: z.number().finite().min(1).max(670).optional(),
    cornerRadiusMm: z.number().finite().positive().max(335).optional(),
    name: z.string().trim().min(1).max(80).optional(),
    positionMm: pocketPositionSchema.optional(),
    rotationDeg: z.number().finite().min(-360).max(360).optional(),
    clearanceMm: pocketShape.clearanceMm.removeDefault().optional(),
    cornerRoundMm: pocketShape.cornerRoundMm.removeDefault().optional(),
    topFilletMm: pocketShape.topFilletMm.removeDefault().optional(),
    bottomFilletMm: pocketShape.bottomFilletMm.removeDefault().optional(),
    depth: pocketDepthEditSchema,
  }),
  z.strictObject({
    type: z.literal("arrange_layout"),
    keepBinSize: z.boolean().optional(),
  }),
  z.strictObject({
    type: z.literal("update_pocket"),
    pocketId: z.string().min(1).max(128),
    settings: z.strictObject({
      name: z.string().trim().min(1).max(80).optional(),
      positionMm: pocketPositionSchema.optional(),
      rotationDeg: z.number().finite().min(-360).max(360).optional(),
      mirrored: z.boolean().optional(),
      clearanceMm: pocketShape.clearanceMm.removeDefault().optional(),
      cornerRoundMm: pocketShape.cornerRoundMm.removeDefault().optional(),
      topFilletMm: pocketShape.topFilletMm.removeDefault().optional(),
      bottomFilletMm: pocketShape.bottomFilletMm.removeDefault().optional(),
      depth: pocketDepthEditSchema.optional(),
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
    kind: fingerAccessKindSchema.optional(),
    diameterMm: z.number().finite().min(MIN_FINGER_HOLE_DIAMETER_MM).max(MAX_FINGER_SLOT_WIDTH_MM).optional(),
    depthMm: z.number().finite().min(1).max(120).optional(),
    lengthMm: z.number().finite().min(MIN_FINGER_HOLE_DIAMETER_MM).max(MAX_FINGER_SLOT_LENGTH_MM).optional()
      .describe("Tip-to-tip slot length in mm."),
    rotationDeg: z.number().finite().min(-360).max(360).optional()
      .describe("CCW deg; 0 aligns lengthMm along X, 90 along Y."),
    topFilletMm: z.number().finite().min(0).max(5).optional(),
    bottomFilletMm: z.number().finite().min(0).max(6).optional()
      .describe("Flat-bottom kinds only (straight, oblong-straight, flat-ended-straight)."),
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
      lengthMm: z.number().finite().min(MIN_FINGER_HOLE_DIAMETER_MM).max(MAX_FINGER_SLOT_LENGTH_MM).optional()
        .describe("Tip-to-tip slot length in mm."),
      rotationDeg: z.number().finite().min(-360).max(360).optional()
        .describe("CCW deg; 0 aligns lengthMm along X, 90 along Y."),
      topFilletMm: z.number().finite().min(0).max(5).optional(),
      bottomFilletMm: z.number().finite().min(0).max(6).optional()
        .describe("Flat-bottom kinds only (straight, oblong-straight, flat-ended-straight)."),
    }).refine(nonempty, "Provide at least one finger-access setting.").meta({ minProperties: 1 }),
  }),
  z.strictObject({
    type: z.literal("remove_finger_access"),
    fingerId: z.string().min(1).max(128),
  }),
  z.strictObject({
    type: z.literal("set_pocket_clearance"),
    pocketId: z.string().min(1).max(128),
    clearanceMm: pocketShape.clearanceMm.removeDefault(),
  }),
  z.strictObject({
    type: z.literal("set_label_tab"),
    settings: z.strictObject({
      enabled: z.boolean().optional(),
      wall: labelTabWallEditSchema.optional(),
      width: z.enum(["full", "center", "left", "right"]).optional(),
      widthMm: z.number().finite().min(MIN_LABEL_TAB_WIDTH_MM).max(TAB_WIDTH_NOMINAL_MM).optional(),
      depthMm: z.number().finite().min(MIN_LABEL_TAB_DEPTH_MM).max(TAB_DEPTH_MM).optional(),
      recessMm: z.number().finite().min(0).max(10).optional(),
      frontRim: z.boolean().optional(),
      scope: z.enum(["outer", "compartments"]).optional(),
    }).refine(nonempty, "Provide at least one label-tab setting.").meta({ minProperties: 1 }),
  }),
  z.strictObject({
    type: z.literal("add_label"),
    name: z.string().trim().min(1).max(80).optional(),
    text: surfaceTextSchema.shape.text.optional(),
    symbol: hardwareSymbolIdSchema.optional(),
    symbolRotationDeg: z.number().finite().min(-180).max(180).optional(),
    symbolSizeMm: z.number().finite().min(2).max(40).optional(),
    symbolGapMm: z.number().finite().min(0).max(40).optional(),
    surface: z.enum(["bin", "label-tab"]).optional(),
    positionMm: pocketPositionSchema.optional(),
    font: builtinLabelFontSchema.optional(),
    style: z.enum(["raised", "inset"]).optional(),
    sizeMm: z.number().finite().min(2).max(40).optional(),
    heightMm: z.number().finite().min(0.2).max(5).optional(),
    rotationDeg: z.number().finite().min(-180).max(180).optional(),
  }),
  z.strictObject({
    type: z.literal("update_label"),
    labelId: z.string().min(1).max(128),
    settings: z.strictObject({
      name: z.string().trim().min(1).max(80).nullable().optional(),
      text: surfaceTextSchema.shape.text.optional(),
      symbol: hardwareSymbolIdSchema.nullable().optional(),
      symbolRotationDeg: z.number().finite().min(-180).max(180).nullable().optional(),
      symbolSizeMm: z.number().finite().min(2).max(40).nullable().optional(),
      symbolGapMm: z.number().finite().min(0).max(40).nullable().optional(),
      surface: z.enum(["bin", "label-tab"]).optional(),
      positionMm: pocketPositionSchema.optional(),
      font: builtinLabelFontSchema.optional(),
      style: z.enum(["raised", "inset"]).optional(),
      sizeMm: z.number().finite().min(2).max(40).optional(),
      heightMm: z.number().finite().min(0.2).max(5).optional(),
      rotationDeg: z.number().finite().min(-180).max(180).optional(),
    }).refine(nonempty, "Provide at least one label setting.").meta({ minProperties: 1 }),
  }),
  z.strictObject({
    type: z.literal("remove_label"),
    labelId: z.string().min(1).max(128),
  }),
  z.strictObject({
    type: z.literal("set_label_text"),
    labelId: z.string().min(1).max(128),
    text: surfaceTextSchema.shape.text,
  }),
  z.strictObject({
    type: z.literal("set_materials"),
    settings: z.strictObject({
      binColor: materials.binColor.optional(),
      pocketFloorColor: materials.pocketFloorColor.optional(),
      stackingRimColor: materials.stackingRimColor.optional(),
      labelBackgroundColor: materials.labelBackgroundColor.removeDefault().optional(),
      textColor: textColorSchema.nullable().optional(),
      colorPocketFloors: materials.colorPocketFloors.optional()
        .describe("Also colors hollow bin floors; set false for 2-color hollow bins."),
      colorStackingRim: materials.colorStackingRim.optional(),
      colorDividerTops: materials.colorDividerTops.removeDefault().optional(),
      colorSubBinLabelFrontEdges: materials.colorSubBinLabelFrontEdges.removeDefault().optional(),
    }).refine(nonempty, "Provide at least one material setting.").meta({ minProperties: 1 }),
  }),
]);

export const MAX_PROJECT_EDITS = 16;
export type ProjectEdit = z.infer<typeof projectEditSchema>;
