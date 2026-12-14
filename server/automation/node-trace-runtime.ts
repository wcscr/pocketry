import { createHash } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { runAutoCalibration, type AutoCalibrationResult } from "../../client/src/lib/calibrate/auto-calibrate";
import { hasArucoSupport } from "../../client/src/lib/calibrate/detect";
import { findPaperCorners } from "../../client/src/lib/calibrate/paper-corners";
import {
  proposalFromPageCorners,
  RECTIFIED_IMAGE_MAX,
  runPerspectiveCorrection,
  scalePerspectiveProposal,
  validPerspectiveQuad,
  type PerspectiveCorrectionResult,
  type PerspectiveProposal,
  type PerspectiveQuad,
} from "../../client/src/lib/calibrate/perspective";
import { SKEW_WARN_FRACTION } from "../../client/src/lib/calibrate/solve";
import {
  rectifiedSheetInkRegions,
  TEMPLATE_PAPER_MM,
  templateInkRegionsMm,
  templateMarkerCentersMm,
  templateMarkerSizeMm,
  templatePaper,
  type TemplatePaper,
  type TemplateVariant,
} from "../../client/src/lib/calibrate/template";
import { hasWhitePaperBackground } from "../../client/src/lib/detect/background-choice";
import { MatScope, type OpenCV } from "../../client/src/lib/detect/segment-opencv";
import {
  createTeedDetector,
  TEED_HIGH_DETAIL_SHA256,
  TEED_MODEL_BYTES,
  TEED_MODEL_SHA256,
} from "../../client/src/lib/detect/teed";
import type { DetectResult, ImageLike } from "../../client/src/lib/detect/types";
import { generateOutlineSVG } from "../../client/src/lib/export/svg";
import { traceMaterialOutline } from "../../client/src/lib/geometry/contour-role";
import { fitImageWithin, type ImageRasterLimit } from "../../client/src/lib/geometry/image-rotation";
import { outlineBounds } from "../../client/src/lib/geometry/outline";
import { importSvgCanvasOutline, readSvgCanvas } from "../../client/src/lib/geometry/svg-import";
import { processImage } from "../../client/src/lib/image-processor";
import {
  applyContourEdits,
  detectSuspectSegments,
  MIN_CONTOUR_AREA_MM2,
  resolveEditedOutline,
  serializeOutlineVertices,
  type IndexedContour,
  type SuspectSegmentHint,
  type TraceContourEdit,
} from "./contour-edits";
import { withKernel } from "../../client/src/lib/manifold/runtime";
import { CURVE_TOLERANCE_MM, sampleCurves } from "../../shared/geometry/curves";
import { projectPoint, type Homography } from "../../shared/geometry/projective";
import { ringArea } from "../../shared/geometry/rings";
import { mmPerPixel, type Calibration } from "../../shared/geometry/scale";
import type { Outline, Point, Rect, Ring } from "../../shared/geometry/types";
import { LibraryError } from "../../shared/project-library/format";
import {
  decodePhoto,
  encodeJpeg,
  encodePng,
  type ExifOrientation,
  type PhotoFormat,
} from "./photo-codec";

export const DETECTION_CANVAS_MAX: ImageRasterLimit = { width: 1600, height: 1600 };
export const AID_RETRY_CANVAS_MAX: ImageRasterLimit = { width: 2400, height: 2400 };
export const OVERLAY_MAX_SIDE_PX = 1024;
export const MAX_TRACE_OVERLAY_UPSCALE = 4;
export const DEFAULT_OVERLAY_JPEG_QUALITY = 80;
export const MAX_INLINE_OVERLAY_BYTES = 512 * 1024;
const MIN_ROI_SIDE_PX = 16;

export type CalibrationOverride =
  | {
      kind: "paper-corners";
      paper: TemplatePaper;
      corners: PerspectiveQuad;
      orientation?: "portrait" | "landscape";
    }
  | {
      kind: "manual-ruler";
      startPx: Point;
      endPx: Point;
      lengthMm: number;
    };

export type InspectCalibrationStatus =
  | "calibrated"
  | "calibrated-strip"
  | "paper-corners"
  | "manual-ruler"
  | "foreign-sheet"
  | "invalid-strip"
  | "no-markers";

export interface InspectPhotoInput {
  photoBytes: Uint8Array;
  calibrationOverride?: CalibrationOverride;
  includeInlineJpeg?: boolean;
}

export interface InspectPhotoRuntimeResult {
  sourceSha256: string;
  format: PhotoFormat;
  orientation: ExifOrientation;
  originalSizePx: { width: number; height: number };
  workingSizePx: { width: number; height: number };
  rectified: boolean;
  calibrationStatus: InspectCalibrationStatus;
  mmPerPx: number | null;
  paper?: TemplatePaper;
  template?: TemplateVariant;
  paperBounds?: Rect;
  defaultSafeRoi?: Rect;
  detectedPaperCorners?: PerspectiveQuad;
  warnings: string[];
  overlayPng: Uint8Array;
  inlineOverlayJpegBase64?: string;
}

export interface TracePhotoInput {
  photoBytes: Uint8Array;
  roi?: Rect;
  calibrationOverride?: CalibrationOverride;
  boundary?: "auto" | "teed" | "color";
  highDetail?: boolean;
  sensitivity?: number;
  includeInteriorHoles?: boolean;
  marginMm?: number;
  annotateVertices?: boolean;
  includeVertices?: boolean;
  includeInlineJpeg?: boolean;
  signal?: AbortSignal;
}

export interface TraceOutlineSummary {
  widthMm: number;
  heightMm: number;
  partCount: number;
  holeCount: number;
  vertexCount: number;
}

export interface TracePhotoRuntimeResult {
  sourceSha256: string;
  format: PhotoFormat;
  orientation: ExifOrientation;
  workingSizePx: { width: number; height: number };
  roi: Rect;
  overlayCropPx: Rect;
  calibrationStatus: InspectCalibrationStatus;
  mmPerPx: number;
  detector: {
    requested: "auto" | "teed" | "color";
    selected: "teed" | "color";
    engine: DetectResult["engine"];
    highDetail: boolean;
    refinement?: DetectResult["refinement"];
  };
  outlineSummary: TraceOutlineSummary;
  contours?: IndexedContour[];
  suspectSegments: SuspectSegmentHint[];
  svgText: string;
  inferredOccludedEdge: boolean;
  estimatedEdgeRegionCount: number;
  warnings: string[];
  overlayPng: Uint8Array;
  inlineOverlayJpegBase64?: string;
}

export interface EditTraceOutlineInput {
  svgText?: string;
  contours?: { outer: Point[]; holes?: Point[][] }[];
  workingSizePx?: { width: number; height: number };
  mmPerPx?: number;
  photoBytes?: Uint8Array;
  roi?: Rect;
  viewCropPx?: Rect;
  calibrationOverride?: CalibrationOverride;
  edits: TraceContourEdit[];
  annotateVertices?: boolean;
  includeVertices?: boolean;
  includeInlineJpeg?: boolean;
}

export interface EditTraceOutlineRuntimeResult {
  sourcePhotoSha256?: string;
  workingSizePx: { width: number; height: number };
  roi: Rect;
  overlayCropPx: Rect;
  mmPerPx: number;
  outlineSummary: TraceOutlineSummary;
  contours?: IndexedContour[];
  crossesItself: boolean;
  suspectSegments: SuspectSegmentHint[];
  svgText: string;
  warnings: string[];
  overlayPng: Uint8Array;
  inlineOverlayJpegBase64?: string;
}

const require = createRequire(import.meta.url);
let cachedCvPromise: Promise<OpenCV> | null = null;

/** Resolve a bundled static asset under `client/public/` from either `server/automation/` or `dist/automation/`. */
export function resolveAutomationPublicAsset(relativePath: string): string {
  const here = dirname(fileURLToPath(import.meta.url));
  const candidates = [
    resolve(here, "../../client/public", relativePath),
    resolve(here, "../public", relativePath),
  ];
  for (const candidate of candidates) {
    if (existsSync(candidate)) return candidate;
  }
  throw new LibraryError(
    "storage",
    `Required automation asset could not be located: client/public/${relativePath}`,
  );
}

/** Load Pocketry's bundled OpenCV.js WASM runtime once per Node process/worker. */
export function loadNodeOpenCV(): Promise<OpenCV> {
  if (!cachedCvPromise) {
    cachedCvPromise = (async () => {
      const cvPath = resolveAutomationPublicAsset("opencv/opencv.js");
      const cv = await (require(cvPath) as Promise<OpenCV>);
      if (!hasArucoSupport(cv) || typeof cv.warpPerspective !== "function") {
        throw new LibraryError("storage", "Loaded OpenCV runtime is missing ArUco or perspective support.");
      }
      return cv;
    })().catch((error) => {
      cachedCvPromise = null;
      throw error;
    });
  }
  return cachedCvPromise;
}

/** Read and SHA-256-verify a bundled TEED ONNX model directly from disk. */
export function loadNodeTeedModelBytes(highDetail = false): Uint8Array {
  const filename = highDetail ? "teed-768-b50a01b1.onnx" : "teed-512-f1a4f305.onnx";
  const expectedSha256 = highDetail ? TEED_HIGH_DETAIL_SHA256 : TEED_MODEL_SHA256;
  const modelPath = resolveAutomationPublicAsset(`models/teed/${filename}`);
  const bytes = new Uint8Array(readFileSync(modelPath));
  if (bytes.byteLength !== TEED_MODEL_BYTES) {
    throw new LibraryError("corrupt", `TEED model ${filename} has unexpected size (${bytes.byteLength} bytes).`);
  }
  const actualSha256 = createHash("sha256").update(bytes).digest("hex");
  if (actualSha256 !== expectedSha256) {
    throw new LibraryError("corrupt", `TEED model ${filename} SHA-256 verification failed.`);
  }
  return bytes;
}

function asImageData(image: ImageLike): ImageData {
  return {
    width: image.width,
    height: image.height,
    data: image.data,
    colorSpace: "srgb",
  } as ImageData;
}

