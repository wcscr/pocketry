import { CorrectionTools, correctionUnavailable, type CorrectionTool } from "./correction-tools";
import { MAX_DETECTION_HINTS, MAX_HINT_POINTS, type DetectionHint } from "@shared/geometry/detection-hints";
import { useExperimentalFeatures } from "@/state/experimental-features";
import { outlineToPathData } from "@/lib/export/svg";
import { ContourMenuProvider, useContourContextMenu } from "./contour-context-menu";
import { contextMenuPoint, usesNativeEditingMenu } from "@/components/ui/pointer-context-menu";
import { pointInRing } from "@shared/geometry/rings";
import {
  Crop,
  Ellipsis,
  Hand,
  Loader2,
  Maximize2,
  MousePointer2,
  Redo2,
  Ruler,
  Scaling,
  Spline,
  Undo2,
  ZoomIn,
  ZoomOut,
} from "lucide-react";
import {
  useCallback,
  useId,
  useLayoutEffect,
  useEffect,
  useMemo,
  useRef,
  useState,
  type PointerEvent as ReactPointerEvent,
} from "react";

import {
  calibrationFromDraft,
  hasCalibrationEndpoints,
  mmPerPixel,
} from "@shared/geometry/scale";
import type { Outline, Point, Rect, RingRef } from "@shared/geometry/types";

import {
  CanvasViewport,
  useCanvasViewportSize,
} from "@/components/canvas/canvas-viewport";
import { useHasTouchInput, useIsMobile } from "@/hooks/use-mobile";
import { useRulerInputFraming } from "./use-ruler-input-framing";
import { useMobileContourEditor } from "@/hooks/use-mobile-contour-editor";
import { useContourPointFocus } from "@/hooks/use-contour-point-focus";
import { ContourMagnifier } from "@/components/canvas/contour-magnifier";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { CanvasToolbar } from "@/components/layout/canvas-toolbar";
import { OutlineToolbar, type OutlineTool } from "./outline-toolbar";
import { usePointEraser } from "./use-point-eraser";
import { useCurveEditor } from "@/components/canvas/use-curve-editor";
import { useCurveFitting } from "@/components/canvas/use-curve-fitting";
import { usePointSelection } from "@/components/canvas/use-point-selection";
import { CURVE_TOLERANCE_MM, curvesFromOutline } from "@shared/geometry/curves";
import { outlineCleanupUnavailable } from "./outline-cleanup";
import { EditHistoryMenu } from "@/components/history/edit-history-menu";
import { useViewportTransform } from "@/hooks/use-viewport-transform";
import { canHandleCanvasShortcut } from "@/lib/canvas-keyboard";
import { nearestEdge, nearestVertex } from "@/lib/geometry/hit-test";
import { getRing, iterateRings, outlineBounds, sameRingRef, setRing } from "@/lib/geometry/outline";
import { Button } from "@/components/ui/button";
import { HelpHint } from "@/components/ui/help-hint";
import { AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle } from "@/components/ui/alert-dialog";
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "@/components/ui/tooltip";
import { cn } from "@/lib/utils";
import { hasPendingManualCalibration, processingTaskLabel, useTrace, type TraceMode } from "@/state/trace-store";

import type { CropEdge, EdgeFocusRequest } from "./trace-review";
import { TraceScene } from "./trace-scene";

/** Grab radius in *screen* pixels; divided by scale at use. */
const PICK_RADIUS_PX = 10;

export interface OutlineToolRequest { tool: "smooth" | "correct"; sourceRevision: number }
export interface TraceCanvasProps {
  outlineToolRequest?: OutlineToolRequest;
  onOutlineToolHandled?: () => void;
  onCorrection?: (hints: DetectionHint[]) => void;
  cropEdges?: CropEdge[];
  estimatedEdgeFocusRequest?: EdgeFocusRequest;
  onEstimatedEdgeFocusHandled?: () => void;
  onReprocess: (region?: Rect) => void;
  /** Rendered when no image is loaded. */
  emptyState?: React.ReactNode;
}

/**
 * The tracing canvas.
 *
 * `CanvasViewport` owns the box and measures it; the stage inside reads that
 * measurement from context. The split exists because the measurement has to be
 * published by a provider *above* whatever consumes it, and it is what lets the
 * same viewport host a three.js scene later without changing.
 *
 * Measurement is by `ResizeObserver`, so the canvas also refits when the
 * controls panel is dragged — a window resize listener would miss that
 * entirely, which is the concrete reason the old canvas ignored most of the
 * working area.
 */
export function TraceCanvas(props: TraceCanvasProps): JSX.Element {
  const menu = useContourContextMenu();
  if (!menu) return <ContourMenuProvider><TraceCanvas {...props} /></ContourMenuProvider>;
  return (
    <CanvasViewport className="trace-canvas">
      {/*
        Scene and floating toolbars both live in `children` rather than being
        split across the `overlays` slot, because both need the same viewport
        transform and it is owned by the stage. `CanvasViewport` renders its
        children into a full-size `absolute inset-0` layer, so the toolbars'
        corner offsets resolve against exactly the same box either way.
      */}
      <TraceStage {...props} />
    </CanvasViewport>
  );
}

