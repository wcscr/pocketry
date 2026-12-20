import { useDetectedOutlineReview, type DetectedOutlineReview } from "./use-detected-outline-review";
import type { AppliedOutlineSimplification } from "@shared/geometry/outline-simplification";
import type { DetectionHint } from "@shared/geometry/detection-hints";
import { transformPhotoProjection, type Homography } from "@shared/geometry/projective";
import {
  createContext,
  useCallback,
  useContext,
  useMemo,
  useReducer,
  useRef,
  type Dispatch,
  type ReactNode,
} from "react";
import { syncCurveHoleEdits, syncHoleEdit } from "@/lib/geometry/ring-key";
import type { TraceDraft } from "@shared/trace-draft";
import { mmPerPixel } from "@shared/geometry/scale";
import { CURVE_TOLERANCE_MM, curvesFromOutline, mapCurves, normalizeCurves, sampleCurves, type CurveOutline } from "@shared/geometry/curves";
import { useTraceDraftPersistence, type TraceDraftSaveStatus } from "@/hooks/use-trace-draft-persistence";

import {
  hasCalibrationEndpoints,
  type Calibration,
  type DraftCalibration,
} from "@shared/geometry/scale";
import { OUTER_RING, type Outline, type Point, type Rect, type Ring, type RingRef } from "@shared/geometry/types";
import { ringArea } from "@shared/geometry/rings";
import { getRing, mapOutline, normalizeOutline } from "@/lib/geometry/outline";
import { composeImageMatrices, IDENTITY_IMAGE_MATRIX, inverseImageMatrix, rotateImageAlignment,
  transformImagePoint, transformImageRect, type ImageAlignment, type ImageMatrix } from "@shared/geometry/image-alignment";

import type {
  PerspectiveProposal,
  PerspectiveQuad,
  PerspectiveSource,
} from "@/lib/calibrate/perspective";
import type {
  TemplatePaper,
  TemplateVariant,
} from "@/lib/calibrate/template";
import {
  combineImageRotations,
  fitImageWithin,
  nextImageRotation,
  rotateDraftCalibration,
  rotateImageCalibration,
  rotateImageOutline,
  rotateImagePoint,
  rotateImageRect,
  rotatedImageDimensions,
  type ImageDimensions,
  type ImageQuarterTurns,
  type ImageRotationDirection,
} from "@/lib/geometry/image-rotation";
import { DEFAULT_MARGIN_MM, marginToPixels, type Margin } from "@/lib/image-processor";

/**
 * The tracing workspace's state.
 *
 * Everything the canvas and the controls panel share lives here, for two
 * reasons the previous design got wrong:
 *
 * 1. **The outline had two owners.** It lived in both the page and the preview
 *    component, and an effect in the preview reset the undo history whenever
 *    the incoming prop identity changed — which was every edit. Undo was
 *    therefore permanently disabled and redo never enabled. One owner fixes it.
 * 2. **Calibration was passed through the DOM.** The exporters read it back out
 *    of a `data-ruler-calibration` attribute with `document.querySelector`,
 *    which silently lost the scale whenever the overlay was unmounted — for
 *    instance while processing.
 */

/** Exactly one interaction mode is active at a time. */
export type TraceMode =
  | "navigate"
  | "remove"
  | "pan"
  | "region"
  | "edit"
  | "calibrate"
  | "measure"
  | "perspective";

export type ExportFormat = "svg" | "dxf" | "stl";
export type CalibrationSource = "manual" | "sheet" | "strip";

/** A replacement ruler is a proposal; the accepted scale stays intact. */
export function hasPendingManualCalibration(state: Pick<TraceState, "mode" | "draftCalibration">): boolean {
  return state.mode === "calibrate" || state.draftCalibration !== null;
}

export type TracePhotoFrame = Pick<TraceState, "imageSize" | "imageRotation" | "imageAlignment" |
  "calibration" | "pendingAutoCalibration" | "pendingPaperCalibration" | "draftCalibration" |
  "region" | "pendingPerspective" | "manualPerspectivePoints" | "perspectiveCorrection">;

export interface TraceHistoryEntry {
  outline: Outline;
  curves?: CurveOutline;
  /** Human-readable operation that produced this state. */
  label: string;
  /** Physical clearance paired with this exact contour state. */
  margin: Margin;
  /** Stable source for refinements; manual edits replace this source. */
  refinementBase?: Outline;
  baselineMarginPx?: number;
  tolerancePx?: number;
  smoothing?: number;
  autoSimplification?: AppliedOutlineSimplification;
  /** Detection evidence and controls travel with this exact outline through Undo. */
  detection?: Pick<TraceState, "rawOutline" | "sensitivity" | "boundaryMethod" | "includeInteriorHoles">;
  /** Vertex/ring edits since detection; follows undo/redo, unlike general history. */
  hasManualEdits?: boolean;
  /** The source rectangle used for this detection, before any margin. */
  detectedRegion?: Rect;
  /** Review regions belong to this detection and follow its image frame. */
  estimatedEdgeRegions?: Ring[];
  detectionHints?: DetectionHint[];
  /** Coordinate frame saved only when photo alignment enters the undo history. */
  photoFrame?: TracePhotoFrame;
}

export type ProcessingTask =
  | "detecting-outline"
  | "detecting-markers"
  | "detecting-paper"
  | "correcting-perspective"
  | "updating-contour"
  | null;

export function processingTaskLabel(task: ProcessingTask): string {
  switch (task) {
    case "detecting-outline": return "Detecting tool outline…";
    case "detecting-markers": return "Checking calibration markers…";
    case "detecting-paper": return "Finding paper corners…";
    case "correcting-perspective": return "Correcting photo perspective…";
    case "updating-contour": return "Updating contour…";
    default: return "Analyzing photo…";
  }
}

export interface TraceState {
  /** Authoritative manual curves in image pixels, retained independently of samples. */
  curves?: CurveOutline;
  /** Data URL of the loaded image, or null. */
  imageUrl: string | null;
  /** Increments for every source choice, including choosing the same file again. */
  sourceRevision: number;
  fileName: string;
  /** Working-resolution image size; the coordinate space of everything below. */
  imageSize: { width: number; height: number };
  /** Clockwise quarter-turns applied to the decoded source image. */
  imageRotation: ImageQuarterTurns;
  /** Non-destructive transform after the source's quarter-turn orientation. */
  imageAlignment: ImageAlignment | null;

  /** Presentation rings, after simplification, smoothing and margin. */
  outline: Outline;
  /** Dense pre-simplification rings, so detail controls re-derive instantly. */
  rawOutline: Outline;
  /** Areas with estimated edges hidden by measurement aids; retained in recovery. */
  estimatedEdgeRegions: Ring[];
  detectionHints: DetectionHint[];
  /** Preview SVG, also what gets POSTed. */
  svg: string | null;
  /** Source for which automatic tracing has completed, even if no rings were found. */
  detectedImageUrl: string | null;
  /** Source for which the quiet, automatic marker pass has already been attempted. */
  autoCalibrationAttemptedImageUrl: string | null;
  /** Only a failed scan that led to ruler placement warrants a failure notice. */
  autoScaleMissed?: boolean;
  selection: RingRef | null;

  history: { stack: TraceHistoryEntry[]; index: number };

  /** Bias on the automatic threshold; 128 is "trust the automatic level". */
  sensitivity: number;
  boundaryMethod: "auto" | "color" | "teed";
  /** Opt-in preference; an existing curve source always remains editable. */
  editableCurves: boolean;
  includeInteriorHoles: boolean;
  /** Ramer-Douglas-Peucker tolerance, source pixels. */
  tolerancePx: number;
  /** Taubin smoothing passes. */
  smoothing: number;
  margin: Margin;

  calibration: Calibration | null;
  /** An automatically detected sheet or strip scale awaiting explicit acceptance. */
  pendingAutoCalibration: Calibration | null;
  /** Alternative sheet ruler when an aid and paper are both usable. */
  pendingPaperCalibration: Calibration | null;
  /** The aid ruler is usable only after applying the paper homography. */
  pendingAidRequiresPerspective: boolean;
  /** Reference behind the pending scale; cleared together with its ruler. */
  pendingCalibrationSource: "sheet" | "strip" | null;
  /** How the accepted calibration was established. */
  calibrationSource: CalibrationSource | null;
  /** A calibration mid-placement: start point known, end point not yet. */
  draftCalibration: DraftCalibration | null;
  rulerLengthMm: number;
  /** Unconfirmed text shared across desktop, drawer and inline mobile inputs. */
  rulerLengthInput: string;