function resizeRgba(cv: OpenCV, image: ImageLike, targetWidth: number, targetHeight: number): ImageLike {
  if (image.width === targetWidth && image.height === targetHeight) return image;
  const scope = new MatScope();
  try {
    const src = scope.track(cv.matFromImageData(asImageData(image)));
    const dst = scope.track(new cv.Mat());
    const interpolation = targetWidth < image.width || targetHeight < image.height
      ? (cv as unknown as { INTER_AREA: number }).INTER_AREA
      : cv.INTER_LINEAR;
    cv.resize(src, dst, new cv.Size(targetWidth, targetHeight), 0, 0, interpolation);
    return {
      width: dst.cols,
      height: dst.rows,
      data: new Uint8ClampedArray(dst.data),
    };
  } finally {
    scope.dispose();
  }
}

function fitRgbaWithin(
  cv: OpenCV,
  image: ImageLike,
  limit: ImageRasterLimit,
): { image: ImageLike; toWorking: { x: number; y: number } } {
  const fitted = fitImageWithin({ width: image.width, height: image.height }, limit);
  if (fitted.width === image.width && fitted.height === image.height) {
    return { image, toWorking: { x: 1, y: 1 } };
  }
  const resized = resizeRgba(cv, image, fitted.width, fitted.height);
  return {
    image: resized,
    toWorking: {
      x: image.width / resized.width,
      y: image.height / resized.height,
    },
  };
}

function cropRgba(image: ImageLike, rect: Rect): ImageLike {
  const x0 = Math.max(0, Math.floor(rect.x));
  const y0 = Math.max(0, Math.floor(rect.y));
  const x1 = Math.min(image.width, Math.ceil(rect.x + rect.width));
  const y1 = Math.min(image.height, Math.ceil(rect.y + rect.height));
  const width = x1 - x0;
  const height = y1 - y0;
  if (width <= 0 || height <= 0) {
    throw new LibraryError("validation", "ROI falls outside the photo bounds.");
  }
  const out = new Uint8ClampedArray(width * height * 4);
  for (let y = 0; y < height; y++) {
    const srcStart = ((y0 + y) * image.width + x0) * 4;
    out.set(image.data.subarray(srcStart, srcStart + width * 4), y * width * 4);
  }
  return { width, height, data: out };
}

function exactTemplatePaperBounds(
  corrected: PerspectiveCorrectionResult,
  template: TemplateVariant,
): Rect {
  const page = TEMPLATE_PAPER_MM[templatePaper(template)];
  const first = templateMarkerCentersMm(template)[0];
  return {
    x: corrected.destination[0].x - first.x * corrected.pxPerMm,
    y: corrected.destination[0].y - first.y * corrected.pxPerMm,
    width: page.width * corrected.pxPerMm,
    height: page.height * corrected.pxPerMm,
  };
}

function computeTemplateSafeRoi(
  template: TemplateVariant,
  exactPaperBounds: Rect,
  workingWidth: number,
  workingHeight: number,
): Rect | undefined {
  const page = TEMPLATE_PAPER_MM[templatePaper(template)];
  const centers = templateMarkerCentersMm(template);
  const markerHalf = templateMarkerSizeMm(template) / 2;
  if (centers.length < 4 || page.width <= 0 || page.height <= 0) return undefined;
  const pxPerMmX = exactPaperBounds.width / page.width;
  const pxPerMmY = exactPaperBounds.height / page.height;
  // Stay cleanly inside the four corner markers, below all printed header/label text, and above the 100 mm bar.
  const xs = centers.map(c => c.x);
  const ys = centers.map(c => c.y);
  const leftMm = Math.min(...xs) + markerHalf + 4;
  const rightMm = Math.max(...xs) - markerHalf - 4;
  let topMm = Math.min(...ys) + markerHalf + 4;
  let bottomMm = Math.max(...ys) - markerHalf - 4;
  for (const region of templateInkRegionsMm(template)) {
    const regionBottom = region.y + region.height;
    if (regionBottom < page.height * 0.45) {
      topMm = Math.max(topMm, regionBottom + 3);
    } else if (region.y > page.height * 0.55) {
      bottomMm = Math.min(bottomMm, region.y - 3);
    }
  }
  if (rightMm <= leftMm + 10 || bottomMm <= topMm + 10) return undefined;

  const x = Math.max(0, Math.round(exactPaperBounds.x + leftMm * pxPerMmX));
  const y = Math.max(0, Math.round(exactPaperBounds.y + topMm * pxPerMmY));
  const x2 = Math.min(workingWidth, Math.round(exactPaperBounds.x + rightMm * pxPerMmX));
  const y2 = Math.min(workingHeight, Math.round(exactPaperBounds.y + bottomMm * pxPerMmY));
  if (x2 - x < MIN_ROI_SIDE_PX || y2 - y < MIN_ROI_SIDE_PX) return undefined;
  return { x, y, width: x2 - x, height: y2 - y };
}

function scaleRing(ring: Ring, scaleX: number, scaleY: number): Ring {
  return ring.map(p => ({ x: p.x * scaleX, y: p.y * scaleY }));
}

function projectRingSafe(ring: Ring, homography: Homography, referencePoint: Point): Ring | undefined {
  const weight = (p: Point) => homography[6] * p.x + homography[7] * p.y + homography[8];
  const refWeight = weight(referencePoint);
  if (!Number.isFinite(refWeight) || Math.abs(refWeight) < 1e-12) return undefined;
  const projected: Ring = [];
  for (const p of ring) {
    if (!Number.isFinite(p.x) || !Number.isFinite(p.y)) return undefined;
    if (weight(p) * refWeight <= 0) return undefined;
    try {
      const out = projectPoint(homography, p);
      if (!Number.isFinite(out.x) || !Number.isFinite(out.y)) return undefined;
      projected.push(out);
    } catch {
      return undefined;
    }
  }
  return projected;
}

function roundNum(value: number, decimals = 2): number {
  const factor = 10 ** decimals;
  return Math.round(value * factor) / factor;
}

interface PreparedWorkspace {
  sourceSha256: string;
  format: PhotoFormat;
  orientation: ExifOrientation;
  originalSizePx: { width: number; height: number };
  workingImage: ImageLike;
  rectified: boolean;
  calibrationStatus: InspectCalibrationStatus;
  calibration: Calibration | null;
  mmPerPx: number | null;
  paper?: TemplatePaper;
  template?: TemplateVariant;
  paperBounds?: Rect;
  exactPaperBounds?: Rect;
  defaultSafeRoi?: Rect;
  detectedPaperCorners?: PerspectiveQuad;
  recognizedSheet: boolean;
  aidOutlineWorking?: Ring;
  wholeSheetSample?: { image: ImageLike; toWorking: { x: number; y: number } };
  warnings: string[];
}

function signedQuadAreaTwice(points: readonly Point[]): number {
  let areaTwice = 0;
  for (let i = 0; i < points.length; i++) {
    const a = points[i];
    const b = points[(i + 1) % points.length];
    areaTwice += a.x * b.y - b.x * a.y;
  }
  return areaTwice;
}

function validateCalibrationOverride(
  override: CalibrationOverride,
  width: number,
  height: number,
): void {
  const inBounds = (p: Point) =>
    Number.isFinite(p.x) && Number.isFinite(p.y) && p.x >= 0 && p.x <= width && p.y >= 0 && p.y <= height;
  if (override.kind === "paper-corners") {
    if (
      override.corners.length !== 4 ||
      !override.corners.every(inBounds) ||
      !validPerspectiveQuad(override.corners) ||
      signedQuadAreaTwice(override.corners) <= 0
    ) {
      throw new LibraryError(
        "validation",
        `calibrationOverride.corners must be 4 clockwise corners (TL, TR, BR, BL) inside the uncalibrated workingSizePx (${width}x${height}) forming a convex quad.`,
      );
    }
    return;
  }
  if (!inBounds(override.startPx) || !inBounds(override.endPx)) {
    throw new LibraryError(
      "validation",
      `calibrationOverride ruler endpoints must lie inside the uncalibrated workingSizePx (${width}x${height}).`,
    );
  }
  const distPx = Math.hypot(override.endPx.x - override.startPx.x, override.endPx.y - override.startPx.y);
  if (!Number.isFinite(override.lengthMm) || override.lengthMm <= 0 || distPx < 10) {
    throw new LibraryError("validation", "calibrationOverride manual ruler must have positive lengthMm and >= 10 px span.");
  }
}