function TraceStage({ onReprocess, onCorrection, emptyState, cropEdges, estimatedEdgeFocusRequest, onEstimatedEdgeFocusHandled, outlineToolRequest, onOutlineToolHandled }: TraceCanvasProps): JSX.Element {
  const openContourMenu = useContourContextMenu();
  const store = useTrace();
  const { enabled: advancedEditing } = useExperimentalFeatures();
  const detectedReview = store.detectedOutlineReview;
  const detectedPreview = detectedReview.preview;
  const isMobile = useIsMobile();
  const hasTouchInput = useHasTouchInput();
  const sceneId = useId();
  const {
    imageUrl,
    imageSize,
    imageRotation,
    outline,
    selection,
    region,
    calibration,
    calibrationSource,
    pendingAutoCalibration,
    draftCalibration,
    rulerLengthMm,
    pendingPerspective,
    manualPerspectivePoints,
    mode,
    processing,
    dispatch,
    canUndo,
    canRedo,
    history,
    undo,
    redo,
  } = store;
  const [selectedBrush, setSelectedBrush] = useState<CorrectionTool | null>(null);
  const correctionMode = advancedEditing && onCorrection && mode === "pan" ? selectedBrush : null;
  const correctionStroke = useRef<DetectionHint | null>(null);
  const correctionPointer = useRef<number | null>(null);
  const [strokePreview, setStrokePreview] = useState<DetectionHint | null>(null);
  const [brushPoint, setBrushPoint] = useState<Point | null>(null);
  const cancelStroke = () => { correctionStroke.current = null; correctionPointer.current = null; setStrokePreview(null); setBrushPoint(null); };
  const finishCorrection = () => { setSelectedBrush(null); cancelStroke(); };
  const manualEdits = !!history.stack[history.index]?.hasManualEdits;
  const unavailable = correctionUnavailable(store);
  const atMarkLimit = store.detectionHints.length >= MAX_DETECTION_HINTS;
  useEffect(() => {
    if (!advancedEditing && selectedBrush) {
      finishCorrection();
      if (mode === "pan" && outline.length) dispatch({ type: "SET_MODE", mode: "edit" });
    }
  }, [advancedEditing, selectedBrush, mode, outline.length, dispatch]);
  useEffect(finishCorrection, [store.sourceRevision, store.region]);
  useEffect(() => { if (store.mode !== "pan" || manualEdits || detectedReview.showing || store.pendingAutoCalibration || hasPendingManualCalibration(store)) finishCorrection(); }, [store.mode, manualEdits, detectedReview.showing, store.pendingAutoCalibration, store.draftCalibration]);
  useEffect(() => { if (store.processing) cancelStroke(); }, [store.processing]);
  useEffect(cancelStroke, [store.history]);
  useEffect(() => {
    window.addEventListener("blur", cancelStroke);
    return () => window.removeEventListener("blur", cancelStroke);
  }, []);
  useEffect(() => {
    if (!correctionMode) return;
    const escape = (event: KeyboardEvent) => {
      if (event.key !== "Escape" || !canHandleCanvasShortcut(event)) return;
      event.preventDefault(); event.stopPropagation();
      finishCorrection();
    };
    document.addEventListener("keydown", escape, true);
    return () => document.removeEventListener("keydown", escape, true);
  }, [correctionMode]);
  const editing = (mode === "edit" || mode === "remove") && outline.length > 0;
  // Detected sheet geometry is useful while the user reviews it, but becomes
  // visual noise once accepted and the region tool takes over. A manually
  // placed ruler remains visible so its handles and label stay editable.
  const replacingRuler = hasPendingManualCalibration(store);
  const displayedCalibration =
    pendingAutoCalibration ?? (!replacingRuler && calibrationSource === "manual" ? calibration : null);
  const perspectiveOverlayPoints =
    manualPerspectivePoints.length > 0
      ? manualPerspectivePoints
      : (pendingPerspective?.points ?? []);
  const rulerEditable =
    !pendingAutoCalibration && (
      (!replacingRuler && calibrationSource === "manual" && calibration !== null) ||
      (mode !== "calibrate" && hasCalibrationEndpoints(draftCalibration))
    );
  const measurementMmPerPx = mmPerPixel(calibration);
  const brushRadius = Math.max(.5, .3 / (measurementMmPerPx ?? .3));
  const imageCrop = store.perspectiveCorrection?.showFullPhoto ? null : store.perspectiveCorrection?.paperBounds ?? null;

  const handleRulerLengthCommit = useCallback(
    (lengthMm: number) => {
      dispatch({ type: "SET_RULER_LENGTH", rulerLengthMm: lengthMm });
      const completed = calibrationFromDraft(draftCalibration, lengthMm);
      if (completed) {
        dispatch({ type: "SET_CALIBRATION", calibration: completed });
      }
    },
    [dispatch, draftCalibration],
  );

  const containerSize = useCanvasViewportSize();
  const svgRef = useRef<SVGSVGElement | null>(null);
  const sceneRef = useRef<SVGGElement | null>(null);
  // A preview is local. Publishing it as the region would move report and
  // workflow controls, dirty the draft and rotate an uncommitted rectangle.
  const [regionPreview, setRegionPreview] = useState<Rect | null>(null);

  // The hand tool supports one-finger pan and pinch without editing geometry.
  // Modifier drags remain available alongside the other drawing tools.
  const viewport = useViewportTransform({
    suspendFit: !!regionPreview,
    contentWidth: imageSize.width,
    contentHeight: imageSize.height,
    containerWidth: containerSize.width,
    containerHeight: containerSize.height,
    // Fit the whole photo between the touch toolbars on compact canvases.
    padding: containerSize.width < 768 ? Math.min(64, containerSize.width / 5, containerSize.height / 5) : 24,
    panEnabled: mode === "navigate" || correctionMode === "pan",
  });
  const { fit, fitToRect } = viewport;
  const fitVisiblePhoto = useCallback(() => {
    if (!imageCrop) fit();
    else fitToRect(imageCrop, { followResizes: true, getCurrentRect: () => imageCrop });
  }, [imageCrop, fit, fitToRect]);
  useRulerInputFraming(isMobile, draftCalibration ?? calibration, containerSize, { fit: fitVisiblePhoto, fitToRect });
  const viewportReady = containerSize.width > 0 && containerSize.height > 0;
  useLayoutEffect(() => {
    if (viewportReady) fitVisiblePhoto();
  }, [fitVisiblePhoto, viewportReady, store.sourceRevision, imageSize.width, imageSize.height]);

  // Closing a dialog, leaving the paper crop and mounting fullscreen point
  // editing can each cause a resize. Wait for a stable, measured scene, then
  // follow later resizes until a manual pan, zoom or Fit replaces this target.
  useLayoutEffect(() => {
    const request = estimatedEdgeFocusRequest;
    if (!request) return;
    if (request.sourceRevision !== store.sourceRevision || request.outline !== outline || request.mode !== mode ||
        regionPreview || viewport.isPanning || imageCrop || processing) {
      onEstimatedEdgeFocusHandled?.();
      return;
    }
    if (!viewportReady || !imageSize.width || !imageSize.height) return;
    const areas = store.estimatedEdgeRegions.filter((_, i) => request.area === undefined || i === request.area);
    const bounds = outlineBounds(areas.map(outer => ({ outer, holes: [] })));
    if (!bounds) { onEstimatedEdgeFocusHandled?.(); return; }
    const width = bounds.maxX - bounds.minX, height = bounds.maxY - bounds.minY;
    const padding = Math.max(1, Math.max(width, height) * 0.3);
    const target = { x: bounds.minX - padding, y: bounds.minY - padding,
      width: width + 2 * padding, height: height + 2 * padding };
    const getCurrentRect = () => {
      const svg = svgRef.current;
      const tools = svg?.closest(".trace-canvas")?.querySelector(".trace-outline-tools");
      if (!svg || !tools) return target;
      // In fullscreen editing the bottom dock is taller than the top row.
      // Reserve that extra height below the contour, including on rotation.
      const box = svg.getBoundingClientRect();
      const inset = Math.min(64, box.width / 5, box.height / 5);
      const extra = Math.max(0, box.bottom - tools.getBoundingClientRect().top - inset);
      const freeHeight = Math.max(44, box.height - 2 * inset - extra);
      return { ...target, height: target.height * (1 + extra / freeHeight) };
    };
    let frame = requestAnimationFrame(() => {
      frame = requestAnimationFrame(() => {
        const svg = svgRef.current;
        const box = svg?.getBoundingClientRect();
        if (!svg || !box || !box.width || !box.height ||
            Math.abs(box.width - containerSize.width) > 1 || Math.abs(box.height - containerSize.height) > 1) return;
        fitToRect(getCurrentRect(), { followResizes: true, getCurrentRect });
        svg.focus({ preventScroll: true });
        onEstimatedEdgeFocusHandled?.();
      });
    });
    const cancel = () => { cancelAnimationFrame(frame); onEstimatedEdgeFocusHandled?.(); };
    window.addEventListener("pointerdown", cancel, true);
    window.addEventListener("wheel", cancel, true);
    window.addEventListener("keydown", cancel, true);
    return () => {
      cancelAnimationFrame(frame);
      window.removeEventListener("pointerdown", cancel, true);
      window.removeEventListener("wheel", cancel, true);
      window.removeEventListener("keydown", cancel, true);
    };
  }, [estimatedEdgeFocusRequest, store.sourceRevision, outline, mode, imageCrop, store.estimatedEdgeRegions,
    containerSize.width, containerSize.height, viewportReady, imageSize.width, imageSize.height, fitToRect,
    viewport.isPanning, processing, regionPreview, onEstimatedEdgeFocusHandled]);

  // Mirrors the hook's space tracking so the cursor can promise a pan before
  // the drag starts.
  const [shiftHeld, setShiftHeld] = useState(false);
  const [rulerPointer, setRulerPointer] = useState<Point | null>(null);
  const [measurement, setMeasurement] = useState<{
    start: Point;
    end: Point | null;
  } | null>(null);
  const [measurementPointer, setMeasurementPointer] =
    useState<Point | null>(null);
  const [perspectivePointer, setPerspectivePointer] = useState<Point | null>(null);
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Shift") setShiftHeld(true);
    };
    const onKeyUp = (event: KeyboardEvent) => {
      if (event.key === "Shift") setShiftHeld(false);
    };
    const onBlur = () => setShiftHeld(false);
    window.addEventListener("keydown", onKeyDown);
    window.addEventListener("keyup", onKeyUp);
    window.addEventListener("blur", onBlur);
    return () => {
      window.removeEventListener("keydown", onKeyDown);
      window.removeEventListener("keyup", onKeyUp);
      window.removeEventListener("blur", onBlur);
    };
  }, []);

  useEffect(() => {
    if (
      mode !== "calibrate" ||
      draftCalibration?.startX === undefined ||
      draftCalibration.startY === undefined
    ) {
      setRulerPointer(null);
    }
  }, [mode, draftCalibration?.startX, draftCalibration?.startY]);

  useEffect(() => {
    if (mode !== "perspective" || manualPerspectivePoints.length >= 4) {
      setPerspectivePointer(null);
    }
  }, [mode, manualPerspectivePoints.length]);

  useEffect(() => {
    // Measurements are temporary inspection marks. They never become scale
    // state and cannot leak into another tool's canvas overlay.
    if (mode !== "measure") {
      setMeasurement(null);
      setMeasurementPointer(null);
    }
  }, [mode]);

  useEffect(() => {
    viewport.attachWheel(svgRef.current);
    return () => viewport.attachWheel(null);
  }, [viewport]);

  /**
   * Screen → image coordinates.
   *
   * `getScreenCTM()` on the transformed group already composes the viewport
   * transform and any ancestor transform, so inverting it is exact. The code
   * this replaces subtracted a bounding rect and divided by the scale, silently
   * ignoring the translation.
   */
  const toImage = useCallback((clientX: number, clientY: number): Point | null => {
    const svg = svgRef.current;
    const scene = sceneRef.current;
    if (!svg || !scene) return null;

    const ctm = scene.getScreenCTM();
    // Null for a detached or display:none node.
    if (!ctm) return null;

    const pt = svg.createSVGPoint();
    pt.x = clientX;
    pt.y = clientY;
    const local = pt.matrixTransform(ctm.inverse());
    return { x: local.x, y: local.y };
  }, []);

  const pickRadius = PICK_RADIUS_PX / Math.max(viewport.transform.scale, 1e-6);
  const cleanupSource = useMemo(() => store.curves ?? curvesFromOutline(outline), [store.curves, outline]);
  const cleanupAvailable = advancedEditing && !detectedReview.showing && !outlineCleanupUnavailable(store) && !hasPendingManualCalibration(store) && !store.pendingAutoCalibration;
  // Existing native curves remain authoritative after Undo or draft recovery,
  // even when the preference for future detections is point mode.
  const cleanupUsesCurves = store.editableCurves || !!store.curves;
  const cleanupEntry = store.history.stack[store.history.index];
  const appliedSimplification = useMemo(() => cleanupEntry?.autoSimplification &&
    (cleanupEntry.outline === outline || JSON.stringify(cleanupEntry.outline) === JSON.stringify(outline))
    ? cleanupEntry.autoSimplification : undefined, [cleanupEntry, outline]);
  const cleanup = useCurveFitting({ source: cleanupSource, ringRef: { shapeIndex: 0, ringIndex: -1 },
    editableCurves: cleanupUsesCurves,
    appliedSimplification,
    enabled: cleanupAvailable && (mode === "pan" || mode === "navigate"), contextKey: String(store.sourceRevision),
    allowOutlineSimplification: cleanupAvailable,
    scale: viewport.transform.scale, toCanvas: p => p,
    unitsPerUnit: mmPerPixel(calibration) ?? 1, unit: mmPerPixel(calibration) ? "mm" : "px",
    onCommit: (curves, label, autoSimplification) => cleanupUsesCurves ? dispatch({ type: "CURVES_COMMITTED", curves, label, autoSimplification }) : dispatch({ type: "OUTLINE_COMMITTED",
      outline: curves.map(s => ({ outer: s.outer.map(a => a.point), holes: s.holes.map(r => r.map(a => a.point)) })), label, autoSimplification }),
  });
  useEffect(() => {
    // Only a new user request starts work. Later source changes dismiss the
    // preview through the fitting hook; they must never restart it implicitly.
    if (!outlineToolRequest) return;
    onOutlineToolHandled?.();
    if (!advancedEditing || outlineToolRequest.sourceRevision !== store.sourceRevision) return;
    if (outlineToolRequest.tool === "correct") {
      if (onCorrection && region && !unavailable && mode === "pan") {
        cleanup.dismiss();
        cancelStroke();
        setSelectedBrush("tool");
      }
    } else if (cleanupAvailable && (mode === "pan" || mode === "navigate")) {
      finishCorrection();
      cleanup.start("reconstruct");
    }
  }, [outlineToolRequest]);
  const erasing = editing && mode === "remove";
  const [selectionRevision, setSelectionRevision] = useState<number | null>(null);
  const selecting = editing && mode === "edit" && selectionRevision === store.sourceRevision;
  const outlineTool: OutlineTool = erasing ? "erase" : selecting ? "select" : "edit";
  // A finger can lift over the toolbar after its old editor releases capture.
  useEffect(() => viewport.cancelPointers(), [editing, outlineTool, viewport.cancelPointers]);
  useEffect(() => {
    if (!editing || mode !== "edit") setSelectionRevision(null);
  }, [editing, mode]);
  const exitSelectMode = () => setSelectionRevision(null);
  const curveTolerance = CURVE_TOLERANCE_MM / (mmPerPixel(calibration) ?? 0.1);
  const eraser = usePointEraser({
    enabled: erasing && !processing && !detectedReview.showing, source: cleanupSource, outline,
    activeRing: selection,
    revision: history, scale: viewport.transform.scale, tolerance: curveTolerance,
    fromClient: toImage, viewport: viewport.handlers,
    onCommit: curves => dispatch({ type: "ERASE_OUTLINE_POINTS", curves, gesture: { history, outline } }),
  });
  const curveEditor = useCurveEditor({
    activeRing: selection,
    onSelectRing: ref => { if (!sameRingRef(ref, selection)) dispatch({ type: "SELECT_RING", selection: ref }); },
    selectMode: selecting, onExitSelectMode: exitSelectMode,
    advancedTools: advancedEditing,
    allowSectionTools: false,
    allowCurves: store.editableCurves || !!store.curves,
    outline, curves: store.curves, enabled: editing && !erasing,
    contextKey: String(store.sourceRevision), scale: viewport.transform.scale,
    viewport: viewport.handlers, panRequested: viewport.isSpaceHeld,
    tolerance: curveTolerance, fromClient: toImage,
    fitUnitsPerUnit: mmPerPixel(calibration) ?? 1, fitUnit: mmPerPixel(calibration) ? "mm" : "px",
    startDisabled: (store.margin ?? 0) !== 0,
    startHint: "Set trace margin to zero before editing curves. Use Bin clearance to adjust fit.",
    onCommit: (curves, label) => store.editableCurves || store.curves ? dispatch({ type: "CURVES_COMMITTED", curves, label, gesture: { history, outline } }) : dispatch({ type: "OUTLINE_COMMITTED", gesture: { history, outline },
      outline: curves.map(s => ({ outer: s.outer.map(a => a.point), holes: s.holes.map(r => r.map(a => a.point)) })), label }),
  });
  const pointSelection = usePointSelection({ source: cleanupSource, activeRing: selection, selectMode: selecting, onExitSelectMode: exitSelectMode,
    enabled: (selecting || advancedEditing) && !curveEditor.active && editing && !erasing,
    contextKey: String(store.sourceRevision), scale: viewport.transform.scale, fromClient: toImage, toCanvas: p => p,
    viewport: viewport.handlers, panRequested: viewport.isSpaceHeld,
    onCommit: (next, label) => dispatch({ type: "OUTLINE_COMMITTED", label, gesture: { history, outline },
      outline: next.map(s => ({ outer: s.outer.map(a => a.point), holes: s.holes.map(r => r.map(a => a.point)) })) }),
    onBlankClick: () => { desktopPoint.clear(); },
    onPinchStart: () => {
      directEditor.cancel();
      const drag = dragRef.current; dragRef.current = null;
      if (drag?.kind === "vertex" && drag.moved) dispatch({ type: "OUTLINE_DRAGGING", outline: drag.source.outline, gesture: drag.source });
      desktopPoint.clear();
    },
  });
  const desktopPoint = useContourPointFocus({
    outline,
    enabled: advancedEditing && !curveEditor.active && !isMobile && selection !== null && editing && outlineTool === "edit",
    contextKey: `${store.sourceRevision}:${imageRotation}`,
  });
  useEffect(() => {
    if (desktopPoint.selectedPoint && !sameRingRef(desktopPoint.selectedPoint.ref, selection)) desktopPoint.clear();
  }, [selection, desktopPoint.selectedPoint]);
  const deleteFocusedPoint = () => {
    const point = desktopPoint.selectedPoint;
    const ring = point && getRing(outline, point.ref);
    if (!point || !ring || !desktopPoint.canDelete) return;
    dispatch({ type: "OUTLINE_COMMITTED", outline: setRing(outline, point.ref,
      ring.filter((_, index) => index !== point.index)), label: "Remove contour node" });
    desktopPoint.clear();
  };

  // What the current drag is doing, if anything.
  const dragRef = useRef<
    | { kind: "region"; pointerId: number; target: SVGSVGElement;
        rectangle: (event: ReactPointerEvent<SVGSVGElement>) => Rect | null }
    | { kind: "vertex"; ref: RingRef; index: number; origin: Point; moved: boolean; source: { outline: Outline; history: typeof history } }
    | { kind: "ruler"; end: "start" | "end" }
    | { kind: "perspective"; index: number }
    | null
  >(null);

  // A candidate selection click: armed on pointer down, disarmed
  // by movement, executed on pointer up. The threshold separates a click from
  // the start of a (failed) drag.
  const clickRef = useRef<{ pointerId: number; clientX: number; clientY: number } | null>(null);
  const CLICK_SLOP_PX = 4;
  useEffect(() => { clickRef.current = null; }, [mode, detectedReview.showing, correctionMode]);
  useEffect(() => {
    const cancelClick = () => { clickRef.current = null; };
    window.addEventListener("blur", cancelClick);
    return () => window.removeEventListener("blur", cancelClick);
  }, []);
  const canSelectRegion = measurementMmPerPx !== null && !pendingAutoCalibration && !replacingRuler;
  const [pendingRegion, setPendingRegion] = useState<Rect | null>(null);
  useEffect(() => setPendingRegion(null), [store.sourceRevision, outline]);
  const commitRegion = (next: Rect) => {
    setPendingRegion(null);
    dispatch({ type: "SET_REGION", region: next });
    dispatch({ type: "REGION_COMMITTED" });
    onReprocess(next);
  };

  const clearRegionDrag = useCallback(() => {
    const drag = dragRef.current;
    if (drag?.kind !== "region") return;
    dragRef.current = null;
    setRegionPreview(null);
    if (drag.target.hasPointerCapture?.(drag.pointerId)) drag.target.releasePointerCapture(drag.pointerId);
  }, []);
  useLayoutEffect(() => {
    window.addEventListener("blur", clearRegionDrag);
    window.addEventListener("orientationchange", clearRegionDrag);
    return () => {
      window.removeEventListener("blur", clearRegionDrag);
      window.removeEventListener("orientationchange", clearRegionDrag);
      clearRegionDrag();
    };
  }, [clearRegionDrag, mode, imageRotation, store.sourceRevision, containerSize.width, containerSize.height,
    imageCrop, region, outline, canSelectRegion, processing]);

  useEffect(() => {
    // Pointer previews and active drags belong to the previous image frame;
    // committed geometry is rotated atomically by the store.
    dragRef.current = null;
    clickRef.current = null;
    setRulerPointer(null);
    setMeasurement(null);
    setMeasurementPointer(null);
    setPerspectivePointer(null);
  }, [imageRotation, store.sourceRevision]);

  /**
   * The vertex currently under the cursor, on the selected ring. Feedback
   * before commitment: the scene enlarges and fills this handle, and the
   * cursor switches to "move" — so a click that would *miss* the handle (and
   * therefore add a point) is visible as a miss before the button goes down.
   */
  const [hoveredVertexIndex, setHoveredVertexIndex] = useState<number | null>(null);

  const updateHover = (event: ReactPointerEvent<SVGSVGElement>): void => {
    const editable =
      selection !== null && mode === "edit" && !viewport.isPanning;
    let next: number | null = null;
    if (editable) {
      const image = toImage(event.clientX, event.clientY);
      const hit = image ? nearestVertex(outline, image, pickRadius, selection) : null;
      next = hit && sameRingRef(hit.ref, selection) ? hit.index : null;
    }
    setHoveredVertexIndex((previous) => (previous === next ? previous : next));
  };

  /**
   * Click editing while a contour is selected. Returns true when consumed.
   *
   * - a click on an existing vertex is a no-op (that spot is a grab and
   *   right-click-remove target);
   * - a click beside a *different* contour switches the selection to it,
   *   mirroring the contour list in Tool Detection;
   * - a click near an edge inserts a point; empty space keeps the contour
   *   selected so an accidental click does not hide every edit handle.
   */
  const handleContourClick = (image: Point): boolean => {
    if (!selection) return false;

    const vertex = nearestVertex(outline, image, pickRadius, selection);
    if (vertex) {
      desktopPoint.select(vertex.ref, vertex.index, getRing(outline, vertex.ref)![vertex.index]);
      return true;
    }

    const edge = nearestEdge(outline, image, pickRadius, selection);
    const other = nearestEdge(outline, image, pickRadius * 4);
    if (other && !sameRingRef(other.ref, selection) && (!edge || other.distance < edge.distance)) {
      desktopPoint.clear();
      dispatch({ type: "SELECT_RING", selection: other.ref });
      return true;
    }

    if (!edge) {
      desktopPoint.clear();
      return true;
    }
    const ring = getRing(outline, edge.ref);
    if (!ring) return true;
    const next = [...ring];
    next.splice(edge.insertIndex, 0, image);
    desktopPoint.select(edge.ref, edge.insertIndex, image);
    dispatch({
      type: "OUTLINE_COMMITTED",
      outline: setRing(outline, edge.ref, next),
      label: "Add contour node",
    });
    return true;
  };

  const directPointEditing = outlineTool === "edit" && !curveEditor.active && editing && (isMobile || !advancedEditing);
  const focusContour = () => {
    const ring = selection && getRing(outline, selection);
    const bounds = outlineBounds(ring ? [{ outer: ring, holes: [] }] : outline);
    if (bounds) viewport.fitToRect({ x: bounds.minX, y: bounds.minY,
      width: bounds.maxX - bounds.minX, height: bounds.maxY - bounds.minY });
  };
  const directEditor = useMobileContourEditor({
    enabled: directPointEditing, outline,
    mousePickRadius: !advancedEditing ? PICK_RADIUS_PX : undefined,
    preferredRing: selection,
    selectionKey: store.sourceRevision,
    historyRevision: history,
    toLocal: point => toImage(point.x, point.y),
    getScreenProjection: () => {
      const matrix = sceneRef.current?.getScreenCTM();
      return point => matrix ? { x: matrix.a * point.x + matrix.c * point.y + matrix.e,
        y: matrix.b * point.x + matrix.d * point.y + matrix.f } : point;
    },
    viewport: viewport.handlers,
    onSelect: ref => dispatch({ type: "SELECT_RING", selection: ref }),
    // Each direct drag frame replaces one ring in the pointer-down outline.
    // Resolve shared holes against that same source through preview and release.
    onPreview: (next, original) => dispatch({ type: "OUTLINE_DRAGGING", outline: next, gesture: { outline: original, history } }),
    onCancel: original => dispatch({ type: "OUTLINE_DRAGGING", outline: original, gesture: { outline: original, history } }),
    onCommit: (next, label, original) => dispatch({ type: "OUTLINE_COMMITTED", outline: next, label, gesture: { outline: original, history } }),
  });
  const changeOutlineTool = (next: OutlineTool | "done") => {
    if (next === outlineTool) return;
    cancelHold();
    eraser.cancel();
    curveEditor.cancelTool();
    pointSelection.clear();
    directEditor.cancel();
    desktopPoint.clear();
    const drag = dragRef.current;
    if (drag?.kind === "vertex") {
      dragRef.current = null;
      if (drag.moved) dispatch({ type: "OUTLINE_DRAGGING", outline: drag.source.outline, gesture: drag.source });
    }
    setSelectionRevision(next === "select" ? store.sourceRevision : null);
    const nextMode = next === "done" ? "pan" : next === "erase" ? "remove" : "edit";
    if (mode !== nextMode) dispatch({ type: "SET_MODE", mode: nextMode });
  };
  const focusedPoint = directPointEditing ? directEditor.selectedPoint : desktopPoint.selectedPoint;
  const magnifiedPoint = directPointEditing ? directEditor.activePoint : desktopPoint.activePoint;

  const touchInput = useRef(false);
  const removePointAt = (clientX: number, clientY: number, target: EventTarget) => {
    if (curveEditor.active) { curveEditor.removePointAt(clientX, clientY, target); return; }
    const image = toImage(clientX, clientY);
    if (!image) return;
    const radius = touchInput.current ? 18 / viewport.transform.scale : pickRadius;
    const nearest = nearestVertex(outline, image, radius);
    if (!nearest) return;
    const preferred = selection && nearestVertex(outline, image, nearest.distance, selection);
    const vertex = preferred ?? nearest;
    const ring = getRing(outline, vertex.ref);
    if (!ring || ring.length <= 3) return;
    directEditor.cancel();
    desktopPoint.clear();
    dispatch({ type: "OUTLINE_COMMITTED", outline: setRing(outline, vertex.ref,
      ring.filter((_, index) => index !== vertex.index)), label: "Remove contour node" });
  };
  const hold = useRef<{ id: number; x: number; y: number; timer: number } | null>(null);
  const cancelHold = () => {
    if (hold.current) window.clearTimeout(hold.current.timer);
    hold.current = null;
  };
  useEffect(() => {
    window.addEventListener("blur", cancelHold);
    window.addEventListener("resize", cancelHold);
    return () => {
      cancelHold();
      window.removeEventListener("blur", cancelHold);
      window.removeEventListener("resize", cancelHold);
    };
  }, []);
  useEffect(() => cancelHold, [outline, history, editing, outlineTool, advancedEditing, curveEditor.active, processing, viewport.transform.scale]);

  const brushPointAt = (clientX: number, clientY: number) => {
    const point = toImage(clientX, clientY);
    if (!point || !region || point.x < region.x || point.y < region.y ||
        point.x > region.x + region.width || point.y > region.y + region.height) return null;
    return point;
  };

  const armSelectionClick = (event: ReactPointerEvent<SVGSVGElement>) => {
    // The second finger of a pinch must never become a selection tap.
    if (event.isPrimary !== false && event.button === 0 && !event.shiftKey && !viewport.isSpaceHeld) {
      clickRef.current = { pointerId: event.pointerId, clientX: event.clientX, clientY: event.clientY };
    }
  };

  const handlePointerDown = (event: ReactPointerEvent<SVGSVGElement>) => {
    if (dragRef.current?.kind === "region") return;
    // Any additional pointer ends the pending single-pointer click.
    clickRef.current = null;
    cancelHold();
    touchInput.current = event.pointerType === "touch";
    if (detectedReview.showing) {
      viewport.handlers.onPointerDown(event, { pan: true });
      return;
    }
    if (correctionMode && event.pointerType === "touch" && event.isPrimary === false) {
      cancelStroke();
      viewport.handlers.onPointerDown(event, { pan: false });
      return;
    }
    if (correctionMode && (correctionMode === "pan" || viewport.isSpaceHeld || event.shiftKey || event.button === 1)) {
      viewport.handlers.onPointerDown(event, { pan: true }); return;
    }
    if (correctionMode) {
      if (event.button !== 0) return;
      if (event.pointerType === "touch") viewport.handlers.onPointerDown(event, { pan: false });
      if (unavailable || atMarkLimit || correctionStroke.current) return;
      const p = brushPointAt(event.clientX, event.clientY);
      if (!p) return;
      const hint: DetectionHint = { kind: correctionMode, points: [p], radius: brushRadius };
      correctionPointer.current = event.pointerId;
      correctionStroke.current = hint; setStrokePreview(hint);
      event.currentTarget.setPointerCapture?.(event.pointerId); return;
    }
    if (editing && outlineTool === "edit" && !advancedEditing && (viewport.isSpaceHeld || event.shiftKey || event.ctrlKey || event.metaKey || event.altKey)) {
      viewport.handlers.onPointerDown(event, { pan: true });
      return;
    }
    if (editing && outlineTool === "edit" && !advancedEditing && !processing && touchInput.current && event.isPrimary) {
      const { clientX: x, clientY: y, pointerId: id, target } = event;
      const anchor = (event.target as Element).closest('[data-curve-kind="point"]');
      if (!curveEditor.active || anchor) {
        hold.current = { id, x, y, timer: window.setTimeout(() => {
          hold.current = null;
          removePointAt(x, y, target);
        }, 600) };
      }
    }
    if (erasing) {
      if (!processing) eraser.down(event, viewport.isSpaceHeld || event.shiftKey || event.button === 1);
      return;
    }
    if (pointSelection.down(event)) return;
    if (curveEditor.down(event)) return;
    if (selecting) {
      viewport.handlers.onPointerDown(event, { pan: true });
      return;
    }
    if (directEditor.down(event)) return;
    if (!processing && event.button === 0 && !event.shiftKey && !viewport.isSpaceHeld && manualPerspectivePoints.length === 4) {
      const handle = (event.target as Element).closest("[data-perspective-handle]");
      if (handle) {
        dragRef.current = { kind: "perspective", index: Number(handle.getAttribute("data-perspective-handle")) };
        event.currentTarget.setPointerCapture(event.pointerId);
        return;
      }
    }
    if (isMobile && mode === "pan") {
      armSelectionClick(event);
      viewport.handlers.onPointerDown(event, { pan: true });
      return;
    }
    if (mode === "navigate") {
      viewport.handlers.onPointerDown(event);
      return;
    }
    const image = toImage(event.clientX, event.clientY);
    if (!image) return;
    const pointerPickRadius = event.pointerType === "touch"
      ? 22 / viewport.transform.scale
      : pickRadius;
    // Ruler handles stay draggable except while the page-corner tool owns the
    // pointer; its markers may legitimately overlap the scale ruler.
    if (
      event.button === 0 &&
      displayedCalibration &&
      rulerEditable &&
      mode !== "perspective"
    ) {
      const target = event.target as Element;
      const handle = target
        .closest?.("[data-ruler-handle]")
        ?.getAttribute("data-ruler-handle");
      if (handle === "start" || handle === "end") {
        dragRef.current = { kind: "ruler", end: handle };
        event.currentTarget.setPointerCapture(event.pointerId);
        return;
      }
    }

    if (mode === "perspective" && event.button === 0) {
      dispatch({
        type: "ADD_PERSPECTIVE_POINT",
        point: clampPointToImage(image, imageSize),
      });
      return;
    }

    if (mode === "region" && event.button === 0) {
      const inverse = sceneRef.current?.getScreenCTM()?.inverse();
      if (!canSelectRegion || processing || !inverse || event.isPrimary === false) return;
      const target = event.currentTarget;
      const box = target.getBoundingClientRect();
      const bounds = imageCrop ?? imageSize;
      const rectangle = (e: ReactPointerEvent<SVGSVGElement>) => {
        const current = target.getBoundingClientRect();
        if (current.x !== box.x || current.y !== box.y || current.width !== box.width || current.height !== box.height) return null;
        const point = target.createSVGPoint();
        point.x = e.clientX;
        point.y = e.clientY;
        return rectFromPoints(image, point.matrixTransform(inverse), bounds);
      };
      dragRef.current = { kind: "region", pointerId: event.pointerId, target, rectangle };
      setRegionPreview(rectangle(event));
      event.currentTarget.setPointerCapture(event.pointerId);
      return;
    }

    if (mode === "calibrate" && event.button === 0) {
      if (
        draftCalibration?.startX === undefined ||
        draftCalibration.startY === undefined
      ) {
        dispatch({
          type: "SET_DRAFT_CALIBRATION",
          draftCalibration: { startX: image.x, startY: image.y },
        });
      } else {
        dispatch({
          type: "SET_DRAFT_CALIBRATION",
          draftCalibration: {
            startX: draftCalibration.startX,
            startY: draftCalibration.startY,
            endX: image.x,
            endY: image.y,
          },
        });
        // Endpoint placement alone is not a scale. Keep the dashed ruler as a
        // draft until the user explicitly confirms its real reference length.
        dispatch({ type: "SET_MODE", mode: "pan" });
      }
      return;
    }

    if (
      mode === "measure" &&
      event.button === 0 &&
      measurementMmPerPx !== null
    ) {
      const point = clampPointToImage(image, imageSize);
      setMeasurement((current) =>
        !current || current.end
          ? { start: point, end: null }
          : { start: current.start, end: point },
      );
      setMeasurementPointer(null);
      return;
    }

    if (mode === "edit" && !directPointEditing && event.button === 0 && !event.shiftKey) {
      const vertex = nearestVertex(outline, image, pointerPickRadius, selection);
      if (vertex) {
        dragRef.current = { kind: "vertex", ref: vertex.ref, index: vertex.index,
          origin: { x: event.clientX, y: event.clientY }, moved: false, source: { outline, history } };
        desktopPoint.select(vertex.ref, vertex.index, getRing(outline, vertex.ref)![vertex.index], true);
        dispatch({ type: "SELECT_RING", selection: vertex.ref });
        event.currentTarget.setPointerCapture(event.pointerId);
        return;
      }

      // With a selection, clicks edit the selected contour directly.
      if (handleContourClick(image)) return;

      // No selection yet: clicking an outline inserts a point there…
      const edge = nearestEdge(outline, image, pickRadius);
      if (edge) {
        const ring = getRing(outline, edge.ref);
        if (ring) {
          const next = [...ring];
          next.splice(edge.insertIndex, 0, image);
          desktopPoint.select(edge.ref, edge.insertIndex, image);
          dispatch({
            type: "OUTLINE_COMMITTED",
            outline: setRing(outline, edge.ref, next),
            label: "Add contour node",
          });
          dispatch({ type: "SELECT_RING", selection: edge.ref });
        }
        return;
      }

      // …and clicking empty space selects whichever ring is nearest, if any.
      const near = nearestEdge(outline, image, pickRadius * 4);
      dispatch({ type: "SELECT_RING", selection: near?.ref ?? null });
      return;
    }

    // Select never changes geometry, even when the click hits a vertex.
    if (mode === "pan") armSelectionClick(event);

    viewport.handlers.onPointerDown(event);
  };

  const handlePointerMove = (event: ReactPointerEvent<SVGSVGElement>) => {
    const pending = hold.current;
    if (pending && Math.hypot(event.clientX - pending.x, event.clientY - pending.y) > 6) cancelHold();
    if (correctionMode) {
      const point = brushPointAt(event.clientX, event.clientY);
      setBrushPoint(point);
      // Pinching starts from the finger's current location, even after a long stroke.
      viewport.handlers.onPointerMove(event);
      const hint = correctionStroke.current;
      if (!hint || event.pointerId !== correctionPointer.current || !point || hint.points.length >= MAX_HINT_POINTS) return;
      const last = hint.points[hint.points.length - 1];
      if (Math.hypot(point.x - last.x, point.y - last.y) >= hint.radius / 2) {
        const next = { ...hint, points: [...hint.points, point] };
        correctionStroke.current = next;
        setStrokePreview(next);
      }
      return;
    }
    if (erasing) { if (!processing && !detectedReview.showing) eraser.move(event); return; }
    if (pointSelection.move(event)) return;
    if (curveEditor.move(event)) return;
    if (directEditor.move(event)) return;
    // Any real movement turns a candidate click into not-a-click.
    const click = clickRef.current;
    if (
      click &&
      (event.pointerId !== click.pointerId ||
        Math.hypot(event.clientX - click.clientX, event.clientY - click.clientY) > CLICK_SLOP_PX)
    ) {
      clickRef.current = null;
    }

    const drag = dragRef.current;
    if (!drag) {
      if (mode === "perspective" && manualPerspectivePoints.length < 4) {
        const image = toImage(event.clientX, event.clientY);
        setPerspectivePointer(
          image ? clampPointToImage(image, imageSize) : null,
        );
        return;
      }
      if (
        mode === "calibrate" &&
        !viewport.isPanning &&
        draftCalibration?.startX !== undefined &&
        draftCalibration.startY !== undefined
      ) {
        const image = toImage(event.clientX, event.clientY);
        if (image) {
          // Hover coordinates are canvas-local preview state, not a committed
          // second endpoint. Publishing them to the shared store would make
          // the controls mistake ordinary pointer movement for the second click.
          setRulerPointer(image);
        }
        return;
      }
      if (mode === "measure" && measurement && !measurement.end) {
        const image = toImage(event.clientX, event.clientY);
        setMeasurementPointer(
          image ? clampPointToImage(image, imageSize) : null,
        );
        return;
      }
      updateHover(event);
      viewport.handlers.onPointerMove(event);
      return;
    }

    if (drag.kind === "region") {
      if (event.pointerId !== drag.pointerId) return;
      const preview = drag.rectangle(event);
      if (preview) setRegionPreview(preview);
      else clearRegionDrag();
      return;
    }
    const image = toImage(event.clientX, event.clientY);
    if (!image) return;

    if (drag.kind === "ruler" && displayedCalibration) {
      const point = clampPointToImage(image, imageSize);
      dispatch({
        type: "SET_CALIBRATION",
        calibration:
          drag.end === "start"
            ? { ...displayedCalibration, startX: point.x, startY: point.y }
            : { ...displayedCalibration, endX: point.x, endY: point.y },
      });
      return;
    }

    if (drag.kind === "perspective") {
      const points = [...manualPerspectivePoints];
      points[drag.index] = clampPointToImage(image, imageSize);
      dispatch({ type: "SET_PERSPECTIVE_POINTS", points });
      return;
    }

    if (drag.kind === "vertex") {
      // Stationary pointer events and click jitter only focus the handle.
      if (!drag.moved && Math.hypot(event.clientX - drag.origin.x, event.clientY - drag.origin.y) <= CLICK_SLOP_PX) return;
      drag.moved = true;
      const ring = getRing(drag.source.outline, drag.ref);
      if (!ring) return;
      const next = [...ring];
      next[drag.index] = image;
      desktopPoint.move(image);
      // Preview only. Pointer-up commits the final outline once, preserving
      // the pre-drag snapshot as the state Undo must restore.
      dispatch({
        type: "OUTLINE_DRAGGING",
        outline: setRing(drag.source.outline, drag.ref, next), gesture: drag.source,
      });
    }
  };

  const endDrag = (event: ReactPointerEvent<SVGSVGElement>) => {
    cancelHold();
    const regionDrag = dragRef.current;
    if (regionDrag?.kind === "region") {
      if (event.pointerId !== regionDrag.pointerId) return;
      const next = event.type === "pointerup" ? regionDrag.rectangle(event) : null;
      clearRegionDrag();
      if (next && next.width > 5 && next.height > 5) {
        if (history.stack[history.index]?.hasManualEdits) setPendingRegion(next);
        else commitRegion(next);
      }
      return;
    }
    const hint = correctionStroke.current;
    if (correctionMode && hint) {
      if (event.pointerId !== correctionPointer.current) return;
      correctionStroke.current = null; correctionPointer.current = null; setStrokePreview(null);
      if (event.currentTarget.hasPointerCapture?.(event.pointerId)) event.currentTarget.releasePointerCapture(event.pointerId);
      if (event.pointerType === "touch") viewport.handlers.onPointerUp(event);
      if (event.type === "pointerup") onCorrection?.([...store.detectionHints, hint]);
      return;
    }
    if (correctionMode) { viewport.handlers.onPointerUp(event); return; }
    if (erasing) { eraser.end(event); return; }
    if (pointSelection.end(event)) return;
    if (curveEditor.end(event)) return;
    if (directEditor.end(event)) return;
    desktopPoint.finish();
    const drag = dragRef.current;
    dragRef.current = null;

    const click = clickRef.current;
    clickRef.current = null;

    if (event.currentTarget.hasPointerCapture?.(event.pointerId)) {
      event.currentTarget.releasePointerCapture(event.pointerId);
    }

    if (!drag) {
      // A click that survived without becoming a pan selects or deselects.
      if (click && mode === "pan" && event.pointerId === click.pointerId && event.type === "pointerup" &&
          event.button === 0 && Math.hypot(event.clientX - click.clientX, event.clientY - click.clientY) <= CLICK_SLOP_PX) {
        const image = toImage(event.clientX, event.clientY);
        const radius = event.pointerType === "touch" ? 22 / viewport.transform.scale : pickRadius;
        if (image) dispatch({ type: "SELECT_RING", selection: nearestEdge(outline, image, radius)?.ref ?? null });
      }
      viewport.handlers.onPointerUp(event);
      return;
    }

    if (drag.kind === "vertex" && event.type === "pointercancel") {
      dispatch({ type: "OUTLINE_DRAGGING", outline: drag.source.outline, gesture: drag.source });
      desktopPoint.clear();
      return;
    }

    // The drag is finished, so its result becomes one undo entry.
    if (drag.kind === "vertex" && drag.moved) {
      dispatch({
        type: "OUTLINE_COMMITTED",
        outline,
        label: "Move contour node", gesture: drag.source,
      });
    }
  };

  const handleContextMenu = (event: React.MouseEvent<SVGSVGElement>) => {
    if (detectedReview.showing || correctionMode || erasing || selecting) { event.preventDefault(); return; }
    if (usesNativeEditingMenu(event.target)) return;
    // Touch uses our hold timer. Some browsers also emit a native context
    // menu for that same press, which could otherwise delete a second point.
    if (editing && outlineTool === "edit" && !advancedEditing && touchInput.current) { event.preventDefault(); return; }
    if (mode !== "pan" && mode !== "navigate" && mode !== "edit" && mode !== "remove") return;
    if (mode === "edit" || mode === "remove") {
      event.preventDefault();
      if (processing) return;
      removePointAt(event.clientX, event.clientY, event.target);
      return;
    }
    const image = toImage(event.clientX, event.clientY);
    if (!image) return;
    const contained = [...iterateRings(outline)].reverse().find(({ ring }) => pointInRing(ring, image));
    const edge = nearestEdge(outline, image, pickRadius);
    const ref = contained?.ref ?? edge?.ref;
    if (ref && openContourMenu?.(ref, contextMenuPoint(event))) event.preventDefault();
  };

  useCanvasShortcuts({
    fit: fitVisiblePhoto,
    resetZoom: viewport.resetZoom,
    zoomIn: () => viewport.zoomBy(1.2),
    zoomOut: () => viewport.zoomBy(1 / 1.2),
    undo,
    redo,
    escape: () => {
      if (dragRef.current?.kind === "region") { clearRegionDrag(); return; }
      eraser.cancel();
      cancelHold();
      directEditor.cancel();
      const drag = dragRef.current;
      if (drag?.kind === "vertex") {
        dragRef.current = null;
        dispatch({ type: "OUTLINE_DRAGGING", outline: drag.source.outline, gesture: drag.source });
      }
      if (replacingRuler) dispatch({ type: "CANCEL_MANUAL_CALIBRATION" });
      desktopPoint.clear();
      dispatch({ type: "SELECT_RING", selection: null });
    },
  });

  const cursor = useMemo(() => {
    if (viewport.isPanning) return "grabbing";
    if (correctionMode) return correctionMode === "pan" || viewport.isSpaceHeld || shiftHeld ? "grab" : processing ? "wait" : "crosshair";
    // Shift selects nodes during editing; Space and the hand tool still pan.
    if (viewport.isSpaceHeld || mode === "navigate" || shiftHeld && mode !== "edit" && mode !== "remove") return "grab";
    // Promise the grab before the drag, too.
    if (mode === "remove" || selecting) return "crosshair";
    if (hoveredVertexIndex !== null) return "move";
    if (
      mode === "region" ||
      mode === "calibrate" ||
      mode === "measure" ||
      mode === "perspective"
    ) {
      return "crosshair";
    }
    return "default";
  }, [mode, selecting, correctionMode, processing, viewport.isPanning, viewport.isSpaceHeld, shiftHeld, hoveredVertexIndex]);

  // No wrapper element of its own: CanvasViewport already provides the
  // positioned, clipped, full-size box these children lay out against.
  return (
    <>
      <AlertDialog open={pendingRegion !== null} onOpenChange={open => { if (!open) setPendingRegion(null); }}>
        <AlertDialogContent>
          <AlertDialogHeader><AlertDialogTitle>Re-detect in a new region?</AlertDialogTitle>
            <AlertDialogDescription>This replaces your manual contour edits with a fresh detection. Keep your edits to leave the current region unchanged.</AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Keep my edits</AlertDialogCancel>
            <AlertDialogAction onClick={() => { if (pendingRegion) commitRegion(pendingRegion); }}>Replace manual edits</AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
      {imageUrl && imageSize.width > 0 ? (
        <TraceScene
          svgRef={svgRef}
          sceneRef={sceneRef}
          sceneId={sceneId}
          imageUrl={imageUrl}
          imageSize={imageSize}
          imageRotation={imageRotation}
          imageAlignment={store.imageAlignment}
          imageCrop={imageCrop}
          transform={viewport.transform}
          outline={cleanup.open || detectedPreview ? [] : eraser.preview ?? outline}
          estimatedEdgeRegions={store.estimatedEdgeRegions}
          selection={detectedReview.showing || correctionMode ? null : selection}
          region={regionPreview ?? region}
          regionActive={mode === "region"}
          cropEdges={regionPreview ? [] : cropEdges}
          calibration={
            mode === "perspective" || mode === "measure"
              ? null
              : mode === "calibrate" && draftCalibration?.startX !== undefined
              ? null
              : displayedCalibration
          }
          draftCalibration={
            mode === "measure"
              ? null
              : mode === "calibrate" &&
                  draftCalibration?.startX !== undefined &&
                  draftCalibration.startY !== undefined &&
                  rulerPointer
                ? {
                    ...draftCalibration,
                    endX: rulerPointer.x,
                    endY: rulerPointer.y,
                  }
                : draftCalibration
          }
          rulerLengthMm={rulerLengthMm}
          rulerEditable={rulerEditable}
          onRulerLengthCommit={handleRulerLengthCommit}
          measurement={mode === "measure" ? measurement : null}
          measurementPreview={
            mode === "measure" ? measurementPointer : null
          }
          measurementMmPerPx={measurementMmPerPx}
          perspectivePoints={perspectiveOverlayPoints}
          perspectiveEditable={manualPerspectivePoints.length > 0}
          perspectivePreview={perspectivePointer}
          busy={processing}
          cursor={cursor}
          hoveredVertexIndex={hoveredVertexIndex}
          selectedVertexIndex={focusedPoint && sameRingRef(focusedPoint.ref, selection) ? focusedPoint.index : null}
          compactHandles={isMobile}
          touchTargets={isMobile || hasTouchInput}
          showVertices={!curveEditor.active && mode === "edit"}
          contourOverlay={<>{detectedPreview && <g data-testid="detected-outline-preview" pointerEvents="none">
              <path d={outlineToPathData(detectedPreview)} fill="none" stroke="white" strokeWidth={5} vectorEffect="non-scaling-stroke" />
              <path d={outlineToPathData(detectedPreview)} fill="none" stroke="#10b981" strokeWidth={2.5} vectorEffect="non-scaling-stroke" />
            </g>}{eraser.overlay}{curveEditor.overlay}{pointSelection.overlay}{cleanup.overlay}
            {correctionMode && [...store.detectionHints, ...(strokePreview ? [strokePreview] : [])].map((h, i) => <polyline key={`hint-${i}`} data-testid="detection-hint"
              points={h.points.concat(h.points.length === 1 ? h.points : []).map(p => `${p.x},${p.y}`).join(" ")}
              fill="none" stroke={h.kind === "tool" ? "#16a34a" : "#dc2626"} strokeWidth={h.radius*2} strokeLinecap="round" strokeLinejoin="round" opacity={.7} pointerEvents="none" />)}
            {correctionMode && correctionMode !== "pan" && brushPoint && !atMarkLimit && !processing && !viewport.isPanning && !viewport.isSpaceHeld && !shiftHeld &&
              <circle data-testid="correction-brush" cx={brushPoint.x} cy={brushPoint.y} r={brushRadius}
                fill={correctionMode === "tool" ? "#16a34a33" : "#dc262633"} stroke={correctionMode === "tool" ? "#16a34a" : "#dc2626"}
                strokeWidth={1.5} vectorEffect="non-scaling-stroke" pointerEvents="none" />}
          </>}
          onPointerDown={handlePointerDown}
          onPointerMove={handlePointerMove}
          onPointerUp={endDrag}
          onPointerCancel={endDrag}
          onLostPointerCapture={event => {
            const drag = dragRef.current;
            if (drag?.kind === "region" && drag.pointerId === event.pointerId) clearRegionDrag();
            if (clickRef.current?.pointerId === event.pointerId) clickRef.current = null;
            eraser.lostCapture(event.pointerId);
            if (event.pointerId === correctionPointer.current) cancelStroke();
            if (hold.current?.id === event.pointerId) cancelHold();
            pointSelection.lostCapture(event);
            curveEditor.lostCapture(event);
            directEditor.lostCapture(event);
          }}
          onPointerLeave={() => {
            eraser.leave();
            setBrushPoint(null);
            setHoveredVertexIndex(null);
            setMeasurementPointer(null);
            setPerspectivePointer(null);
          }}
          onContextMenu={handleContextMenu}
        />
      ) : (
        <div className="flex h-full w-full touch-pan-y overflow-y-auto p-4 md:p-8">
          <div className="m-auto h-full w-full max-w-5xl">{emptyState}</div>
        </div>
      )}

      {imageUrl && (
        <>
          <CanvasToolbar position="top-left" className="trace-mode-tools pointer-events-none max-md:flex-nowrap [&_button]:pointer-events-auto">
            {correctionMode ? <CorrectionTools tool={correctionMode} busy={processing} atLimit={atMarkLimit} hasMarks={store.detectionHints.length > 0}
              onTool={tool => { cancelStroke(); setSelectedBrush(tool); }} onClear={() => onCorrection?.([])}
              onDone={finishCorrection} /> : isMobile ? <>
              <ModeButton mode="pan" icon={MousePointer2} label="Select" />
              <ModeButton mode="navigate" icon={Hand} label="Pan photo" />
              {mode === "measure" ? <ModeButton mode="measure" icon={Ruler} label="Measure distance" />
                : !calibration || mode === "calibrate" || mode === "perspective" ? <ModeButton mode="calibrate" icon={Scaling} label="Set scale" />
                : mode === "region" || outline.length === 0 ? <ModeButton mode="region" icon={Crop} label="Region" disabled={!canSelectRegion} />
                : <ModeButton mode="edit" icon={Spline} label="Edit outline" onSelect={focusContour} />}
              <DropdownMenu>
                <DropdownMenuTrigger asChild><Button variant="ghost" size="icon" className="h-11 w-11" aria-label="More trace tools"><Ellipsis className="h-4 w-4" /></Button></DropdownMenuTrigger>
                <DropdownMenuContent align="start">
                  {([
                    { mode: "pan", label: "Select", icon: MousePointer2, disabled: false },
                    { mode: "region", label: "Region", icon: Crop, disabled: !canSelectRegion },
                    { mode: "edit", label: "Edit outline", icon: Spline, disabled: outline.length === 0 },
                    { mode: "calibrate", label: "Set scale", icon: Scaling, disabled: false },
                    { mode: "measure", label: "Measure distance", icon: Ruler, disabled: measurementMmPerPx === null },
                  ] as const).map(tool => <DropdownMenuItem key={tool.mode} className="min-h-11" disabled={tool.disabled}
                    onSelect={() => {
                      if (hasPendingManualCalibration(store) && tool.mode !== "calibrate") dispatch({ type: "CANCEL_MANUAL_CALIBRATION" });
                      dispatch({ type: "SET_MODE", mode: tool.mode });
                      if (tool.mode === "edit") focusContour();
                    }}><tool.icon className="mr-2 h-4 w-4" />{tool.label}</DropdownMenuItem>)}
                </DropdownMenuContent>
              </DropdownMenu>
            </> : <>
              <ModeButton mode="pan" icon={MousePointer2} label="Select" />
              <ModeButton mode="navigate" icon={Hand} label="Pan photo" />
              <ModeButton mode="region" icon={Crop} label="Region" disabled={!canSelectRegion} />
              <ModeButton mode="edit" icon={Spline} label="Edit outline" disabled={outline.length === 0} />
              <ModeButton mode="calibrate" icon={Scaling} label="Set scale" />
              <ModeButton mode="measure" icon={Ruler} label="Measure distance" disabled={measurementMmPerPx === null} />
            </>}
          </CanvasToolbar>

          <ContourMagnifier sceneId={sceneId} canvasWidth={containerSize.width} canvasHeight={containerSize.height} compact={isMobile}
            point={magnifiedPoint ? {
              x: viewport.transform.translateX + magnifiedPoint.x * viewport.transform.scale,
              y: viewport.transform.translateY + magnifiedPoint.y * viewport.transform.scale,
            } : null} />

          <CanvasToolbar position="top-right" className="trace-history-tools max-md:bottom-2 max-md:left-2 max-md:right-auto max-md:top-auto">
            {/* Always present: outline edits can happen in any pointing mode,
                and a hidden undo reads as "there is no undo". */}
            <IconButton
              icon={Undo2}
              label={
                canUndo
                  ? `Undo ${history.stack[history.index].label} (Ctrl+Z)`
                  : "Undo (Ctrl+Z)"
              }
              disabled={!canUndo}
              onClick={undo}
            />
            <EditHistoryMenu
              entries={history.stack}
              index={history.index}
              onJump={(index) => dispatch({ type: "JUMP_TO_HISTORY", index })}
              align="start"
              testId="button-trace-history"
            />
            <IconButton
              icon={Redo2}
              label={
                canRedo
                  ? `Redo ${history.stack[history.index + 1].label} (Ctrl+Shift+Z)`
                  : "Redo (Ctrl+Shift+Z)"
              }
              disabled={!canRedo}
              onClick={redo}
            />
          </CanvasToolbar>

          {editing && <div className="trace-outline-tools pointer-events-none absolute z-30 flex flex-col gap-1 [&>*]:pointer-events-auto">
            <div className="trace-outline-options flex flex-wrap items-center gap-1.5 rounded-lg border bg-background p-2 shadow-md" role="group" aria-label="Outline editing controls">
              {erasing ? <>
                <span className="text-xs">Hold and brush over points on one contour. Release to apply.</span>
                {eraser.error && <span role="alert" className="text-xs text-destructive">{eraser.error}</span>}
              </> : selecting && !curveEditor.previewOpen ? <>
                <span className="text-xs">Tap points or drag a box to select. Drag the selection to move it.</span>
                {curveEditor.active ? curveEditor.selectionControls : pointSelection.controls}
                {curveEditor.error && <span role="alert" className="text-xs text-destructive">{curveEditor.error}</span>}
              </> : !advancedEditing ? <>
                <span className="text-xs">{isMobile
                  ? "Tap an edge to add a point. Drag to move. Touch and hold a point to remove it."
                  : "Click an edge to add a point. Drag to move. Right-click a point to remove it."}{curveEditor.active && " Select a point to drag its curve handles."}
                  {store.editableCurves && !curveEditor.active && (store.margin ?? 0) !== 0 && " Set trace margin to zero to use curve handles."}</span>
                {curveEditor.error && <span role="alert" className="text-xs text-destructive">{curveEditor.error}</span>}
              </> : curveEditor.active ? curveEditor.controls : <>
                {curveEditor.startButton}
                <span className="text-xs">{isMobile ? "Tap an edge to add a point. Drag a point to move it." : "Click an edge to add a point. Drag to move. Right-click to remove."}</span>
                <HelpHint label="point editing">Click an edge to add a point. Drag a point to move it, or right-click to delete it. Shift-click points or drag a selection box for a group. Drag the group to move it, or choose Delete selected points. Space-drag pans. Done leaves editing.</HelpHint>
                {selection && !isMobile && <span className="text-xs font-medium">Contour {selection.shapeIndex + 1}{selection.ringIndex >= 0 && ` · Hole ${selection.ringIndex + 1}`}</span>}
                {!isMobile && desktopPoint.selectedPoint && <Button size="sm" variant="outline" disabled={!desktopPoint.canDelete} onClick={deleteFocusedPoint}>Delete point</Button>}
                {isMobile && directEditor.selectedPoint && <Button size="sm" variant="outline" disabled={!directEditor.canRemove} onClick={directEditor.removeSelected}>Delete point</Button>}
                {pointSelection.controls}
                {(store.margin ?? 0) !== 0 && <span className="w-full text-xs">Set trace margin to zero to bend edges. Use Bin clearance to adjust fit.</span>}
              </>}
            </div>
            <OutlineToolbar active={outlineTool} processing={processing}
              onSelect={changeOutlineTool} onDone={() => changeOutlineTool("done")} />
          </div>}
          {cleanup.open && <div className="absolute bottom-16 left-2 right-2 z-30 md:right-auto" data-testid="outline-cleanup-panel">
            <div className="max-h-[60vh] w-full overflow-y-auto rounded-xl border bg-background p-4 shadow-lg md:w-[23rem]" role="region" aria-label="Smooth outline preview">{cleanup.controls}</div>
          </div>}

          <CanvasToolbar position="bottom-right" className="trace-zoom-tools">
            <IconButton
              icon={ZoomOut}
              label="Zoom out (-)"
              onClick={() => viewport.zoomBy(1 / 1.2)}
            />
            <button
              type="button"
              onClick={viewport.resetZoom}
              className="hidden min-h-11 min-w-14 rounded px-2 py-1 text-xs md:block md:min-h-0 [@media(pointer:coarse)]:min-h-11 tabular-nums hover:bg-accent"
              title="Reset to 100% (1)"
            >
              {Math.round(viewport.transform.scale * 100)}%
            </button>
            <IconButton
              icon={ZoomIn}
              label="Zoom in (+)"
              onClick={() => viewport.zoomBy(1.2)}
            />
            <IconButton icon={Maximize2} label="Fit to screen (0)" onClick={fitVisiblePhoto} />
          </CanvasToolbar>

          <CanvasToolbar position="bottom-left" className="max-w-[calc(100%-13rem)] max-md:hidden">
            <span className="px-1.5 text-[11px] tabular-nums text-muted-foreground">
              {imageSize.width} × {imageSize.height} px
              {outline.length > 0 && (
                <>
                  {" · "}
                  {outline.length} shape{outline.length === 1 ? "" : "s"}
                </>
              )}
            </span>
            <span className={cn("hidden border-l pl-2 pr-1.5 text-[11px] text-muted-foreground", !correctionMode && "md:inline")}>
              {mode === "measure"
                ? !measurement
                  ? "Click the first measurement point"
                  : measurement.end
                    ? "Click to start a new measurement"
                    : "Click the second measurement point"
                : editing && (!advancedEditing || erasing || selecting) ? null
                : curveEditor.active ? "Click edge to add · Right-click point to delete · Drag edge to bend · Space pans"
                : selection && (mode === "edit" || mode === "remove")
                  ? "Click edge to add · Right-click point to delete · Shift-click or box-select points · Space pans"
                  : mode === "pan"
                    ? "Click a contour to select · Empty space clears selection · Shift-drag pans"
                    : "Shift-drag pans · Ctrl-scroll zooms"}
            </span>
          </CanvasToolbar>

          {/* Keep the scene mounted. The status bar announces progress and owns Cancel. */}
          {processing && (
            <div aria-hidden="true" data-testid="trace-progress-badge"
              className="pointer-events-none absolute left-1/2 top-1/2 z-30 flex w-max max-w-[calc(100%-1rem)] -translate-x-1/2 -translate-y-1/2 items-center gap-2.5 rounded-full border border-primary-foreground/80 bg-primary px-5 py-3 text-base font-semibold text-primary-foreground shadow-lg">
              <Loader2 className="h-5 w-5 shrink-0 motion-safe:animate-spin" />
              {store.processingTask === "detecting-outline" ? "Tracing…" : processingTaskLabel(store.processingTask)}
            </div>
          )}
        </>
      )}
    </>
  );
}

