import { useExperimentalFeatures } from "@/state/experimental-features";
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import {
  CheckCircle2,
  Crop,
  Download,
  FolderDown,
  Image as ImageIcon,
  Scaling,
  RotateCcw,
  RotateCw,
  ScanLine,
  Settings2,
  Spline,
  SquarePlus,
  Expand,
} from "lucide-react";
import { useLocation } from "wouter";

import {
  hasCalibrationEndpoints,
  type Calibration,
} from "@shared/geometry/scale";

import {
  revealPanelSection,
  PanelSection,
  PanelSettingsIndex,
} from "@/components/layout/panel-section";
import { Button } from "@/components/ui/button";
import { DisclosureSummary } from "@/components/ui/disclosure-summary";
import { AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle } from "@/components/ui/alert-dialog";
import { RulerLengthInput } from "./ruler-length-input";
import { Label } from "@/components/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { TraceCurveSettings, TraceDetectionControls, type DetectionSettings } from "./trace-detection-controls";
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "@/components/ui/tooltip";
import type { PerspectiveProposal } from "@/lib/calibrate/perspective";
import {
  templateDisplayName,
  type TemplatePaper,
  type TemplateVariant,
} from "@/lib/calibrate/template";
import { describeScale, exportScale } from "@/lib/export/scale";
import { TraceHandoffOptions, type TraceHandoff } from "./trace-handoff";
import type { ImageRotationDirection } from "@/lib/geometry/image-rotation";
import {
  adjustOutlineMargin,
  MARGIN_MM_OPTIONS,
} from "@/lib/image-processor";
import { cn } from "@/lib/utils";
import { HelpHint } from "@/components/ui/help-hint";
import { useToast } from "@/hooks/use-toast";
import { useShapeLibrary } from "@/state/shape-library";
import { hasPendingManualCalibration, useTrace, type TraceState } from "@/state/trace-store";

import { CalibrationDownloads } from "./calibration-downloads";
import { AutoCalibrationOptions } from "./auto-calibration-options";
import { RingList } from "./ring-list";
import { revealTraceStep } from "./reveal-trace-step";
import { TracePanelSections } from "./trace-panel-sections";
import { outlineCleanupUnavailable } from "./outline-cleanup";
import { TraceSymmetryTool } from "./trace-symmetry-tool";
import { useTraceInspector } from "./trace-inspector-context";
import { TRACE_WORKFLOW_SECTIONS } from "./trace-workflow";
import { TraceRestartDialog } from "./trace-restart-dialog";
import { TraceOutlineImport } from "./trace-outline-import";
import { TraceContourPositionTool } from "./trace-contour-position-tool";
import { PaperCornerReview, PaperSizePicker } from "./paper-corner-review";

const RESPONSIVE_PANEL_ACTION =
  "h-auto min-h-9 w-full whitespace-normal break-words px-2 py-2 text-sm leading-tight";

export interface TraceControlsPanelProps {
  /** One choice shared with the mobile action bar and across layout changes. */
  handoff: TraceHandoff;
  /** Defer guided focus while the desktop controls are collapsed. */
  active?: boolean;
  settingsSectionRequest?: { id: string };
  onCanvasInteraction?: () => void;
  onCorrectOutline?: () => void;
  onSmoothOutline?: () => void;
  onReplaceImage: () => void;
  onStartOver: () => void;
  onRotateImage: (direction: ImageRotationDirection) => void;
  onExport: () => void;
  /** Optional connected-folder handoff: save calibrated SVG directly into `<pocketry-library>/`. */
  onSaveSvgToFolder?: () => void;
  saveSvgToFolderBusy?: boolean;
  connectedFolderName?: string;
  onReprocess: (settings?: DetectionSettings) => void;
  /** Re-run ArUco marker detection on the full frame, with feedback. */
  onDetectMarkers: () => void;
  onDetectPaperCorners: () => void;
  /** Paper scale by default; false for manual scale, or an aid ruler to transform. */
  onApplyPerspective: (
    proposal: PerspectiveProposal,
    template: TemplateVariant,
    usePaperScale?: boolean | Calibration,
  ) => void;
}

/** The result follows the current history entry through Undo and Redo.
 * Older recovery drafts can have an outline without detection provenance. */
export function outlineSummary(store: TraceState, calibrated: boolean, hasRegion: boolean): string {
  if (!calibrated) return "Set scale";
  if (store.processingTask === "detecting-outline") return "Detecting…";
  if (!store.outline.length) return hasRegion ? "No outline" : "Select region";
  const entry = store.history.stack[store.history.index];
  if (entry?.label === "Import outline" || entry?.label === "Replace outline with import") return "Imported";
  if (entry?.hasManualEdits) return "Edited";
  if (entry?.hasManualEdits === false && store.rawOutline.length && store.detectedImageUrl === store.imageUrl && store.imageUrl) return "Detected";
  return "Outline ready";
}

const TRACE_SETTINGS_SECTION_DETAILS = TRACE_WORKFLOW_SECTIONS;

/**
 * Everything that used to sit above or below the canvas, moved into the side
 * panel so the canvas gets the whole working area.
 *
 * Sections are plain collapsibles rather than cards: in a ~300px panel, nested
 * card padding and borders waste roughly a tenth of the usable width.
 */