async function preparePhotoWorkspace(
  cv: OpenCV,
  photoBytes: Uint8Array,
  calibrationOverride?: CalibrationOverride,
): Promise<PreparedWorkspace> {
  const sourceSha256 = createHash("sha256").update(photoBytes).digest("hex");
  const decoded = await decodePhoto(photoBytes);
  const upright = decoded.image;
  const originalSizePx = { width: upright.width, height: upright.height };
  const warnings: string[] = [];

  if (calibrationOverride) {
    // Uncalibrated inspect_photo emits grid labels and detectedPaperCorners in
    // workingSizePx = fitImageWithin(originalSizePx, RECTIFIED_IMAGE_MAX).
    const boundedSize = fitImageWithin(originalSizePx, RECTIFIED_IMAGE_MAX);
    validateCalibrationOverride(calibrationOverride, boundedSize.width, boundedSize.height);
    if (calibrationOverride.kind === "paper-corners") {
      const baseProposal = proposalFromPageCorners(calibrationOverride.corners);
      if (!baseProposal) {
        throw new LibraryError("validation", "Invalid paper corner quad.");
      }
      const proposal: PerspectiveProposal = calibrationOverride.orientation
        ? {
            source: "manual",
            points: baseProposal.points,
            ...(calibrationOverride.orientation === "landscape" ? { paperOrientation: "landscape" as const } : {}),
          }
        : baseProposal;
      const scaledProposal = scalePerspectiveProposal(
        proposal,
        upright.width / boundedSize.width,
        upright.height / boundedSize.height,
      );
      const corrected = runPerspectiveCorrection(cv, asImageData(upright), scaledProposal, calibrationOverride.paper);
      const workingImage: ImageLike = {
        width: corrected.imageData.width,
        height: corrected.imageData.height,
        data: corrected.imageData.data,
      };
      if (corrected.fullPhotoUnavailableReason) {
        warnings.push(`Perspective correction cropped to paper bounds: ${corrected.fullPhotoUnavailableReason}`);
      }
      warnings.push("Photo-derived dimensions are estimates; verify against calipers or a fit-check print.");
      return {
        sourceSha256,
        format: decoded.format,
        orientation: decoded.orientation,
        originalSizePx,
        workingImage,
        rectified: true,
        calibrationStatus: "paper-corners",
        calibration: corrected.calibration,
        mmPerPx: mmPerPixel(corrected.calibration),
        paper: calibrationOverride.paper,
        paperBounds: corrected.paperBounds ?? { x: 0, y: 0, width: workingImage.width, height: workingImage.height },
        recognizedSheet: false,
        warnings,
      };
    }

    // Manual ruler override: coordinates are already in uncalibrated workingSizePx.
    const bounded = fitRgbaWithin(cv, upright, RECTIFIED_IMAGE_MAX);
    const calibration: Calibration = {
      startX: calibrationOverride.startPx.x,
      startY: calibrationOverride.startPx.y,
      endX: calibrationOverride.endPx.x,
      endY: calibrationOverride.endPx.y,
      lengthMm: calibrationOverride.lengthMm,
    };
    warnings.push("Manual ruler calibration does not correct camera perspective skew.");
    warnings.push("Photo-derived dimensions are estimates; verify against calipers or a fit-check print.");
    return {
      sourceSha256,
      format: decoded.format,
      orientation: decoded.orientation,
      originalSizePx,
      workingImage: bounded.image,
      rectified: false,
      calibrationStatus: "manual-ruler",
      calibration,
      mmPerPx: mmPerPixel(calibration),
      recognizedSheet: false,
      warnings,
    };
  }

  // Automatic calibration: start at DETECTION_CANVAS_MAX (1600 px) and retry at AID_RETRY_CANVAS_MAX (2400 px)
  // if a measurement aid was partially seen (matching client/src/pages/trace.tsx).
  let detFrame = fitRgbaWithin(cv, upright, DETECTION_CANVAS_MAX);
  let auto: AutoCalibrationResult = runAutoCalibration(cv, asImageData(detFrame.image));
  let sheetCandidate: {
    paper: TemplatePaper;
    template: TemplateVariant;
    perspectiveProposal: PerspectiveProposal;
    frame: typeof detFrame;
  } | null =
    auto.kind === "calibrated"
      ? { paper: auto.paper, template: auto.template, perspectiveProposal: auto.perspectiveProposal, frame: detFrame }
      : auto.kind === "calibrated-strip" && auto.sheet
        ? { paper: auto.sheet.paper, template: auto.sheet.template, perspectiveProposal: auto.sheet.perspectiveProposal, frame: detFrame }
        : null;

  if (
    (auto.kind === "invalid-strip" || (auto.kind === "calibrated" && auto.stripFallbackReason)) &&
    (upright.width > DETECTION_CANVAS_MAX.width! || upright.height > DETECTION_CANVAS_MAX.height!)
  ) {
    const retryFrame = fitRgbaWithin(cv, upright, AID_RETRY_CANVAS_MAX);
    const retryAuto = runAutoCalibration(cv, asImageData(retryFrame.image));
    if (retryAuto.kind === "calibrated-strip") {
      detFrame = retryFrame;
      auto = retryAuto;
      if (retryAuto.sheet) {
        sheetCandidate = {
          paper: retryAuto.sheet.paper,
          template: retryAuto.sheet.template,
          perspectiveProposal: retryAuto.sheet.perspectiveProposal,
          frame: retryFrame,
        };
      }
    } else if (retryAuto.kind === "calibrated" && auto.kind !== "calibrated") {
      detFrame = retryFrame;
      auto = retryAuto;
      sheetCandidate = {
        paper: retryAuto.paper,
        template: retryAuto.template,
        perspectiveProposal: retryAuto.perspectiveProposal,
        frame: retryFrame,
      };
    }
  }

  if (auto.kind === "calibrated") {
    const scaledProposal = scalePerspectiveProposal(auto.perspectiveProposal, detFrame.toWorking.x, detFrame.toWorking.y);
    const corrected = runPerspectiveCorrection(cv, asImageData(upright), scaledProposal, auto.template);
    const workingImage: ImageLike = {
      width: corrected.imageData.width,
      height: corrected.imageData.height,
      data: corrected.imageData.data,
    };
    const exactBounds = exactTemplatePaperBounds(corrected, auto.template);
    const visiblePaperBounds = corrected.paperBounds ?? { x: 0, y: 0, width: workingImage.width, height: workingImage.height };
    if (auto.stripFallbackReason) {
      warnings.push(`Measurement aid was detected but unusable (${auto.stripFallbackReason}); fell back to sheet calibration.`);
    }
    if (auto.solution.maxDeviation > SKEW_WARN_FRACTION) {
      warnings.push(`Calibration skew warning: marker distances differed by ${roundNum(auto.solution.maxDeviation * 100, 1)}%.`);
    }
    if (corrected.fullPhotoUnavailableReason) {
      warnings.push(`Perspective correction cropped to paper bounds: ${corrected.fullPhotoUnavailableReason}`);
    }
    warnings.push("Photo-derived dimensions are estimates; verify against calipers or a fit-check print.");
    const wholeSheet = fitRgbaWithin(cv, workingImage, DETECTION_CANVAS_MAX);
    return {
      sourceSha256,
      format: decoded.format,
      orientation: decoded.orientation,
      originalSizePx,
      workingImage,
      rectified: true,
      calibrationStatus: "calibrated",
      calibration: corrected.calibration,
      mmPerPx: mmPerPixel(corrected.calibration),
      paper: auto.paper,
      template: auto.template,
      paperBounds: visiblePaperBounds,
      exactPaperBounds: exactBounds,
      defaultSafeRoi: computeTemplateSafeRoi(auto.template, exactBounds, workingImage.width, workingImage.height),
      recognizedSheet: true,
      wholeSheetSample: { image: wholeSheet.image, toWorking: wholeSheet.toWorking },
      warnings,
    };
  }

  if (auto.kind === "calibrated-strip") {
    if (sheetCandidate) {
      const scaledSheetProposal = scalePerspectiveProposal(
        sheetCandidate.perspectiveProposal,
        sheetCandidate.frame.toWorking.x,
        sheetCandidate.frame.toWorking.y,
      );
      const scaledAidCal: Calibration = {
        startX: auto.calibration.startX * detFrame.toWorking.x,
        startY: auto.calibration.startY * detFrame.toWorking.y,
        endX: auto.calibration.endX * detFrame.toWorking.x,
        endY: auto.calibration.endY * detFrame.toWorking.y,
        lengthMm: auto.calibration.lengthMm,
      };
      const corrected = runPerspectiveCorrection(
        cv,
        asImageData(upright),
        scaledSheetProposal,
        sheetCandidate.template,
        RECTIFIED_IMAGE_MAX,
        scaledAidCal,
      );
      const workingImage: ImageLike = {
        width: corrected.imageData.width,
        height: corrected.imageData.height,
        data: corrected.imageData.data,
      };
      const exactBounds = exactTemplatePaperBounds(corrected, sheetCandidate.template);
      const visiblePaperBounds = corrected.paperBounds ?? { x: 0, y: 0, width: workingImage.width, height: workingImage.height };
      const aidOutlineWorking = auto.aidOutline && corrected.sourceToCorrected
        ? projectRingSafe(
            scaleRing(auto.aidOutline, detFrame.toWorking.x, detFrame.toWorking.y),
            corrected.sourceToCorrected,
            scaledSheetProposal.points[0],
          )
        : undefined;
      if (auto.requiresPerspectiveCorrection) {
        warnings.push("Measurement aid required sheet perspective correction; paper warp was applied.");
      }
      if (auto.solution.maxDeviation > SKEW_WARN_FRACTION) {
        warnings.push(`Measurement aid skew warning: marker geometry deviated by ${roundNum(auto.solution.maxDeviation * 100, 1)}%; verify length and width.`);
      }
      if (corrected.fullPhotoUnavailableReason) {
        warnings.push(`Perspective correction cropped to paper bounds: ${corrected.fullPhotoUnavailableReason}`);
      }
      warnings.push("Photo-derived dimensions are estimates; verify against calipers or a fit-check print.");
      const wholeSheet = fitRgbaWithin(cv, workingImage, DETECTION_CANVAS_MAX);
      return {
        sourceSha256,
        format: decoded.format,
        orientation: decoded.orientation,
        originalSizePx,
        workingImage,
        rectified: true,
        calibrationStatus: "calibrated-strip",
        calibration: corrected.calibration,
        mmPerPx: mmPerPixel(corrected.calibration),
        paper: sheetCandidate.paper,
        template: sheetCandidate.template,
        paperBounds: visiblePaperBounds,
        exactPaperBounds: exactBounds,
        defaultSafeRoi: computeTemplateSafeRoi(sheetCandidate.template, exactBounds, workingImage.width, workingImage.height),
        recognizedSheet: true,
        aidOutlineWorking,
        wholeSheetSample: { image: wholeSheet.image, toWorking: wholeSheet.toWorking },
        warnings,
      };
    }

    // Measurement aid without a Pocketry calibration sheet.
    const bounded = fitRgbaWithin(cv, upright, RECTIFIED_IMAGE_MAX);
    const detToWorkingX = detFrame.toWorking.x / bounded.toWorking.x;
    const detToWorkingY = detFrame.toWorking.y / bounded.toWorking.y;
    const calibration: Calibration = {
      startX: auto.calibration.startX * detToWorkingX,
      startY: auto.calibration.startY * detToWorkingY,
      endX: auto.calibration.endX * detToWorkingX,
      endY: auto.calibration.endY * detToWorkingY,
      lengthMm: auto.calibration.lengthMm,
    };
    const aidOutlineWorking = auto.aidOutline
      ? scaleRing(auto.aidOutline, detToWorkingX, detToWorkingY)
      : undefined;
    if (auto.solution.maxDeviation > SKEW_WARN_FRACTION) {
      warnings.push(`Measurement aid skew warning: marker geometry deviated by ${roundNum(auto.solution.maxDeviation * 100, 1)}%; verify length and width.`);
    }
    warnings.push("Calibrated from measurement aid without a Pocketry sheet; specify an explicit roi around the tool.");
    warnings.push("Photo-derived dimensions are estimates; verify against calipers or a fit-check print.");
    return {
      sourceSha256,
      format: decoded.format,
      orientation: decoded.orientation,
      originalSizePx,
      workingImage: bounded.image,
      rectified: false,
      calibrationStatus: "calibrated-strip",
      calibration,
      mmPerPx: mmPerPixel(calibration),
      recognizedSheet: false,
      aidOutlineWorking,
      warnings,
    };
  }

  // Uncalibrated: report status, try plain-paper corner detection as a hint.
  const bounded = fitRgbaWithin(cv, upright, RECTIFIED_IMAGE_MAX);
  const detToWorkingX = detFrame.toWorking.x / bounded.toWorking.x;
  const detToWorkingY = detFrame.toWorking.y / bounded.toWorking.y;
  const paperQuadDet = findPaperCorners(cv, asImageData(detFrame.image));
  const detectedPaperCorners = paperQuadDet
    ? (paperQuadDet.map(p => ({ x: roundNum(p.x * detToWorkingX, 1), y: roundNum(p.y * detToWorkingY, 1) })) as PerspectiveQuad)
    : undefined;

  let calibrationStatus: InspectCalibrationStatus = "no-markers";
  if (auto.kind === "foreign-sheet") {
    calibrationStatus = "foreign-sheet";
    warnings.push(`Detected non-Pocketry or incomplete ArUco sheet (${auto.family}: ${auto.reason}).`);
  } else if (auto.kind === "invalid-strip") {
    calibrationStatus = "invalid-strip";
    warnings.push(`Detected partial/invalid measurement aid (${auto.reason}).`);
  } else {
    warnings.push("No Pocketry calibration sheet or measurement aid markers detected.");
  }
  if (detectedPaperCorners) {
    warnings.push("Plain paper corners were detected; pass calibrationOverride { kind: \"paper-corners\", paper: \"letter\"|\"a4\", corners } or a manual-ruler override to calibrate.");
  } else {
    warnings.push("Provide calibrationOverride (paper-corners or manual-ruler) or retake the photo on a Pocketry calibration sheet.");
  }

  return {
    sourceSha256,
    format: decoded.format,
    orientation: decoded.orientation,
    originalSizePx,
    workingImage: bounded.image,
    rectified: false,
    calibrationStatus,
    calibration: null,
    mmPerPx: null,
    detectedPaperCorners,
    recognizedSheet: false,
    warnings,
  };
}

