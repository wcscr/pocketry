import { MAX_DETECTION_HINTS, MAX_HINT_POINTS } from "./geometry/detection-hints";
import { z } from "zod";
import { curveOutlineSchema } from "./geometry/curve-schema";
import { CURVE_TOLERANCE_MM, normalizeCurves, sampleCurves } from "./geometry/curves";
import { mmPerPixel } from "./geometry/scale";
import { outlineSchema, vec2Schema } from "./gridfinity/cutout";

const finite = z.number().finite();
// Trace can be empty before detection or after deletion. Zod 4 combines
// chained bounds, so .min(0) would retain the Bin outline's .min(1).
const outline = z.array(outlineSchema.element);
const imageUrl = z.string().max(60_000_000).regex(/^data:image\/[a-z0-9.+-]+;base64,/i);
const rotation = z.union([z.literal(0), z.literal(1), z.literal(2), z.literal(3)]);
const imageSize = z.object({ width: finite.positive(), height: finite.positive() });
const imageAlignment = z.object({ sourceSize: imageSize, size: imageSize,
  matrix: z.tuple([finite, finite, finite, finite, finite, finite]).refine(m => Math.abs(m[0]*m[3]-m[1]*m[2]) > 1e-12),
});
// Read old brush data only to protect the resulting contours as manual edits.
const legacyHints = z.array(z.object({ kind: z.enum(["tool", "paper"]), points: z.array(vec2Schema).min(1).max(MAX_HINT_POINTS), radius: finite.positive() })).max(MAX_DETECTION_HINTS);
const margin = finite.min(0).max(5).nullable();
const calibrationFields = {
  startX: finite, startY: finite, endX: finite, endY: finite, lengthMm: finite.positive(),
};
const calibration = z.object(calibrationFields).refine((value) =>
  Math.hypot(value.endX - value.startX, value.endY - value.startY) > 0);
const paper = z.enum(["a4", "letter"]);
const template = z.enum(["a4", "letter", "a4-experimental", "letter-experimental"]);
const perspective = z.object({
  source: z.enum(["template", "manual"]),
  points: z.tuple([vec2Schema, vec2Schema, vec2Schema, vec2Schema]),
  paper: paper.optional(), template: template.optional(),
  correspondences: z.object({ source: z.array(vec2Schema), destinationMm: z.array(vec2Schema) })
    .refine((value) => value.source.length === value.destinationMm.length && value.source.length >= 4).optional(),
});
const perspectiveCorrection = z.object({
  source: z.enum(["template", "manual"]), paper, template: template.optional(),
  paperBounds: z.object({ x: finite.nonnegative(), y: finite.nonnegative(), width: finite.positive(), height: finite.positive() }).optional(),
  toOriginal: z.tuple([finite,finite,finite,finite,finite,finite,finite,finite,finite]).optional(),
  showFullPhoto: z.boolean().optional(), fullPhotoUnavailableReason: z.string().max(500).optional(),
}).nullable();
const frameFields = {
  imageSize, imageAlignment: imageAlignment.nullable().default(null), imageRotation: rotation,
  calibration: calibration.nullable(), pendingAutoCalibration: calibration.nullable(), pendingPaperCalibration: calibration.nullable(),
  draftCalibration: z.object(calibrationFields).partial().nullable(),
  region: z.object({ x: finite, y: finite, width: finite.nonnegative(), height: finite.nonnegative() }).nullable(),
  pendingPerspective: perspective.nullable(), manualPerspectivePoints: z.array(vec2Schema).max(4), perspectiveCorrection,
};
const historyEntry = z.object({
  outline, curves: curveOutlineSchema.optional(), label: z.string(), margin,
  refinementBase: outline.optional(), baselineMarginPx: finite.optional(),
  tolerancePx: finite.nonnegative().optional(), smoothing: finite.nonnegative().optional(),
  autoSimplification: z.object({ source: curveOutlineSchema, allowance: finite.positive(),
    unitsPerUnit: finite.positive(), unit: z.enum(["mm", "px"]) }).optional(),
  detection: z.object({ rawOutline: outline, sensitivity: finite.min(0).max(255),
    boundaryMethod: z.enum(["auto", "color", "teed"]), includeInteriorHoles: z.boolean() }).optional(),
  hasManualEdits: z.boolean().optional(),
  detectedRegion: frameFields.region.unwrap().optional(),
  estimatedEdgeRegions: z.array(z.array(vec2Schema).min(3)).optional(),
  detectionHints: legacyHints.optional(),
  photoFrame: z.object(frameFields).optional(),
});

