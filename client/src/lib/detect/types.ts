import type { Outline, Rect, Ring } from "@shared/geometry/types";
import type { EdgeCleanupReport } from "./edge-cleanup";
import type { BoundaryRecoveryReport } from "./boundary-recovery";
import type { DetectionEvent } from "./diagnostics";
import type { SheetInk } from "./sheet-ink";

/**
 * The pixel input the pipeline accepts.
 *
 * Structurally satisfied by the DOM's `ImageData`, but declared here so Node
 * tests can pass a plain object without a canvas.
 */
export interface ImageLike {
  width: number;
  height: number;
  data: Uint8ClampedArray;
}

/** Which segmentation backend ran. */
export type DetectEngine = "opencv" | "js";

export interface DetectOptions {
  /** Optional learned outer silhouettes for tools on white calibration sheets. */
  boundary?: "color" | "teed";
  /** User-requested, one-shot 768 px tool-edge inference. Ordinary detections use 512 px. */
  highDetail?: boolean;
  /**
   * The background is known to be white paper (a recognised calibration
   * sheet), so anything at most half as light as it counts as the object
   * whatever the automatic threshold says. Defaults to true exactly when the
   * learned boundary is requested, and is kept through its colour fallback.
   */
  paperBackground?: boolean;
  /** Explicit tool/paper corrections in input-image pixels. */
  hints?: readonly import("@shared/geometry/detection-hints").DetectionHint[];
  /** Validated calibration carriers, in input-image pixels. Their contents are unknown. */
  occlusions?: readonly Ring[];
  /**
   * Where the calibration sheet prints, in input-image pixels. Thin dark
   * strokes there are painted out before detection unless they continue
   * beyond the printing (see `sheet-ink.ts`). Off when omitted.
   */
  sheetInk?: SheetInk;
  /** Restrict detection to this region of the image. */
  roi?: Rect | null;
  /** Exact input-to-working mapping retained by evaluation capture hooks. */
  frameTransform?: import("@shared/geometry/contour-replay").RasterTransform;
  /**
   * Threshold bias, 0-255, where 128 means "use Otsu's answer unchanged".
   * Below 128 admits more foreground, above 128 less.
   */
  sensitivity?: number;
  /** Ramer-Douglas-Peucker tolerance in source pixels. */
  tolerancePx?: number;
  /** Taubin smoothing passes; 0 disables smoothing. */
  smoothing?: number;
  /**
   * Smooths the dense trace before simplification, with a checked inward
   * allowance of 5% of the smoothing length (see
   * `geometry/outer-smoothing`). The value is the smoothing length in source
   * pixels, about one millimetre when a scale is known; "auto" uses a few
   * segmentation pixels. Off when omitted, so existing callers are unchanged.
   */
  outerSmoothingPx?: number | "auto";
  /** Maximum geometry-stage inward error in input pixels, independent of clearance. */
  inwardTolerancePx?: number;
  /** Maximum geometry-stage excess; user clearance is applied separately. */
  outwardTolerancePx?: number;
  /**
   * Segmentation pixel budget. Larger inputs are area-averaged down to this
   * many pixels and the result is scaled back up, so a 48MP phone photo costs
   * the same as a 6MP one.
   */
  maxPixels?: number;
  /** Drop shells smaller than this fraction of the largest shell. */
  minShellAreaFrac?: number;
  /** Drop holes smaller than this fraction of their parent shell. */
  minHoleAreaFrac?: number;
  /**
   * Use the alpha channel directly when the source has real transparency.
   * "auto" detects it; "always" forces it; "never" ignores alpha.
   */
  useAlpha?: "auto" | "always" | "never";
  /** Guarded CPU GrabCut refinement, automatic by default when available. */
  refine?: "none" | "grabcut";
  /** Force a backend. "auto" prefers OpenCV and falls back to the JS path. */
  engine?: "auto" | DetectEngine;
  /** Emit debug rasters on the result. */
  debug?: boolean;
  /** Cancels a long-running detection. */
  signal?: AbortSignal;
  onStage?: (stage: DetectionEvent) => void;
}