function ModeButton({
  mode,
  icon: Icon,
  label,
  disabled = false,
  onSelect,
}: {
  mode: TraceMode;
  icon: React.ComponentType<{ className?: string }>;
  label: string;
  disabled?: boolean;
  onSelect?: () => void;
}): JSX.Element {
  const trace = useTrace();
  const { mode: current, dispatch } = trace;
  const active = current === mode || (mode === "edit" && current === "remove");

  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <Button
          variant={active ? "secondary" : "ghost"}
          size="icon"
          className={cn("h-11 w-11 md:h-9 md:w-9 [@media(pointer:coarse)]:min-h-11 [@media(pointer:coarse)]:min-w-11", active && "ring-1 ring-primary/40")}
          aria-pressed={active}
          aria-label={label}
          disabled={disabled}
          onClick={(event) => {
            // A pointer-selected tool should leave Space available for panning;
            // keyboard activation keeps focus for normal button access.
            if (event.detail > 0) event.currentTarget.blur();
            if (hasPendingManualCalibration(trace) && mode !== "calibrate") dispatch({ type: "CANCEL_MANUAL_CALIBRATION" });
            dispatch({ type: "SET_MODE", mode }); onSelect?.();
          }}
        >
          <Icon className="h-4 w-4" />
        </Button>
      </TooltipTrigger>
      <TooltipContent side="bottom">{label}</TooltipContent>
    </Tooltip>
  );
}