function chooseGridStep(spanPx: number): number {
  const candidates = [50, 100, 200, 250, 400, 500, 800, 1000];
  for (const step of candidates) {
    if (spanPx / step <= 9) return step;
  }
  return 1000;
}

function drawPolygonOnMat(
  cv: OpenCV,
  mat: unknown,
  scope: MatScope,
  ring: readonly Point[],
  scaleX: number,
  scaleY: number,
  color: [number, number, number, number],
  thickness: number,
  offsetX = 0,
  offsetY = 0,
): void {
  if (ring.length < 2) return;
  const coords: number[] = [];
  for (const p of ring) {
    coords.push(Math.round((p.x - offsetX) * scaleX), Math.round((p.y - offsetY) * scaleY));
  }
  const cvDraw = cv as unknown as {
    CV_32SC2: number;
    LINE_AA: number;
    MatVector: new () => { push_back(m: unknown): void; delete(): void };
    matFromArray(rows: number, cols: number, type: number, data: number[]): { delete(): void };
    polylines(img: unknown, pts: unknown, isClosed: boolean, color: unknown, thickness: number, lineType: number): void;
  };
  const ptsMat = scope.track(cvDraw.matFromArray(ring.length, 1, cvDraw.CV_32SC2, coords));
  const vec = scope.track(new cvDraw.MatVector());
  vec.push_back(ptsMat);
  cvDraw.polylines(mat, vec, true, new cv.Scalar(...color), thickness, cvDraw.LINE_AA);
}

function drawLabelOnMat(
  cv: OpenCV,
  mat: unknown,
  text: string,
  x: number,
  y: number,
  textColor: [number, number, number, number] = [255, 255, 255, 255],
  bgColor: [number, number, number, number] = [20, 24, 32, 255],
): void {
  const cvDraw = cv as unknown as {
    FONT_HERSHEY_SIMPLEX: number;
    LINE_AA: number;
    Point: new (x: number, y: number) => unknown;
    rectangle(img: unknown, pt1: unknown, pt2: unknown, color: unknown, thickness: number): void;
    putText(img: unknown, text: string, org: unknown, fontFace: number, fontScale: number, color: unknown, thickness: number, lineType: number): void;
  };
  const boxW = Math.max(24, text.length * 8 + 12);
  const boxH = 18;
  const rx = Math.max(0, Math.round(x));
  const ry = Math.max(0, Math.round(y));
  cvDraw.rectangle(mat, new cvDraw.Point(rx, ry), new cvDraw.Point(rx + boxW, ry + boxH), new cv.Scalar(...bgColor), -1);
  cvDraw.putText(
    mat,
    text,
    new cvDraw.Point(rx + 5, ry + 13),
    cvDraw.FONT_HERSHEY_SIMPLEX,
    0.4,
    new cv.Scalar(...textColor),
    1,
    cvDraw.LINE_AA,
  );
}

/** Render a bounded (<= 1024 px) diagnostic grid + calibration/ROI overlay directly via OpenCV.js. */
export function renderInspectOverlayRgba(
  cv: OpenCV,
  workingImage: ImageLike,
  details: {
    paperBounds?: Rect;
    defaultSafeRoi?: Rect;
    aidOutline?: Ring;
    detectedPaperCorners?: PerspectiveQuad;
  },
): ImageLike {
  const fitted = fitImageWithin(
    { width: workingImage.width, height: workingImage.height },
    { width: OVERLAY_MAX_SIDE_PX, height: OVERLAY_MAX_SIDE_PX },
  );
  const base = resizeRgba(cv, workingImage, fitted.width, fitted.height);
  const scaleX = base.width / workingImage.width;
  const scaleY = base.height / workingImage.height;

  const cvDraw = cv as unknown as {
    LINE_AA: number;
    Point: new (x: number, y: number) => unknown;
    line(img: unknown, pt1: unknown, pt2: unknown, color: unknown, thickness: number, lineType: number): void;
    rectangle(img: unknown, pt1: unknown, pt2: unknown, color: unknown, thickness: number, lineType: number): void;
  };

  const scope = new MatScope();
  try {
    const mat = scope.track(cv.matFromImageData(asImageData(base)));
    const step = chooseGridStep(Math.max(workingImage.width, workingImage.height));
    const gridColor = new cv.Scalar(80, 120, 180, 255);
    for (let x = step; x < workingImage.width; x += step) {
      const gx = Math.round(x * scaleX);
      cvDraw.line(mat, new cvDraw.Point(gx, 0), new cvDraw.Point(gx, base.height - 1), gridColor, 1, cvDraw.LINE_AA);
      drawLabelOnMat(cv, mat, String(x), Math.min(base.width - 36, gx + 2), 2);
    }
    for (let y = step; y < workingImage.height; y += step) {
      const gy = Math.round(y * scaleY);
      cvDraw.line(mat, new cvDraw.Point(0, gy), new cvDraw.Point(base.width - 1, gy), gridColor, 1, cvDraw.LINE_AA);
      drawLabelOnMat(cv, mat, String(y), 2, Math.min(base.height - 18, gy + 2));
    }

    if (details.paperBounds) {
      const b = details.paperBounds;
      cvDraw.rectangle(
        mat,
        new cvDraw.Point(Math.round(b.x * scaleX), Math.round(b.y * scaleY)),
        new cvDraw.Point(Math.round((b.x + b.width) * scaleX), Math.round((b.y + b.height) * scaleY)),
        new cv.Scalar(0, 190, 255, 255),
        2,
        cvDraw.LINE_AA,
      );
    }
    if (details.detectedPaperCorners) {
      drawPolygonOnMat(cv, mat, scope, details.detectedPaperCorners, scaleX, scaleY, [255, 165, 0, 255], 2);
    }
    if (details.aidOutline && details.aidOutline.length >= 3) {
      drawPolygonOnMat(cv, mat, scope, details.aidOutline, scaleX, scaleY, [220, 50, 220, 255], 2);
    }
    if (details.defaultSafeRoi) {
      const r = details.defaultSafeRoi;
      const x1 = Math.round(r.x * scaleX);
      const y1 = Math.round(r.y * scaleY);
      const x2 = Math.round((r.x + r.width) * scaleX);
      const y2 = Math.round((r.y + r.height) * scaleY);
      cvDraw.rectangle(mat, new cvDraw.Point(x1, y1), new cvDraw.Point(x2, y2), new cv.Scalar(30, 200, 80, 255), 2, cvDraw.LINE_AA);
      drawLabelOnMat(cv, mat, "SAFE ROI", x1 + 4, y1 + 4, [255, 255, 255, 255], [20, 120, 50, 255]);
    }
    return { width: base.width, height: base.height, data: new Uint8ClampedArray(mat.data) };
  } finally {
    scope.dispose();
  }
}

/** Clamp an explicit working-pixel sub-crop for zoomed overlay inspection without altering the ROI or contour. */
export function clampViewCropPx(
  crop: Rect,
  workingSize: { width: number; height: number },
): Rect {
  if (
    !Number.isFinite(crop.x) || !Number.isFinite(crop.y)
    || !Number.isFinite(crop.width) || !Number.isFinite(crop.height)
    || crop.width < MIN_ROI_SIDE_PX || crop.height < MIN_ROI_SIDE_PX
  ) {
    throw new LibraryError("validation", `viewCropPx must have finite coordinates and width/height >= ${MIN_ROI_SIDE_PX} px.`);
  }
  const x1 = Math.max(0, Math.min(workingSize.width, Math.floor(crop.x)));
  const y1 = Math.max(0, Math.min(workingSize.height, Math.floor(crop.y)));
  const x2 = Math.max(0, Math.min(workingSize.width, Math.ceil(crop.x + crop.width)));
  const y2 = Math.max(0, Math.min(workingSize.height, Math.ceil(crop.y + crop.height)));
  const width = x2 - x1;
  const height = y2 - y1;
  if (width < MIN_ROI_SIDE_PX || height < MIN_ROI_SIDE_PX) {
    throw new LibraryError(
      "validation",
      `viewCropPx overlaps fewer than ${MIN_ROI_SIDE_PX}x${MIN_ROI_SIDE_PX} working pixels within ${workingSize.width}x${workingSize.height}.`,
    );
  }
  return { x: x1, y: y1, width, height };
}