  /** Detected sheet geometry awaiting perspective-correction review. */
  pendingPerspective: PerspectiveProposal | null;
  /** Editable page corners in top-left clockwise order. */
  manualPerspectivePoints: Point[];
  /** Paper choice survives responsive panel remounts while placing corners. */
  manualPerspectivePaper: TemplatePaper | null;
  /** Original source retained so a correction remains reversible. */
  perspectiveOriginalImageUrl: string | null;
  /** Orientation of the retained source before perspective correction. */
  perspectiveOriginalImageRotation: ImageQuarterTurns | null;
  /** How the current working image was rectified, or null for the original. */
  perspectiveCorrection: {
    source: PerspectiveSource;
    paper: TemplatePaper;
    template?: TemplateVariant;
    /** Presentation-only crop in the corrected image's coordinate system. */
    paperBounds?: Rect;
    showFullPhoto?: boolean;
    fullPhotoUnavailableReason?: string;
    /** Current working pixels to normalized original-photo coordinates. */
    toOriginal?: Homography;
  } | null;

  region: Rect | null;
  mode: TraceMode;
  processing: boolean;
  processingTask: ProcessingTask;

  exportFormat: ExportFormat;
  extrusionHeight: number;
}

const HISTORY_LIMIT = 50;

export const initialTraceState: TraceState = {
  imageUrl: null,
  sourceRevision: 0,
  fileName: "",
  imageSize: { width: 0, height: 0 },
  imageRotation: 0,
  imageAlignment: null,
  outline: [],
  rawOutline: [],
  estimatedEdgeRegions: [],
  detectionHints: [],
  svg: null,
  detectedImageUrl: null,
  autoCalibrationAttemptedImageUrl: null,
  selection: null,
  history: {
    stack: [{ outline: [], label: "Start", margin: DEFAULT_MARGIN_MM }],
    index: 0,
  },
  sensitivity: 128,
  boundaryMethod: "teed",
  editableCurves: false,
  includeInteriorHoles: false,
  tolerancePx: 1.2,
  smoothing: 1,
  // The preference exists before calibration, but marginToPixels keeps it
  // physically inactive until the image has a valid scale.
  margin: DEFAULT_MARGIN_MM,
  calibration: null,
  pendingAutoCalibration: null,
  pendingPaperCalibration: null,
  pendingAidRequiresPerspective: false,
  pendingCalibrationSource: null,
  calibrationSource: null,
  draftCalibration: null,
  rulerLengthMm: 100,
  rulerLengthInput: "",
  pendingPerspective: null,
  manualPerspectivePoints: [],
  manualPerspectivePaper: null,
  perspectiveOriginalImageUrl: null,
  perspectiveOriginalImageRotation: null,
  perspectiveCorrection: null,
  region: null,
  mode: "pan",
  processing: false,
  processingTask: null,
  exportFormat: "svg",
  extrusionHeight: 14,
};

/** Controls that must describe the last successfully applied refinement. */
export type TraceRefinementSettings = Pick<TraceState,
  "tolerancePx" | "smoothing" | "margin" | "calibration" | "calibrationSource" | "rulerLengthMm" | "rulerLengthInput">;

/** Pointer previews, commits, and rollback all belong to the same history snapshot. */
type ContourGestureSource = { outline: Outline; history: TraceState["history"] };

export type TraceAction =
  | { type: "ERASE_OUTLINE_POINTS"; curves: CurveOutline; gesture: ContourGestureSource }
  | { type: "CURVES_COMMITTED"; curves: CurveOutline; label: string; gesture?: ContourGestureSource; autoSimplification?: AppliedOutlineSimplification }
  | { type: "SET_EDITABLE_CURVES"; enabled: boolean }
  | { type: "TRACE_DRAFT_RESTORED"; draft: TraceDraft }
  | { type: "SOURCE_LOADED"; imageUrl: string; fileName: string }
  | { type: "SOURCE_READY"; imageSize: { width: number; height: number } }
  | { type: "SOURCE_CLEARED" }
  | {
      type: "ROTATE_SOURCE";
      direction: ImageRotationDirection;
      /** Decoded dimensions before the selected orientation and working cap. */
      naturalSize: ImageDimensions;
      maxSize: ImageDimensions;
    }
  | {
      type: "DETECTED";
      outline: Outline;
      rawOutline: Outline;
      curves?: CurveOutline;
      autoSimplification?: AppliedOutlineSimplification;
      refinementBase?: Outline;
      estimatedEdgeRegions?: Ring[];
      detectionHints?: DetectionHint[];
      svg: string;
      imageUrl: string | null;
      /** Region used by this asynchronous result, for stale-result rejection. */
      region: Rect | null;
      /** Reject a result if a contour edit landed while detection was running. */
      expectedOutline?: Outline;
      settings?: Pick<TraceState, "sensitivity" | "boundaryMethod" | "includeInteriorHoles" | "tolerancePx" | "smoothing">;
      label?: string;
    }
  | { type: "OUTLINE_REFINED"; outline: Outline }
  | { type: "REFINEMENT_REJECTED"; expectedOutline: Outline; expectedSourceRevision: number;
      expected: Pick<TraceRefinementSettings, "tolerancePx" | "smoothing" | "margin" | "calibration">;
      settings: TraceRefinementSettings }
  | { type: "SET_INCLUDE_INTERIOR_HOLES"; include: boolean }
  /** A committed edit: pushes onto the undo stack. */
  | { type: "USE_DETECTED_OUTLINE"; outline: Outline;
      expected: Pick<TraceState, "outline" | "rawOutline" | "calibration" | "margin" | "region" | "sourceRevision"> }
  | { type: "OUTLINE_COMMITTED"; outline: Outline; gesture?: ContourGestureSource; label?: string; autoSimplification?: AppliedOutlineSimplification }
  /** Start a manually traced outer contour with four editable corners. */
  | { type: "ADD_CONTOUR" }
  /** Rings already placed in working-image pixels, taken beside the current outline or instead of it. */
  | { type: "OUTLINE_IMPORTED"; outline: Outline; replace: boolean }
  | { type: "ALIGN_UPRIGHT"; outline: Outline; expectedOutline: Outline; radians: number; label?: string }
  | { type: "CURVE_SYMMETRY_COMMITTED"; curves: CurveOutline; expectedCurves: CurveOutline; expectedOutline: Outline;
      expectedCalibration: Calibration | null; radians?: number; label: string }
  /** An offset of the current edited contour and its physical setting. */
  | { type: "MARGIN_COMMITTED"; outline: Outline; margin: Margin }
  /** A mid-drag update: previews without touching the committed history. */
  | { type: "OUTLINE_DRAGGING"; outline: Outline; gesture?: ContourGestureSource }
  | { type: "UNDO" }
  | { type: "REDO" }
  | { type: "JUMP_TO_HISTORY"; index: number }
  | { type: "SELECT_RING"; selection: RingRef | null }
  | { type: "SET_MODE"; mode: TraceMode }
  | { type: "CANCEL_MANUAL_CALIBRATION" }
  | { type: "SET_REGION"; region: Rect | null }
  | { type: "SET_PERSPECTIVE_PAPER"; paper: TemplatePaper | null }
  /** A valid crop drag is complete; return to the normal pointer mode. */
  | { type: "REGION_COMMITTED" }
  | { type: "SET_PROCESSING"; processing: boolean; task?: ProcessingTask }
  | { type: "SET_SENSITIVITY"; sensitivity: number }
  | { type: "SET_BOUNDARY_METHOD"; method: "auto" | "color" | "teed" }
  | { type: "SET_TOLERANCE"; tolerancePx: number }
  | { type: "SET_SMOOTHING"; smoothing: number }
  | { type: "SET_MARGIN"; margin: Margin }
  | { type: "SET_CALIBRATION"; calibration: Calibration | null }
  | {
      type: "AUTO_CALIBRATION_DETECTED";
      /** Source image used by this asynchronous result. */
      sourceImageUrl: string;
      calibration: Calibration;
      perspective?: PerspectiveProposal | null;
      source?: "sheet" | "strip";
      paperCalibration?: Calibration | null;
      requiresPerspectiveCorrection?: boolean;
      paperCorners?: PerspectiveQuad;
    }
  | { type: "ACCEPT_AUTO_CALIBRATION"; source?: "sheet" | "strip" }
  | { type: "DISMISS_AUTO_CALIBRATION" }
  | { type: "AUTO_CALIBRATION_ATTEMPTED"; imageUrl: string }
  | { type: "AUTO_CALIBRATION_FAILED"; sourceImageUrl: string; paperCorners?: PerspectiveQuad }
  | { type: "SET_DRAFT_CALIBRATION"; draftCalibration: DraftCalibration | null }
  | { type: "SET_RULER_LENGTH"; rulerLengthMm: number }
  | { type: "SET_RULER_LENGTH_INPUT"; value: string }
  | { type: "START_PERSPECTIVE_SELECTION"; points?: PerspectiveQuad }
  | { type: "ADD_PERSPECTIVE_POINT"; point: Point }
  | { type: "SET_PERSPECTIVE_POINTS"; points: Point[] }
  | { type: "CANCEL_PERSPECTIVE_SELECTION" }
  | {
      type: "PERSPECTIVE_APPLIED";
      /** Source image that was corrected; rejects a late result after replacement. */
      sourceImageUrl: string;
      imageUrl: string;
      imageSize: { width: number; height: number };
      /** Null applies only the warp and starts manual scale selection. */
      calibration: Calibration | null;
      calibrationSource?: "sheet" | "strip";
      source: PerspectiveSource;
      paper: TemplatePaper;
      template?: TemplateVariant;
      paperBounds?: Rect;
      fullPhotoUnavailableReason?: string;
      toOriginal?: Homography;
    }
  | { type: "SET_SHOW_FULL_PHOTO"; show: boolean }
  | { type: "RESTORE_PERSPECTIVE_SOURCE" }
  | { type: "SET_EXPORT_FORMAT"; exportFormat: ExportFormat }
  | { type: "SET_EXTRUSION_HEIGHT"; extrusionHeight: number };