function IconButton({
  icon: Icon,
  label,
  onClick,
  disabled,
}: {
  icon: React.ComponentType<{ className?: string }>;
  label: string;
  onClick: () => void;
  disabled?: boolean;
}): JSX.Element {
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <Button
          variant="ghost"
          size="icon"
          className="h-11 w-11 md:h-9 md:w-9 [@media(pointer:coarse)]:min-h-11 [@media(pointer:coarse)]:min-w-11"
          aria-label={label}
          disabled={disabled}
          onClick={onClick}
        >
          <Icon className="h-4 w-4" />
        </Button>
      </TooltipTrigger>
      <TooltipContent side="bottom">{label}</TooltipContent>
    </Tooltip>
  );
}

/** Rectangle from two corners, clamped to the image. */
function rectFromPoints(
  a: Point,
  b: Point,
  bounds: { x?: number; y?: number; width: number; height: number },
): Rect {
  const left = bounds.x ?? 0;
  const top = bounds.y ?? 0;
  const x = Math.max(left, Math.min(a.x, b.x));
  const y = Math.max(top, Math.min(a.y, b.y));
  const right = Math.min(left + bounds.width, Math.max(a.x, b.x));
  const bottom = Math.min(top + bounds.height, Math.max(a.y, b.y));
  return { x, y, width: Math.max(0, right - x), height: Math.max(0, bottom - y) };
}