/** Compute a padded working-pixel crop tightly framing the traced ROI and outline for verification overlays. */
export function computeTraceOverlayCrop(
  workingSize: { width: number; height: number },
  roi: Rect,
  outline: Outline,
  estimatedEdgeRegions?: readonly Ring[],
): Rect {
  let minX = roi.x;
  let minY = roi.y;
  let maxX = roi.x + roi.width;
  let maxY = roi.y + roi.height;

  const bounds = outlineBounds(outline);
  if (bounds) {
    minX = Math.min(minX, bounds.minX);
    minY = Math.min(minY, bounds.minY);
    maxX = Math.max(maxX, bounds.maxX);
    maxY = Math.max(maxY, bounds.maxY);
  }
  for (const ring of estimatedEdgeRegions ?? []) {
    for (const pt of ring) {
      if (!Number.isFinite(pt.x) || !Number.isFinite(pt.y)) continue;
      minX = Math.min(minX, pt.x);
      minY = Math.min(minY, pt.y);
      maxX = Math.max(maxX, pt.x);
      maxY = Math.max(maxY, pt.y);
    }
  }

  minX = Math.max(0, Math.min(workingSize.width, minX));
  minY = Math.max(0, Math.min(workingSize.height, minY));
  maxX = Math.max(0, Math.min(workingSize.width, maxX));
  maxY = Math.max(0, Math.min(workingSize.height, maxY));

  const focusW = Math.max(1, maxX - minX);
  const focusH = Math.max(1, maxY - minY);
  const padPx = Math.round(Math.min(120, Math.max(24, Math.max(focusW, focusH) * 0.12)));

  const x0 = Math.max(0, Math.floor(minX - padPx));
  const y0 = Math.max(0, Math.floor(minY - padPx));
  const x1 = Math.min(workingSize.width, Math.ceil(maxX + padPx));
  const y1 = Math.min(workingSize.height, Math.ceil(maxY + padPx));
  if (x1 <= x0 || y1 <= y0) {
    return { x: 0, y: 0, width: workingSize.width, height: workingSize.height };
  }
  return { x: x0, y: y0, width: x1 - x0, height: y1 - y0 };
}

function chooseZoomGridStep(spanPx: number): number {
  const candidates = [10, 20, 25, 50, 100, 200, 250, 500];
  for (const step of candidates) {
    if (spanPx / step <= 8) return step;
  }
  return 500;
}

function drawZoomGridOnMat(
  cv: OpenCV,
  mat: unknown,
  base: { width: number; height: number },
  crop: Rect,
  scaleX: number,
  scaleY: number,
): void {
  const cvDraw = cv as unknown as {
    LINE_AA: number;
    Point: new (x: number, y: number) => unknown;
    line(img: unknown, pt1: unknown, pt2: unknown, color: unknown, thickness: number, lineType: number): void;
  };

  // Subtle working-pixel coordinate grid across the zoomed crop.
  const step = chooseZoomGridStep(Math.max(crop.width, crop.height));
  const gridColor = new cv.Scalar(95, 135, 195, 255);
  const firstX = Math.ceil(crop.x / step) * step;
  for (let x = firstX; x < crop.x + crop.width; x += step) {
    const gx = Math.round((x - crop.x) * scaleX);
    if (gx <= 0 || gx >= base.width - 1) continue;
    cvDraw.line(mat, new cvDraw.Point(gx, 0), new cvDraw.Point(gx, base.height - 1), gridColor, 1, cvDraw.LINE_AA);
    // Keep top ticks clear of the top-left dimension badge (x < 165).
    if (gx >= 165 && gx < base.width - 36) {
      drawLabelOnMat(cv, mat, String(x), gx + 2, 2, [235, 245, 255, 255], [28, 36, 52, 255]);
    }
  }
  const firstY = Math.ceil(crop.y / step) * step;
  for (let y = firstY; y < crop.y + crop.height; y += step) {
    const gy = Math.round((y - crop.y) * scaleY);
    if (gy <= 0 || gy >= base.height - 1) continue;
    cvDraw.line(mat, new cvDraw.Point(0, gy), new cvDraw.Point(base.width - 1, gy), gridColor, 1, cvDraw.LINE_AA);
    if (gy >= 24 && gy < base.height - 20) {
      drawLabelOnMat(cv, mat, String(y), 2, gy + 2, [235, 245, 255, 255], [28, 36, 52, 255]);
    }
  }
}

function drawVertexDotsAndLabelsOnly(
  cv: OpenCV,
  mat: unknown,
  base: { width: number; height: number },
  crop: Rect,
  scaleX: number,
  scaleY: number,
  outline: Outline,
): void {
  const cvDraw = cv as unknown as {
    LINE_AA: number;
    FONT_HERSHEY_SIMPLEX: number;
    Point: new (x: number, y: number) => unknown;
    circle(img: unknown, center: unknown, radius: number, color: unknown, thickness: number, lineType: number): void;
    rectangle(img: unknown, pt1: unknown, pt2: unknown, color: unknown, thickness: number): void;
    putText(img: unknown, text: string, org: unknown, fontFace: number, fontScale: number, color: unknown, thickness: number, lineType: number): void;
  };

  // Reserve the top-left dimension badge and grid-tick bands against label overlaps.
  const placed: Array<{ x1: number; y1: number; x2: number; y2: number }> = [
    { x1: 0, y1: 0, x2: 170, y2: 24 },
  ];
  const overlaps = (x1: number, y1: number, x2: number, y2: number): boolean =>
    placed.some(b => x1 < b.x2 && x2 > b.x1 && y1 < b.y2 && y2 > b.y1);

  const multiContour = outline.length > 1;
  const annotateRing = (ring: Ring, prefix: string, dotFill: [number, number, number, number]) => {
    for (let i = 0; i < ring.length; i++) {
      const vx = Math.round((ring[i].x - crop.x) * scaleX);
      const vy = Math.round((ring[i].y - crop.y) * scaleY);
      if (vx < 0 || vx >= base.width || vy < 0 || vy >= base.height) continue;
      cvDraw.circle(mat, new cvDraw.Point(vx, vy), 3, new cv.Scalar(...dotFill), -1, cvDraw.LINE_AA);
      cvDraw.circle(mat, new cvDraw.Point(vx, vy), 3, new cv.Scalar(15, 20, 28, 255), 1, cvDraw.LINE_AA);

      const text = prefix ? `${prefix}:${i}` : String(i);
      const boxW = Math.max(16, text.length * 7 + 6);
      const boxH = 14;
      // Try 4 compact offsets around the vertex dot so labels stay clear of each other and borders.
      const candidates: Array<[number, number]> = [
        [vx + 5, vy - boxH - 2],
        [vx + 5, vy + 4],
        [vx - boxW - 5, vy - boxH - 2],
        [vx - boxW - 5, vy + 4],
      ];
      for (const [cx, cy] of candidates) {
        const x1 = Math.max(2, Math.min(base.width - boxW - 2, cx));
        const y1 = Math.max(2, Math.min(base.height - boxH - 2, cy));
        const x2 = x1 + boxW;
        const y2 = y1 + boxH;
        if (!overlaps(x1 - 2, y1 - 2, x2 + 2, y2 + 2)) {
          placed.push({ x1, y1, x2, y2 });
          cvDraw.rectangle(mat, new cvDraw.Point(x1, y1), new cvDraw.Point(x2, y2), new cv.Scalar(16, 22, 32, 255), -1);
          cvDraw.putText(
            mat,
            text,
            new cvDraw.Point(x1 + 3, y1 + 11),
            cvDraw.FONT_HERSHEY_SIMPLEX,
            0.34,
            new cv.Scalar(255, 255, 255, 255),
            1,
            cvDraw.LINE_AA,
          );
          break;
        }
      }
    }
  };

  for (let c = 0; c < outline.length; c++) {
    const part = outline[c];
    annotateRing(part.outer, multiContour ? `c${c}` : "", [255, 255, 255, 255]);
    for (let h = 0; h < part.holes.length; h++) {
      annotateRing(part.holes[h], multiContour ? `c${c}h${h}` : `h${h}`, [180, 245, 255, 255]);
    }
  }
}

/** Render a bounded (<= 1024 px) ROI-zoomed contour verification overlay directly via OpenCV.js. */
export function renderTraceOverlayRgba(
  cv: OpenCV,
  workingImage: ImageLike | null,
  details: {
    workingSize?: { width: number; height: number };
    roi: Rect;
    outline: Outline;
    estimatedEdgeRegions?: readonly Ring[];
    outlineSizeMm?: { widthMm: number; heightMm: number };
    crop?: Rect;
    annotateVertices?: boolean;
  },
): ImageLike {
  const workingSize = workingImage
    ? { width: workingImage.width, height: workingImage.height }
    : details.workingSize;
  if (!workingSize || !(workingSize.width > 0) || !(workingSize.height > 0)) {
    throw new LibraryError("validation", "workingSize is required when rendering an overlay without a photo.");
  }
  const crop = details.crop ?? computeTraceOverlayCrop(
    workingSize,
    details.roi,
    details.outline,
    details.estimatedEdgeRegions,
  );
  const longest = Math.max(1, crop.width, crop.height);
  const scale = longest > OVERLAY_MAX_SIDE_PX
    ? OVERLAY_MAX_SIDE_PX / longest
    : Math.min(MAX_TRACE_OVERLAY_UPSCALE, OVERLAY_MAX_SIDE_PX / longest);
  const targetWidth = Math.max(1, Math.min(OVERLAY_MAX_SIDE_PX, Math.round(crop.width * scale)));
  const targetHeight = Math.max(1, Math.min(OVERLAY_MAX_SIDE_PX, Math.round(crop.height * scale)));
  const base: ImageLike = workingImage
    ? resizeRgba(cv, cropRgba(workingImage, crop), targetWidth, targetHeight)
    : {
        width: targetWidth,
        height: targetHeight,
        data: new Uint8ClampedArray(targetWidth * targetHeight * 4).fill(248),
      };
  const scaleX = base.width / Math.max(1, crop.width);
  const scaleY = base.height / Math.max(1, crop.height);

  const cvDraw = cv as unknown as {
    LINE_AA: number;
    Point: new (x: number, y: number) => unknown;
    rectangle(img: unknown, pt1: unknown, pt2: unknown, color: unknown, thickness: number, lineType: number): void;
  };

  const scope = new MatScope();
  try {
    const mat = scope.track(cv.matFromImageData(asImageData(base)));
    if (details.annotateVertices) {
      // Draw grid underneath contours so contours and dots sit cleanly on top.
      drawZoomGridOnMat(cv, mat, base, crop, scaleX, scaleY);
    }
    const r = details.roi;
    const rx1 = Math.max(0, Math.min(base.width - 1, Math.round((r.x - crop.x) * scaleX)));
    const ry1 = Math.max(0, Math.min(base.height - 1, Math.round((r.y - crop.y) * scaleY)));
    const rx2 = Math.max(0, Math.min(base.width - 1, Math.round((r.x + r.width - crop.x) * scaleX)));
    const ry2 = Math.max(0, Math.min(base.height - 1, Math.round((r.y + r.height - crop.y) * scaleY)));
    cvDraw.rectangle(
      mat,
      new cvDraw.Point(rx1, ry1),
      new cvDraw.Point(rx2, ry2),
      new cv.Scalar(40, 120, 255, 255),
      2,
      cvDraw.LINE_AA,
    );
    for (const part of details.outline) {
      drawPolygonOnMat(cv, mat, scope, part.outer, scaleX, scaleY, [20, 220, 70, 255], 2, crop.x, crop.y);
      for (const hole of part.holes) {
        drawPolygonOnMat(cv, mat, scope, hole, scaleX, scaleY, [0, 210, 240, 255], 2, crop.x, crop.y);
      }
    }
    for (const est of details.estimatedEdgeRegions ?? []) {
      drawPolygonOnMat(cv, mat, scope, est, scaleX, scaleY, [255, 165, 0, 255], 3, crop.x, crop.y);
    }
    if (details.annotateVertices) {
      drawVertexDotsAndLabelsOnly(cv, mat, base, crop, scaleX, scaleY, details.outline);
    }
    if (details.outlineSizeMm && base.width >= 160 && base.height >= 40) {
      const label = `${details.outlineSizeMm.widthMm.toFixed(1)}x${details.outlineSizeMm.heightMm.toFixed(1)} mm`;
      drawLabelOnMat(cv, mat, label, 4, 4);
    }
    return { width: base.width, height: base.height, data: new Uint8ClampedArray(mat.data) };
  } finally {
    scope.dispose();
  }
}