export interface DetectResult {
  /** True when a recognized carrier hid a foreground/background transition. */
  inferredOccludedEdge?: boolean;
  /** Carrier regions containing estimated edges, in input-image pixels. */
  estimatedEdgeRegions?: Ring[];
  /** Simplified and smoothed, in the coordinate space of the input image. */
  outline: Outline;
  /**
   * The dense, pre-simplification outline.
   *
   * Kept so the Detail and Smoothing controls can re-derive instantly instead
   * of re-segmenting: without it, every slider tick re-runs the whole pipeline.
   */
  rawOutline: Outline;
  /** Accepted unsmoothed silhouette, retained for the final containment check. */
  materialOutline?: Outline;
  /** The iso level actually used, after the sensitivity bias. */
  threshold: number;
  /** The Otsu level before any bias was applied. */
  otsuThreshold: number;
  engine: DetectEngine;
  /** Per-stage wall-clock milliseconds. */
  timings: Record<string, number>;
  /** Why automatic mask refinement was accepted, skipped, or rejected. */
  refinement?: RefinementReport;
  debug?: DetectDebug;
}

export interface DetectDebug {
  /** The score field, as a greyscale raster in segmentation space. */
  score: ImageLike;
  /** The binarised mask after morphology. */
  mask: ImageLike;
}

/**
 * A continuous "how unlike the background is this pixel" field, plus the
 * mapping back to source-image coordinates.
 *
 * Keeping a continuous score rather than only a binary mask is what lets the
 * tracer interpolate sub-pixel boundaries.
 */
export interface ScoreField {
  /** Original colour evidence before morphology, used only during refinement. */
  evidence?: Uint8Array;
  /** Alpha silhouettes are authoritative; never refine them by RGB colour. */
  alphaUsed?: boolean;
  score: Uint8Array;
  width: number;
  height: number;
  /** Segmentation-space pixels per source pixel; models may also upscale. */
  scale: number;
  /** Exact vertical mapping when model dimensions were rounded independently. */
  scaleY?: number;
  /** Source-space origin of the segmented region. */
  offsetX: number;
  offsetY: number;
  /** Iso level for the tracer. */
  iso: number;
  /** The unbiased Otsu level, for reporting. */
  otsu: number;
}

export const DETECT_DEFAULTS = {
  sensitivity: 128,
  tolerancePx: 1.2,
  smoothing: 1,
  maxPixels: 6_000_000,
  minShellAreaFrac: 0.01,
  minHoleAreaFrac: 0.001,
  useAlpha: "auto",
  refine: "grabcut",
  engine: "auto",
} as const satisfies Partial<DetectOptions>;

export interface EdgeSensitivityReport {
  /** An area-averaged retry recovered material missed by bilinear sampling. */
  inputSampling?: "area-recovery";
  /** An incomplete automatic detection also tried area-averaged input at the same size. */
  samplingRetry?: boolean;
  /** Additional reconstruction accepted after the coarse sensitivity search. */
  edgeReconstruction?: "clipped-boundary-recovery" | "fine-threshold-confirmation" | "cross-scale-recovery";
  /** Clipped-region retry diagnostics; thin unseeded features still need review. */
  boundaryRecovery?: BoundaryRecoveryReport;
  edgeThreshold: number;
  /** Threshold-search evaluations. Cross-scale confirmation reuses the selected threshold. */
  edgeThresholdTrials: number;
  automaticSensitivity: boolean;
  seedCoverage: number;
}

export interface RefinementReport extends Partial<EdgeSensitivityReport> {
  boundaryCleanup?: EdgeCleanupReport;
  status: "accepted" | "skipped" | "fallback";
  reason: string;
  iterations: number;
  changedPixels?: number;
  cached?: boolean;
}
