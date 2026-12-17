import { highlightTool } from "@/components/layout/tool-search";
import { resolveTool } from "@/components/layout/tool-index";
import { createDetectionLog } from "@/lib/detect/diagnostics";
import type { DetectionSettings } from "@/components/trace/trace-detection-controls";
import type { DetectionHint } from "@shared/geometry/detection-hints";
import { affineHomography, composeHomography, inverseHomography, workingToPhoto } from "@shared/geometry/projective";
import { ContourMenuProvider } from "@/components/trace/contour-context-menu";
import { useLocation } from "wouter";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";

import { mmPerPixel, type Calibration } from "@shared/geometry/scale";
import type { Rect, Ring } from "@shared/geometry/types";

import { usePanelState } from "@/components/layout/panel-context";
import { TraceEditingWorkspace } from "@/components/trace/trace-editing-workspace";
import { useExperimentalFeatures } from "@/state/experimental-features";
import { TraceHandoffOptions, useTraceHandoff } from "@/components/trace/trace-handoff";
import { MobileTraceActions } from "@/components/trace/mobile-trace-actions";
import { useProjectLibrary } from "@/state/project-library";
import { useWorkspaceViewport } from "@/hooks/use-workspace-viewport";
import { ToastAction } from "@/components/ui/toast";
import { TraceCanvas, type OutlineToolRequest } from "@/components/trace/trace-canvas";
import { TracePhotoBoundsControl } from "@/components/trace/trace-photo-bounds-control";
import { TracePhotoReport } from "@/components/trace/trace-photo-report";
import { CalibrationDownloads } from "@/components/trace/calibration-downloads";
import { referenceStripFromRulerLength } from "@/lib/calibrate/reference-strip";
import { TraceExportOptions } from "@/components/trace/trace-export-options";
import { TraceControlsPanel } from "@/components/trace/trace-controls-panel";
import { ExportConfirmationDialog } from "@/components/gridfinity/export-confirmation-dialog";
import {
  AID_RETRY_CANVAS_MAX,
  decodeImageFile,
  fitWithin,
  IMAGE_CANVAS_MAX,
  useImageSource,
  type DetectionFrame,
} from "@/components/trace/use-image-source";
import { useOutlineRefinement } from "@/components/trace/use-outline-refinement";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTrigger,
  DialogTitle,
} from "@/components/ui/dialog";
import { AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle } from "@/components/ui/alert-dialog";
import { outlineBounds } from "@/lib/geometry/outline";
import { FileUpload } from "@/components/ui/file-upload";
import { tracePhotoError } from "@/lib/trace-photo";
import { Button } from "@/components/ui/button";
import { MobileCanvasOverlayContext } from "@/components/layout/mobile-canvas-overlay";
import { TraceReview, selectionContacts, type EdgeFocusRequest } from "@/components/trace/trace-review";
import { useToast } from "@/hooks/use-toast";
import { autoCalibrate, type AutoCalibrationResult } from "@/lib/calibrate/auto-calibrate";
import { detectPaperCorners } from "@/lib/calibrate/paper-corners";
import {
  correctPerspective,
  RECTIFIED_IMAGE_MAX,
  scalePerspectiveProposal,
  type PerspectiveProposal,
} from "@/lib/calibrate/perspective";
import { SKEW_WARN_FRACTION } from "@/lib/calibrate/solve";
import {
  rectifiedSheetInkRegions,
  templateDisplayName,
  templatePaper,
  type TemplateVariant,
} from "@/lib/calibrate/template";
import { downloadBlob } from "@/lib/download";
import { exportFilePart } from "@/lib/project/export";
import { serializeProjectFile } from "@shared/gridfinity/project";
import { projectFromTrace } from "@/lib/project/trace-export";
import { generateDXF } from "@/lib/export/dxf";
import { exportScale } from "@/lib/export/scale";
import { generateSTL } from "@/lib/export/stl";
import { traceMaterialOutline } from "@/lib/geometry/contour-role";
import { withKernel } from "@/lib/manifold/runtime";
import { generateOutlineSVG } from "@/lib/export/svg";
import { CURVE_TOLERANCE_MM, sampleCurves } from "@shared/geometry/curves";
import type { ImageRotationDirection } from "@/lib/geometry/image-rotation";
import { processImage } from "@/lib/image-processor";
import { hasWhitePaperBackground } from "@/lib/detect/background-choice";
import { hasPendingManualCalibration, initialTraceState, processingTaskLabel, useTrace } from "@/state/trace-store";

/** The tracing workspace. */
export default function TracePage(): JSX.Element {
  return <TraceWorkspace />;
}

/** Change image coordinates only; the physical reference length is unchanged. */
function resizeCalibration(calibration: Calibration, x: number, y: number): Calibration {
  return { ...calibration, startX: calibration.startX * x, startY: calibration.startY * y,
    endX: calibration.endX * x, endY: calibration.endY * y };
}

async function paperCornersInWorkingFrame(frame: DetectionFrame) {
  const points = await detectPaperCorners(frame.imageData);
  return points && scalePerspectiveProposal({ source: "manual", points }, frame.toWorking.x, frame.toWorking.y).points;
}

function imageDataToPngUrl(image: ImageData): string {
  const canvas = document.createElement("canvas");
  canvas.width = image.width;
  canvas.height = image.height;
  const context = canvas.getContext("2d");
  if (!context) throw new Error("Could not create the corrected image preview.");
  context.putImageData(image, 0, 0);
  return canvas.toDataURL("image/png");
}