/** Encode an overlay RGBA image to a base64 JPEG guaranteed to fit within MAX_INLINE_OVERLAY_BYTES (512 KiB). */
export async function encodeBoundedInlineOverlayJpeg(cv: OpenCV, overlay: ImageLike): Promise<string> {
  let current = overlay;
  for (const quality of [DEFAULT_OVERLAY_JPEG_QUALITY, 65, 50, 35]) {
    const jpeg = await encodeJpeg(current, quality);
    if (jpeg.byteLength <= MAX_INLINE_OVERLAY_BYTES) {
      return Buffer.from(jpeg).toString("base64");
    }
  }
  // If still > 512 KiB on a very noisy image, downscale to 768 px and encode at quality 60.
  const smaller = fitRgbaWithin(cv, current, { width: 768, height: 768 }).image;
  const jpeg = await encodeJpeg(smaller, 60);
  if (jpeg.byteLength > MAX_INLINE_OVERLAY_BYTES) {
    throw new LibraryError("resource-limit", "Encoded overlay image exceeded the 512 KiB inline MCP image cap.");
  }
  return Buffer.from(jpeg).toString("base64");
}

function sanitizeXmlCommentToken(value: string): string {
  const cleaned = value
    .replace(/[^a-zA-Z0-9._-]/g, "_")
    .replace(/-{2,}/g, "-")
    .replace(/^-+|-+$/g, "");
  return cleaned || "unknown";
}

type ProvenanceCalibrationStatus = InspectCalibrationStatus | "svg-canvas";

function injectTraceProvenanceComment(
  svgText: string,
  meta: {
    sourceSha256: string;
    calibrationStatus: ProvenanceCalibrationStatus;
    detector: string;
    fallbackReason?: string;
  },
): string {
  const safeFields = [
    `sourcePhotoSha256=${sanitizeXmlCommentToken(meta.sourceSha256)}`,
    `calibration=${sanitizeXmlCommentToken(meta.calibrationStatus)}`,
    `detector=${sanitizeXmlCommentToken(meta.detector)}`,
    ...(meta.fallbackReason ? [`fallback=${sanitizeXmlCommentToken(meta.fallbackReason)}`] : []),
  ].join(" ");
  const comment = `  <!-- Pocketry trace provenance: ${safeFields} -->`;
  const svgStart = svgText.indexOf("<svg");
  if (svgStart < 0) return svgText;
  const idx = svgText.indexOf(">\n", svgStart);
  if (idx < 0) return svgText;
  return `${svgText.slice(0, idx + 2)}${comment}\n${svgText.slice(idx + 2)}`;
}

/** Run headless Node photo inspection: decode, EXIF-orient, calibrate, rectify, and render gridded overlay. */
export async function inspectPhotoInNode(input: InspectPhotoInput): Promise<InspectPhotoRuntimeResult> {
  const cv = await loadNodeOpenCV();
  const ws = await preparePhotoWorkspace(cv, input.photoBytes, input.calibrationOverride);
  const overlayRgba = renderInspectOverlayRgba(cv, ws.workingImage, {
    paperBounds: ws.paperBounds,
    defaultSafeRoi: ws.defaultSafeRoi,
    aidOutline: ws.aidOutlineWorking,
    detectedPaperCorners: ws.detectedPaperCorners,
  });
  const overlayPng = await encodePng(overlayRgba);
  const inlineOverlayJpegBase64 = input.includeInlineJpeg
    ? await encodeBoundedInlineOverlayJpeg(cv, overlayRgba)
    : undefined;

  return {
    sourceSha256: ws.sourceSha256,
    format: ws.format,
    orientation: ws.orientation,
    originalSizePx: ws.originalSizePx,
    workingSizePx: { width: ws.workingImage.width, height: ws.workingImage.height },
    rectified: ws.rectified,
    calibrationStatus: ws.calibrationStatus,
    mmPerPx: ws.mmPerPx !== null ? roundNum(ws.mmPerPx, 6) : null,
    ...(ws.paper ? { paper: ws.paper } : {}),
    ...(ws.template ? { template: ws.template } : {}),
    ...(ws.paperBounds ? {
      paperBounds: {
        x: roundNum(ws.paperBounds.x, 1),
        y: roundNum(ws.paperBounds.y, 1),
        width: roundNum(ws.paperBounds.width, 1),
        height: roundNum(ws.paperBounds.height, 1),
      },
    } : {}),
    ...(ws.defaultSafeRoi ? { defaultSafeRoi: ws.defaultSafeRoi } : {}),
    ...(ws.detectedPaperCorners ? { detectedPaperCorners: ws.detectedPaperCorners } : {}),
    warnings: ws.warnings,
    overlayPng,
    ...(inlineOverlayJpegBase64 ? { inlineOverlayJpegBase64 } : {}),
  };
}