function pushHistory(
  history: TraceState["history"],
  outline: Outline,
  label: string,
  margin: Margin,
  refinement: Partial<TraceHistoryEntry> = {},
): TraceState["history"] {
  // Anything redone-past is discarded, as in every undo stack.
  const stack = [
    ...history.stack.slice(0, history.index + 1),
    { detectedRegion: history.stack[history.index]?.detectedRegion,
      estimatedEdgeRegions: history.stack[history.index]?.estimatedEdgeRegions,
      detection: history.stack[history.index]?.detection, ...refinement, outline, label, margin },
  ];
  const trimmed = stack.length > HISTORY_LIMIT ? stack.slice(-HISTORY_LIMIT) : stack;
  return { stack: trimmed, index: trimmed.length - 1 };
}

function rotatePerspectiveProposal(
  proposal: PerspectiveProposal,
  source: ImageDimensions,
  target: ImageDimensions,
  direction: ImageRotationDirection,
): PerspectiveProposal {
  let points = proposal.points.map((point) =>
    rotateImagePoint(point, source, target, direction),
  ) as PerspectiveQuad;
  // Manual proposals map array positions to TL/TR/BR/BL destination corners.
  // A visual quarter-turn changes which original corner is now top-left.
  if (proposal.source === "manual") {
    points = (direction === "clockwise"
      ? [points[3], points[0], points[1], points[2]]
      : [points[1], points[2], points[3], points[0]]) as PerspectiveQuad;
  }
  return {
    ...proposal,
    points,
    correspondences: proposal.correspondences
      ? {
          ...proposal.correspondences,
          source: proposal.correspondences.source.map((point) =>
            rotateImagePoint(point, source, target, direction),
          ),
        }
      : undefined,
  };
}

function rotateManualPerspectivePoints(
  points: Point[],
  source: ImageDimensions,
  target: ImageDimensions,
  direction: ImageRotationDirection,
): Point[] {
  const rotated = points.map((point) =>
    rotateImagePoint(point, source, target, direction),
  );
  if (rotated.length !== 4) return [];
  return direction === "clockwise"
    ? [rotated[3], rotated[0], rotated[1], rotated[2]]
    : [rotated[1], rotated[2], rotated[3], rotated[0]];
}

function primaryContour(outline: Outline): RingRef | null {
  let largest: RingRef | null = null;
  let largestArea = 0;
  outline.forEach((shape, shapeIndex) => {
    const area = ringArea(shape.outer);
    if (shape.outer.length >= 3 && area > largestArea) {
      largest = { shapeIndex, ringIndex: OUTER_RING };
      largestArea = area;
    }
  });
  return largest;
}

function photoFrame(state: TraceState): TracePhotoFrame {
  const { imageSize, imageRotation, imageAlignment, calibration, pendingAutoCalibration, pendingPaperCalibration,
    draftCalibration, region, pendingPerspective, manualPerspectivePoints, perspectiveCorrection } = state;
  return { imageSize, imageRotation, imageAlignment, calibration, pendingAutoCalibration, pendingPaperCalibration,
    draftCalibration, region, pendingPerspective, manualPerspectivePoints, perspectiveCorrection };
}

function detectionSnapshot(state: TraceState): NonNullable<TraceHistoryEntry["detection"]> {
  const { rawOutline, sensitivity, boundaryMethod, includeInteriorHoles } = state;
  return { rawOutline, sensitivity, boundaryMethod, includeInteriorHoles };
}

function historyPhotoFrame(state: TraceState): Pick<TraceHistoryEntry, "photoFrame" | "detectionHints" | "detection"> {
  return { detection: detectionSnapshot(state), detectionHints: state.detectionHints,
    ...(state.imageAlignment || state.history.stack.some(entry => entry.photoFrame) ? { photoFrame: photoFrame(state) } : {}) };
}

function samePhotoFrame(a: TracePhotoFrame, b: TracePhotoFrame): boolean {
  return JSON.stringify(a.imageAlignment) === JSON.stringify(b.imageAlignment) && a.imageRotation === b.imageRotation;
}

const transformOutline = (outline: Outline, matrix: ImageMatrix) =>
  normalizeOutline(mapOutline(outline, p => transformImagePoint(p, matrix)));