function clampPointToImage(
  point: Point,
  bounds: { width: number; height: number },
): Point {
  return {
    x: Math.max(0, Math.min(Math.max(0, bounds.width - 1), point.x)),
    y: Math.max(0, Math.min(Math.max(0, bounds.height - 1), point.y)),
  };
}

interface ShortcutHandlers {
  fit: () => void;
  resetZoom: () => void;
  zoomIn: () => void;
  zoomOut: () => void;
  undo: () => void;
  redo: () => void;
  escape: () => void;
}

/**
 * Canvas keyboard shortcuts.
 *
 * Active only while the canvas owns keyboard input. Dialogs and controls keep
 * their own text editing, navigation, and activation commands.
 */
function useCanvasShortcuts(handlers: ShortcutHandlers): void {
  const [state] = useState(() => ({ handlers }));
  state.handlers = handlers;

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (!canHandleCanvasShortcut(event) || event.altKey) return;

      const meta = event.ctrlKey || event.metaKey;
      if (meta && event.key.toLowerCase() === "z") {
        event.preventDefault();
        if (event.shiftKey) state.handlers.redo();
        else state.handlers.undo();
        return;
      }
      if (meta && event.key.toLowerCase() === "y") {
        event.preventDefault();
        state.handlers.redo();
        return;
      }
      if (meta) return;

      switch (event.key) {
        case "Escape":
          event.preventDefault();
          state.handlers.escape();
          break;
        case "0":
          event.preventDefault();
          state.handlers.fit();
          break;
        case "1":
          event.preventDefault();
          state.handlers.resetZoom();
          break;
        case "+":
        case "=":
          event.preventDefault();
          state.handlers.zoomIn();
          break;
        case "-":
          event.preventDefault();
          state.handlers.zoomOut();
          break;
      }
    };

    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [state]);
}