/** Run headless Node photo tracing: calibrate, rectify, crop ROI, run OpenCV/TEED processImage, render overlay & SVG. */
export async function tracePhotoInNode(input: TracePhotoInput): Promise<TracePhotoRuntimeResult> {
  const cv = await loadNodeOpenCV();
  const ws = await preparePhotoWorkspace(cv, input.photoBytes, input.calibrationOverride);
  if (!ws.calibration || ws.mmPerPx === null || !(ws.mmPerPx > 0)) {
    throw new LibraryError(
      "validation",
      `Cannot trace uncalibrated photo (${ws.calibrationStatus}). Run inspect_photo first and supply a calibrationOverride or use a Pocketry calibration sheet.`,
    );
  }

  const rawRoi = input.roi ?? ws.defaultSafeRoi;
  if (!rawRoi) {
    throw new LibraryError(
      "validation",
      "An explicit roi ({ x, y, width, height } in working pixels) is required when no Pocketry calibration sheet defaultSafeRoi is available. Run inspect_photo first.",
    );
  }
  if (![rawRoi.x, rawRoi.y, rawRoi.width, rawRoi.height].every(Number.isFinite)) {
    throw new LibraryError("validation", "ROI coordinates and dimensions must be finite numbers.");
  }
  const roiX0 = Math.max(0, Math.round(rawRoi.x));
  const roiY0 = Math.max(0, Math.round(rawRoi.y));
  const roiX1 = Math.min(ws.workingImage.width, Math.round(rawRoi.x + rawRoi.width));
  const roiY1 = Math.min(ws.workingImage.height, Math.round(rawRoi.y + rawRoi.height));
  const roi: Rect = {
    x: roiX0,
    y: roiY0,
    width: Math.max(0, roiX1 - roiX0),
    height: Math.max(0, roiY1 - roiY0),
  };
  if (roi.width < MIN_ROI_SIDE_PX || roi.height < MIN_ROI_SIDE_PX) {
    throw new LibraryError(
      "validation",
      `ROI (${roi.width}x${roi.height} px) is too small or outside the working photo (${ws.workingImage.width}x${ws.workingImage.height} px).`,
    );
  }

  const crop = cropRgba(ws.workingImage, roi);
  const includeInteriorHoles = input.includeInteriorHoles ?? false;
  const requestedBoundary = input.boundary ?? "auto";
  const selectedBoundary: "teed" | "color" = requestedBoundary === "auto"
    ? (!includeInteriorHoles && hasWhitePaperBackground(crop, ws.recognizedSheet) ? "teed" : "color")
    : requestedBoundary;
  if (input.highDetail && selectedBoundary === "color") {
    throw new LibraryError("validation", "highDetail is only supported with TEED boundary detection (boundary: \"teed\" or \"auto\" on light paper).");
  }

  const sheetInkBounds = ws.exactPaperBounds ?? ws.paperBounds;
  const sheetInk = ws.rectified && ws.template && sheetInkBounds
    ? rectifiedSheetInkRegions(
        { source: "template", template: ws.template, paperBounds: sheetInkBounds },
        true,
        ws.wholeSheetSample
          ? { image: ws.wholeSheetSample.image, toWorking: ws.wholeSheetSample.toWorking }
          : undefined,
      )
    : undefined;

  const occlusions: Ring[] = ws.aidOutlineWorking
    ? [ws.aidOutlineWorking.map(p => ({ x: p.x - roi.x, y: p.y - roi.y }))]
    : [];

  const warnings = [...ws.warnings];
  const teed = createTeedDetector(async (_signal, highDetail) => loadNodeTeedModelBytes(Boolean(highDetail)));
  try {
    const marginMm = input.marginMm ?? 0;
    const processed = await processImage(crop, {
      autoCleanup: true,
      smoothBoundary: true,
      sheetInk,
      includeInteriorHoles,
      region: { originalRegion: roi, isCropped: true },
      margin: marginMm,
      calibration: ws.calibration,
      detect: {
        boundary: selectedBoundary,
        highDetail: input.highDetail,
        sensitivity: input.sensitivity,
        occlusions,
        signal: input.signal,
      },
      runtime: {
        loadCV: async () => cv,
        teed,
      },
      onNotice: (title, message) => {
        warnings.push(`${title}: ${message}`);
      },
    });

    if (!processed.outline.length) {
      throw new LibraryError(
        "validation",
        "No closed tool outline was detected in the selected ROI. Adjust the ROI or try boundary: \"color\".",
      );
    }

    const sampled = processed.curves
      ? sampleCurves(processed.curves, CURVE_TOLERANCE_MM / ws.mmPerPx)
      : processed.outline;
    const needsMaterialMerge =
      sampled.some(part => part.holes.length > 0) ||
      (sampled.length > 1 && marginMm > 0);
    const exportOutline = needsMaterialMerge
      ? await withKernel(kernel => traceMaterialOutline(kernel, sampled))
      : processed.outline;
    if (!exportOutline.length) {
      throw new LibraryError("validation", "Detected outline collapsed after material-hole resolution.");
    }

    const boundsPx = outlineBounds(exportOutline);
    if (!boundsPx) {
      throw new LibraryError("validation", "Detected outline had no finite bounds.");
    }
    let holeCount = 0;
    let vertexCount = 0;
    for (const part of exportOutline) {
      vertexCount += part.outer.length;
      holeCount += part.holes.length;
      for (const hole of part.holes) vertexCount += hole.length;
    }

    const baseSvg = generateOutlineSVG(exportOutline, {
      curves: needsMaterialMerge ? undefined : processed.curves,
      width: ws.workingImage.width,
      height: ws.workingImage.height,
      mmPerPx: ws.mmPerPx,
      calibration: ws.calibration,
    });
    const fallbackReason = processed.refinement?.status === "fallback" ? processed.refinement.reason : undefined;
    const svgText = injectTraceProvenanceComment(baseSvg, {
      sourceSha256: ws.sourceSha256,
      calibrationStatus: ws.calibrationStatus,
      detector: `${selectedBoundary}/${processed.engine}`,
      fallbackReason,
    });

    const widthMm = roundNum((boundsPx.maxX - boundsPx.minX) * ws.mmPerPx, 2);
    const heightMm = roundNum((boundsPx.maxY - boundsPx.minY) * ws.mmPerPx, 2);
    const overlayCropPx = computeTraceOverlayCrop(
      { width: ws.workingImage.width, height: ws.workingImage.height },
      roi,
      exportOutline,
      processed.estimatedEdgeRegions,
    );
    const overlayRgba = renderTraceOverlayRgba(cv, ws.workingImage, {
      roi,
      outline: exportOutline,
      estimatedEdgeRegions: processed.estimatedEdgeRegions,
      outlineSizeMm: { widthMm, heightMm },
      crop: overlayCropPx,
      annotateVertices: Boolean(input.annotateVertices),
    });
    const overlayPng = await encodePng(overlayRgba);
    const inlineOverlayJpegBase64 = input.includeInlineJpeg
      ? await encodeBoundedInlineOverlayJpeg(cv, overlayRgba)
      : undefined;

    return {
      sourceSha256: ws.sourceSha256,
      format: ws.format,
      orientation: ws.orientation,
      workingSizePx: { width: ws.workingImage.width, height: ws.workingImage.height },
      roi,
      overlayCropPx,
      calibrationStatus: ws.calibrationStatus,
      mmPerPx: roundNum(ws.mmPerPx, 6),
      detector: {
        requested: requestedBoundary,
        selected: selectedBoundary,
        engine: processed.engine,
        highDetail: Boolean(input.highDetail),
        ...(processed.refinement ? { refinement: processed.refinement } : {}),
      },
      outlineSummary: {
        widthMm,
        heightMm,
        partCount: processed.outline.length,
        holeCount,
        vertexCount,
      },
      ...(input.includeVertices ? { contours: serializeOutlineVertices(exportOutline) } : {}),
      suspectSegments: detectSuspectSegments(exportOutline, ws.mmPerPx),
      svgText,
      inferredOccludedEdge: Boolean(processed.inferredOccludedEdge),
      estimatedEdgeRegionCount: processed.estimatedEdgeRegions?.length ?? 0,
      warnings,
      overlayPng,
      ...(inlineOverlayJpegBase64 ? { inlineOverlayJpegBase64 } : {}),
    };
  } finally {
    teed.dispose();
  }
}

const PROVENANCE_CALIBRATION_STATUSES = new Set<ProvenanceCalibrationStatus>([
  "calibrated",
  "calibrated-strip",
  "paper-corners",
  "manual-ruler",
  "no-markers",
  "svg-canvas",
]);

const SCALE_MATCH_REL_TOLERANCE = 1e-3;

function scalesAgree(a: number, b: number): boolean {
  return Math.abs(a - b) / Math.max(a, b) <= SCALE_MATCH_REL_TOLERANCE;
}

function extractProvenanceMeta(svgText: string): {
  hasProvenance: boolean;
  sourceSha256?: string;
  calibrationStatus?: ProvenanceCalibrationStatus;
  detector?: string;
} {
  const match = svgText.match(/<!--\s*Pocketry trace provenance:\s*([\s\S]*?)-->/);
  if (!match) return { hasProvenance: false };
  const fields: Record<string, string> = {};
  for (const token of match[1].trim().split(/\s+/)) {
    const eq = token.indexOf("=");
    if (eq > 0) fields[token.slice(0, eq)] = token.slice(eq + 1);
  }
  const rawSha = fields.sourcePhotoSha256;
  const sourceSha256 = rawSha && /^[0-9a-f]{64}$/i.test(rawSha) ? rawSha.toLowerCase() : undefined;
  const rawCal = fields.calibration as ProvenanceCalibrationStatus | undefined;
  const calibrationStatus = rawCal && PROVENANCE_CALIBRATION_STATUSES.has(rawCal) ? rawCal : undefined;
  return {
    hasProvenance: true,
    sourceSha256,
    calibrationStatus,
    detector: fields.detector,
  };
}

function extractSvgRulerCalibration(svgText: string, expectedMmPerPx: number): Calibration | null {
  const mmMatch = svgText.match(/<dc:rulerLengthMm>\s*([+-]?(?:\d+\.?\d*|\.\d+)(?:[eE][+-]?\d+)?)\s*<\/dc:rulerLengthMm>/);
  const pxMatch = svgText.match(/<dc:rulerLengthPixels>\s*([+-]?(?:\d+\.?\d*|\.\d+)(?:[eE][+-]?\d+)?)\s*<\/dc:rulerLengthPixels>/);
  if (!mmMatch || !pxMatch) return null;
  const lengthMm = Number(mmMatch[1]);
  const lengthPx = Number(pxMatch[1]);
  if (!Number.isFinite(lengthMm) || !Number.isFinite(lengthPx) || lengthMm <= 0 || lengthPx <= 0) return null;
  // rulerLengthPixels is formatted to 2 decimals, so allow 1% tolerance for short rulers.
  const rulerMmPerPx = lengthMm / lengthPx;
  if (Math.abs(rulerMmPerPx - expectedMmPerPx) / Math.max(rulerMmPerPx, expectedMmPerPx) > 1e-2) return null;
  return { startX: 0, startY: 0, endX: lengthPx, endY: 0, lengthMm };
}

function outlineHasPositiveAreaAtSvgPrecision(outline: Outline, mmPerPx: number): boolean {
  const mm2PerPx2 = mmPerPx * mmPerPx;
  const round2 = (v: number) => Math.round(v * 100) / 100;
  const ringAreaAtPrecision = (ring: Ring) => ringArea(ring.map(p => ({ x: round2(p.x), y: round2(p.y) }))) * mm2PerPx2;
  return outline.length > 0 && outline.every(part => {
    const outerAreaMm2 = ringAreaAtPrecision(part.outer);
    if (!(outerAreaMm2 > MIN_CONTOUR_AREA_MM2)) return false;
    let holesAreaMm2 = 0;
    for (const hole of part.holes) {
      const holeAreaMm2 = ringAreaAtPrecision(hole);
      if (!(holeAreaMm2 > MIN_CONTOUR_AREA_MM2)) return false;
      holesAreaMm2 += holeAreaMm2;
    }
    return outerAreaMm2 - holesAreaMm2 > MIN_CONTOUR_AREA_MM2;
  });
}

/**
 * Edit a traced or SVG outline directly in working-pixel coordinates, re-normalize,
 * render an ROI-zoomed verification overlay (on the rectified photo when supplied),
 * and emit a calibrated SVG ready for bin design.
 */