function commitPhotoRotation(state: TraceState, radians: number, outline: Outline, label: string, manual: boolean, quarterTurn?: ImageRotationDirection, sourceCurves = state.curves): TraceState {
  if (!state.imageUrl || state.processing || !Number.isFinite(radians) || state.imageSize.width <= 0 || state.imageSize.height <= 0) return state;
  const { alignment, transform } = rotateImageAlignment(state.imageSize, radians, state.imageAlignment);
  const point = (p: Point) => transformImagePoint(p, transform);
  const ruler = <T extends DraftCalibration | null>(value: T): T => {
    if (!value) return value;
    const result = { ...value };
    if (value.startX !== undefined && value.startY !== undefined) {
      const p = point({ x: value.startX, y: value.startY }); result.startX = p.x; result.startY = p.y;
    }
    if (value.endX !== undefined && value.endY !== undefined) {
      const p = point({ x: value.endX, y: value.endY }); result.endX = p.x; result.endY = p.y;
    }
    return result;
  };
  const before = photoFrame(state);
  const current = state.history.stack[state.history.index];
  const rotatedCurves = sourceCurves && mapCurves(sourceCurves, point);
  const rotated = rotatedCurves ? sampleCurves(rotatedCurves, CURVE_TOLERANCE_MM / (mmPerPixel(state.calibration) ?? .1)) : transformOutline(outline, transform);
  const next: TraceState = {
    ...state, imageSize: alignment.size, imageAlignment: alignment, outline: rotated,
    estimatedEdgeRegions: state.estimatedEdgeRegions.map(ring => ring.map(point)),
    detectionHints: state.detectionHints.map(h => ({ ...h, points: h.points.map(point) })),
    curves: rotatedCurves,
    rawOutline: transformOutline(state.rawOutline, transform), svg: null, sourceRevision: state.sourceRevision + 1,
    calibration: ruler(state.calibration), pendingAutoCalibration: ruler(state.pendingAutoCalibration),
    pendingPaperCalibration: ruler(state.pendingPaperCalibration), draftCalibration: ruler(state.draftCalibration),
    region: state.region && transformImageRect(state.region, transform),
    manualPerspectivePoints: state.manualPerspectivePoints.map(point),
    pendingPerspective: state.pendingPerspective && { ...state.pendingPerspective,
      points: state.pendingPerspective.points.map(point) as PerspectiveQuad,
      correspondences: state.pendingPerspective.correspondences && { ...state.pendingPerspective.correspondences,
        source: state.pendingPerspective.correspondences.source.map(point) } },
    perspectiveCorrection: state.perspectiveCorrection ? { ...state.perspectiveCorrection,
      paperBounds: state.perspectiveCorrection.paperBounds && transformImageRect(state.perspectiveCorrection.paperBounds, transform),
      toOriginal: state.perspectiveCorrection.toOriginal && transformPhotoProjection(state.perspectiveCorrection.toOriginal, transform) } : state.perspectiveCorrection,
  };
  if (quarterTurn) {
    const reorder = (points: Point[]) => points.length !== 4 ? [] : quarterTurn === "clockwise"
      ? [points[3], points[0], points[1], points[2]] : [points[1], points[2], points[3], points[0]];
    next.manualPerspectivePoints = reorder(next.manualPerspectivePoints);
    if (next.pendingPerspective?.source === "manual") {
      next.pendingPerspective = { ...next.pendingPerspective, points: reorder(next.pendingPerspective.points) as PerspectiveQuad };
    }
    if (state.manualPerspectivePoints.length > 0 && state.manualPerspectivePoints.length < 4 && state.mode === "perspective") next.mode = "pan";
  }
  next.history = pushHistory({ ...state.history, stack: state.history.stack.map(entry => ({ ...entry,
    photoFrame: !entry.photoFrame || samePhotoFrame(entry.photoFrame, before) ? before : entry.photoFrame })) },
    rotated, label, state.margin, { ...current, detectedRegion: current?.detectedRegion && transformImageRect(current.detectedRegion, transform), autoSimplification: undefined, detection: detectionSnapshot(next), curves: next.curves, estimatedEdgeRegions: next.estimatedEdgeRegions, detectionHints: next.detectionHints, photoFrame: photoFrame(next), hasManualEdits: manual || current?.hasManualEdits,
      refinementBase: manual ? rotated : transformOutline(current?.refinementBase ?? state.rawOutline, transform),
      baselineMarginPx: manual ? marginToPixels(state.margin, state.calibration) : current?.baselineMarginPx,
      tolerancePx: state.tolerancePx, smoothing: state.smoothing });
  return next;
}

/** Crossing a photo-rotation edit restores its exact crop and rulers too. */
function restorePhotoFrame(state: TraceState, entry: TraceHistoryEntry): TraceState {
  const frame = entry.photoFrame;
  if (!frame || samePhotoFrame(frame, state)) return state;
  const matrix = composeImageMatrices(frame.imageAlignment?.matrix ?? IDENTITY_IMAGE_MATRIX,
    inverseImageMatrix(state.imageAlignment?.matrix ?? IDENTITY_IMAGE_MATRIX));
  return { ...state, ...frame, rawOutline: transformOutline(state.rawOutline, matrix),
    sourceRevision: state.sourceRevision + 1, svg: null };
}

function retainedEditSelection(state: TraceState, outline: Outline): RingRef | null {
  return (state.mode === "edit" || state.mode === "remove") && state.selection &&
    (getRing(outline, state.selection)?.length ?? 0) >= 3 ? state.selection : null;
}