function TraceWorkspace(): JSX.Element {
  const store = useTrace();
  const { dispatch } = store;
  const latestStore = useRef(store);
  latestStore.current = store;
  const activeImageUrlRef = useRef(store.imageUrl);
  activeImageUrlRef.current = store.imageUrl;
  const fileSelectionRevisionRef = useRef(0);
  const recoveryWaiters = useRef<Array<() => void>>([]);
  useEffect(() => {
    if (store.draftSaveStatus !== "loading") recoveryWaiters.current.splice(0).forEach(resolve => resolve());
  }, [store.draftSaveStatus]);
  const { toast } = useToast();
  const [, navigate] = useLocation();
  const { panelOpen, setPanelOpen, setSampleLibraryRequested, registerTraceEntry, focusPhotoRequested, setFocusPhotoRequested } = usePanelState();
  const { phone: isMobile, width, height } = useWorkspaceViewport();
  const sideActions = isMobile && width >= 560 && width > height && height < 600;
  const { enabled: advancedEditing, inspectorEnabled, straightRunTolerance } = useExperimentalFeatures();
  const { storage: [libraryStorage], folderLibrary } = useProjectLibrary();
  const usingLocalFolder = libraryStorage === "folder";
  const workflowLayout = inspectorEnabled && !isMobile;
  const editingOutline = store.outline.length > 0 && (store.mode === "edit" || store.mode === "remove");
  useEffect(() => {
    // Entering compact layout can carry over an open desktop properties panel.
    if (isMobile && editingOutline) setPanelOpen(false);
  }, [isMobile, editingOutline, setPanelOpen]);
  const handoff = useTraceHandoff(() => setPanelOpen(!isMobile));
  const [settingsSectionRequest, setSettingsSectionRequest] = useState<{ id: string }>();
  const { searchTarget, setSearchTarget, setSearchContext } = usePanelState();
  const photo = !!store.imageUrl;
  const outline = store.outline.length > 0;
  const scaled = !!store.calibration && !store.pendingAutoCalibration && !hasPendingManualCalibration(store);
  const region = !!store.region && store.region.width > 5 && store.region.height > 5;
  useEffect(() => { setSearchContext({ photo, scaled, region, outline }); }, [photo, scaled, region, outline, setSearchContext]);
  useEffect(() => {
    if (searchTarget?.area !== "Trace" || store.draftSaveStatus === "loading") return;
    const target = resolveTool(searchTarget, { photo, scaled, region, outline });
    if (target.hint && target !== searchTarget && target.label !== "Photo") toast({ title: target.hint });
    const id = target.section ? `trace-settings-${target.section}` : undefined;
    if (id) {
      setSettingsSectionRequest({ id });
      setPanelOpen(true);
    } else setPanelOpen(false);
    setSearchTarget(undefined);
    highlightTool(target.focus ?? id!, id);
  }, [searchTarget, photo, scaled, region, outline, store.draftSaveStatus, setSearchTarget, setPanelOpen, toast]);
  const [outlineToolRequest, setOutlineToolRequest] = useState<OutlineToolRequest>();
  const requestOutlineTool = (tool: OutlineToolRequest["tool"]) => {
    if (!advancedEditing) return;
    store.detectedOutlineReview.close();
    dispatch({ type: "SET_MODE", mode: "pan" });
    setOutlineToolRequest({ tool, sourceRevision: store.sourceRevision });
  };
  const openSettings = (id: string) => {
    setSettingsSectionRequest({ id });
    setPanelOpen(true);
  };
  const showCanvas = () => { if (isMobile) setPanelOpen(false); };
  const previousCalibration = useRef(store.calibration);
  // Keep progression active when the mobile controls drawer is unmounted.
  useEffect(() => {
    const becameCalibrated = previousCalibration.current === null && store.calibration !== null;
    previousCalibration.current = store.calibration;
    if (!becameCalibrated || store.outline.length > 0 || store.region) return;
    dispatch({ type: "SET_MODE", mode: "region" });
    if (isMobile) setPanelOpen(false);
  }, [store.calibration, store.outline.length, store.region, dispatch, isMobile, setPanelOpen]);

  const photoInputRef = useRef<HTMLInputElement>(null);
  const photoTarget = useRef<HTMLDivElement>(null);
  const restoring = store.draftSaveStatus === "loading";
  useEffect(() => {
    registerTraceEntry(store.imageUrl ? "continue" : restoring || !photoInputRef.current ? null : () => photoInputRef.current?.click());
    return () => registerTraceEntry(null);
  }, [store.imageUrl, restoring, registerTraceEntry]);
  useEffect(() => {
    if (!focusPhotoRequested || restoring) return;
    if (!store.imageUrl) photoTarget.current?.querySelector<HTMLElement>('[role="button"]')?.focus();
    setFocusPhotoRequested(false);
  }, [focusPhotoRequested, restoring, store.imageUrl, setFocusPhotoRequested]);
  const detectionLog = useMemo(() => createDetectionLog(), [store.sourceRevision]);
  const [detectionChoice, setDetectionChoice] = useState<{
    sourceRevision: number;
    reason: "slow" | "download" | "processing";
    proceed: () => void;
    tryColor?: () => void;
  } | null>(null);
  const detectionRequest = useRef(0);
  const detectionAbort = useRef<AbortController | null>(null);
  const brushDetection = useRef<AbortController | null>(null);
  useEffect(() => { if (!advancedEditing) brushDetection.current?.abort(); }, [advancedEditing]);
  useEffect(() => {
    setDetectionChoice(null);
    return () => detectionAbort.current?.abort();
  }, [store.sourceRevision]);
  const cancelDetection = () => {
    setDetectionChoice(null);
    detectionRequest.current += 1;
    detectionAbort.current?.abort();
    detectionAbort.current = null;
    brushDetection.current = null;
    dispatch({ type: "SET_PROCESSING", processing: false });
  };
  const [uploadOpen, setUploadOpen] = useState(false);
  const [photoError, setPhotoError] = useState<string | null>(null);
  const [exportDialogOpen, setExportDialogOpen] = useState(false);
  const [perspectiveReplacement, setPerspectiveReplacement] = useState<{
    proposal: PerspectiveProposal; template: TemplateVariant; scale: boolean | Calibration; sourceRevision: number;
  } | null>(null);
  const [photoReplacement, setPhotoReplacement] = useState<{
    imageUrl: string; fileName: string; imageSize: { width: number; height: number }; sourceRevision: number; selectionRevision: number;
  } | null>(null);
  const [scaleNotice, setScaleNotice] = useState<{ title: string; description: string }>();
  useEffect(() => {
    if (!store.pendingAutoCalibration) setScaleNotice(undefined);
  }, [store.pendingAutoCalibration]);
  useEffect(() => () => {
    fileSelectionRevisionRef.current += 1;
    recoveryWaiters.current.splice(0).forEach(resolve => resolve());
  }, []);
  const startOver = () => {
    fileSelectionRevisionRef.current += 1;
    detectionRequest.current += 1;
    activeImageUrlRef.current = null;
    setUploadOpen(false);
    setPhotoError(null);
    setPhotoReplacement(null);
    setPerspectiveReplacement(null);
    setPanelOpen(!isMobile);
    dispatch({ type: "SOURCE_CLEARED" });
  };

  const workingImageMax = store.perspectiveCorrection
    ? RECTIFIED_IMAGE_MAX
    : IMAGE_CANVAS_MAX;
  const { source, getImageData, getDetectionFrame, getToolDetectionFrame } = useImageSource(
    store.imageUrl,
    store.fileName,
    workingImageMax,
    store.imageRotation,
    store.imageAlignment,
    store.perspectiveOriginalImageUrl,
    store.perspectiveCorrection?.toOriginal,
  );
  useOutlineRefinement();

  // Publish the working image size once decoding finishes; it is the
  // coordinate space of every point, the ruler, and every export.
  useEffect(() => {
    if (source.status === "ready") {
      dispatch({ type: "SOURCE_READY", imageSize: source.size });
    } else if (source.status === "error") {
      toast({
        title: "Could not open that image",
        description: source.message,
        variant: "destructive",
      });
    }
  }, [source, dispatch, toast]);

  const [hintSlot, setHintSlot] = useState<HTMLDivElement | null>(null);
  const [estimatedEdgeFocusRequest, setEstimatedEdgeFocusRequest] = useState<EdgeFocusRequest>();
  const cropEdges = useMemo(() => selectionContacts(store), [store.history, store.region]);

  const notice = useCallback(
    (title: string, description: string) => {
      toast({ title, description });
    },
    [toast],
  );

  const runDetection = useCallback(async function run(settings?: DetectionSettings & { hints?: DetectionHint[] },
    requestedRegion?: Rect, switched = false): Promise<void> {
    if (source.status !== "ready") return;

    // Tool detection is deliberately gated on an explicit region. Image load
    // may auto-detect scale markers, but it must never trace the calibration
    // sheet, its labels, or the surrounding table as candidate tool geometry.
    const candidateRegion = requestedRegion ?? store.region;
    const region: Rect | null =
      candidateRegion && candidateRegion.width > 5 && candidateRegion.height > 5
        ? candidateRegion
        : null;
    if (!region) return;

    const hints = advancedEditing && !requestedRegion && !settings?.restart ? settings?.hints ?? store.detectionHints : [];
    setDetectionChoice(null);
    const request = ++detectionRequest.current;
    detectionAbort.current?.abort();
    const controller = new AbortController();
    detectionAbort.current = controller;
    brushDetection.current = settings?.hints !== undefined || hints.length > 0 ? controller : null;
    const sourceRevision = store.sourceRevision;
    const current = () => !controller.signal.aborted && request === detectionRequest.current &&
      latestStore.current.sourceRevision === sourceRevision;
    let attempt: ReturnType<typeof detectionLog.start> | undefined;
    let tryColor: (() => void) | undefined;
    const requestedBoundary = settings?.boundary ?? store.boundaryMethod;
    const includeInteriorHoles = settings?.includeInteriorHoles ?? store.includeInteriorHoles;
    const detectionSettings = { boundaryMethod: requestedBoundary, includeInteriorHoles,
      sensitivity: settings?.restart ? initialTraceState.sensitivity : settings?.sensitivity ?? store.sensitivity,
      tolerancePx: settings?.restart ? initialTraceState.tolerancePx : store.tolerancePx,
      smoothing: settings?.restart ? initialTraceState.smoothing : store.smoothing };
    dispatch({ type: "SET_PROCESSING", processing: true, task: "detecting-outline" });
    try {
      const candidateFrame = requestedBoundary !== "color" ? await getToolDetectionFrame(region, controller.signal) : null;
      const initialPixels = candidateFrame?.imageData ?? getImageData(region);
      if (!initialPixels || !current()) return;
      // Re-read the current photo, including any rotation/perspective warp.
      // This also works after draft recovery or choosing a manual/paper scale;
      // the carrier footprint is independent of the accepted scale ruler.
      let occlusions: Ring[] = [];
      let recognizedSheet = false;
      // The whole photo as first read below, kept to tell which sheet layout it shows.
      let wholeSheet: { image: ImageData; toWorking: { x: number; y: number } } | null = null;
      try {
        for (const limit of [undefined, AID_RETRY_CANVAS_MAX]) {
          const frame = getDetectionFrame(limit);
          if (frame?.sourceImageUrl !== source.url) break;
          wholeSheet ??= { image: frame.imageData, toWorking: frame.toWorking };
          const reference = await autoCalibrate(frame.imageData);
          recognizedSheet ||= reference.kind === "calibrated" || reference.kind === "calibrated-strip" && !!reference.sheet;
          if (reference.kind === "calibrated-strip" && reference.aidOutline) {
            occlusions = [reference.aidOutline.map(p => ({
              x: p.x * frame.toWorking.x - Math.max(0, Math.round(region.x)),
              y: p.y * frame.toWorking.y - Math.max(0, Math.round(region.y)),
            }))];
            break;
          }
          if (!(reference.kind === "invalid-strip" ||
            (reference.kind === "calibrated" && reference.stripFallbackReason))) break;
        }
      } catch {
        // Optional reference recognition must not disable ordinary tracing.
      }
      if (!current()) return;
      const boundary = requestedBoundary === "auto"
        ? !includeInteriorHoles && hasWhitePaperBackground(initialPixels, recognizedSheet) ? "teed" : "color"
        : requestedBoundary;
      const toolFrame = boundary === "teed" ? candidateFrame : null;
      const imageData = toolFrame?.imageData ?? (candidateFrame ? getImageData(region) : initialPixels);
      if (!imageData) return;
      // The sheet's printing is known only while the photo is the rectified sheet, page upright:
      // a template correction with nothing rotated or straightened since. v2 and v3 sheets share
      // their markers, so the photo itself says whose text areas apply.
      const sheetInk = rectifiedSheetInkRegions(store.perspectiveCorrection, store.imageRotation === 0 && !store.imageAlignment, wholeSheet);
      attempt = detectionLog.start(requestedBoundary, boundary, imageData, settings?.highDetail);
      const activeAttempt = attempt;
      controller.signal.addEventListener("abort", () => activeAttempt.finish("cancelled"), { once: true });
      if (boundary === "teed") {
        tryColor = () => {
          if (!current()) return;
          activeAttempt.finish("switched");
          // Re-enter with the same region and marks, sampling the working photo
          // just like the manual Color contrast control. The new run aborts this one.
          void run({ ...settings, sensitivity: detectionSettings.sensitivity, includeInteriorHoles,
            boundary: "color", highDetail: false }, requestedRegion, true);
        };
      }
      const result = await processImage(imageData, {
        onSlow: extend => {
          if (!current()) return;
          setDetectionChoice(extend ? { sourceRevision, reason: "slow", tryColor, proceed: () => {
            if (!current() || !extend()) return;
            activeAttempt.extend();
            setDetectionChoice(null);
          } } : null);
        },
        autoCleanup: true,
        straightRunToleranceMm: straightRunTolerance,
        smoothBoundary: true,
        sheetInk,
        editableCurves: settings?.editableCurves ?? store.editableCurves,
        includeInteriorHoles: settings?.includeInteriorHoles ?? store.includeInteriorHoles,
        region: region
          ? { originalRegion: toolFrame?.region ?? region, isCropped: true, toWorking: toolFrame?.toWorking }
          : null,
        margin: store.margin,
        calibration: store.calibration,
        detect: {
          boundary, hints, highDetail: settings?.highDetail, onStage: attempt.record,
          signal: controller.signal,
          occlusions,
          sensitivity: detectionSettings.sensitivity,
          tolerancePx: detectionSettings.tolerancePx,
          smoothing: detectionSettings.smoothing,
        },
        // The persistent edge review replaces a toast that would cover it.
        onNotice: (title, description, kind) => {
          if (current() && kind !== "estimated-edge") notice(title, description);
        },
      });

      if (!current()) return;
      if (settings?.highDetail && !result.outline.length) throw new Error("High detail found no outline in this region.");
      dispatch({
        type: "DETECTED",
        expectedOutline: store.outline,
        imageUrl: source.url,
        outline: result.outline,
        rawOutline: result.rawOutline,
        curves: result.curves,
        autoSimplification: result.autoSimplification,
        refinementBase: result.refinementBase,
        estimatedEdgeRegions: result.estimatedEdgeRegions,
        detectionHints: hints,
        settings: detectionSettings,
        label: settings?.highDetail ? "High-detail outline" : settings?.restart ? requestedBoundary !== store.boundaryMethod ? "Change detection method" : "Restart outline detection"
          : settings?.hints ? hints.length ? "Correct outline" : "Clear corrections" : undefined,
        svg: result.svg,
        region,
      });
      attempt.finish("completed");
      if (switched && result.outline.length) notice("Review the Color contrast outline", "Check for gaps, missing parts and shadows before using the outline.");
      if (settings?.highDetail) notice("High-detail outline ready", "Use Undo to compare with your previous outline.");
      // The legacy fire-and-forget POST /api/images is gone (design doc:
      // "opt-in or removed"): nothing ever read the copies back, and silently
      // uploading every trace is the wrong default for local tooling.
    } catch (error) {
      if (!current()) return;
      if (attempt && error instanceof Error && (error.name === "ModelTimeoutError" || error.name === "TimeoutError")) {
        const download = error.name === "ModelTimeoutError";
        attempt.record(download ? "model-timeout" : "processing-timeout");
        attempt.finish("timed-out");
        setDetectionChoice({ sourceRevision, reason: download ? "download" : "processing", tryColor,
          proceed: () => { if (current()) void run(settings, requestedRegion, switched); } });
        return;
      }
      attempt?.record("failed");
      attempt?.finish("failed");
      toast({
        title: settings?.highDetail ? "Kept the previous outline" : "Tracing failed",
        description: error instanceof Error ? error.message : String(error),
        variant: "destructive",
      });
    } finally {
      if (brushDetection.current === controller) brushDetection.current = null;
      if (request === detectionRequest.current) {
        if (controller.signal.aborted) setDetectionChoice(null);
        dispatch({ type: "SET_PROCESSING", processing: false });
      }
    }
    // `store.region` is read through a ref-free closure on purpose: the caller
    // decides when a region change should trigger a retrace.
  }, [
    source,
    getImageData,
    getDetectionFrame,
    dispatch,
    notice,
    toast,
    store.region,
    store.outline,
    store.margin,
    store.calibration,
    store.sensitivity,
    store.includeInteriorHoles,
    store.boundaryMethod,
    advancedEditing,
    straightRunTolerance,
    store.detectionHints,
    store.editableCurves,
    store.perspectiveCorrection,
    store.imageRotation,
    store.imageAlignment,
    getToolDetectionFrame,
    detectionLog,
    store.tolerancePx,
    store.smoothing,
    store.fileName,
    store.sourceRevision,
  ]);

  /**
   * Marker detection over the full working frame (never the crop — the sheet
   * sits under the tool, outside any region the user drew). `manual` widens
   * the reporting: a click deserves an answer even when nothing is found,
   * and may overwrite an existing scale; the automatic pass on image load
   * checks for paper corners when no signed sheet is found.
   */
  const detectMarkers = useCallback(
    async (manual: boolean) => {
      // Detection reads a higher-resolution frame than the working canvas —
      // small markers blur out at 800×600 — and the found geometry is mapped
      // back into working space, the coordinate space of the calibration.
      const initialFrame = getDetectionFrame();
      if (!initialFrame) return;
      let frame = initialFrame;
      const sourceRevision = latestStore.current.sourceRevision;
      const isCurrent = () => activeImageUrlRef.current === initialFrame.sourceImageUrl &&
        latestStore.current.sourceRevision === sourceRevision;

      dispatch({ type: "SET_PROCESSING", processing: true, task: "detecting-markers" });
      try {
        const initialResult = await autoCalibrate(frame.imageData).catch((): AutoCalibrationResult => ({ kind: "unsupported" }));
        if (!isCurrent()) return;
        let result = initialResult;
        if (
          result.kind === "invalid-strip" ||
          (result.kind === "calibrated" && result.stripFallbackReason)
        ) {
          try {
            // Re-read original pixels: enlarging the failed raster cannot add detail.
            const retryFrame = getDetectionFrame(AID_RETRY_CANVAS_MAX);
            if (
              retryFrame?.sourceImageUrl === frame.sourceImageUrl &&
              (retryFrame.imageData.width > frame.imageData.width || retryFrame.imageData.height > frame.imageData.height)
            ) {
              const retryResult = await autoCalibrate(retryFrame.imageData);
              // Keep a usable initial paper result if the aid still fails validation.
              if (retryResult.kind === "calibrated-strip") {
                frame = retryFrame;
                result = retryResult;
              }
            }
          } catch {
            // A failed optional larger allocation/detection must not discard the
            // normal pass's usable paper reference or its original failure notice.
          }
        }
        // OpenCV work cannot be cancelled once running. Bind its result to the
        // pixels it actually read so an old sheet can never paint overlays or
        // toasts over a replacement image.
        if (!isCurrent()) return;
        const sheet = result.kind === "calibrated" ? result
          : result.kind === "calibrated-strip"
            ? result.sheet ?? (initialResult.kind === "calibrated" ? initialResult : undefined)
            : undefined;
        let paperCorners = null;
        if (!manual && !sheet) {
          paperCorners = await paperCornersInWorkingFrame(initialFrame).catch(() => null);
          if (!isCurrent()) return;
          const current = latestStore.current;
          // A ruler or corner placement started during the scan takes precedence.
          if (current.calibration || current.pendingAutoCalibration || current.draftCalibration ||
              current.mode !== "pan" || current.manualPerspectivePoints.length) paperCorners = null;
          if (paperCorners && isMobile) setPanelOpen(false);
        }
        if (
          !manual &&
          result.kind !== "calibrated" &&
          result.kind !== "calibrated-strip"
        ) {
          dispatch({
            type: "AUTO_CALIBRATION_FAILED",
            sourceImageUrl: frame.sourceImageUrl,
            paperCorners: paperCorners ?? undefined,
          });
        }
        switch (result.kind) {
          case "calibrated-strip":
          case "calibrated": {
            const strip = result.kind === "calibrated-strip";
            // A retry may recover the aid without rediscovering a previously valid
            // sheet. Map each reference from the frame that actually detected it.
            const sheetFrame = result.kind === "calibrated-strip" && !result.sheet ? initialFrame : frame;
            const perspective = sheet?.perspectiveProposal ?? null;
            const calibration = resizeCalibration(result.calibration, frame.toWorking.x, frame.toWorking.y);
            dispatch({
              type: "AUTO_CALIBRATION_DETECTED",
              sourceImageUrl: frame.sourceImageUrl,
              calibration,
              source: strip ? "strip" : "sheet",
              requiresPerspectiveCorrection: result.kind === "calibrated-strip" && result.requiresPerspectiveCorrection,
              paperCalibration: strip && sheet
                ? resizeCalibration(sheet.calibration, sheetFrame.toWorking.x, sheetFrame.toWorking.y) : null,
              perspective: perspective
                ? scalePerspectiveProposal(
                    perspective,
                    sheetFrame.toWorking.x,
                    sheetFrame.toWorking.y,
                  )
                : null,
              paperCorners: paperCorners ?? undefined,
            });
            const { solution } = result;
            const mmPerPx = mmPerPixel(calibration);
            const referenceName = result.kind === "calibrated"
              ? templateDisplayName(result.template)
              : `${referenceStripFromRulerLength(result.calibration.lengthMm)?.lengthMm} mm object reference strip`;
            const summary = `${referenceName} · ${solution.markerIds.length} markers · ${(mmPerPx ?? solution.mmPerPx).toFixed(3)} mm/px`;
            const fallback = result.kind === "calibrated" && result.stripFallbackReason
              ? "The measurement aid could not be calibrated, so Pocketry used the paper markers. " : "";
            // The Scale card already presents successful detection. Only surface
            // exceptional accuracy/fallback details, and clear them after choosing.
            setScaleNotice(undefined);
            if (solution.maxDeviation > SKEW_WARN_FRACTION) {
              setScaleNotice({
                title: "Scale detected — review carefully",
                description: strip
                  ? `${summary}. Marker edge measurements differ by ${(solution.maxDeviation * 100).toFixed(1)}%. Small markers or camera tilt can cause this. Review the scale; for clearer markers, fill more of the photo with the tool and shoot straight down.`
                  : `${fallback}${summary}. Marker distances disagree by ${(solution.maxDeviation * 100).toFixed(1)}%. ${perspective ? "Perspective correction is available in Scale." : "Shoot straight down for accurate millimeters."}`,
              });
            } else if (fallback) {
              setScaleNotice({ title: "Paper reference available", description: fallback });
            }
            break;
          }
          case "invalid-strip":
            if (paperCorners) break;
            toast({
              title: "Reference strip could not be calibrated",
              description: result.reason === "incomplete-signature"
                ? "Keep both aid markers visible or include all four paper markers. Neither reference could be calibrated."
                : "The marker sizes, spacing or orientation did not match. Use one flat, unmodified strip, fill more of the photo with the tool so both markers are clear, and shoot straight down. No usable paper reference was found either.",
              duration: 8000,
            });
            break;
          case "foreign-sheet":
            if (paperCorners) break;
            toast({
              title:
                result.reason === "incomplete-signature"
                  ? "Incomplete Pocketry sheet detected"
                  : result.reason === "invalid-geometry"
                    ? "Calibration sheet rejected"
                    : "Different marker sheet detected",
              description:
                result.reason === "incomplete-signature"
                  ? `Pocketry found ${result.markerIds.length} of the 4 required v2 signature markers. Keep the complete current sheet visible and try again.`
                  : result.reason === "invalid-geometry"
                    ? "The v2 marker IDs were present, but their 16 corners do not fit Pocketry's signed sheet geometry. No scale was proposed."
                    : "These are stock or third-party markers, not the Pocketry v2 signature. Print the current Pocketry sheet or set scale manually.",
              duration: 8000,
            });
            break;
          case "no-markers":
            if (manual) {
              toast({
                title: "No markers found",
                description:
                  "Include a Pocketry sheet or object reference strip in the photo, flat and unobstructed.",
              });
            }
            break;
          case "unsupported":
            if (manual) {
              toast({
                title: "Marker detection unavailable",
                description: "OpenCV failed to load in this browser session.",
                variant: "destructive",
              });
            }
            break;
        }
      } finally {
        if (isCurrent()) {
          dispatch({ type: "SET_PROCESSING", processing: false });
        }
      }
    },
    [getDetectionFrame, dispatch, toast, isMobile, setPanelOpen],
  );

  const performPerspectiveCorrection = useCallback(
    async (proposal: PerspectiveProposal, template: TemplateVariant, usePaperScale: boolean | Calibration = true) => {
      const sourceRevision = latestStore.current.sourceRevision;
      const frame = getDetectionFrame(RECTIFIED_IMAGE_MAX);
      if (
        !frame ||
        frame.toWorking.x <= 0 ||
        frame.toWorking.y <= 0
      ) {
        toast({
          title: "Correction unavailable",
          description: "The source image is not ready yet.",
          variant: "destructive",
        });
        return;
      }

      dispatch({ type: "SET_PROCESSING", processing: true, task: "correcting-perspective" });
      try {
        // Canvas points live in working-image coordinates. Correct from the
        // original photo at the correction budget, not the smaller marker
        // detection copy. Map the detected coordinates into this frame once.
        const detectionProposal = scalePerspectiveProposal(
          proposal,
          1 / frame.toWorking.x,
          1 / frame.toWorking.y,
        );
        const corrected = await correctPerspective(
          frame.imageData,
          detectionProposal,
          template,
          RECTIFIED_IMAGE_MAX,
          typeof usePaperScale === "object"
            ? resizeCalibration(usePaperScale, 1 / frame.toWorking.x, 1 / frame.toWorking.y) : undefined,
        );
        if (activeImageUrlRef.current !== frame.sourceImageUrl) return;
        if (latestStore.current.sourceRevision !== sourceRevision) return;
        const imageUrl = imageDataToPngUrl(corrected.imageData);
        dispatch({
          type: "PERSPECTIVE_APPLIED",
          sourceImageUrl: frame.sourceImageUrl,
          imageUrl,
          imageSize: { width: corrected.width, height: corrected.height },
          paperBounds: corrected.paperBounds,
          fullPhotoUnavailableReason: corrected.fullPhotoUnavailableReason,
          toOriginal: corrected.sourceToCorrected && (!store.perspectiveOriginalImageUrl || store.perspectiveCorrection?.toOriginal)
            ? composeHomography(store.perspectiveCorrection?.toOriginal ?? workingToPhoto(store.imageSize, store.imageRotation, store.imageAlignment),
              composeHomography(affineHomography([frame.toWorking.x,0,0,frame.toWorking.y,0,0]),
                composeHomography(affineHomography([1,0,0,1,.5,.5]),composeHomography(inverseHomography(corrected.sourceToCorrected),affineHomography([1,0,0,1,-.5,-.5]))))) : undefined,
          calibration: usePaperScale === false ? null : corrected.calibration,
          calibrationSource: typeof usePaperScale === "object" ? "strip" : "sheet",
          source: proposal.source,
          paper: templatePaper(template),
          template,
        });
        // Perspective-only deliberately has no accepted scale, so it does not
        // trigger the calibration effect that closes the mobile drawer.
        if (isMobile) setPanelOpen(false);
      } catch (error) {
        if (activeImageUrlRef.current !== frame.sourceImageUrl) return;
        toast({
          title: "Perspective correction failed",
          description: error instanceof Error ? error.message : String(error),
          variant: "destructive",
          duration: 8000,
        });
      } finally {
        if (activeImageUrlRef.current === frame.sourceImageUrl) {
          dispatch({ type: "SET_PROCESSING", processing: false });
        }
      }
    },
    [getDetectionFrame, dispatch, toast, isMobile, setPanelOpen],
  );

  const findPageCorners = async () => {
    const { imageUrl, sourceRevision, processing } = latestStore.current;
    if (!imageUrl || processing || source.status !== "ready") return;
    const isCurrent = () => activeImageUrlRef.current === imageUrl && latestStore.current.sourceRevision === sourceRevision;
    dispatch({ type: "SET_PROCESSING", processing: true, task: "detecting-paper" });
    try {
      const frame = getDetectionFrame();
      if (!frame || frame.sourceImageUrl !== imageUrl) throw new Error("The photo is not ready yet.");
      const points = await paperCornersInWorkingFrame(frame);
      if (!isCurrent()) return;
      if (!points) {
        toast({
          title: "Couldn’t find four paper corners",
          description: "Select corners manually or try a photo with all four edges visible against a darker background.",
        });
        return;
      }
      dispatch({ type: "START_PERSPECTIVE_SELECTION", points });
      showCanvas();
    } catch {
      if (isCurrent()) toast({
        title: "Paper corner detection unavailable",
        description: "Try again or select corners manually.",
      });
    } finally {
      if (isCurrent()) dispatch({ type: "SET_PROCESSING", processing: false });
    }
  };

  const applyPerspective = (proposal: PerspectiveProposal, template: TemplateVariant, scale: boolean | Calibration = true) => {
    const current = latestStore.current;
    if (current.outline.length > 0 || current.region || current.history.stack.length > 1) {
      setPerspectiveReplacement({ proposal, template, scale, sourceRevision: current.sourceRevision });
      return;
    }
    void performPerspectiveCorrection(proposal, template, scale);
  };

  // Attempt auto-calibration once per image, and only while uncalibrated —
  // it must never overwrite a scale the user placed by hand.
  const hasCalibration = store.calibration !== null;
  useEffect(() => {
    if (source.status !== "ready") return;
    if (store.autoCalibrationAttemptedImageUrl === source.url) return;
    dispatch({ type: "AUTO_CALIBRATION_ATTEMPTED", imageUrl: source.url });
    if (hasCalibration) return;
    void detectMarkers(false);
  }, [
    source,
    hasCalibration,
    detectMarkers,
    dispatch,
    store.autoCalibrationAttemptedImageUrl,
  ]);

  const replacePhoto = (photo: NonNullable<typeof photoReplacement>) => {
    if (photo.selectionRevision !== fileSelectionRevisionRef.current || photo.sourceRevision !== latestStore.current.sourceRevision) return;
    detectionRequest.current += 1;
    activeImageUrlRef.current = photo.imageUrl;
    dispatch({ type: "SOURCE_LOADED", imageUrl: photo.imageUrl, fileName: photo.fileName });
    dispatch({ type: "SOURCE_READY", imageSize: photo.imageSize });
  };

  const handleFileRejected = (message: string) => {
    fileSelectionRevisionRef.current += 1;
    setPhotoReplacement(null);
    setUploadOpen(false);
    setPhotoError(message);
    showCanvas();
  };

  const handleFileSelected = async (file: File) => {
    const selectionRevision = ++fileSelectionRevisionRef.current;
    setPhotoReplacement(null);
    const validationError = tracePhotoError(file);
    if (validationError) {
      handleFileRejected(validationError);
      return;
    }
    setPhotoError(null);
    setUploadOpen(false);
    // Opening an invalid file must not suppress recovery or erase its stored
    // copy. Wait for recovery, then compare a decoded candidate to that draft.
    if (latestStore.current.draftSaveStatus === "loading") {
      await new Promise<void>(resolve => recoveryWaiters.current.push(resolve));
    }
    if (selectionRevision !== fileSelectionRevisionRef.current) return;
    const sourceRevision = latestStore.current.sourceRevision;
    try {
      const { imageUrl, naturalSize } = await decodeImageFile(file);
      if (selectionRevision !== fileSelectionRevisionRef.current || sourceRevision !== latestStore.current.sourceRevision) return;
      const photo = { imageUrl, fileName: file.name.replace(/\.[^/.]+$/, ""), imageSize: fitWithin(naturalSize, IMAGE_CANVAS_MAX), sourceRevision, selectionRevision };
      // Read after decoding: a user can finish a ruler or edit while the file opens.
      const current = latestStore.current;
      if (current.imageUrl && (current.calibration || current.draftCalibration || current.region || current.outline.length > 0 || current.history.stack.length > 1)) {
        setPhotoReplacement(photo);
      } else replacePhoto(photo);
    } catch {
      if (selectionRevision !== fileSelectionRevisionRef.current || sourceRevision !== latestStore.current.sourceRevision) return;
      setPhotoError("Could not open that photo. It may be damaged or use an unsupported format. Save it as PNG, JPG, or WebP and try again. Your current trace is unchanged.");
      showCanvas();
    }
  };

  const handleRotateImage = useCallback(
    (direction: ImageRotationDirection) => {
      if (source.status !== "ready" || store.processing) return;
      dispatch({
        type: "ROTATE_SOURCE",
        direction,
        naturalSize: source.naturalSize,
        maxSize: workingImageMax,
      });
    }, [source, store.processing, dispatch, workingImageMax],
  );

  const buildOutlineSvgText = async () => {
    const { outline, imageSize, calibration } = store;
    const scale = exportScale(calibration, imageSize.height);
    const sampled = store.curves ? sampleCurves(store.curves, CURVE_TOLERANCE_MM / (scale.mmPerPx ?? 0.1)) : outline;
    const exportOutline = sampled.some(part => part.holes.length)
      ? await withKernel(kernel => traceMaterialOutline(kernel, sampled)) : sampled;
    return generateOutlineSVG(exportOutline, {
      curves: outline.some(part => part.holes.length) ? undefined : store.curves,
      width: imageSize.width,
      height: imageSize.height,
      mmPerPx: scale.mmPerPx,
      calibration,
    });
  };

  const handleSaveSvgToFolder = async () => {
    if (hasPendingManualCalibration(store) || store.pendingAutoCalibration) {
      openSettings("trace-settings-scale");
      return;
    }
    const { outline, fileName, calibration } = store;
    if (outline.length === 0) {
      toast({ title: "Nothing to save", description: "Trace an image first.", variant: "destructive" });
      return;
    }
    if (mmPerPixel(calibration) === null) {
      toast({ title: "Set scale before saving", description: "Local folder SVG imports need real-world millimeters.", variant: "destructive" });
      openSettings("trace-settings-scale");
      return;
    }
    try {
      const result = await folderLibrary.saveSvgImport(exportFilePart(fileName) || "outline", buildOutlineSvgText);
      if (result.ok) {
        toast({
          title: "Saved to local folder",
          description: `Saved ${result.filename} to ${result.folderName}. Ready for local CLI/MCP (svgRef: "${result.filename}").`,
          action: typeof navigator.clipboard?.writeText === "function" ? (
            <ToastAction
              altText="Copy filename"
              onClick={async () => {
                try {
                  await navigator.clipboard.writeText(result.filename);
                } catch {
                  toast({ title: "Could not copy filename", description: `Copy this filename manually: ${result.filename}`, variant: "destructive" });
                }
              }}
            >
              Copy filename
            </ToastAction>
          ) : undefined,
        });
      } else {
        toast({ title: "Could not save SVG to folder", description: result.error, variant: "destructive" });
      }
    } catch (error) {
      toast({
        title: "Could not save SVG to folder",
        description: error instanceof Error ? error.message : String(error),
        variant: "destructive",
      });
    }
  };

  const handleExport = async (includeProject: boolean) => {
    if (hasPendingManualCalibration(store) || store.pendingAutoCalibration) {
      openSettings("trace-settings-scale");
      return;
    }
    const { outline, imageSize, exportFormat, extrusionHeight, fileName, calibration, margin } = store;
    if (outline.length === 0) {
      toast({ title: "Nothing to export", description: "Trace an image first.", variant: "destructive" });
      return;
    }
    if (mmPerPixel(calibration) === null && exportFormat !== "svg") {
      toast({ title: "Set scale before exporting", description: "STL and DXF need a physical scale. Set scale, or choose SVG to save image pixels.", variant: "destructive" });
      openSettings("trace-settings-scale");
      return;
    }
    const scale = exportScale(calibration, imageSize.height);
    const base = exportFilePart(fileName) || "outline";
    const stem = `${exportFormat === "stl" ? "model" : "outline"}_${base}`;

    try {
      // Resample at the current calibration, which may have changed since editing.
      const sampled = store.curves ? sampleCurves(store.curves, CURVE_TOLERANCE_MM / (scale.mmPerPx ?? 0.1)) : outline;
      // Capture the optional editable outline before asynchronous STL generation.
      const backup = includeProject
        ? new Blob([JSON.stringify(serializeProjectFile(
            projectFromTrace(outline, scale, fileName || "Traced outline", margin ?? 0, store.curves),
          ), null, 2)], { type: "application/json" })
        : null;
      const exportOutline = sampled.some(part => part.holes.length)
        ? await withKernel(kernel => traceMaterialOutline(kernel, sampled)) : sampled;
      let model: Blob;
      if (exportFormat === "svg") {
        model = new Blob([generateOutlineSVG(exportOutline, {
          curves: outline.some(part => part.holes.length) ? undefined : store.curves,
          width: imageSize.width,
          height: imageSize.height,
          mmPerPx: scale.mmPerPx,
          calibration,
        })], { type: "image/svg+xml" });
      } else if (exportFormat === "dxf") {
        model = new Blob([generateDXF(exportOutline, scale)], { type: "application/dxf" });
      } else {
        const stl = await generateSTL(exportOutline, { heightMm: extrusionHeight, scale });
        model = new Blob([stl], { type: "application/octet-stream" });
      }
      if (backup) downloadBlob(backup, `${stem}.pocketry.json`);
      downloadBlob(model, `${stem}.${exportFormat}`);
      toast({ title: "Saved", description: `Exported as ${exportFormat.toUpperCase()}${includeProject ? " with an editable outline project" : ""}.` });
    } catch (error) {
      toast({
        title: "Export failed",
        description: error instanceof Error ? error.message : String(error),
        variant: "destructive",
      });
    }
  };

  const requestExport = () => {
    if (hasPendingManualCalibration(store) || store.pendingAutoCalibration) {
      openSettings("trace-settings-scale");
      return;
    }
    dispatch({ type: "SET_EXPORT_FORMAT", exportFormat: "svg" });
    setExportDialogOpen(true);
  };
  const exportMmPerPx = mmPerPixel(store.calibration);
  const exportBounds = outlineBounds(store.outline);
  const formatDimension = (value: number) => Number(value.toFixed(2)).toString();
  const exportDimensions = exportBounds
    ? `${formatDimension((exportBounds.maxX - exportBounds.minX) * (exportMmPerPx ?? 1))} × ${formatDimension((exportBounds.maxY - exportBounds.minY) * (exportMmPerPx ?? 1))}` : "0 × 0";
  const scaleSource = store.calibrationSource === "sheet" ? "Paper template" : store.calibrationSource === "strip" ? "Measurement aid" : "Manual ruler";
  const exportDescription = exportMmPerPx === null
    ? store.exportFormat === "svg" ? `Unscaled SVG outline: ${exportDimensions} image pixels. No physical size is defined.` : "The physical scale is no longer set. Set scale before downloading this format."
    : `Outline size: ${exportDimensions} mm (width × height)${store.exportFormat === "stl" ? `; extrusion ${formatDimension(store.extrusionHeight)} mm` : ""}. Scale: ${scaleSource}. Verify a known tool dimension before printing.`;

  const focusEstimatedEdge = (request: EdgeFocusRequest) => {
    // A closing dialog can outlive its photo or an asynchronous replacement.
    const current = latestStore.current;
    if (request.sourceRevision !== current.sourceRevision || request.outline !== current.outline || current.processing) return;
    dispatch({ type: "SET_SHOW_FULL_PHOTO", show: true });
    dispatch({ type: "SET_MODE", mode: request.mode });
    setEstimatedEdgeFocusRequest(request);
  };

  const traceStatus = store.imageUrl && <div className="flex min-h-11 shrink-0 items-center justify-end border-t" data-testid="trace-status">
    {store.processing && (
      <div role="status" aria-live="polite" data-testid="trace-processing-status"
        className="flex min-w-0 flex-1 items-center justify-between gap-2 bg-muted/60 px-2 text-xs">
        <span>{processingTaskLabel(store.processingTask)}</span>
        {store.processingTask === "detecting-outline" && (
          <Button
            variant="outline"
            size="sm"
            className="h-11 px-2.5 text-xs"
            data-testid="button-cancel-trace-processing"
            onClick={cancelDetection}
          >
            Cancel
          </Button>
        )}
      </div>
    )}
    {!store.processing && store.pendingAutoCalibration && scaleNotice && <Dialog>
      <DialogTrigger asChild>
        <Button className="min-h-11 min-w-0 flex-1 whitespace-normal bg-amber-500/10 px-2 text-xs leading-tight hover:bg-amber-500/20" variant="ghost">
          {scaleNotice.title}
        </Button>
      </DialogTrigger>
      <DialogContent>
        <DialogHeader><DialogTitle>{scaleNotice.title}</DialogTitle>
          <DialogDescription>{scaleNotice.description}</DialogDescription>
        </DialogHeader>
      </DialogContent>
    </Dialog>}
    {!store.processing && !store.pendingAutoCalibration && <TraceReview key={`review-${store.sourceRevision}`} sides={cropEdges} onFocus={focusEstimatedEdge} />}
    <div ref={setHintSlot} className="shrink-0 empty:hidden" data-testid="workflow-hint-slot" />
    <TracePhotoReport key={store.sourceRevision} getAttempts={detectionLog.snapshot} compact={sideActions || store.processing || !!scaleNotice || cropEdges.length > 0 || store.estimatedEdgeRegions.length > 0} />
  </div>;

  const dropzone = (
    <FileUpload onFileSelected={handleFileSelected} onFileRejected={handleFileRejected}
      className="flex min-h-52 w-full flex-1 flex-col items-center justify-center p-4" />
  );

  return (
    <ContourMenuProvider onProperties={() => openSettings("trace-settings-detect")} onEdit={showCanvas}>
      {detectionChoice?.sourceRevision === store.sourceRevision && (
        <AlertDialog open onOpenChange={open => { if (!open) cancelDetection(); }}>
          <AlertDialogContent>
            <AlertDialogHeader>
              <AlertDialogTitle>{detectionChoice.reason === "slow" ? "Still tracing the outline" :
                detectionChoice.reason === "download" ? "Tool edges download timed out" : "Tracing timed out"}</AlertDialogTitle>
              <AlertDialogDescription>
                {detectionChoice.reason === "slow" ? "You can wait up to 90 more seconds for processing." :
                  detectionChoice.reason === "download" ? "Check your connection before trying again." :
                  "The detector reached its time limit. You can try again."}
                {detectionChoice.tryColor && detectionChoice.reason === "slow" && " The model download has a separate time limit."}
                {detectionChoice.tryColor && " Tool edges usually gives a more accurate outline on light paper. Color contrast keeps your scale and selection but may miss parts of the tool."}
              </AlertDialogDescription>
            </AlertDialogHeader>
            <AlertDialogFooter>
              <AlertDialogCancel className="min-h-11">Cancel</AlertDialogCancel>
              {detectionChoice.tryColor && <Button className="min-h-11" variant="outline" onClick={detectionChoice.tryColor}>Try Color contrast</Button>}
              <Button className="min-h-11" onClick={detectionChoice.proceed}>
                {detectionChoice.reason === "slow" ? "Keep waiting" : "Try again"}
              </Button>
            </AlertDialogFooter>
          </AlertDialogContent>
        </AlertDialog>
      )}
      {exportDialogOpen && (
        <ExportConfirmationDialog
          title="Export Tool Outline"
          description={exportDescription}
          confirmLabel={exportMmPerPx === null && store.exportFormat !== "svg" ? "Set scale" : `Download ${store.exportFormat.toUpperCase()}${exportMmPerPx === null ? " (pixels)" : ""}`}
          backupDescription="Reopen this calibrated outline as an editable pocket in Bin."
          backupDisabledReason={mmPerPixel(store.calibration) === null ? "Set the scale to include an editable Pocketry project." : undefined}
          onCancel={() => setExportDialogOpen(false)}
          onConfirm={(includeProject) => { setExportDialogOpen(false); void handleExport(includeProject); }}
        >
          <TraceExportOptions />
        </ExportConfirmationDialog>
      )}
      <AlertDialog open={perspectiveReplacement !== null && perspectiveReplacement.sourceRevision === store.sourceRevision}
        onOpenChange={(open) => { if (!open) setPerspectiveReplacement(null); }}>
        <AlertDialogContent>
          <AlertDialogHeader><AlertDialogTitle>Correct perspective and clear this trace?</AlertDialogTitle>
            <AlertDialogDescription>Perspective correction changes the photo coordinates. Your region, contours and edit history will be cleared, and you will need to trace again. This cannot be undone. Pockets already saved to Bin are kept.</AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter><AlertDialogCancel>Keep working</AlertDialogCancel>
            <AlertDialogAction onClick={() => {
              const candidate = perspectiveReplacement;
              setPerspectiveReplacement(null);
              if (candidate?.sourceRevision === latestStore.current.sourceRevision) void performPerspectiveCorrection(candidate.proposal, candidate.template, candidate.scale);
            }}>Correct and clear trace</AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
      <AlertDialog open={photoReplacement !== null && photoReplacement.sourceRevision === store.sourceRevision}
        onOpenChange={(open) => { if (!open) setPhotoReplacement(null); }}>
        <AlertDialogContent>
          <AlertDialogHeader><AlertDialogTitle>Replace this photo and clear its trace?</AlertDialogTitle>
            <AlertDialogDescription>Your current scale, region, contours and edit history will be cleared. This cannot be undone. Pockets already saved to Bin are kept.</AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter><AlertDialogCancel>Keep working</AlertDialogCancel>
            <AlertDialogAction onClick={() => { const photo = photoReplacement; setPhotoReplacement(null); if (photo) replacePhoto(photo); }}>Replace photo and clear trace</AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
      <input ref={photoInputRef} type="file" accept="image/png,image/jpeg,image/webp" className="hidden" aria-label="Choose another photo"
        onChange={(event) => { const file = event.target.files?.[0]; if (file) void handleFileSelected(file); event.target.value = ""; }} />

      <TraceEditingWorkspace
        enabled={workflowLayout}
        empty={!store.imageUrl}
        autoSaveId="tooltrace:trace"
        controlsRequest={settingsSectionRequest?.id === "trace-settings-output" ? settingsSectionRequest : undefined}
        panelOpen={panelOpen}
        onPanelOpenChange={setPanelOpen}
        panelTitle="Trace controls"
        mobileActionsLayout="landscape-side"
        mobileActions={<MobileCanvasOverlayContext.Provider value={hintSlot}>
          {sideActions && <>{traceStatus}<TracePhotoBoundsControl /></>}
          <MobileTraceActions
            onAddToBin={handoff.addToBin}
            onExport={requestExport}
            onSaveSvgToFolder={usingLocalFolder && folderLibrary.folder && !folderLibrary.legacyFolder ? () => void handleSaveSvgToFolder() : undefined}
            saveSvgToFolderBusy={folderLibrary.busy}
            addToBinReady={handoff.ready}
            addToBinHint={<TraceHandoffOptions handoff={handoff} />}
            onChoosePhoto={() => photoInputRef.current?.click()}
            onStartOver={startOver}
            onReprocess={(settings) => void runDetection(settings)}
            onCorrectOutline={() => requestOutlineTool("correct")}
            onOpenSettings={openSettings}
            onDetectMarkers={() => void detectMarkers(true)}
            onApplyPerspective={(proposal, template, scale) => void applyPerspective(proposal, template, scale)}
          />
        </MobileCanvasOverlayContext.Provider>}
        panel={
          <TraceControlsPanel
            handoff={handoff}
            active={workflowLayout || panelOpen}
            settingsSectionRequest={settingsSectionRequest}
            onCanvasInteraction={showCanvas}
            onSmoothOutline={() => requestOutlineTool("smooth")}
            onCorrectOutline={() => requestOutlineTool("correct")}
            onReplaceImage={() => photoInputRef.current?.click()}
            onStartOver={startOver}
            onRotateImage={handleRotateImage}
            onExport={requestExport}
            onSaveSvgToFolder={usingLocalFolder && folderLibrary.folder && !folderLibrary.legacyFolder ? () => void handleSaveSvgToFolder() : undefined}
            saveSvgToFolderBusy={folderLibrary.busy}
            connectedFolderName={usingLocalFolder ? folderLibrary.folder?.name : undefined}
            onReprocess={(settings) => void runDetection(settings)}
            onDetectMarkers={() => void detectMarkers(true)}
            onDetectPaperCorners={() => void findPageCorners()}
            onApplyPerspective={(proposal, paper, usePaperScale) =>
              void applyPerspective(proposal, paper, usePaperScale)
            }
          />
        }
        canvas={
          <div className="flex h-full min-h-0 flex-col">
            {!sideActions && <TracePhotoBoundsControl />}
            {photoError && <div role="alert" data-testid="trace-photo-error"
              className={`flex shrink-0 items-start gap-2 bg-destructive/10 px-3 py-2 text-sm ${isMobile ? "order-last border-t" : "border-b"}`}>
              <p className="min-w-0 flex-1">{photoError}</p>
              <Button variant="ghost" size="sm" onClick={() => setPhotoError(null)}>Dismiss</Button>
            </div>}
            {store.imageUrl && store.draftSaveStatus === "error" && <p role="status" data-testid="trace-save-error" className="shrink-0 border-b bg-destructive/10 px-3 py-2 text-sm text-destructive">
              Couldn’t save the trace draft. Keep this page open; your latest edits may not survive a refresh.
            </p>}
            <div className="relative min-h-0 flex-1">
                <TraceCanvas
                  outlineToolRequest={outlineToolRequest}
                  onOutlineToolHandled={() => setOutlineToolRequest(undefined)}
                  onCorrection={advancedEditing ? hints => void runDetection({ sensitivity: store.sensitivity, includeInteriorHoles: store.includeInteriorHoles, hints }) : undefined}
                  cropEdges={cropEdges}
                  estimatedEdgeFocusRequest={estimatedEdgeFocusRequest}
                  onEstimatedEdgeFocusHandled={() => setEstimatedEdgeFocusRequest(undefined)}
                  onReprocess={(region) => void runDetection(undefined, region)}
                  emptyState={
                    <div ref={photoTarget} className="mx-auto flex min-h-full w-full max-w-2xl flex-col justify-center gap-3 text-center text-sm">
                      {(store.draftSaveStatus === "loading" || store.draftSaveStatus === "error") && <p role="status" className={`text-sm ${store.draftSaveStatus === "error" ? "text-destructive" : "text-muted-foreground"}`}>
                        {store.draftSaveStatus === "loading" ? "Restoring trace draft…" : "Couldn’t restore the saved trace. Choose a photo to start again."}
                      </p>}
                      {dropzone}
                      <p className="text-muted-foreground">Photograph your tool from above on a plain, contrasting background. Include a known measurement or a calibration sheet to set the scale.</p>
                      <CalibrationDownloads />
                      <div className="flex flex-wrap justify-center gap-x-2 border-t">
                        <Button variant="link" className="min-h-11 px-2" onClick={() => navigate("/bin")}>Design a Bin</Button>
                        <Button variant="link" className="min-h-11 px-2" onClick={() => {
                          setSampleLibraryRequested(true);
                          navigate("/bin");
                        }}>Open Sample Projects</Button>
                      </div>
                    </div>
                  }
                />
            </div>
            {!sideActions && traceStatus}
          </div>
        }
      />

      <Dialog open={uploadOpen} onOpenChange={setUploadOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Choose source image</DialogTitle>
            <DialogDescription>
              Loading a new image clears the current outline, region and scale.
            </DialogDescription>
          </DialogHeader>
          {dropzone}
        </DialogContent>
      </Dialog>
    </ContourMenuProvider>
  );
}