export async function editTraceOutlineInNode(input: EditTraceOutlineInput): Promise<EditTraceOutlineRuntimeResult> {
  const cv = await loadNodeOpenCV();
  let ws: PreparedWorkspace | null = null;
  if (input.photoBytes) {
    ws = await preparePhotoWorkspace(cv, input.photoBytes, input.calibrationOverride);
  } else if (input.calibrationOverride !== undefined) {
    throw new LibraryError("validation", "calibrationOverride requires photoRef.");
  }

  let initialOutline: Outline;
  let workingSizePx: { width: number; height: number };
  let mmPerPx: number;
  let calibration: Calibration | null = ws?.calibration ?? null;
  let sourcePhotoSha256: string | undefined;
  let provenanceCalibration: ProvenanceCalibrationStatus = ws?.calibrationStatus ?? "manual-ruler";
  let provenanceDetector = "edited";

  if (input.svgText !== undefined) {
    const canvas = readSvgCanvas(input.svgText);
    if (!canvas || !(canvas.width > 0) || !(canvas.height > 0)) {
      throw new LibraryError("validation", "Source SVG must define a valid positive viewBox.");
    }
    const prevMeta = extractProvenanceMeta(input.svgText);
    if (ws) {
      const dw = Math.abs(canvas.width - ws.workingImage.width);
      const dh = Math.abs(canvas.height - ws.workingImage.height);
      if (dw > 1.5 || dh > 1.5) {
        throw new LibraryError(
          "validation",
          `Source SVG viewBox (${roundNum(canvas.width, 1)}x${roundNum(canvas.height, 1)} px) does not match the rectified photo working size (${ws.workingImage.width}x${ws.workingImage.height} px).`,
        );
      }
      if (prevMeta.sourceSha256 && prevMeta.sourceSha256 !== ws.sourceSha256) {
        throw new LibraryError(
          "validation",
          "Source SVG belongs to a different photo (sourcePhotoSha256 mismatch). Reopen it with its original photoRef or trace the new photo directly.",
        );
      }
      if (ws.mmPerPx === null || !Number.isFinite(ws.mmPerPx) || ws.mmPerPx <= 0) {
        throw new LibraryError(
          "validation",
          `Photo is uncalibrated (${ws.calibrationStatus}). Pass the matching calibrationOverride or omit photoRef for a standalone SVG edit.`,
        );
      }
      if (
        prevMeta.calibrationStatus &&
        prevMeta.calibrationStatus !== "svg-canvas" &&
        prevMeta.calibrationStatus !== ws.calibrationStatus
      ) {
        throw new LibraryError(
          "validation",
          `Photo calibration mode (${ws.calibrationStatus}) does not match source SVG calibration (${prevMeta.calibrationStatus}). Pass the matching calibration or omit photoRef for a standalone SVG edit.`,
        );
      }
      if (canvas.mmPerUnit !== null && !scalesAgree(ws.mmPerPx, canvas.mmPerUnit)) {
        throw new LibraryError(
          "validation",
          `Photo calibration scale (${roundNum(ws.mmPerPx, 6)} mm/px) does not match source SVG scale (${roundNum(canvas.mmPerUnit, 6)} mm/px). Pass the matching calibrationOverride, omit photoRef for a standalone SVG edit, or re-trace the photo with the new calibration.`,
        );
      }
      if (input.mmPerPx !== undefined && !scalesAgree(input.mmPerPx, canvas.mmPerUnit ?? ws.mmPerPx)) {
        throw new LibraryError(
          "validation",
          `Explicit mmPerPx (${roundNum(input.mmPerPx, 6)}) does not match the calibrated SVG/photo scale (${roundNum(canvas.mmPerUnit ?? ws.mmPerPx, 6)}).`,
        );
      }
      workingSizePx = { width: ws.workingImage.width, height: ws.workingImage.height };
      mmPerPx = canvas.mmPerUnit ?? ws.mmPerPx;
      calibration = ws.calibration;
      // Preserve verified photo binding without attributing unattributed/external SVGs to an arbitrary photo.
      sourcePhotoSha256 = prevMeta.sourceSha256;
      provenanceCalibration = prevMeta.calibrationStatus ?? ws.calibrationStatus;
    } else {
      if (canvas.mmPerUnit !== null && input.mmPerPx !== undefined && !scalesAgree(input.mmPerPx, canvas.mmPerUnit)) {
        throw new LibraryError(
          "validation",
          `Explicit mmPerPx (${roundNum(input.mmPerPx, 6)}) does not match source SVG scale (${roundNum(canvas.mmPerUnit, 6)}).`,
        );
      }
      const svgMmPerPx = canvas.mmPerUnit ?? input.mmPerPx ?? null;
      if (svgMmPerPx === null || !Number.isFinite(svgMmPerPx) || svgMmPerPx <= 0) {
        throw new LibraryError(
          "validation",
          "Source SVG lacks physical millimeter scale; pass photoRef with calibration or explicit mmPerPx.",
        );
      }
      workingSizePx = { width: Math.round(canvas.width), height: Math.round(canvas.height) };
      mmPerPx = svgMmPerPx;
      sourcePhotoSha256 = prevMeta.sourceSha256;
      provenanceCalibration = prevMeta.calibrationStatus ?? (canvas.mmPerUnit !== null ? "svg-canvas" : "manual-ruler");
      calibration = extractSvgRulerCalibration(input.svgText, mmPerPx);
    }
    const tolPx = Math.max(0.25, CURVE_TOLERANCE_MM / mmPerPx);
    try {
      initialOutline = importSvgCanvasOutline(input.svgText, tolPx, { allowCrossing: true });
    } catch (cause) {
      throw new LibraryError(
        "validation",
        `Could not parse contours from source SVG: ${cause instanceof Error ? cause.message : "invalid SVG"}`,
      );
    }
    if (prevMeta.detector) {
      provenanceDetector = prevMeta.detector.endsWith("_edited") ? prevMeta.detector : `${prevMeta.detector}_edited`;
    }
  } else if (input.contours !== undefined) {
    if (!input.contours.length) {
      throw new LibraryError("validation", "Provide at least one contour when editing inline contours.");
    }
    if (ws) {
      if (!ws.calibration || ws.mmPerPx === null || !(ws.mmPerPx > 0)) {
        throw new LibraryError(
          "validation",
          `Cannot edit contours against uncalibrated photo (${ws.calibrationStatus}). Supply a calibrationOverride or use a calibrated sheet.`,
        );
      }
      if (input.mmPerPx !== undefined && !scalesAgree(input.mmPerPx, ws.mmPerPx)) {
        throw new LibraryError(
          "validation",
          `Explicit mmPerPx (${roundNum(input.mmPerPx, 6)}) does not match photo calibration scale (${roundNum(ws.mmPerPx, 6)}).`,
        );
      }
      workingSizePx = { width: ws.workingImage.width, height: ws.workingImage.height };
      mmPerPx = ws.mmPerPx;
      sourcePhotoSha256 = ws.sourceSha256;
      provenanceCalibration = ws.calibrationStatus;
    } else {
      if (!input.workingSizePx || !(input.workingSizePx.width > 0) || !(input.workingSizePx.height > 0)) {
        throw new LibraryError("validation", "workingSizePx is required when editing inline contours without photoRef.");
      }
      if (!input.mmPerPx || !Number.isFinite(input.mmPerPx) || input.mmPerPx <= 0) {
        throw new LibraryError("validation", "mmPerPx is required when editing inline contours without photoRef.");
      }
      workingSizePx = {
        width: Math.round(input.workingSizePx.width),
        height: Math.round(input.workingSizePx.height),
      };
      mmPerPx = input.mmPerPx;
      sourcePhotoSha256 = undefined;
      provenanceCalibration = "manual-ruler";
    }
    initialOutline = input.contours.map(c => ({
      outer: c.outer.map(p => ({ x: p.x, y: p.y })),
      holes: (c.holes ?? []).map(h => h.map(p => ({ x: p.x, y: p.y }))),
    }));
  } else {
    throw new LibraryError("validation", "Provide either svgRef or contours to edit_trace_outline.");
  }

  const edited = await applyContourEdits(initialOutline, input.edits, {
    mmPerPx,
    fromSvg: input.svgText !== undefined,
  });
  const exportOutline = resolveEditedOutline(edited.outline, edited.crossesItself);
  if (!exportOutline.length) {
    throw new LibraryError("validation", "Edited outline collapsed after material-hole resolution.");
  }
  if (!edited.crossesItself && !outlineHasPositiveAreaAtSvgPrecision(exportOutline, mmPerPx)) {
    throw new LibraryError("validation", "Edited outline has zero enclosed area at SVG precision. Keep each pocket enclosing positive area.");
  }

  const boundsPx = outlineBounds(exportOutline);
  if (!boundsPx) {
    throw new LibraryError("validation", "Edited outline had no finite bounds.");
  }
  let holeCount = 0;
  let vertexCount = 0;
  for (const part of exportOutline) {
    vertexCount += part.outer.length;
    holeCount += part.holes.length;
    for (const hole of part.holes) vertexCount += hole.length;
  }
  const widthMm = roundNum((boundsPx.maxX - boundsPx.minX) * mmPerPx, 2);
  const heightMm = roundNum((boundsPx.maxY - boundsPx.minY) * mmPerPx, 2);

  const roi: Rect = input.roi ?? {
    x: Math.max(0, Math.floor(boundsPx.minX)),
    y: Math.max(0, Math.floor(boundsPx.minY)),
    width: Math.max(1, Math.min(workingSizePx.width, Math.ceil(boundsPx.maxX)) - Math.max(0, Math.floor(boundsPx.minX))),
    height: Math.max(1, Math.min(workingSizePx.height, Math.ceil(boundsPx.maxY)) - Math.max(0, Math.floor(boundsPx.minY))),
  };
  const overlayCropPx = input.viewCropPx
    ? clampViewCropPx(input.viewCropPx, workingSizePx)
    : computeTraceOverlayCrop(workingSizePx, roi, exportOutline);

  const overlayRgba = renderTraceOverlayRgba(cv, ws ? ws.workingImage : null, {
    workingSize: workingSizePx,
    roi,
    outline: exportOutline,
    outlineSizeMm: { widthMm, heightMm },
    crop: overlayCropPx,
    annotateVertices: input.annotateVertices ?? (input.edits.length > 0),
  });
  const overlayPng = await encodePng(overlayRgba);
  const inlineOverlayJpegBase64 = input.includeInlineJpeg
    ? await encodeBoundedInlineOverlayJpeg(cv, overlayRgba)
    : undefined;

  const baseSvg = generateOutlineSVG(exportOutline, {
    width: workingSizePx.width,
    height: workingSizePx.height,
    mmPerPx,
    calibration,
  });
  const svgText = injectTraceProvenanceComment(baseSvg, {
    sourceSha256: sourcePhotoSha256 ?? "none",
    calibrationStatus: provenanceCalibration,
    detector: provenanceDetector,
  });

  const warnings = [...(ws?.warnings ?? []), ...edited.warnings];
  if (!ws) {
    warnings.push(
      sourcePhotoSha256
        ? "Overlay rendered on a blank background without a photo; pass photoRef (and calibrationOverride if manually calibrated) to inspect the contour over the source photo."
        : "Overlay rendered on a blank background without a photo; pass photoRef to inspect the contour over a source photo.",
    );
    warnings.push("Photo-derived dimensions are estimates; verify against calipers or a fit-check print.");
  }

  return {
    ...(sourcePhotoSha256 ? { sourcePhotoSha256 } : {}),
    workingSizePx,
    roi,
    overlayCropPx,
    mmPerPx: roundNum(mmPerPx, 6),
    outlineSummary: {
      widthMm,
      heightMm,
      partCount: exportOutline.length,
      holeCount,
      vertexCount,
    },
    ...(input.includeVertices ? { contours: serializeOutlineVertices(exportOutline) } : {}),
    crossesItself: edited.crossesItself,
    suspectSegments: detectSuspectSegments(exportOutline, mmPerPx),
    svgText,
    warnings,
    overlayPng,
    ...(inlineOverlayJpegBase64 ? { inlineOverlayJpegBase64 } : {}),
  };
}