export function traceReducer(state: TraceState, action: TraceAction): TraceState {
  // A pointer event can be queued in the same render as Undo or a new source.
  if ((action.type === "OUTLINE_DRAGGING" || action.type === "OUTLINE_COMMITTED" || action.type === "CURVES_COMMITTED") &&
      action.gesture && action.gesture.history !== state.history) return state;
  // Polygon-only reshaping cannot silently bake editable curve sources. These
  // controls are disabled in the prototype; also reject stale async results.
  if (state.curves && ["OUTLINE_REFINED", "OUTLINE_DRAGGING", "MARGIN_COMMITTED", "SET_MARGIN", "SET_SMOOTHING", "SET_TOLERANCE"].includes(action.type)) return state;
  switch (action.type) {
    case "ERASE_OUTLINE_POINTS": {
      if (state.mode !== "remove" || state.processing || action.gesture.history !== state.history ||
          action.gesture.outline !== state.outline) return state;
      const label = "Erase outline points";
      if (state.curves) return traceReducer(state, { type: "CURVES_COMMITTED", curves: action.curves, label });
      const outline = action.curves.map(s => ({ outer: s.outer.map(a => a.point), holes: s.holes.map(r => r.map(a => a.point)) }));
      return traceReducer(state, { type: "OUTLINE_COMMITTED", outline, label });
    }
    case "CURVES_COMMITTED": {
      if ((state.margin ?? 0) !== 0) return state;
      const tolerance = CURVE_TOLERANCE_MM / (mmPerPixel(state.calibration) ?? 0.1);
      const curves = normalizeCurves(syncCurveHoleEdits(state.outline,
        state.curves ?? curvesFromOutline(state.outline), action.curves), tolerance);
      if (JSON.stringify(curves) === JSON.stringify(state.curves)) return state;
      const outline = sampleCurves(curves, tolerance);
      return { ...state, curves, outline, margin: 0, history: pushHistory(state.history, outline, action.label, 0,
        { curves, autoSimplification: action.autoSimplification, refinementBase: outline, hasManualEdits: true, baselineMarginPx: 0,
          tolerancePx: state.tolerancePx, smoothing: state.smoothing, ...historyPhotoFrame(state) }) };
    }
    case "SET_EDITABLE_CURVES": {
      if (action.enabled || !state.curves) return { ...state, editableCurves: action.enabled };
      // Keep exactly the currently displayed adaptive points. The previous
      // handles remain in history, so Undo restores the complete curve source.
      return traceReducer({ ...state, curves: undefined, editableCurves: false }, {
        type: "OUTLINE_COMMITTED", outline: state.outline.map(s => ({ outer: s.outer.slice(), holes: s.holes.map(r => r.slice()) })), label: "Convert curves to points",
      });
    }
    case "TRACE_DRAFT_RESTORED": {
      const { state: saved, detectionComplete, referencesAttempted } = action.draft;
      return {
        ...initialTraceState,
        ...saved,
        sourceRevision: state.sourceRevision + 1,
        detectedImageUrl: detectionComplete ? saved.imageUrl : null,
        autoCalibrationAttemptedImageUrl: referencesAttempted ? saved.imageUrl : null,
      };
    }
    case "SOURCE_LOADED":
      // A new image invalidates the ruler, the crop, and every point. Without
      // this reset a stale calibration silently rescales every later export.
      return {
        ...initialTraceState,
        imageUrl: action.imageUrl,
        sourceRevision: state.sourceRevision + 1,
        fileName: action.fileName,
        // Keep refinement preferences; reset the image-dependent sensitivity.
        sensitivity: 128,
        boundaryMethod: state.boundaryMethod,
        editableCurves: state.editableCurves,
        includeInteriorHoles: state.includeInteriorHoles,
        tolerancePx: state.tolerancePx,
        smoothing: state.smoothing,
        exportFormat: state.exportFormat,
        extrusionHeight: state.extrusionHeight,
        rulerLengthMm: state.rulerLengthMm,
      };

    case "SOURCE_READY":
      return { ...state, imageSize: action.imageSize };

    case "ROTATE_SOURCE": {
      if (state.curves || state.imageAlignment || state.history.stack.some(entry => entry.photoFrame)) {
        return commitPhotoRotation(state, action.direction === "clockwise" ? Math.PI / 2 : -Math.PI / 2,
          state.outline, "Rotate photo", false, action.direction);
      }
      if (
        !state.imageUrl ||
        state.processing ||
        state.imageSize.width <= 0 ||
        state.imageSize.height <= 0
      ) {
        return state;
      }
      const imageRotation = nextImageRotation(
        state.imageRotation,
        action.direction,
      );
      const imageSize = fitImageWithin(
        rotatedImageDimensions(action.naturalSize, imageRotation),
        action.maxSize,
      );
      const rotateHint = (hint: DetectionHint): DetectionHint => ({
        ...hint,
        radius: hint.radius * Math.min(imageSize.width / state.imageSize.height, imageSize.height / state.imageSize.width),
        points: hint.points.map(p => rotateImagePoint(p, state.imageSize, imageSize, action.direction)),
      });
      const rotateCalibration = (calibration: Calibration | null) =>
        calibration
          ? rotateImageCalibration(
              calibration,
              state.imageSize,
              imageSize,
              action.direction,
            )
          : null;
      const hasPartialPerspectiveSelection =
        state.manualPerspectivePoints.length > 0 &&
        state.manualPerspectivePoints.length < 4;

      return {
        ...state,
        imageSize,
        imageRotation,
        estimatedEdgeRegions: state.estimatedEdgeRegions.map(ring => ring.map(p => rotateImagePoint(p, state.imageSize, imageSize, action.direction))),
        detectionHints: state.detectionHints.map(rotateHint),
        curves: state.curves && mapCurves(state.curves, point => rotateImagePoint(point, state.imageSize, imageSize, action.direction)),
        perspectiveCorrection: state.perspectiveCorrection ? {
          ...state.perspectiveCorrection,
          paperBounds: state.perspectiveCorrection.paperBounds && rotateImageRect(state.perspectiveCorrection.paperBounds, state.imageSize, imageSize, action.direction),
          toOriginal: state.perspectiveCorrection.toOriginal && transformPhotoProjection(state.perspectiveCorrection.toOriginal, action.direction === "clockwise" ? [0,imageSize.height/state.imageSize.width,-imageSize.width/state.imageSize.height,0,imageSize.width,0] : [0,-imageSize.height/state.imageSize.width,imageSize.width/state.imageSize.height,0,0,imageSize.height]),
        } : state.perspectiveCorrection,
        outline: rotateImageOutline(
          state.outline,
          state.imageSize,
          imageSize,
          action.direction,
        ),
        rawOutline: rotateImageOutline(
          state.rawOutline,
          state.imageSize,
          imageSize,
          action.direction,
        ),
        // This legacy detector preview is not consumed by the current UI.
        // Never retain pixel-space markup whose viewBox no longer matches.
        svg: null,
        history: {
          ...state.history,
          stack: state.history.stack.map((entry) => ({
            ...entry,
            autoSimplification: undefined,
            detection: entry.detection && { ...entry.detection, rawOutline: rotateImageOutline(
              entry.detection.rawOutline, state.imageSize, imageSize, action.direction) },
            detectedRegion: entry.detectedRegion && rotateImageRect(entry.detectedRegion, state.imageSize, imageSize, action.direction),
            detectionHints: entry.detectionHints?.map(rotateHint),
            estimatedEdgeRegions: entry.estimatedEdgeRegions?.map(ring => ring.map(p => rotateImagePoint(p, state.imageSize, imageSize, action.direction))),
            curves: entry.curves && mapCurves(entry.curves, point => rotateImagePoint(point, state.imageSize, imageSize, action.direction)),
            refinementBase: entry.refinementBase && rotateImageOutline(
              entry.refinementBase, state.imageSize, imageSize, action.direction,
            ),
            baselineMarginPx: entry.baselineMarginPx === undefined ? undefined
              : entry.baselineMarginPx * imageSize.width / state.imageSize.height,
            outline: rotateImageOutline(
              entry.outline,
              state.imageSize,
              imageSize,
              action.direction,
            ),
          })),
        },
        calibration: rotateCalibration(state.calibration),
        pendingAutoCalibration: rotateCalibration(
          state.pendingAutoCalibration,
        ),
        pendingPaperCalibration: rotateCalibration(state.pendingPaperCalibration),
        draftCalibration: state.draftCalibration
          ? rotateDraftCalibration(
              state.draftCalibration,
              state.imageSize,
              imageSize,
              action.direction,
            )
          : null,
        region: state.region
          ? rotateImageRect(
              state.region,
              state.imageSize,
              imageSize,
              action.direction,
            )
          : null,
        pendingPerspective: state.pendingPerspective
          ? rotatePerspectiveProposal(
              state.pendingPerspective,
              state.imageSize,
              imageSize,
              action.direction,
            )
          : null,
        manualPerspectivePoints: rotateManualPerspectivePoints(
          state.manualPerspectivePoints,
          state.imageSize,
          imageSize,
          action.direction,
        ),
        mode:
          hasPartialPerspectiveSelection && state.mode === "perspective"
            ? "pan"
            : state.mode,
        // Marker detection is rotation-invariant, and any accepted/pending
        // geometry above has already been turned with the source.
        autoCalibrationAttemptedImageUrl:
          state.autoCalibrationAttemptedImageUrl,
      };
    }

    case "SOURCE_CLEARED":
      return {
        ...initialTraceState,
        sourceRevision: state.sourceRevision + 1,
        sensitivity: state.sensitivity,
        boundaryMethod: state.boundaryMethod,
        editableCurves: state.editableCurves,
      };

    case "DETECTED": {
      // An older asynchronous detection may finish after a replacement image
      // has loaded or after its region was cleared/replaced. Never let that
      // stale result overwrite the current Trace session.
      if (action.imageUrl !== state.imageUrl) return state;
      if (action.expectedOutline && action.expectedOutline !== state.outline) return state;
      if (
        action.region !== null &&
        (!state.region ||
          action.region.x !== state.region.x ||
          action.region.y !== state.region.y ||
          action.region.width !== state.region.width ||
          action.region.height !== state.region.height)
      ) {
        return state;
      }
      const next = { ...state, ...action.settings, rawOutline: action.rawOutline };
      // Capture legacy/current controls before replacing them. New edits inherit
      // this snapshot so Undo also restores the matching refinement evidence.
      const history = { ...state.history, stack: state.history.stack.map((entry, index) => index === state.history.index
        ? { ...entry, detection: detectionSnapshot(state) } : entry) };
      return {
        ...state,
        ...action.settings,
        outline: action.outline,
        rawOutline: action.rawOutline,
        estimatedEdgeRegions: action.estimatedEdgeRegions ?? [],
        detectionHints: action.detectionHints ?? state.detectionHints,
        curves: action.curves,
        svg: action.svg,
        detectedImageUrl: action.imageUrl,
        selection: state.mode === "edit" || state.mode === "remove" ? primaryContour(action.outline) : null,
        history: pushHistory(
          ((state.rawOutline.length > 0 || state.detectedImageUrl !== null) && state.detectedImageUrl === action.imageUrl) ||
            state.history.stack[state.history.index]?.hasManualEdits ? history : { stack: [], index: -1 },
          action.outline, action.label ?? "Detected outline", state.margin,
          { detectedRegion: action.region ?? undefined, curves: action.curves, autoSimplification: action.autoSimplification, refinementBase: action.refinementBase ?? action.rawOutline, baselineMarginPx: 0, hasManualEdits: false, estimatedEdgeRegions: action.estimatedEdgeRegions ?? [],
            ...historyPhotoFrame(next), detectionHints: action.detectionHints ?? state.detectionHints,
            tolerancePx: next.tolerancePx, smoothing: next.smoothing },
        ),
      };
    }

    case "REFINEMENT_REJECTED":
      if (state.outline !== action.expectedOutline || state.sourceRevision !== action.expectedSourceRevision
        || state.calibration !== action.expected.calibration || state.margin !== action.expected.margin
        || state.tolerancePx !== action.expected.tolerancePx || state.smoothing !== action.expected.smoothing) return state;
      // Rejected controls never entered the geometry history. Restore their
      // previous accepted values atomically without manufacturing an undo step.
      return { ...state, ...action.settings };

    case "OUTLINE_REFINED": {
      const current = state.history.stack[state.history.index];
      const entry = { ...current, autoSimplification: undefined, outline: action.outline, label: "Refine outline",
        tolerancePx: state.tolerancePx, smoothing: state.smoothing };
      const history = current?.label === "Refine outline"
        ? { ...state.history, stack: state.history.stack.slice(0, state.history.index + 1).map((item, index) => index === state.history.index ? entry : item) }
        : pushHistory(state.history, action.outline, entry.label, state.margin, entry);
      return {
        ...state,
        outline: action.outline,
        history,
      };
    }

    case "ADD_CONTOUR": {
      if (!state.imageUrl || state.processing || state.pendingAutoCalibration ||
          hasPendingManualCalibration(state) || state.mode === "perspective" ||
          state.imageSize.width <= 0 || state.imageSize.height <= 0) return state;
      // Keep the starter inside the visible photo, including a corrected paper
      // crop. A detection region narrows placement without changing that region.
      const frame = (!state.perspectiveCorrection?.showFullPhoto && state.perspectiveCorrection?.paperBounds)
        || { x: 0, y: 0, ...state.imageSize };
      const region = state.region ?? frame;
      const left = Math.max(frame.x, region.x);
      const top = Math.max(frame.y, region.y);
      const right = Math.min(frame.x + frame.width, region.x + region.width);
      const bottom = Math.min(frame.y + frame.height, region.y + region.height);
      const bounds = right > left && bottom > top
        ? { x: left, y: top, width: right - left, height: bottom - top } : frame;
      const side = Math.min(bounds.width, bounds.height) / 4;
      const x = bounds.x + (bounds.width - side) / 2;
      const y = bounds.y + (bounds.height - side) / 2;
      // Normalize only the new shape: normalizing all shapes would reorder
      // existing contours and invalidate their selection references.
      const square = normalizeOutline([{ outer: [
        { x, y }, { x: x + side, y }, { x: x + side, y: y + side }, { x, y: y + side },
      ], holes: [] }]);
      if (!square.length) return state;
      const committed = traceReducer(state, state.curves ? {
        type: "CURVES_COMMITTED", curves: [...state.curves, ...curvesFromOutline(square)], label: "Add contour",
      } : { type: "OUTLINE_COMMITTED", outline: [...state.outline, ...square], label: "Add contour" });
      if (committed === state) return state;
      return { ...committed, mode: "edit", selection: { shapeIndex: state.outline.length, ringIndex: OUTER_RING } };
    }

    case "OUTLINE_IMPORTED": {
      // The same gate as a manual contour: never under an unsettled scale or mid-analysis.
      if (!state.imageUrl || state.processing || state.pendingAutoCalibration ||
          hasPendingManualCalibration(state) || state.mode === "perspective" ||
          state.imageSize.width <= 0 || state.imageSize.height <= 0 || !action.outline.length) return state;
      const kept = action.replace ? [] : state.outline;
      const label = action.replace && state.outline.length > 0 ? "Replace outline with import" : "Import outline";
      // A replacement shares nothing with what it replaces. Commit it against an empty
      // outline so hole syncing cannot pair an old shared hole with an imported one.
      const base: TraceState = action.replace
        ? { ...state, outline: [], ...(state.curves ? { curves: [] } : {}) } : state;
      // While curves are authoritative the import joins them as straight-edged anchors,
      // which sample back to exactly the imported points.
      const committed = traceReducer(base, state.curves ? {
        type: "CURVES_COMMITTED", curves: [...(action.replace ? [] : state.curves), ...curvesFromOutline(action.outline)], label,
      } : { type: "OUTLINE_COMMITTED", outline: [...kept, ...action.outline], label });
      if (committed === base) return state;
      if (!action.replace) return { ...committed, mode: "edit", selection: { shapeIndex: kept.length, ringIndex: OUTER_RING } };
      // Estimated-edge regions describe the detection that was just replaced; Undo brings them back with it.
      const history = { ...committed.history, stack: committed.history.stack.map((entry, index) =>
        index === committed.history.index ? { ...entry, detectedRegion: undefined, estimatedEdgeRegions: [] } : entry) };
      return { ...committed, estimatedEdgeRegions: [], history, mode: "edit", selection: { shapeIndex: 0, ringIndex: OUTER_RING } };
    }

    case "USE_DETECTED_OUTLINE": {
      const { expected } = action;
      if (state.processing || !state.rawOutline.length || !action.outline.length ||
          expected.outline !== state.outline || expected.rawOutline !== state.rawOutline ||
          expected.calibration !== state.calibration || expected.margin !== state.margin || expected.region !== state.region ||
          expected.sourceRevision !== state.sourceRevision ||
          JSON.stringify(action.outline) === JSON.stringify(state.outline)) return state;
      return { ...state, outline: action.outline, curves: undefined, selection: null, svg: null, mode: "pan",
        history: pushHistory(state.history, action.outline, "Use detected outline", state.margin,
          { refinementBase: action.outline, baselineMarginPx: marginToPixels(state.margin, state.calibration), hasManualEdits: true,
            ...historyPhotoFrame(state), estimatedEdgeRegions: state.estimatedEdgeRegions,
            tolerancePx: state.tolerancePx, smoothing: state.smoothing }) };
    }

    case "OUTLINE_COMMITTED": {
      const outline = syncHoleEdit(action.gesture?.outline ?? state.outline, action.outline, state.selection);
      const current = state.history.stack[state.history.index];
      if (current?.outline === outline) return state;
      // Ring-list deletion keeps the exact surviving curve sources. Other
      // polygon edits are blocked while curves are authoritative.
      let curves: CurveOutline | undefined;
      if (state.curves) {
        const sourceFor = (ring: Point[]) => {
          for (let i = 0; i < state.outline.length; i++) {
            const old = state.outline[i], source = state.curves![i];
            if (JSON.stringify(old.outer) === JSON.stringify(ring)) return source.outer;
            const hole = old.holes.findIndex(r => JSON.stringify(r) === JSON.stringify(ring));
            if (hole >= 0) return source.holes[hole];
          }
          return undefined;
        };
        if (outline.some(s => !sourceFor(s.outer) || s.holes.some(r => !sourceFor(r)))) return state;
        curves = outline.length ? outline.map(s => ({ outer: sourceFor(s.outer)!, holes: s.holes.map(r => sourceFor(r)!) })) : undefined;
      }
      return {
        ...state,
        outline: outline,
        curves,
        history: pushHistory(
          state.history,
          outline,
          action.label ?? "Edit contour",
          state.margin,
          { curves, autoSimplification: action.autoSimplification, refinementBase: outline, hasManualEdits: true,
            ...historyPhotoFrame(state),
            baselineMarginPx: marginToPixels(state.margin, state.calibration),
            tolerancePx: state.tolerancePx, smoothing: state.smoothing },
        ),
      };
    }

    case "ALIGN_UPRIGHT":
      if (action.expectedOutline !== state.outline || state.curves && action.outline !== state.outline) return state;
      return commitPhotoRotation(state, action.radians, action.outline, action.label ?? "Make contour symmetric and upright", true);

    case "CURVE_SYMMETRY_COMMITTED": {
      if (!state.curves || state.curves !== action.expectedCurves || state.outline !== action.expectedOutline || state.calibration !== action.expectedCalibration || state.processing ||
          action.radians !== undefined && !Number.isFinite(action.radians)) return state;
      const tolerance = CURVE_TOLERANCE_MM / (mmPerPixel(state.calibration) ?? .1);
      const curves = normalizeCurves(action.curves, tolerance);
      if (action.radians === undefined) return traceReducer(state, { type: "CURVES_COMMITTED", curves, label: action.label });
      return commitPhotoRotation(state, action.radians, sampleCurves(curves, tolerance), action.label, true, undefined, curves);
    }

    case "MARGIN_COMMITTED":
      if (state.margin === action.margin && state.outline === action.outline) {
        return state;
      }
      return {
        ...state,
        margin: action.margin,
        outline: action.outline,
        history: pushHistory(
          state.history,
          action.outline,
          `Set contour margin to ${action.margin ?? 0} mm`,
          action.margin,
          { ...state.history.stack[state.history.index], autoSimplification: undefined },
        ),
      };

    case "OUTLINE_DRAGGING":
      return { ...state, outline: syncHoleEdit(action.gesture?.outline ?? state.outline, action.outline, state.selection) };

    case "UNDO": {
      if (state.history.index <= 0) return state;
      const index = state.history.index - 1;
      return {
        ...restorePhotoFrame(state, state.history.stack[index]),
        ...state.history.stack[index].detection,
        outline: state.history.stack[index].outline,
        estimatedEdgeRegions: state.history.stack[index].estimatedEdgeRegions ?? [],
        detectionHints: state.history.stack[index].detectionHints ?? [],
        curves: state.history.stack[index].curves,
        margin: state.history.stack[index].margin,
        tolerancePx: state.history.stack[index].tolerancePx ?? state.tolerancePx,
        smoothing: state.history.stack[index].smoothing ?? state.smoothing,
        selection: retainedEditSelection(state, state.history.stack[index].outline),
        history: { ...state.history, index },
      };
    }

    case "REDO": {
      if (state.history.index >= state.history.stack.length - 1) return state;
      const index = state.history.index + 1;
      return {
        ...restorePhotoFrame(state, state.history.stack[index]),
        ...state.history.stack[index].detection,
        outline: state.history.stack[index].outline,
        estimatedEdgeRegions: state.history.stack[index].estimatedEdgeRegions ?? [],
        detectionHints: state.history.stack[index].detectionHints ?? [],
        curves: state.history.stack[index].curves,
        margin: state.history.stack[index].margin,
        tolerancePx: state.history.stack[index].tolerancePx ?? state.tolerancePx,
        smoothing: state.history.stack[index].smoothing ?? state.smoothing,
        selection: retainedEditSelection(state, state.history.stack[index].outline),
        history: { ...state.history, index },
      };
    }

    case "JUMP_TO_HISTORY": {
      if (
        !Number.isInteger(action.index) ||
        action.index < 0 ||
        action.index >= state.history.stack.length ||
        action.index === state.history.index
      ) {
        return state;
      }
      return {
        ...restorePhotoFrame(state, state.history.stack[action.index]),
        ...state.history.stack[action.index].detection,
        outline: state.history.stack[action.index].outline,
        estimatedEdgeRegions: state.history.stack[action.index].estimatedEdgeRegions ?? [],
        detectionHints: state.history.stack[action.index].detectionHints ?? [],
        curves: state.history.stack[action.index].curves,
        margin: state.history.stack[action.index].margin,
        tolerancePx: state.history.stack[action.index].tolerancePx ?? state.tolerancePx,
        smoothing: state.history.stack[action.index].smoothing ?? state.smoothing,
        selection: retainedEditSelection(state, state.history.stack[action.index].outline),
        history: { ...state.history, index: action.index },
      };
    }

    case "SELECT_RING":
      return { ...state, selection: action.selection };

    case "SET_MODE": {
      // Leaving calibrate mode abandons a half-placed ruler. A complete pair
      // of endpoints remains visible while the reference length is confirmed.
      // Entering either manual measurement mode rejects an automatic proposal.
      const rejectsAutomatic =
        action.mode === "calibrate" || action.mode === "perspective";
      const startsCalibration =
        action.mode === "calibrate" && state.mode !== "calibrate";
      return {
        ...state,
        mode: action.mode,
        selection: action.mode === "edit" || action.mode === "remove"
          ? retainedEditSelection(state, state.outline) ?? primaryContour(state.outline)
          : state.selection,
        // Keep the accepted scale until the replacement is confirmed. Only
        // the new draft is reset when placement starts.
        rulerLengthInput: startsCalibration ? "" : state.rulerLengthInput,
        manualPerspectivePoints: startsCalibration ? [] : state.manualPerspectivePoints,
        // Choosing a manual tool is an explicit rejection of the automatic
        // candidate, including all of its canvas overlays.
        pendingAutoCalibration:
          rejectsAutomatic ? null : state.pendingAutoCalibration,
        pendingPaperCalibration: rejectsAutomatic ? null : state.pendingPaperCalibration,
        pendingAidRequiresPerspective: rejectsAutomatic ? false : state.pendingAidRequiresPerspective,
        pendingCalibrationSource:
          rejectsAutomatic ? null : state.pendingCalibrationSource,
        pendingPerspective: rejectsAutomatic ? null : state.pendingPerspective,
        draftCalibration:
          startsCalibration
            ? null
            : action.mode === "calibrate" ||
                hasCalibrationEndpoints(state.draftCalibration)
              ? state.draftCalibration
              : null,
      };
    }

    case "CANCEL_MANUAL_CALIBRATION":
      return { ...state, mode: "pan", draftCalibration: null,
        rulerLengthInput: state.calibration ? String(state.rulerLengthMm) : "" };

    case "SET_PERSPECTIVE_PAPER":
      return { ...state, manualPerspectivePaper: action.paper };

    case "SET_REGION":
      if (action.region !== null) return { ...state, region: action.region, detectionHints: [] };
      // A contour is only meaningful for a chosen detection region. Clearing
      // that region removes both the visible result and its edit history.
      return {
        ...state,
        region: null,
        detectionHints: [],
        outline: [],
        curves: undefined,
        rawOutline: [],
        svg: null,
        detectedImageUrl: null,
        estimatedEdgeRegions: [],
        selection: null,
        history: {
          stack: [{ outline: [], label: "Start", margin: state.margin }],
          index: 0,
        },
      };

    case "REGION_COMMITTED":
      return { ...state, mode: "pan" };

    case "SET_PROCESSING":
      return {
        ...state,
        processing: action.processing,
        processingTask: action.processing ? (action.task ?? state.processingTask ?? "detecting-outline") : null,
      };

    case "SET_SENSITIVITY":
      return { ...state, sensitivity: action.sensitivity };
    case "SET_BOUNDARY_METHOD":
      return { ...state, boundaryMethod: action.method };

    case "SET_INCLUDE_INTERIOR_HOLES":
      return { ...state, includeInteriorHoles: action.include };

    case "SET_TOLERANCE":
      return { ...state, tolerancePx: action.tolerancePx };

    case "SET_SMOOTHING":
      return { ...state, smoothing: action.smoothing };

    case "SET_MARGIN":
      return { ...state, margin: action.margin };

    case "SET_CALIBRATION":
      return {
        ...state,
        mode: state.mode === "calibrate" ? "pan" : state.mode,
        calibration: action.calibration,
        pendingAutoCalibration: null,
        pendingPaperCalibration: null,
        pendingAidRequiresPerspective: false,
        pendingCalibrationSource: null,
        pendingPerspective: null,
        autoScaleMissed: false,
        calibrationSource: action.calibration === null ? null : "manual",
        rulerLengthMm: action.calibration?.lengthMm ?? state.rulerLengthMm,
        rulerLengthInput: action.calibration ? String(action.calibration.lengthMm) : "",
        margin: state.margin ?? DEFAULT_MARGIN_MM,
        draftCalibration: null,
      };

    case "AUTO_CALIBRATION_DETECTED":
      return action.sourceImageUrl === state.imageUrl
        ? {
            ...state,
            // A retry is a proposal, not permission to replace the accepted
            // ruler. Keep its exact endpoints and scale until acceptance.
            autoScaleMissed: false,
            pendingAutoCalibration: action.calibration,
            pendingPaperCalibration: action.paperCalibration ?? null,
            pendingAidRequiresPerspective: action.requiresPerspectiveCorrection ?? false,
            pendingCalibrationSource: action.source ?? "sheet",
            pendingPerspective:
              action.source === "strip" && !action.paperCalibration ? null : action.perspective ?? null,
            margin: state.margin ?? DEFAULT_MARGIN_MM,
            manualPerspectivePoints: action.paperCorners ?? [],
            mode: "pan",
          }
        : state;

    case "DISMISS_AUTO_CALIBRATION":
      return {
        ...state,
        pendingAutoCalibration: null,
        pendingPaperCalibration: null,
        pendingAidRequiresPerspective: false,
        pendingCalibrationSource: null,
        pendingPerspective: null,
      };

    case "ACCEPT_AUTO_CALIBRATION":
      if (!state.pendingAutoCalibration || (action.source === "sheet" && state.pendingCalibrationSource === "strip" && !state.pendingPaperCalibration)) return state;
      if (action.source === "strip" && state.pendingCalibrationSource !== "strip") return state;
      if (state.pendingAidRequiresPerspective && !(action.source === "sheet" && state.pendingPaperCalibration)) return state;
      return {
        ...state,
        calibration: action.source === "sheet" && state.pendingPaperCalibration
          ? state.pendingPaperCalibration : state.pendingAutoCalibration,
        pendingAutoCalibration: null,
        pendingPaperCalibration: null,
        pendingAidRequiresPerspective: false,
        pendingCalibrationSource: null,
        pendingPerspective: null,
        calibrationSource: action.source ?? state.pendingCalibrationSource ?? "sheet",
        margin: state.margin ?? DEFAULT_MARGIN_MM,
        draftCalibration: null,
        manualPerspectivePoints: [],
        // A scale retry must not send an existing trace back to drawing a new
        // region. New photos still proceed to the region-selection step.
        mode: state.outline.length > 0 || (state.region && state.region.width > 5 && state.region.height > 5)
          ? "pan" : "region",
      };

    case "AUTO_CALIBRATION_ATTEMPTED":
      return action.imageUrl === state.imageUrl
        ? { ...state, autoCalibrationAttemptedImageUrl: action.imageUrl }
        : state;

    case "AUTO_CALIBRATION_FAILED":
      // The upload-time scan offers visible page corners, then falls back to
      // the ruler. Leave a calibration or placement already in progress alone.
      return action.sourceImageUrl === state.imageUrl &&
        !state.calibration &&
        !state.pendingAutoCalibration &&
        !state.draftCalibration &&
        !state.manualPerspectivePoints.length &&
        state.mode === "pan"
        ? { ...state, mode: action.paperCorners ? "pan" : "calibrate",
            autoScaleMissed: !action.paperCorners, manualPerspectivePoints: action.paperCorners ?? [] }
        : state;

    case "SET_DRAFT_CALIBRATION":
      return { ...state, draftCalibration: action.draftCalibration };

    case "SET_RULER_LENGTH_INPUT":
      return { ...state, rulerLengthInput: action.value };

    case "SET_RULER_LENGTH":
      if (!Number.isFinite(action.rulerLengthMm) || action.rulerLengthMm <= 0) return state;
      return {
        ...state,
        rulerLengthMm: action.rulerLengthMm,
        rulerLengthInput: String(action.rulerLengthMm),
        // A completed manual ruler and its reference-length input describe the
        // same measurement. Keep them coupled so correcting the known length
        // immediately corrects mm/px without making the user redraw the line.
        // Sheet calibration has an independently detected physical scale, so
        // this preference must not overwrite it.
        calibration:
          state.calibrationSource === "manual" && state.calibration && !hasPendingManualCalibration(state)
            ? { ...state.calibration, lengthMm: action.rulerLengthMm }
            : state.calibration,
      };

    case "START_PERSPECTIVE_SELECTION":
      return {
        ...state,
        mode: action.points ? "pan" : "perspective",
        pendingAutoCalibration: null,
        pendingPaperCalibration: null,
        pendingAidRequiresPerspective: false,
        pendingCalibrationSource: null,
        pendingPerspective: null,
        manualPerspectivePoints: action.points ?? [],
        draftCalibration: null,
      };

    case "ADD_PERSPECTIVE_POINT": {
      if (state.manualPerspectivePoints.length >= 4) return state;
      const manualPerspectivePoints = [
        ...state.manualPerspectivePoints,
        action.point,
      ];
      return {
        ...state,
        manualPerspectivePoints,
        mode: manualPerspectivePoints.length === 4 ? "pan" : "perspective",
      };
    }

    case "SET_PERSPECTIVE_POINTS":
      return action.points.length === 4
        ? { ...state, manualPerspectivePoints: action.points }
        : state;

    case "CANCEL_PERSPECTIVE_SELECTION":
      return {
        ...state,
        mode: "pan",
        manualPerspectivePoints: [],
      };

    case "PERSPECTIVE_APPLIED":
      if (action.sourceImageUrl !== state.imageUrl) return state;
      return {
        ...initialTraceState,
        imageUrl: action.imageUrl,
        sourceRevision: state.sourceRevision + 1,
        fileName: state.fileName,
        imageSize: action.imageSize,
        autoCalibrationAttemptedImageUrl: action.imageUrl,
        sensitivity: state.sensitivity,
        boundaryMethod: state.boundaryMethod,
        editableCurves: state.editableCurves,
        tolerancePx: state.tolerancePx,
        smoothing: state.smoothing,
        margin: state.margin ?? DEFAULT_MARGIN_MM,
        calibration: action.calibration,
        calibrationSource: action.calibration ? action.calibrationSource ?? "sheet" : null,
        rulerLengthMm: state.rulerLengthMm,
        perspectiveOriginalImageUrl:
          state.perspectiveOriginalImageUrl ?? state.imageUrl,
        perspectiveOriginalImageRotation:
          state.perspectiveOriginalImageRotation ?? state.imageRotation,
        perspectiveCorrection: {
          source: action.source,
          toOriginal: action.toOriginal,
          paper: action.paper,
          ...(action.template ? { template: action.template } : {}),
          ...(action.paperBounds ? { paperBounds: action.paperBounds, showFullPhoto: false } : {}),
          ...(action.fullPhotoUnavailableReason ? { fullPhotoUnavailableReason: action.fullPhotoUnavailableReason } : {}),
        },
        mode: action.calibration ? "region" : "calibrate",
        exportFormat: state.exportFormat,
        extrusionHeight: state.extrusionHeight,
      };

    case "SET_SHOW_FULL_PHOTO":
      if (!state.perspectiveCorrection?.paperBounds) return state;
      return { ...state, perspectiveCorrection: { ...state.perspectiveCorrection, showFullPhoto: action.show } };

    case "RESTORE_PERSPECTIVE_SOURCE":
      if (!state.perspectiveOriginalImageUrl) return state;
      return {
        ...initialTraceState,
        imageUrl: state.perspectiveOriginalImageUrl,
        sourceRevision: state.sourceRevision + 1,
        fileName: state.fileName,
        // A corrected raster starts at rotation 0 even when its source was
        // already oriented. Carry any later turns back onto the raw source.
        imageRotation: combineImageRotations(
          state.perspectiveOriginalImageRotation ?? 0,
          state.imageRotation,
        ),
        // Do not immediately propose the same correction again. The explicit
        // Detect sheet action remains available if the user wants another try.
        autoCalibrationAttemptedImageUrl: state.perspectiveOriginalImageUrl,
        sensitivity: state.sensitivity,
        boundaryMethod: state.boundaryMethod,
        editableCurves: state.editableCurves,
        tolerancePx: state.tolerancePx,
        smoothing: state.smoothing,
        margin: state.margin,
        rulerLengthMm: state.rulerLengthMm,
        exportFormat: state.exportFormat,
        extrusionHeight: state.extrusionHeight,
      };

    case "SET_EXPORT_FORMAT":
      return { ...state, exportFormat: action.exportFormat };

    case "SET_EXTRUSION_HEIGHT":
      return { ...state, extrusionHeight: action.extrusionHeight };
  }
}