/** The current browser-local Trace draft, separate from portable Bin projects.
 * Runtime-only processing flags and repeated image URLs are deliberately omitted.
 */
export const traceDraftSchema = z.object({
  schemaVersion: z.union([z.literal(1), z.literal(2)]).transform(() => 2 as const),
  detectionComplete: z.boolean(),
  referencesAttempted: z.boolean(),
  state: z.object({
    imageUrl, fileName: z.string(),
    imageSize: z.object({ width: finite.positive(), height: finite.positive() }),
    imageRotation: rotation,
    imageAlignment: imageAlignment.nullable().default(null),
    outline, rawOutline: outline, curves: curveOutlineSchema.optional(),
    estimatedEdgeRegions: z.array(z.array(vec2Schema).min(3)).default([]),
    detectionHints: legacyHints.optional(),
    selection: z.object({ shapeIndex: finite.int().nonnegative(), ringIndex: finite.int().min(-1) }).nullable(),
    history: z.object({ stack: z.array(historyEntry).min(1).max(50), index: finite.int().nonnegative() })
      .refine((value) => value.index < value.stack.length),
    sensitivity: finite.min(0).max(255), includeInteriorHoles: z.boolean(),
    boundaryMethod: z.enum(["auto", "color", "teed"]).default("color"),
    editableCurves: z.boolean().default(false),
    tolerancePx: finite.nonnegative(), smoothing: finite.nonnegative(), margin,
    calibration: calibration.nullable(), pendingAutoCalibration: calibration.nullable(),
    pendingPaperCalibration: calibration.nullable(), pendingAidRequiresPerspective: z.boolean(),
    pendingCalibrationSource: z.enum(["sheet", "strip"]).nullable(),
    calibrationSource: z.enum(["manual", "sheet", "strip"]).nullable(),
    draftCalibration: z.object(calibrationFields).partial().nullable(),
    autoScaleMissed: z.boolean().optional(),
    rulerLengthMm: finite.positive(), rulerLengthInput: z.string().max(200),
    pendingPerspective: perspective.nullable(), manualPerspectivePoints: z.array(vec2Schema).max(4),
    manualPerspectivePaper: paper.nullable().default(null),
    perspectiveOriginalImageUrl: imageUrl.nullable(), perspectiveOriginalImageRotation: rotation.nullable(),
    perspectiveCorrection,
    region: z.object({ x: finite, y: finite, width: finite.nonnegative(), height: finite.nonnegative() }).nullable(),
    mode: z.enum(["navigate", "remove", "pan", "region", "edit", "calibrate", "measure", "perspective"]),
    // Older drafts used DWG for DXF content with a renamed extension.
    exportFormat: z.enum(["svg", "dxf", "dwg", "stl"]).transform(format => format === "dwg" ? "dxf" : format),
    extrusionHeight: finite.positive(),
  }),
}).transform((draft, ctx) => {
  try {
    const restore = <T extends { curves?: z.infer<typeof curveOutlineSchema> }>(value: T, scale: number | null) => {
      if (!value.curves) return value;
      const tolerance = CURVE_TOLERANCE_MM / (scale ?? 0.1);
      const curves = normalizeCurves(value.curves, tolerance);
      return { ...value, curves, outline: sampleCurves(curves, tolerance) };
    };
    const { detectionHints, ...state } = restore(draft.state, mmPerPixel(draft.state.calibration));
    return { ...draft, state: { ...state, history: { ...state.history, stack: state.history.stack.map(({ detectionHints: marks, ...entry }, index) => {
      if (marks?.length || (index === state.history.index && detectionHints?.length)) entry.hasManualEdits = true;
      // Explicit null means this frame was uncalibrated. Only legacy frames
      // without photo metadata inherit the current ruler.
      const restored = restore(entry, mmPerPixel(entry.photoFrame ? entry.photoFrame.calibration : state.calibration));
      return restored.curves ? { ...restored, refinementBase: restored.outline } : restored;
    }) } } };
  } catch (error) {
    ctx.addIssue({ code: z.ZodIssueCode.custom, message: error instanceof Error ? error.message : "Invalid curves." });
    return z.NEVER;
  }
});

export type TraceDraft = z.infer<typeof traceDraftSchema>;