export function TraceControlsPanel({
  handoff,
  active = true,
  onReplaceImage,
  onStartOver,
  onRotateImage,
  onExport,
  onSaveSvgToFolder,
  saveSvgToFolderBusy = false,
  connectedFolderName,
  onReprocess,
  onSmoothOutline,
  onCorrectOutline,
  onDetectMarkers,
  onDetectPaperCorners,
  onApplyPerspective,
  settingsSectionRequest,
  onCanvasInteraction: onCanvasInteractionProp,
}: TraceControlsPanelProps): JSX.Element {
  const store = useTrace();
  const [restartRevision, setRestartRevision] = useState<number | null>(null);
  const { enabled: advancedEditing } = useExperimentalFeatures();
  const inspector = useTraceInspector();
  const showSection = inspector?.showSection;
  const onCanvasInteraction = () => { inspector?.showCanvas(); onCanvasInteractionProp?.(); };
  const {
    dispatch,
    imageUrl,
    sourceRevision,
    imageSize,
    fileName,
    outline,
    calibration,
    pendingAutoCalibration,
    pendingCalibrationSource,
    calibrationSource,
    draftCalibration,
    manualPerspectivePoints,
    perspectiveCorrection,
    perspectiveOriginalImageUrl,
    region,
    margin,
    processing,
  } = store;
  const { toast } = useToast();
  useEffect(() => {
    if (!active || !settingsSectionRequest) return;
    // Output actions live directly in the workflow list. Leave the current
    // properties in place when search focuses that group.
    if (showSection && settingsSectionRequest.id === "trace-settings-output") return;
    if (showSection) showSection(settingsSectionRequest.id);
    else revealPanelSection(settingsSectionRequest.id, TRACE_SETTINGS_SECTION_DETAILS);
  }, [active, settingsSectionRequest, showSection]);

  const scale = exportScale(calibration, imageSize.height);
  const displayedScale = exportScale(
    pendingAutoCalibration ?? calibration,
    imageSize.height,
  );
  const hasImage = imageSize.width > 0;
  const hasOutline = outline.length > 0;
  const hasPageCorners = manualPerspectivePoints.length === 4;
  const replacingRuler = hasPendingManualCalibration(store);
  const reviewingScale = pendingAutoCalibration !== null || replacingRuler;
  const usingReferenceStrip =
    pendingCalibrationSource === "strip" || calibrationSource === "strip";
  const hasDetectionRegion = Boolean(
    region && region.width > 5 && region.height > 5,
  );
  const manualRulerPending = hasCalibrationEndpoints(draftCalibration);
  const traceSettingsSections = TRACE_SETTINGS_SECTION_DETAILS.map((item) => {
    if (item.id === "trace-settings-source") return item;
    if (item.id === "trace-settings-scale") {
      return {
        ...item,
        disabled: !hasImage,
        disabledReason: "Choose a source image first",
      };
    }
    if (item.id === "trace-settings-crop") {
      return {
        ...item,
        disabled: !scale.mmPerPx || reviewingScale,
        disabledReason: hasImage
          ? "Set the scale first"
          : "Choose a source image first",
      };
    }
    if (item.id === "trace-settings-detect") {
      return {
        ...item,
        disabled: !scale.mmPerPx || !hasDetectionRegion || reviewingScale,
        disabledReason: !hasImage
          ? "Choose a source image first"
          : !scale.mmPerPx
            ? "Set the scale first"
            : "Set a detection region first",
      };
    }
    return {
      ...item,
      disabled: !hasOutline || reviewingScale || (item.id === "trace-settings-margin" && !scale.mmPerPx),
      disabledReason: !hasImage
        ? "Choose a source image first"
        : "Detect a tool first",
    };
  });
  const [sectionEpoch, setSectionEpoch] = useState(0);
  const [restoreSourceRevision, setRestoreSourceRevision] = useState<number | null>(null);
  const requestRestoreSource = () => {
    if (outline.length || region || calibration || draftCalibration || store.history.stack.length > 1) {
      setRestoreSourceRevision(sourceRevision);
    } else {
      dispatch({ type: "RESTORE_PERSPECTIVE_SOURCE" });
    }
  };
  const [guidedSection, setGuidedSection] = useState<
    "scale" | "region" | "detection" | null
  >(null);
  const guideTo = (section: "scale" | "region" | "detection" | null, reveal = true) => {
    setGuidedSection(section);
    showSection?.(section === "scale" ? "trace-settings-scale" : section === "region" ? "trace-settings-crop"
      : section === "detection" ? "trace-settings-detect" : "trace-settings-source", reveal);
  };
  // The template marker family identifies paper automatically. A markerless
  // four-corner fallback still needs the printed paper's dimensions.
  const setPerspectivePaper = (paper: TemplatePaper) => dispatch({ type: "SET_PERSPECTIVE_PAPER", paper });
  const previousSourceRevision = useRef(sourceRevision);
  const previousScaleComplete = useRef(scale.mmPerPx !== null);
  const previousAutoPending = useRef(pendingAutoCalibration !== null);
  const previousManualRulerPending = useRef(manualRulerPending);
  const previousMode = useRef(store.mode);
  const previousPerspectiveCount = useRef(manualPerspectivePoints.length);
  const focusWhenReady = useRef<
    "scale" | "auto" | "paper" | "ruler" | "length" | "region" | "detection" | null
  >(null);
  const marginRequest = useRef(0);
  const latestMarginGeometry = useRef({ outline, margin, calibration });
  latestMarginGeometry.current = { outline, margin, calibration };

  const handleMarginChange = (nextMargin: number): void => {
    if (store.curves) return;
    const request = ++marginRequest.current;

    void (async () => {
      while (request === marginRequest.current) {
        const current = latestMarginGeometry.current;
        if (current.margin === nextMargin) return;
        if (current.outline.length === 0 || !current.calibration) {
          dispatch({ type: "SET_MARGIN", margin: nextMargin });
          return;
        }

        let adjusted;
        try {
          adjusted = await adjustOutlineMargin(
            current.outline,
            current.margin,
            nextMargin,
            current.calibration,
          );
        } catch (cause) {
          if (request !== marginRequest.current) return;
          toast({
            title: "Could not adjust contour margin",
            description: cause instanceof Error ? cause.message : String(cause),
            variant: "destructive",
          });
          return;
        }

        if (request !== marginRequest.current) return;
        const latest = latestMarginGeometry.current;
        if (
          latest.outline !== current.outline ||
          latest.margin !== current.margin ||
          latest.calibration !== current.calibration
        ) {
          // A vertex edit or scale change landed while the offset was running.
          // Retry against that latest edited contour rather than overwriting it.
          continue;
        }
        dispatch({
          type: "MARGIN_COMMITTED",
          outline: adjusted,
          margin: nextMargin,
        });
        return;
      }
    })();
  };

  // A new source starts a new guided pass through the controls. Remounting the
  // section body resets every uncontrolled collapsible; once decoding finishes,
  // Source closes and Scale opens. Existing Trace state survives route changes
  // because an ordinary remount does not look like a newly selected image.
  useEffect(() => {
    if (sourceRevision === previousSourceRevision.current) return;
    previousSourceRevision.current = sourceRevision;
    const restoredSection = outline.length > 0 || region ? "detection" : "scale";
    guideTo(imageUrl === null ? null : restoredSection);
    focusWhenReady.current = imageUrl === null ? null : restoredSection;
    setSectionEpoch((epoch) => epoch + 1);
  }, [imageUrl, sourceRevision, outline.length, region]);

  // Two placed endpoints are still only a pixel ruler. Keep Scale open and
  // focus the length field so the default preference cannot silently become a
  // physical scale without explicit confirmation.
  useEffect(() => {
    const becamePending =
      !previousManualRulerPending.current && manualRulerPending;
    previousManualRulerPending.current = manualRulerPending;
    if (!becamePending) return;
    guideTo("scale");
    focusWhenReady.current = "length";
    setSectionEpoch((epoch) => epoch + 1);
  }, [manualRulerPending]);

  // The fourth corner ends canvas selection. Bring its review/apply controls
  // back into view, including when a compact inspector was hidden for drawing.
  useEffect(() => {
    const completed = previousPerspectiveCount.current < 4 && manualPerspectivePoints.length === 4;
    previousPerspectiveCount.current = manualPerspectivePoints.length;
    if (!completed) return;
    guideTo("scale");
    focusWhenReady.current = "paper";
    setSectionEpoch(epoch => epoch + 1);
  }, [manualPerspectivePoints.length]);

  // A usable manual scale advances only after reference-length confirmation.
  // An automatically detected scale is likewise incomplete until accepted.
  useEffect(() => {
    const complete = scale.mmPerPx !== null;
    const becameComplete = !previousScaleComplete.current && complete;
    previousScaleComplete.current = complete;
    if (!becameComplete || outline.length > 0 || region) return;
    dispatch({ type: "SET_MODE", mode: "region" });
    guideTo("region");
    focusWhenReady.current = "region";
    setSectionEpoch((epoch) => epoch + 1);
  }, [scale.mmPerPx, outline.length, region, dispatch]);

  // Re-entering ruler placement (including perspective-only correction) must
  // reveal its instructions. A committed region advances to detection without
  // reacting to temporary rectangles emitted during the drag itself.
  useEffect(() => {
    const rulerStarted =
      previousMode.current !== "calibrate" && store.mode === "calibrate";
    const regionCommitted =
      previousMode.current === "region" && store.mode === "pan" && region !== null;
    previousMode.current = store.mode;
    if (rulerStarted) {
      // Keep a compact canvas accessible while placing points; their length
      // confirmation will reveal the inspector when the ruler is complete.
      guideTo("scale", false);
      focusWhenReady.current = "ruler";
      setSectionEpoch((epoch) => epoch + 1);
      return;
    }
    if (!regionCommitted) return;
    guideTo("detection");
    focusWhenReady.current = "detection";
    setSectionEpoch((epoch) => epoch + 1);
  }, [region, store.mode]);

  // Sheet detection is a review step: reopen Scale and focus the explicit
  // acceptance action instead of silently advancing the workflow.
  useEffect(() => {
    const pending = pendingAutoCalibration !== null;
    const becamePending = !previousAutoPending.current && pending;
    previousAutoPending.current = pending;
    if (!becamePending || hasPageCorners) return;
    guideTo("scale");
    focusWhenReady.current = "auto";
    setSectionEpoch((epoch) => epoch + 1);
  }, [pendingAutoCalibration, hasPageCorners]);

  useLayoutEffect(() => {
    const requested = focusWhenReady.current;
    if (!active || !requested || imageSize.width === 0) return;
    const sectionId =
      requested === "detection"
        ? "trace-settings-detect"
        : requested === "region"
          ? "trace-settings-crop"
          : "trace-settings-scale";
    const section = document.getElementById(sectionId);
    const focusTarget: HTMLElement | null | undefined =
      requested === "paper" ? section?.querySelector<HTMLButtonElement>("#manual-perspective-paper") :
      requested === "auto"
        ? section?.querySelector<HTMLButtonElement>(
            '[data-testid="button-correct-perspective-aid-scale"], [data-testid="button-apply-auto-perspective"], [data-testid="button-accept-auto-scale"]',
          )
        : requested === "ruler"
          ? section?.querySelector<HTMLButtonElement>('[data-testid="button-set-scale"]')
          : requested === "length"
            ? section?.querySelector<HTMLInputElement>("#ruler-length")
            : section?.querySelector<HTMLElement>(
                "[data-panel-section-trigger]",
              ) ?? section;
    if (!section || !focusTarget) return;
    focusWhenReady.current = null;
    focusTarget.focus({ preventScroll: true });
    if (requested === "length" && focusTarget instanceof HTMLInputElement) {
      focusTarget.select();
    }

    const contextSelector = requested === "paper"
      ? '[data-testid="paper-corner-review"]'
      : requested === "auto"
        ? '[data-testid="auto-calibration-options"]'
      : requested === "ruler"
        ? '[data-testid="manual-scale-placement"]'
        : requested === "length"
          ? '[data-testid="reference-length-setting"]'
          : null;
    const context = contextSelector ? section.querySelector<HTMLElement>(contextSelector) : section;
    return revealTraceStep(section, focusTarget, context ?? focusTarget);
  }, [active, guidedSection, imageSize.width, sectionEpoch, inspector?.activeSection, inspector?.settings]);

  const shapeLibrary = useShapeLibrary();
  const [, navigate] = useLocation();

  const [clearRequest, setClearRequest] = useState<{ kind: "region" | "scale"; sourceRevision: number } | null>(null);

  const handleClearRegion = () => {
    dispatch({ type: "SET_MODE", mode: "region" });
    onCanvasInteraction?.();
    dispatch({ type: "SET_REGION", region: null });
    guideTo("region");
    focusWhenReady.current = "region";
    setSectionEpoch((epoch) => epoch + 1);
  };

  const handleSetScale = () => {
    if (store.mode === "calibrate") {
      dispatch({ type: "CANCEL_MANUAL_CALIBRATION" });
      return;
    }
    dispatch({ type: "SET_MODE", mode: "calibrate" });
    onCanvasInteraction?.();
  };

  const manualScaleAction = (
    <Button
      variant={store.mode === "calibrate" ? "default" : hasPageCorners ? "ghost" : "outline"}
      size="sm"
      className={cn(
        RESPONSIVE_PANEL_ACTION,
        imageSize.width > 0 &&
          !calibration &&
          !pendingAutoCalibration &&
          !hasPageCorners &&
          !manualRulerPending &&
          store.mode !== "calibrate" &&
          "animate-pulse motion-reduce:animate-none",
      )}
      data-testid="button-set-scale"
      disabled={!hasImage}
      onClick={handleSetScale}
    >
      {store.mode === "calibrate"
        ? "Placing ruler"
        : manualRulerPending
          ? "Redraw ruler"
          : pendingAutoCalibration
            ? "Set manually instead"
            : hasPageCorners ? "Use a ruler instead" : calibration ? "Replace scale" : "Set scale"}
    </Button>
  );

  return (
    <div className="flex h-full flex-col [container-type:inline-size]">
      {inspector ? <header className="min-h-14 shrink-0 border-b py-2 pl-3 pr-12">
        <h2 className="text-sm font-semibold">Photo tracing</h2>
        <p className="text-xs text-muted-foreground">From photo to pocket</p>
      </header> : <PanelSettingsIndex
        ariaLabel="Find trace settings"
        testIdPrefix="trace"
        items={traceSettingsSections}
      />}
      <TracePanelSections key={sectionEpoch} onStartOver={() => setRestartRevision(sourceRevision)}>
        <PanelSection
          key={hasImage ? "source-ready" : "source-empty"}
          id="trace-settings-source"
          title="Photo"
          icon={ImageIcon}
          tone="slate"
          summary={hasImage ? fileName || "Loaded" : "No image"}
          defaultOpen={!hasImage}
          className="scroll-mt-16"
        >
          {store.draftSaveStatus !== "disabled" && store.draftSaveStatus !== "empty" && !(hasImage && store.draftSaveStatus === "error") && (
            <p role="status" className={cn("text-xs", store.draftSaveStatus === "error" ? "text-destructive" : "text-muted-foreground")}>
              {store.draftSaveStatus === "loading" ? "Restoring trace draft…"
                : store.draftSaveStatus === "saving" ? "Saving trace draft…"
                : store.draftSaveStatus === "error" ? "Couldn’t restore the saved trace. Choose a photo to start again."
                : "Trace draft saved in this browser"}
            </p>
          )}
          {hasImage ? (
            <>
              <div className="space-y-1 text-xs text-muted-foreground">
                <div className="truncate font-medium text-foreground">
                  {fileName || "Source image"}
                </div>
                <div>
                  {imageSize.width} × {imageSize.height} px
                </div>
              </div>
              <Button variant="outline" size="sm" className="w-full"
                onClick={onReplaceImage} data-testid="button-source-image">
                Choose source image
              </Button>
              <div className="grid grid-cols-2 gap-2">
                <Button
                  variant="outline"
                  size="sm"
                  disabled={processing}
                  onClick={() => onRotateImage("counterclockwise")}
                  data-testid="button-rotate-image-counterclockwise"
                >
                  <RotateCcw className="h-4 w-4" />
                  Rotate left 90°
                </Button>
                <Button
                  variant="outline"
                  size="sm"
                  disabled={processing}
                  onClick={() => onRotateImage("clockwise")}
                  data-testid="button-rotate-image-clockwise"
                >
                  <RotateCw className="h-4 w-4" />
                  Rotate right 90°
                </Button>
              </div>
            </>
          ) : (
            <div className="rounded-md border border-dashed p-3 text-xs text-muted-foreground">
              Choose or drop an image in the workspace to begin.
            </div>
          )}
        </PanelSection>

        <PanelSection
          key={`${hasImage ? "scale-ready" : "scale-empty"}-${pendingAutoCalibration ? "pending" : calibration ? "set" : "unset"}`}
          id="trace-settings-scale"
          title="Scale"
          icon={Scaling}
          tone="amber"
          summary={
            hasPageCorners
              ? "Confirm paper size"
              : pendingAutoCalibration
              ? "Review auto scale"
              : (calibrationSource === "sheet" || calibrationSource === "strip") && scale.mmPerPx
                ? `${calibrationSource === "strip" ? "Strip" : "Sheet"} · ${scale.mmPerPx.toFixed(3)} mm/px`
                : scale.mmPerPx
                  ? `${scale.mmPerPx.toFixed(3)} mm/px`
                  : "Not set"
          }
          defaultOpen={
            guidedSection === "scale" ||
            (guidedSection === null && imageSize.width > 0)
          }
          className="scroll-mt-16"
          disabled={!hasImage}
        >
          {pendingAutoCalibration && !hasPageCorners && <AutoCalibrationOptions
            onSetManually={handleSetScale} onApplyPerspective={onApplyPerspective} onDetectMarkers={onDetectMarkers}
          />}

          {!pendingAutoCalibration && !hasPageCorners && (
            <div className="space-y-3" data-testid="manual-scale-placement">
              {manualScaleAction}
              {replacingRuler && <div className="space-y-1">
                {calibration && <p className="text-xs text-muted-foreground">Your current scale is kept until you confirm the new ruler.</p>}
                <Button variant="outline" size="sm" className="w-full" onClick={() => dispatch({ type: "CANCEL_MANUAL_CALIBRATION" })}>
                  Cancel ruler
                </Button>
              </div>}

              {store.mode === "calibrate" ? (
                <div
                  role="status"
                  data-testid="manual-scale-guidance"
                  className="flex gap-2 rounded-md border border-rose-500/60 bg-rose-500/10 p-3 text-rose-900 ring-2 ring-rose-500/20 dark:text-rose-100"
                >
                  <Scaling className="mt-0.5 h-4 w-4 shrink-0" />
                  <div className="space-y-1">
                    <p className="text-sm font-semibold">
                      Set scale manually:
                    </p>
                    <p className="text-xs leading-relaxed">
                      Select two points on the image that are a known distance
                      apart. Zoom in first for more precise placement.
                    </p>
                  </div>
                </div>
              ) : null}
            </div>
          )}

          {!pendingAutoCalibration && !hasPageCorners && (!calibration || calibrationSource === "manual" || replacingRuler) && (
            <div
              className={cn(
                "space-y-1.5 rounded-md",
                manualRulerPending &&
                  "border border-amber-500/60 bg-amber-500/10 p-2 ring-2 ring-amber-500/30",
              )}
              data-testid="reference-length-setting"
            >
              <Label
                htmlFor="ruler-length"
                className={cn(
                  "text-xs",
                  manualRulerPending &&
                    "font-semibold text-amber-800 dark:text-amber-200",
                )}
              >
                Reference length (mm)
              </Label>
              <RulerLengthInput id="ruler-length" disabled={!hasImage} />
              {manualRulerPending ? (
                <p
                  id="reference-length-guidance"
                  className="text-[11px] font-medium text-amber-800 dark:text-amber-200"
                >
                  Ruler placed. Enter its real length, then press Enter or
                  Confirm scale.
                </p>
              ) : null}
            </div>
          )}

          {!pendingAutoCalibration && !hasPageCorners && (
            <p className="text-[11px] text-muted-foreground">
              {displayedScale.mmPerPx === null ? "Scale not set — only SVG can export in image pixels" : describeScale(displayedScale)}
            </p>
          )}

          {!pendingAutoCalibration && (calibrationSource === "sheet" || calibrationSource === "strip") && calibration && (
            <p className="flex items-center gap-1.5 text-xs font-medium text-emerald-700 dark:text-emerald-300">
              <CheckCircle2 className="h-3.5 w-3.5" />
              {calibrationSource === "strip"
                ? "Reference-strip scale accepted"
                : "Calibration-sheet scale accepted"}
            </p>
          )}

          {!pendingAutoCalibration && calibration && (
            <Button
              variant="ghost"
              size="sm"
              className="w-full"
              onClick={() => setClearRequest({ kind: "scale", sourceRevision })}
            >
              Clear scale
            </Button>
          )}

          {(hasPageCorners || (!pendingAutoCalibration && (!usingReferenceStrip || perspectiveCorrection))) && (
            <div className="space-y-2 rounded-md border p-3">
              <div className="flex items-center gap-2 text-sm font-medium">
                <ScanLine className="h-4 w-4 text-amber-600" />
                Perspective correction
              </div>
              {perspectiveCorrection ? (
                <>
                  <p className="text-xs text-muted-foreground">
                    Corrected from{" "}
                    {perspectiveCorrection.source === "template"
                      ? "four template markers"
                      : "four page corners"}{" "}
                    using{" "}
                    {templateDisplayName(
                      perspectiveCorrection.template ?? perspectiveCorrection.paper,
                    )}{" "}
                    dimensions.
                  </p>
                  <Button
                    variant="outline"
                    size="sm"
                    className="w-full"
                    disabled={!perspectiveOriginalImageUrl}
                    onClick={requestRestoreSource}
                    data-testid="button-restore-perspective-source"
                  >
                    <RotateCcw className="h-4 w-4" />
                    Restore original photo
                  </Button>
                </>
              ) : (
                <>
                  {hasPageCorners ? <PaperCornerReview onApplyPerspective={onApplyPerspective} /> : <>
                    <p className="text-xs text-muted-foreground">
                      Use a flat, light sheet with all four corners visible against a darker background.
                    </p>
                    <PaperSizePicker id="manual-perspective-paper" />
                  </>}
                  {store.mode !== "perspective" && !hasPageCorners && (
                    <Button
                      variant="outline"
                      size="sm"
                      className="w-full"
                      disabled={processing}
                      onClick={onDetectPaperCorners}
                      data-testid="button-detect-paper-corners"
                    >
                      Detect paper corners
                    </Button>
                  )}
                  {store.mode === "perspective" && (
                    <p className="text-[11px] text-muted-foreground">
                      Start at the top-left corner and go clockwise.
                    </p>
                  )}
                  {manualPerspectivePoints.length > 0 && !hasPageCorners && (
                    <p className="text-[11px] text-muted-foreground" role="status">
                      {manualPerspectivePoints.length} of 4 corners selected.
                    </p>
                  )}
                  <div className="flex flex-wrap justify-center gap-x-1">
                    <Button
                      variant={store.mode === "perspective" ? "default" : "ghost"}
                      size="sm"
                      className="flex-1"
                      disabled={processing}
                      onClick={() => {
                        onCanvasInteraction?.();
                        dispatch({
                          type: store.mode === "perspective" ? "CANCEL_PERSPECTIVE_SELECTION" : "START_PERSPECTIVE_SELECTION",
                        });
                      }}
                      data-testid="button-select-perspective-points"
                    >
                      {store.mode === "perspective"
                        ? `Cancel · corner ${manualPerspectivePoints.length + 1} of 4`
                        : "Select corners manually"}
                    </Button>
                    {hasPageCorners && (
                      <Button variant="ghost" size="sm" className="flex-1" disabled={processing}
                        onClick={() => dispatch({ type: "CANCEL_PERSPECTIVE_SELECTION" })}>
                        Clear corners
                      </Button>
                    )}
                  </div>
                </>
              )}
            </div>
          )}
          {hasPageCorners && manualScaleAction}
          {!pendingAutoCalibration && <details className="text-xs" data-testid="manual-calibration-advanced">
            <DisclosureSummary>Advanced</DisclosureSummary>
            <Button variant="outline" size="sm" className="w-full" disabled={!hasImage || processing}
              onClick={onDetectMarkers} data-testid="button-detect-markers">Detect references again</Button>
          </details>}
          <CalibrationDownloads onPaperSelected={setPerspectivePaper} />
        </PanelSection>

        <PanelSection
          key={region ? "crop-set" : "crop-empty"}
          id="trace-settings-crop"
          title="Region"
          icon={Crop}
          tone="rose"
          summary={!scale.mmPerPx ? "Set scale first" : reviewingScale ? "Finish scale first" : region ? `${Math.round(region.width)} × ${Math.round(region.height)}` : "Not set"}
          defaultOpen={guidedSection === "region" || (guidedSection === null && region !== null)}
          attention={guidedSection === "region"}
          className="scroll-mt-16"
          disabled={!scale.mmPerPx || reviewingScale}
        >
          {region ? (
            <p className="text-xs text-muted-foreground">
              {Math.round(region.width)} × {Math.round(region.height)} px at{" "}
              {Math.round(region.x)}, {Math.round(region.y)}
            </p>
          ) : store.mode === "region" ? (
            <div
              role="status"
              data-testid="detection-region-guidance"
              className="flex gap-2 rounded-md border border-rose-500/60 bg-rose-500/10 p-3 text-rose-900 ring-2 ring-rose-500/20 dark:text-rose-100"
            >
              <Crop className="mt-0.5 h-4 w-4 shrink-0" />
              <p className="text-xs font-medium">Click and drag around the tool.</p>
            </div>
          ) : (
            <p className="text-xs text-muted-foreground">
              Choose Set region, then draw a box around the entire tool.
            </p>
          )}
          <div className="grid grid-cols-2 gap-2">
            <Button
              variant={store.mode === "region" ? "default" : "outline"}
              size="sm"
              disabled={!scale.mmPerPx || reviewingScale}
              aria-pressed={store.mode === "region"}
              data-testid="button-set-region"
              onClick={() => { dispatch({ type: "SET_MODE", mode: "region" }); onCanvasInteraction?.(); }}
            >
              Set region
            </Button>
            <Button
              variant="outline"
              size="sm"
              disabled={region === null}
              data-testid="button-clear-region"
              onClick={() => setClearRequest({ kind: "region", sourceRevision })}
            >
              Clear region
            </Button>
          </div>
        </PanelSection>

        <PanelSection
          key={hasImage ? "detect-ready" : "detect-empty"}
          id="trace-settings-detect"
          title="Outline"
          icon={Settings2}
          tone="blue"
          summary={outlineSummary(store, !!scale.mmPerPx && !reviewingScale, hasDetectionRegion)}
          defaultOpen={
            guidedSection === "detection" ||
            (guidedSection === null &&
              sectionEpoch === 0 &&
              imageSize.width > 0 &&
              !hasOutline)
          }
          attention={guidedSection === "detection"}
          className="scroll-mt-16"
          disabled={!scale.mmPerPx || !hasDetectionRegion || reviewingScale}
        >
          <TraceDetectionControls onCorrectOutline={onCorrectOutline && (() => { onCorrectOutline(); onCanvasInteraction(); })} onReprocess={onReprocess} outlineActions={<>
          {hasOutline && <TraceSymmetryTool />}
          <div className="flex items-center gap-1">
          <Button variant="outline" size="sm" className="min-w-0 flex-1"
            disabled={!hasImage || processing || reviewingScale || store.mode === "perspective"}
            onClick={() => { dispatch({ type: "ADD_CONTOUR" }); onCanvasInteraction(); }}
            data-testid="button-add-contour">
            <SquarePlus className="h-4 w-4" />Add manual contour
          </Button>
          <HelpHint label="adding a manual contour">Start a contour you can trace by hand. Use it for a missed shape or a feature inside an existing contour, such as a belt clip, that needs a different pocket depth in Bin.</HelpHint>
          </div>
          <TraceOutlineImport onImported={onCanvasInteraction} />
          {advancedEditing && hasOutline && <TraceContourPositionTool />}
          <div className="flex items-center gap-1">
          <Button variant={store.mode === "edit" || store.mode === "remove" ? "secondary" : "outline"}
            size="sm" className="min-w-0 flex-1" disabled={!hasOutline || processing}
            aria-pressed={store.mode === "edit" || store.mode === "remove"}
            onClick={() => { dispatch({ type: "SET_MODE", mode: "edit" }); onCanvasInteraction(); }}
            data-testid="button-edit-contour">
            <Spline className="h-4 w-4" />Edit outline
          </Button>
          <HelpHint label="editing the outline">Click an edge to add a point, drag a point to move it, or right-click a point to remove it.</HelpHint>
          </div>

          <div className="border-t pt-3"><TraceCurveSettings onReprocess={onReprocess} /></div>

          <div className="space-y-1.5" data-testid="detection-contours">
            <div className="flex items-center gap-1">
              <p className="text-xs font-semibold">Contours</p>
              <HelpHint label="contour editing">
                Select a contour to work on it, remove unwanted shapes, or change its role. Pocket cuts material; Hole keeps material inside a pocket. Set each pocket's depth in Bin.
              </HelpHint>
            </div>
            <RingList />
          </div>
          </>}>
          {advancedEditing && onSmoothOutline && <div className="space-y-1.5 border-t pt-3">
            <div className="flex items-center gap-1"><Button variant="outline" size="sm" className="min-w-0 flex-1" disabled={!!outlineCleanupUnavailable(store) || reviewingScale}
              data-testid="button-smooth-outline" onClick={() => { onSmoothOutline(); onCanvasInteraction(); }}>
              <Spline className="h-4 w-4" />Smooth outline
            </Button><HelpHint label="outline smoothing">Detection already smooths the outline. After edits, compare a smoothing preview with the current outline. Apply saves one undoable change; Cancel keeps your outline.</HelpHint></div>
            {outlineCleanupUnavailable(store) && <p className="text-xs text-muted-foreground">{outlineCleanupUnavailable(store)}</p>}
          </div>}
          </TraceDetectionControls>
        </PanelSection>

        <PanelSection
          id="trace-settings-margin"
          title="Margin"
          icon={Expand}
          tone="violet"
          summary={!scale.mmPerPx || reviewingScale ? "Set scale first" : !hasOutline ? "Detect outline first" : margin ? `${margin.toFixed(1)} mm` : "No margin"}
          defaultOpen={false}
          className="scroll-mt-16"
          disabled={!hasOutline || !scale.mmPerPx || reviewingScale}
        >
          <div className="space-y-1.5">
            <div className="flex items-center gap-1">
              <Label htmlFor="margin" className="text-xs">Offset (mm)</Label>
              <HelpHint label="trace margin">
                Adds space around the edited outline without re-detecting it. Changes can be undone.
                Bin clearance is added on top of this trace margin. Leave this at zero to adjust fit in the bin designer.
              </HelpHint>
            </div>
            <Select
              value={scale.mmPerPx && margin !== null ? String(margin) : undefined}
              onValueChange={(value) => handleMarginChange(Number(value))}
              disabled={!scale.mmPerPx || !!store.curves}
            >
              <SelectTrigger id="margin" className="w-full">
                <SelectValue
                  placeholder={scale.mmPerPx ? "Select margin" : "Set scale first"}
                />
              </SelectTrigger>
              <SelectContent>
                {MARGIN_MM_OPTIONS.map((value) => (
                  <SelectItem key={value} value={String(value)}>
                    {value === 0 ? "0 mm — no margin" : `${value.toFixed(1)} mm`}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>

          {store.curves && <p className="text-xs text-muted-foreground">Use Bin clearance to adjust fit while keeping your curves.</p>}
          <Button variant="outline" size="sm" className="w-full" disabled={!margin || !!store.curves}
            data-testid="button-reset-margin" onClick={() => handleMarginChange(0)}>Reset to zero</Button>
        </PanelSection>

        <PanelSection
          id="trace-settings-output"
          title="Add or Export"
          icon={Download}
          tone="emerald"
          defaultOpen
          className="scroll-mt-16"
        >
          <div className="grid grid-cols-2 gap-2 [&_button]:h-full [&_button]:min-h-12 [&_button]:whitespace-normal [&_button]:px-2 [&_button]:leading-tight">
            <Tooltip>
              <TooltipTrigger asChild>
                <span className="block w-full">
                  <Button className="w-full" onClick={handoff.addToBin} disabled={!handoff.ready} data-testid="button-add-to-bin">
                    Add to Bin
                  </Button>
                </span>
              </TooltipTrigger>
              {(!hasOutline || !scale.mmPerPx) && <TooltipContent>
                {hasOutline ? "Set a scale first — pockets need real-world millimeters." : "Trace an image first."}
              </TooltipContent>}
            </Tooltip>
            <Button variant="outline" className="w-full" onClick={onExport}
              disabled={!hasOutline || reviewingScale || processing} data-testid="button-export-outline">
              Export Tool Outline
            </Button>
          </div>
          {onSaveSvgToFolder && (
            <Tooltip>
              <TooltipTrigger asChild>
                <span className="block w-full">
                  <Button
                    variant="outline"
                    className="w-full gap-1.5"
                    onClick={onSaveSvgToFolder}
                    disabled={!hasOutline || !scale.mmPerPx || reviewingScale || processing || saveSvgToFolderBusy}
                    data-testid="button-save-svg-folder"
                  >
                    <FolderDown className="h-4 w-4 shrink-0" />
                    {saveSvgToFolderBusy ? "Saving SVG…" : "Save SVG to local folder"}
                  </Button>
                </span>
              </TooltipTrigger>
              <TooltipContent>
                {!hasOutline
                  ? "Trace an image first."
                  : !scale.mmPerPx
                    ? "Set a scale first — local SVG imports need real-world millimeters."
                    : `Save this calibrated SVG into ${connectedFolderName ? `${connectedFolderName}’s` : "your connected"} library folder for CLI/MCP use.`}
              </TooltipContent>
            </Tooltip>
          )}
          <TraceHandoffOptions handoff={handoff} />
          {shapeLibrary.pendingIds.length > 0 && <Button variant="secondary" className="w-full" onClick={() => navigate("/bin")}>
            Arrange {shapeLibrary.pendingIds.length} queued tool{shapeLibrary.pendingIds.length === 1 ? "" : "s"}
          </Button>}
        </PanelSection>
      </TracePanelSections>

      <AlertDialog open={restoreSourceRevision === sourceRevision} onOpenChange={(open) => { if (!open) setRestoreSourceRevision(null); }}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Restore the original photo and clear this trace?</AlertDialogTitle>
            <AlertDialogDescription>
              This removes the perspective correction, scale, region, contours and their edit history.
              You cannot undo this reset. Pockets already added to Bin stay there.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Keep working</AlertDialogCancel>
            <AlertDialogAction className="bg-destructive text-destructive-foreground hover:bg-destructive/90"
              onClick={() => { setRestoreSourceRevision(null); dispatch({ type: "RESTORE_PERSPECTIVE_SOURCE" }); }}>
              Restore and clear trace
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      <AlertDialog open={clearRequest !== null && clearRequest.sourceRevision === sourceRevision} onOpenChange={open => { if (!open) setClearRequest(null); }}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>{clearRequest?.kind === "region" ? "Clear region and outline?" : "Clear the accepted scale?"}</AlertDialogTitle>
            <AlertDialogDescription>{clearRequest?.kind === "region"
              ? "This removes the detection region, outline, and contour edit history. You cannot undo this reset. The photo and accepted scale stay in place."
              : "You will need to set the scale again before adding pockets to Bin or exporting in millimeters. The photo, region, and outline stay in place."}</AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Keep working</AlertDialogCancel>
            <AlertDialogAction className="bg-destructive text-destructive-foreground hover:bg-destructive/90" onClick={() => {
              if (clearRequest?.sourceRevision !== sourceRevision) return;
              if (clearRequest.kind === "region") handleClearRegion();
              else dispatch({ type: "SET_CALIBRATION", calibration: null });
              setClearRequest(null);
            }}>{clearRequest?.kind === "region" ? "Clear region and outline" : "Clear scale"}</AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      <TraceRestartDialog open={restartRevision !== null && restartRevision === sourceRevision}
        onOpenChange={open => { if (!open) setRestartRevision(null); }} onConfirm={() => {
          if (restartRevision !== sourceRevision) return;
          setRestartRevision(null);
          onStartOver();
        }} />
    </div>
  );
}