export interface TraceStore extends TraceState {
  detectedOutlineReview: DetectedOutlineReview;
  draftSaveStatus: TraceDraftSaveStatus;
  dispatch: Dispatch<TraceAction>;
  canUndo: boolean;
  canRedo: boolean;
  undo: () => void;
  redo: () => void;
}

const TraceContext = createContext<TraceStore | null>(null);

export function TraceProvider({ children, persist = false }: { children: ReactNode; persist?: boolean }): JSX.Element {
  const [state, reducerDispatch] = useReducer(traceReducer, initialTraceState);
  // A delayed database read must never replace a source or edit chosen since
  // startup. Test harnesses opt out; the app's single provider enables recovery.
  const interactionRevision = useRef(0);
  const dispatch = useCallback<Dispatch<TraceAction>>((action) => {
    interactionRevision.current += 1;
    reducerDispatch(action);
  }, []);
  const draftSaveStatus = useTraceDraftPersistence(state, reducerDispatch, interactionRevision, persist);

  const undo = useCallback(() => dispatch({ type: "UNDO" }), []);
  const redo = useCallback(() => dispatch({ type: "REDO" }), []);

  const detectedOutlineReview = useDetectedOutlineReview(state, dispatch);

  const value = useMemo<TraceStore>(
    () => ({
      ...state,
      draftSaveStatus,
      detectedOutlineReview,
      dispatch,
      canUndo: state.history.index > 0,
      canRedo: state.history.index < state.history.stack.length - 1,
      undo,
      redo,
    }),
    [state, draftSaveStatus, detectedOutlineReview, dispatch, undo, redo],
  );

  return <TraceContext.Provider value={value}>{children}</TraceContext.Provider>;
}

export function useTrace(): TraceStore {
  const store = useContext(TraceContext);
  if (!store) throw new Error("useTrace must be used inside a TraceProvider");
  return store;
}
