import { hasBorderConnection } from "@shared/gridfinity/validate";
import { highlightTool } from "@/components/layout/tool-search";
import { resolveTool } from "@/components/layout/tool-index";
import { hollowBinSummary } from "@/lib/project/hollow-bin-summary";
import { hasSmoothBase } from "@shared/gridfinity/peg-bottom";
import { activeSnapLabelSettings, SNAP_LABEL_PART_ISSUE_CODE, SNAP_LABEL_SOCKET_ISSUE_CODE } from "@shared/gridfinity/snap-label";
import { pegBottomExtensionMm } from "@shared/gridfinity/peg-bottom";
import { DEFAULT_ULTIM8_BODY_THICKNESS_MM, DEFAULT_ULTIM8_FOOTPRINT_MM, ultim8Defaults } from "@shared/gridfinity/ultim8-defaults";
import { DEFAULT_BIN_MATERIALS } from "@shared/gridfinity/materials";
import { parseBinSpec } from "@shared/gridfinity/types";
import { useLocation } from "wouter";
import { IMPORT_LIMIT_ERROR, LIBRARY_FILE_MAX_BYTES, PROJECT_FILE_MAX_BYTES, readImportJson, withinImportLimits } from "@shared/gridfinity/import-limits";
import { isExperimentalArtwork } from "@/lib/project/experimental-features";
import { artworkColor } from "@shared/gridfinity/artwork";
import { surfaceTextZ } from "@/lib/gridfinity/surface-text";
import type { BinMaterials } from "@shared/gridfinity/materials";
import { hasRigidPocket } from "@shared/gridfinity/rigid-pocket";
import { SelectionLinkControls } from "@/components/gridfinity/linked-design-controls";
import { ObjectGroupControls } from "@/components/gridfinity/object-group-controls";
import { retainTransformOrigins } from "@shared/gridfinity/transform-origins";
import { useExperimentalFeatures } from "@/state/experimental-features";
import { recordPrintablesExport } from "@/lib/printables";
import { ToastAction } from "@/components/ui/toast";
import { usePocketGeometry } from "@/hooks/use-pocket-geometry";
import { Box, History, Redo2, Undo2 } from "lucide-react";
import { pocketName, resolvePocketDepth } from "@shared/gridfinity/cutout";
import { binWallThicknessMm, defaultBinWallThicknessMm } from "@shared/gridfinity/standard";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";

import { PendingPocketDepthPrompt } from "@/components/gridfinity/pocket-depth-question";
import { PocketClearanceDialog } from "@/components/gridfinity/pocket-clearance-dialog";
import { isPocketOverlap, livePocketPairs, type PocketPair } from "@shared/gridfinity/intentional-overlaps";
import { intentionalWarningKeys, isHiddenWarning, useHiddenWarnings } from "@/components/gridfinity/use-hidden-warnings";
import { CanvasWarnings } from "@/components/gridfinity/canvas-warnings";
import { labelIssueActions } from "@/components/gridfinity/label-recovery";
import { GoToInterior } from "@/components/gridfinity/hollow-pocket";
import { distinctIssues, solidInteriorTarget } from "@/lib/gridfinity/issue-settings";
import { surfaceTextName } from "@shared/gridfinity/surface-text";
import type { ValidationIssue } from "@shared/gridfinity/validate";
import { projectLayoutIssues } from "@shared/gridfinity/project-validation";
import { mergeValidationIssues } from "@shared/gridfinity/validation-issues";
import { issueSettingsTarget } from "@/lib/gridfinity/issue-settings";
import { MobileBinActions } from "@/components/gridfinity/mobile-bin-actions";
import { FolderLibraryContent, FolderLibrarySettings } from "@/components/project/folder-library";
import { useProjectLibrary } from "@/state/project-library";
import type { FolderDraft, FolderDraftMatch, FolderIntent } from "@/lib/project/browser-folder";
import { BinControlsPanel, ProjectControls, type ProjectControlsProps, type ConstructionDisclosureState, type FitTestRequest } from "@/components/gridfinity/bin-controls-panel";
import { recessedBorder } from "@shared/gridfinity/recessed-border";
import { BinViewport, type MaterialColorTarget } from "@/components/gridfinity/bin-viewport";
import { LayoutCanvas } from "@/components/gridfinity/layout-canvas";
import { EditHistoryMenu } from "@/components/history/edit-history-menu";
import { usePanelState } from "@/components/layout/panel-context";
import { BinEditingWorkspace } from "@/components/gridfinity/selection-inspector";
import { Button } from "@/components/ui/button";
import { AlertDialog, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle } from "@/components/ui/alert-dialog";
import { ProjectStorageConflictError } from "@/lib/project/storage";
import { Ultim8Link } from "@/components/ui/ultim8-link";
import { Checkbox } from "@/components/ui/checkbox";
import { Label } from "@/components/ui/label";
import { canHandleCanvasShortcut } from "@/lib/canvas-keyboard";
import { useIsMobile } from "@/hooks/use-mobile";
import { useToast } from "@/hooks/use-toast";
import {
  PROJECT_SCHEMA_VERSION,
  withoutProjectHistory,
  type ProjectDoc,
} from "@shared/gridfinity/project";
import { placementFootprint } from "@shared/gridfinity/cutout";
import { SURFACE_FIT_CHECK_OUTLINE_WIDTH_MM, type SurfaceFitCheckStyle } from "@shared/gridfinity/fit-check";

import { autoArrangeLayout } from "@/lib/gridfinity/autoplace";
import { AddLastTrace } from "@/components/gridfinity/add-pocket-menu";
import { PendingTracePlacement } from "@/components/gridfinity/pending-trace-placement";
import { useQueueTrace } from "@/components/trace/trace-handoff";
import {
  binDimensionsMm,
  EXPORT_QUALITY,
  PREVIEW_QUALITY,
} from "@/lib/gridfinity/bin";
import { useBinGeometry } from "@/lib/gridfinity/use-bin-geometry";
import { placedPocketSplitBoundaries } from "@/lib/gridfinity/layout-measure";
import type { BuildBinSection } from "@/lib/gridfinity/worker-api";
import { downloadBlob } from "@/lib/download";
import { useProjectActivityActions } from "@/state/project-activity";
import { projectDestinationKey } from "@/lib/project/destination";
import {
  binSizeLabel,
  exportBaseName,
  exportFilePart,
  prepareProjectExport,
} from "@/lib/project/export";
import { generateLayoutDXF, generateLayoutSVG, generateUltim8JigSVG } from "@/lib/export/layout";
import { writeBinarySTL } from "@/lib/export/stl-writer";
import { writeSnapLabelModel, prepareModelExport, type ModelFormat } from "@/lib/project/model-export";
import {
  createDebouncedProjectSaver,
  deleteProjectFromLibrary,
  duplicateProjectInLibrary,
  exportProjectLibrary,
  importProjectLibrary,
  importProjectToLibrary,
  keepBothProjects,
  loadProjectDoc,
  loadProjectLibrary,
  openProjectFromLibrary,
  openLinkedProjectCopy,
  readSavedProject,
  renameProjectInLibrary,
  advanceFolderDraft, prepareFolderSave, saveFolderDraft,
  saveProjectDoc,
  saveProjectDocResult,
  saveProjectToLibrary,
  startNewProject,
  type ProjectLibrarySnapshot,
} from "@/lib/project/persist";
import type { LibraryBackup, LibraryImportMode } from "@shared/gridfinity/library";
import { cn } from "@/lib/utils";
import { WorkerCancelledError } from "@/lib/worker/protocol";
import {
  BinProvider,
  getCommittedBinDoc,
  INITIAL_BIN_SPEC,
  useBin,
  type BinViewMode,
} from "@/state/bin-store";
import { useShapeLibrary } from "@/state/shape-library";

const EMPTY_PROJECT_LIBRARY: ProjectLibrarySnapshot = {
  activeProjectId: null,
  projects: [],
};

/**
 * The Gridfinity bin designer workspace (milestone G3): traced shapes arrive
 * from the trace workspace through the app-level shape library, get
 * auto-placed into an auto-sized **solid** bin, and can be moved/rotated in
 * the 2D Layout view; the 3D view previews the worker-built pockets.
 */
export default function BinDesignerPage({ browsing = false }: { browsing?: boolean } = {}): JSX.Element {
  return (
    <BinProvider>
      <BinDesignerWorkspace browsing={browsing} />
      {!browsing && <PocketClearanceDialog />}
    </BinProvider>
  );
}

function BinDesignerWorkspace({ browsing }: { browsing: boolean }): JSX.Element {
  const [location, navigate] = useLocation();
  const ultim8Entry = location.replace(/\/$/, "") === "/ultim8";
  const projectActivity = useProjectActivityActions();
  const [activityVisit, setActivityVisit] = useState(() => Symbol("Bin visit"));
  const { enabled: experimentalEnabled, inspectorEnabled: inspectorPrototype, setEnabled: setExperimentalEnabled } = useExperimentalFeatures();
  const [lidView, setLidView] = useState<LidView>("off");
  const [showInstalledSnapLabels, setShowInstalledSnapLabels] = useState(true);
  const { panelOpen, setPanelOpen, requestLibrary, sampleLibraryRequested, newProjectRequested } = usePanelState();
  const [quickAdjustOpen, setQuickAdjustOpen] = useState(false);
  const [depthRequest, setDepthRequest] = useState(0);
  const [pocketEditorRequest, setPocketEditorRequest] = useState(0);
  const [settingsSectionRequest, setSettingsSectionRequest] = useState<{ id: string; focusId?: string }>();
  const [constructionGroups, setConstructionGroups] = useState<ConstructionDisclosureState>({});
  useEffect(() => {
    if (!sampleLibraryRequested && !newProjectRequested) return;
    setSettingsSectionRequest({ id: "bin-settings-project" });
    setPanelOpen(true);
  }, [sampleLibraryRequested, newProjectRequested, setPanelOpen]);
  const editMaterialColor = (target: MaterialColorTarget) => {
    setSettingsSectionRequest({ id: "bin-settings-materials", focusId: `input-${target}-color` });
    setPanelOpen(true);
  };
  const editSelectedPocket = () => {
    setSettingsSectionRequest(undefined);
    if (!isMobile) {
      if (!inspectorPrototype) setPanelOpen(true);
      setPocketEditorRequest((request) => request + 1);
    }
  };
  const { toast } = useToast();
  const bin = useBin();
  useEffect(() => {
    if (bin.editError?.startsWith("Enable experimental features")) toast({ title: "Change not applied", description: bin.editError,
      action: <ToastAction altText="Enable experimental features" onClick={() => setExperimentalEnabled(true)}>Enable features</ToastAction> });
    else if (bin.editError?.startsWith("No clear space was found.")) toast({ title: "Linked copy placed on its source", description: bin.editError });
  }, [bin.editError, setExperimentalEnabled, toast]);
  const { spec, cutouts, fingerHoles, viewMode, dispatch } = bin;
  const editableText = spec.surfaceTexts.find(label => label.id === bin.selectedSurfaceTextId &&
    (experimentalEnabled || !isExperimentalArtwork(label)));
  const isJig = !!spec.pegBottom;
  const { searchTarget, setSearchTarget, setSearchContext } = usePanelState();
  const pocket = bin.selection.length === 1 && cutouts.some(item => item.id === bin.selectedCutoutId && item.role !== "hole");
  const smooth = hasSmoothBase(spec);
  const fullPitch = spec.gridPitch === "full";
  useEffect(() => {
    if (!browsing) setSearchContext({ pocket, smooth, jig: isJig, fullPitch });
  }, [browsing, pocket, smooth, isJig, fullPitch, setSearchContext]);
  useEffect(() => {
    if (browsing || !bin.hydrated || searchTarget?.area !== "Bin") return;
    const target = resolveTool(searchTarget, { pocket, smooth, jig: isJig, fullPitch });
    const id = `bin-settings-${target.section}`;
    if (target.hint && target !== searchTarget) toast({ title: target.hint });
    setSettingsSectionRequest({ id, focusId: target.focus });
    setPanelOpen(true);
    setSearchTarget(undefined);
    highlightTool(target.focus ?? id, id);
  }, [browsing, bin.hydrated, searchTarget, pocket, smooth, isJig, fullPitch, setPanelOpen, setSearchTarget, toast]);
  const editBinHeight = () => {
    setSettingsSectionRequest({ id: "bin-settings-size", focusId: isJig || spec.arbitrarySizeMm ? "arbitrary-height" : "bin-height-units" });
    setPanelOpen(true);
  };
  const isMobile = useIsMobile();
  const [textPositionRequest, setTextPositionRequest] = useState(0);
  const [selectedSnapLabelIndex, setSelectedSnapLabelIndex] = useState<number | null>(null);
  const selectSnapLabel = (index: number | null, edit = false) => {
    setSelectedSnapLabelIndex(index);
    if (index !== null && bin.selectedSurfaceTextId) dispatch({ type: "SELECT_SURFACE_TEXT", id: null });
    if (edit && index !== null) {
      setSettingsSectionRequest({ id: "bin-settings-text", focusId: `snap-label-wording-${index}` });
      setPanelOpen(true);
    }
  };
  const positionSnapLabel = (index: number) => {
    setSelectedSnapLabelIndex(index);
    dispatch({ type: "SELECT_SURFACE_TEXT", id: null });
    dispatch({ type: "SET_EDITOR_MODE", editorMode: "placement" });
    dispatch({ type: "SET_VIEW_MODE", viewMode: "2d" });
    setTextPositionRequest(request => request + 1);
    setPanelOpen(!isMobile);
  };
  useEffect(() => { if (bin.selectedSurfaceTextId) setSelectedSnapLabelIndex(null); }, [bin.selectedSurfaceTextId]);
  const editSurfaceText = (id: string, inline = false) => {
    dispatch({ type: "SELECT_SURFACE_TEXT", id });
    if (!isMobile && inspectorPrototype) setPocketEditorRequest(request => request + 1);
    if (!isMobile || panelOpen) setSettingsSectionRequest({ id: "bin-settings-text" });
    if (!inspectorPrototype && !isMobile) setPanelOpen(true);
  };
  /** Open Layout placement for one label (a reported issue) or the current selection. */
  const positionTextFor = (id: string | null) => {
    dispatch({ type: "SELECT_SURFACE_TEXT", id });
    dispatch({ type: "SET_EDITOR_MODE", editorMode: "placement" });
    dispatch({ type: "SET_VIEW_MODE", viewMode: "2d" });
    setTextPositionRequest(request => request + 1);
    setSettingsSectionRequest({ id: "bin-settings-text" });
    // The standard mobile drawer covers the canvas; return to it for dragging.
    setPanelOpen(!isMobile);
  };
  // Also passed as a click handler, so never forward the event as an id.
  const positionText = () => positionTextFor(bin.selectedSurfaceTextId);
  useEffect(() => {
    if (isMobile && bin.editorMode !== "placement") setPanelOpen(false);
  }, [bin.editorMode, isMobile, setPanelOpen]);
  useEffect(() => {
    if (panelOpen || !isMobile || bin.editorMode !== "placement") setQuickAdjustOpen(false);
  }, [panelOpen, isMobile, bin.editorMode]);
  const library = useShapeLibrary();
  // A Library visit has its own read snapshot. Trace keeps its live queue and
  // canvas until a guarded open replaces the document and promotes this editor.
  const [browseDoc, setBrowseDoc] = useState<ProjectDoc | null>(null);
  const [managedProject, setManagedProject] = useState(false);
  const [browserNameOpen, setBrowserNameOpen] = useState(false);
  // Sliders and canvas drags update the visible controls transiently, but the
  // history entry remains the last committed design until pointer-up. Exports
  // and autosaves retain that snapshot; the interactive preview also receives
  // live gesture values so its fast drafts can follow the controls.
  const committedDoc = getCommittedBinDoc(bin);
  const committedSpec = committedDoc.spec;
  const committedCutouts = committedDoc.cutouts;
  const committedFingerHoles = committedDoc.fingerHoles;
  // Present current terminology for older saved history without rewriting it.
  const historyEntries = useMemo(() => bin.history.stack.map(({ label }) => ({
    label: label.replace(/\bfinger[ -]holes?\b/gi, (term) =>
      term.startsWith("F") ? "Finger access" : "finger access"),
  })), [bin.history.stack]);

  const [exporting, setExporting] = useState(false);
  const [section, setSection] = useState<BuildBinSection | null>(null);
  const [hideInspectionPocketOutline, setHideInspectionPocketOutline] = useState(false);
  const { materials } = bin;
  const { binColor, pocketFloorColor, stackingRimColor, colorPocketFloors,
    colorStackingRim, colorDividerTops, colorSubBinLabelFrontEdges,
    pocketFloorThicknessMm, stackingRimThicknessMm, borderWidthMm,
    labelBackgroundColor, labelBackgroundThicknessMm } = materials;
  const patchMaterials = (patch: Partial<BinMaterials>) => dispatch({ type: "PATCH_MATERIALS", patch });
  const edgeBandColor = colorStackingRim ? stackingRimColor : binColor;
  const [folderVersion, setFolderVersion] = useState<string>();
  const [folderProject, setFolderProject] = useState<FolderDraft | null>(null);
  const { storage: [libraryStorage, setLibraryStorage], folderLibrary, editor } = useProjectLibrary();
  const activeFolderDraft = libraryStorage === "folder" && folderProject?.connectionId === folderLibrary.folder?.id
    ? folderProject : null;
  const folderUpdateScope = activeFolderDraft
    ? JSON.stringify([activeFolderDraft.connectionId, activeFolderDraft.projectId, activeFolderDraft.revision]) : null;
  const [newerFolderUpdate, setNewerFolderUpdate] = useState<{
    scope: string; headSignature: string; kind: "newer" | "removed" | "conflicted";
  } | null>(null);
  const dismissedFolderUpdate = useRef<string | null>(null);
  const lastPassiveFolderCheckAt = useRef(0);
  useEffect(() => {
    setNewerFolderUpdate(null);
    dismissedFolderUpdate.current = null;
    lastPassiveFolderCheckAt.current = 0;
  }, [folderUpdateScope]);
  useEffect(() => {
    if (!folderLibrary.canWrite || folderLibrary.legacyFolder || !activeFolderDraft || !folderUpdateScope) return;
    let cancelled = false;
    const check = () => {
      if (document.visibilityState === "hidden") return;
      const now = Date.now();
      // Full folder scans take ~0.7–1.1 s on 680-revision libraries; throttle focus checks.
      if (now - lastPassiveFolderCheckAt.current < 15_000) return;
      lastPassiveFolderCheckAt.current = now;
      void folderLibrary.checkProjectHeads(activeFolderDraft.projectId).then(latest => {
        if (cancelled || !latest) return;
        const heads = latest.heads;
        if (heads.length === 1 && !heads[0].deleted && heads[0].revision === activeFolderDraft.revision) {
          setNewerFolderUpdate(null);
          return;
        }
        if (!heads.length) return;
        const headSignature = JSON.stringify(heads.map(head => head.revision).sort());
        if (dismissedFolderUpdate.current === headSignature) return;
        setNewerFolderUpdate({
          scope: folderUpdateScope,
          headSignature,
          kind: latest.conflicted ? "conflicted" : heads.every(head => head.deleted) ? "removed" : "newer",
        });
      });
    };
    window.addEventListener("focus", check);
    document.addEventListener("visibilitychange", check);
    return () => {
      cancelled = true;
      window.removeEventListener("focus", check);
      document.removeEventListener("visibilitychange", check);
    };
  }, [folderLibrary.canWrite, folderLibrary.legacyFolder, folderLibrary.checkProjectHeads, activeFolderDraft, folderUpdateScope]);
  const [projectLibrary, setProjectLibrary] = useState(EMPTY_PROJECT_LIBRARY);
  const [projectLibraryReady, setProjectLibraryReady] = useState(false);
  const [projectRestoreFailed, setProjectRestoreFailed] = useState(false);
  const [projectBusy, setProjectBusy] = useState(false);
  const previousWallSpec = useRef<typeof committedSpec | null>(null);
  useEffect(() => {
    if (!bin.hydrated || projectBusy) { previousWallSpec.current = null; return; }
    const previous = previousWallSpec.current;
    previousWallSpec.current = committedSpec;
    const recommended = defaultBinWallThicknessMm(committedSpec.heightUnits);
    const thickness = binWallThicknessMm(committedSpec);
    // Warn once per committed wall edit or newly entered height band, never
    // during a numeric draft/slider drag or when initially restoring a project.
    if (previous && committedSpec.fill === "none" && thickness < recommended
        && (previous.wallThicknessMm !== committedSpec.wallThicknessMm
          || previous.fill !== committedSpec.fill
          || defaultBinWallThicknessMm(previous.heightUnits) !== recommended)) {
      toast({
        title: "Wall thickness below recommendation",
        description: `${thickness} mm is below the recommended ${recommended} mm for this ${committedSpec.heightUnits}U bin. Thin walls may flex or warp. Your chosen thickness has been kept.`,
        duration: 8000,
      });
    }
  }, [committedSpec, bin.hydrated, projectBusy, toast]);
  const [saveStatus, setSaveStatus] = useState<"saving" | "saved" | "error">("saving");
  const [saveError, setSaveError] = useState<string | null>(null);
  const [conflict, setConflict] = useState<"banner" | "dialog" | null>(null);
  const [projectLibraryError, setProjectLibraryError] = useState<string | null>(null);
  const [draftName, setDraftName] = useState<string | null>(null);
  const [linkedCopyName, setLinkedCopyName] = useState<string | null>(null);
  const [savedPairs, setSavedPairs] = useState<PocketPair[]>([]);
  const intentionalOverlaps = useMemo(() => livePocketPairs(savedPairs, committedCutouts), [savedPairs, committedCutouts]);
  const [keepBinSize, setKeepBinSize] = useState(false);
  const fixedBinSize = keepBinSize || !!spec.arbitrarySizeMm;
  const [restoredDestination, setRestoredDestination] = useState<string | null>(null);

  // One validation result drives both the canvas feedback and export gates,
  // including when the controls are collapsed or the mobile drawer is closed.
  const layoutIssues = useMemo(() => projectLayoutIssues({
    spec, cutouts, fingerHoles, shapes: library.shapes, materials,
  }), [spec, cutouts, fingerHoles, library.shapes, materials]);
  const revealIssue = (issue: ValidationIssue) => {
    const settings = issueSettingsTarget(issue.code, issue.snapLabel);
    if (settings) {
      setPanelOpen(true);
      const needsSnapEditing = issue.code === SNAP_LABEL_PART_ISSUE_CODE || issue.code === SNAP_LABEL_SOCKET_ISSUE_CODE;
      setSettingsSectionRequest(!experimentalEnabled && needsSnapEditing
        ? { id: "bin-settings-construction", focusId: "enable-snap-label-editing" } : { ...settings });
      return;
    }
    if (issue.surfaceTextIds?.length) {
      const id = issue.surfaceTextIds.find(id => id !== bin.selectedSurfaceTextId) ?? issue.surfaceTextIds[0];
      if (issue.code === "surface-text-thin-strokes") editSurfaceText(id);
      else positionTextFor(id);
      return;
    }
    if (issue.cutoutIds?.length) {
      dispatch({ type: "SET_VIEW_MODE", viewMode: "2d" });
      const next = issue.cutoutIds.find((id) => id !== bin.selectedCutoutId) ?? issue.cutoutIds[0];
      dispatch({ type: "SELECT_CUTOUT", id: next });
      if (issue.code === "pocket-depth-needed") {
        if (isMobile) setPanelOpen(false);
        setDepthRequest(request => request + 1);
      } else editSelectedPocket();
    } else {
      setPanelOpen(true);
      if (issue.fingerHoleIds?.length) {
        dispatch({ type: "SET_VIEW_MODE", viewMode: "2d" });
        dispatch({ type: "SELECT_FINGER_HOLE", id: issue.fingerHoleIds[0] });
        setSettingsSectionRequest({ id: "bin-settings-finger-holes" });
      } else {
        setSettingsSectionRequest({ id: "bin-settings-size" });
      }
    }
  };

  // Restore the saved project before anything else touches state; pending
  // consumption below is gated on `hydrated` so an arrival from the trace
  // workspace places into the *restored* layout, not the empty default.
  useEffect(() => {
    let cancelled = false;
    void loadProjectDoc().then(async (doc) => {
      if (cancelled) return;
      let saved: ProjectLibrarySnapshot;
      try {
        saved = await (browsing ? loadProjectLibrary(doc, { recover: false }) : loadProjectLibrary(doc));
      } catch (cause) {
        if (cancelled) return;
        saved = await loadProjectLibrary().catch(error => {
          if (!cancelled) setProjectLibraryError(error instanceof Error ? error.message : "The browser library could not be read.");
          return EMPTY_PROJECT_LIBRARY;
        });
        // A failed restore must never bind this older in-memory document to
        // another tab's current autosave target.
        saved = { ...saved, activeProjectId: null };
        if (cancelled) return;
        setProjectRestoreFailed(true);
        setSaveStatus("error");
        if (cause instanceof ProjectStorageConflictError) setConflict("banner");
        setSaveError(cause instanceof Error ? cause.message : "The saved project could not be recovered. Keep this page open and download a backup.");
        toast({ title: "Could not restore project to library",
          description: `${cause instanceof Error ? cause.message : String(cause)} Your current design is still open. Export it or save it with a new name to keep your work.`,
          variant: "destructive" });
      }
      if (cancelled) return;
      setProjectLibrary(saved);
      setProjectLibraryReady(true);
      if (browsing) {
        setBrowseDoc(doc);
        setSaveStatus(status => status === "error" ? status : "saved");
      }
      setRestoredDestination(projectDestinationKey(doc, saved.activeProjectId));
      const restoredName = saved.projects.find((project) => project.id === saved.activeProjectId)?.name;
      if (doc?.name && restoredName && restoredName !== doc.name) {
        toast({ title: "Project recovered",
          description: `Your latest work was saved as “${restoredName}”. The earlier library version is still available.` });
      }
      if (doc) {
        setFolderProject(saved.folderDraft ?? null);
        setDraftName(doc.name ?? null);
        setSavedPairs(doc.intentionalOverlaps ?? []);
        setKeepBinSize(doc.keepBinSize ?? false);
        if (!browsing) library.mergeShapes(doc.shapes, saved.activeProjectId);
        dispatch({
          type: "HYDRATE",
          materials: doc.materials,
          spec: doc.spec,
          cutouts: doc.cutouts,
          fingerHoles: doc.fingerHoles,
          history: doc.history,
          transformOrigins: doc.transformOrigins,
        });
      } else {
        dispatch({ type: "MARK_HYDRATED" });
      }
    }).catch(async cause => {
      if (cancelled) return;
      setProjectRestoreFailed(true);
      setSaveStatus("error");
      setSaveError(cause instanceof Error ? cause.message : "The saved project could not be read. Reload to retry; stored work has been kept intact.");
      // Keep the saved library available for backup even when the working copy
      // cannot be opened. Never hydrate or autosave the empty fallback design.
      try {
        const saved = await loadProjectLibrary();
        if (!cancelled) setProjectLibrary({ ...saved, activeProjectId: null });
      } catch (error) {
        if (!cancelled) setProjectLibraryError(error instanceof Error ? error.message : "The browser library could not be read.");
      }
      if (!cancelled) setProjectLibraryReady(true);
    });
    return () => {
      cancelled = true;
    };
    // Mount-only: the doc is read once per workspace visit.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const currentProjectName = useMemo(
    () =>
      projectLibrary.projects.find(
        (project) => project.id === projectLibrary.activeProjectId,
      )?.name ?? folderProject?.name ?? draftName ?? linkedCopyName,
    [projectLibrary, folderProject, draftName, linkedCopyName],
  );

  // Autosave everything the doc covers, debounced; suppressed until
  // hydration so the empty default never overwrites a real project.
  const saveProject = useMemo(() => createDebouncedProjectSaver(500, (success, error) => {
    const message = success ? null : error?.name === "QuotaExceededError"
      ? "Browser storage is full. Keep this page open and download a backup of your edits."
      : error?.message ?? "Could not save in this browser. Keep this page open and download a backup of your edits.";
    projectActivity?.saved(success, error instanceof ProjectStorageConflictError ? error : message ? new Error(message) : undefined, activityVisit);
    if (error instanceof ProjectStorageConflictError) setConflict("banner");
    setSaveStatus(success ? "saved" : "error");
    setSaveError(message);
  }), [projectActivity, activityVisit]);
  const currentProjectDoc = useMemo<ProjectDoc>(
    () => ({
      schemaVersion: PROJECT_SCHEMA_VERSION,
      ...(currentProjectName && !linkedCopyName ? { name: currentProjectName } : {}),
      keepBinSize,
      ...(intentionalOverlaps.length ? { intentionalOverlaps } : {}),
      materials,
      // A rejected arrival remains in the queue, outside the current project.
      shapes: browsing ? browseDoc?.shapes ?? [] : library.shapes.filter(shape => !library.pendingIds.includes(shape.id)
        || bin.history.stack.some(entry => entry.doc.cutouts.some(cutout => cutout.shapeId === shape.id))),
      ...committedDoc,
      history: bin.history,
      transformOrigins: retainTransformOrigins(bin.transformOrigins, bin.history.stack.map(e => e.doc)),
    }),
    [browsing, browseDoc, library.shapes, library.pendingIds, committedDoc, bin.history, bin.transformOrigins, currentProjectName, linkedCopyName, keepBinSize, intentionalOverlaps, materials],
  );
  const browserWorkingDoc = useMemo(() => folderProject && !projectLibrary.activeProjectId
    ? { ...currentProjectDoc, name: undefined } : currentProjectDoc,
  [currentProjectDoc, folderProject, projectLibrary.activeProjectId]);
  // The upgrade can switch a mounted editor without reloading the page.
  // Flush pending edits first. Persistence checks that the copy still matches.
  useEffect(() => {
    editor.current = {
      flush: async () => bin.hydrated && !projectBusy && !projectRestoreFailed && !conflict && await saveProject.flush(),
      adopt: (target, saved) => {
        saveProject.cancel();
        const draft = { ...currentProjectDoc, name: undefined };
        setProjectLibrary(saved);
        setFolderProject(target);
        setManagedProject(true);
        setFolderVersion(JSON.stringify(draft));
        setRestoredDestination(projectDestinationKey(draft, null));
        setActivityVisit(Symbol("Opened folder copy"));
      },
    };
    return () => { editor.current = null; };
  }, [editor, bin.hydrated, projectBusy, projectRestoreFailed, conflict, saveProject, currentProjectDoc]);
  const folderStatus = useMemo(() => {
    if (!folderProject && libraryStorage !== "folder") return undefined;
    const connected = !!activeFolderDraft && folderLibrary.canWrite;
    return {
      name: connected ? folderLibrary.folder?.name : undefined,
      confirmed: connected && !folderLibrary.pending.length && !newerFolderUpdate &&
        folderVersion === JSON.stringify({ ...currentProjectDoc, name: undefined }),
    };
  }, [activeFolderDraft, folderProject, folderLibrary.canWrite, folderLibrary.folder?.name, folderLibrary.pending.length,
    libraryStorage, newerFolderUpdate, folderVersion, currentProjectDoc]);
  const destinationKey = useMemo(() => projectDestinationKey(browserWorkingDoc, projectLibrary.activeProjectId), [browserWorkingDoc, projectLibrary.activeProjectId]);
  useEffect(() => {
    if (browsing || !bin.hydrated || projectBusy || projectRestoreFailed || conflict) return;
    setSaveStatus("saving");
    saveProject(browserWorkingDoc, projectLibrary.activeProjectId);
  }, [browsing, bin.hydrated, browserWorkingDoc, saveProject, projectLibrary.activeProjectId, projectBusy, projectRestoreFailed, conflict]);

  // An attempted switch can discover the conflict before autosave fires.
  // Offer recovery over the open dialog so the user can retry in place.
  const showConflict = useCallback((cause: unknown) => {
    if (browsing || !(cause instanceof ProjectStorageConflictError)) return false;
    saveProject.cancel();
    setSaveStatus("error");
    setSaveError(cause.message);
    setConflict("dialog");
    return true;
  }, [browsing, saveProject]);

  async function handleKeepBoth() {
    if (!conflict || projectBusy) return;
    setProjectBusy(true);
    saveProject.cancel();
    try {
      const recovered = await keepBothProjects(currentProjectDoc);
      // Keep the live editor and undo cursor intact. A later edit made while
      // the transaction was pending will autosave to the new ID only.
      setProjectLibrary(recovered.library);
      setProjectLibraryError(null);
      setFolderProject(null);
      setLinkedCopyName(null);
      setDraftName(recovered.project.name);
      setRestoredDestination(projectDestinationKey(recovered.doc, recovered.project.id));
      setProjectRestoreFailed(false);
      setConflict(null);
      setSaveError(null);
      setSaveStatus("saved");
      projectActivity?.saved(true, undefined, activityVisit, { submitted: currentProjectDoc, recovered });
      toast({ title: "Both versions kept", description: `Saved “${recovered.project.name}” in this browser’s library.` });
    } catch (cause) {
      setSaveStatus("error");
      const message = cause instanceof ProjectStorageConflictError ? "Projects changed again. Try Keep both again or download a backup."
        : (cause instanceof DOMException || cause instanceof Error) && cause.name === "QuotaExceededError" ? "Browser storage is full. Download a backup before closing this tab."
        : "Could not save a separate project. Keep this tab open and download a backup.";
      setSaveError(message);
      projectActivity?.saved(false, new Error(message), activityVisit, { submitted: currentProjectDoc });
    } finally {
      setProjectBusy(false);
    }
  }

  useEffect(() => {
    if (browsing && (!managedProject || projectBusy)) return;
    projectActivity?.publish({ folder: folderStatus, name: currentProjectName, activeProjectId: projectLibrary.activeProjectId,
      status: projectRestoreFailed ? "error" : !bin.hydrated ? "loading" : projectBusy ? "saving" : saveStatus,
      error: saveError, conflict: !!conflict, hasDocument: bin.hydrated, destinationKey }, bin.hydrated ? currentProjectDoc : null, activityVisit);
  }, [browsing, managedProject, projectActivity, folderStatus, currentProjectName, projectLibrary.activeProjectId, projectRestoreFailed, bin.hydrated, projectBusy, saveStatus, saveError, conflict, currentProjectDoc, activityVisit, destinationKey]);

  useEffect(() => {
    const flush = () => { void saveProject.flush(); };
    const onVisibilityChange = () => { if (document.visibilityState === "hidden") flush(); };
    window.addEventListener("pagehide", flush);
    document.addEventListener("visibilitychange", onVisibilityChange);
    return () => {
      window.removeEventListener("pagehide", flush);
      document.removeEventListener("visibilitychange", onVisibilityChange);
      flush();
    };
  }, [saveProject]);

  // Exports and autosaves use the same committed design/history snapshot.
  const exportProjectDoc = currentProjectDoc;
  const pendingDestinationChanged = library.pendingIds.some(id => {
    const target = library.pendingDestinations[id];
    return target && target.key !== restoredDestination;
  });

  const trace = useQueueTrace();
  const canPlaceTrace = !browsing && bin.hydrated && !projectRestoreFailed && !projectBusy && !pendingDestinationChanged;
  const addLastTrace = canPlaceTrace && trace.ready && !library.pendingIds.length && saveStatus !== "error" ? () => {
    // An unnamed draft's fingerprint changes with edits made since hydration.
    if (trace.queueTrace({ key: destinationKey, name: currentProjectName ?? "Untitled project" })) {
      setRestoredDestination(destinationKey);
      dispatch({ type: "SET_EDITOR_MODE", editorMode: "placement" });
    }
  } : null;

  // Only the shapes the layout references ride along to the worker.
  const layout = useMemo(() => {
    const referenced = new Set(cutouts.map((cutout) => cutout.shapeId));
    return {
      shapes: library.shapes.filter((shape) => referenced.has(shape.id)),
      cutouts,
      fingerHoles,
    };
  }, [library.shapes, cutouts, fingerHoles]);

  const committedLayout = useMemo(() => {
    const referenced = new Set(
      committedCutouts.map((cutout) => cutout.shapeId),
    );
    return {
      shapes: library.shapes.filter((shape) => referenced.has(shape.id)),
      cutouts: committedCutouts,
      fingerHoles: committedFingerHoles,
    };
  }, [library.shapes, committedCutouts, committedFingerHoles]);

  const measurementShapes = useMemo(() => new Map(layout.shapes.map(shape => [shape.id, shape])), [layout.shapes]);
  const measurementTop = resolvePocketDepth(spec, { mode: "through" }).infillTopZ;
  const profileOutlines = usePocketGeometry(layout.cutouts, measurementShapes, spec);
  const measurementOutlines = useMemo(() => {
    return layout.cutouts.flatMap((cutout) => {
      const shape = measurementShapes.get(cutout.shapeId);
      if (!shape) return [];
      const outline = cutout.profileBottom || hasRigidPocket(cutout) ? profileOutlines.get(cutout.id)?.opening
        ?? [] : placementFootprint(shape, cutout).outline;
      return outline.length ? [outline] : [];
    });
  }, [layout, measurementShapes, measurementTop, profileOutlines]);

  const measurementSplitBoundaries = useMemo(
    () => placedPocketSplitBoundaries(layout.cutouts, new Map(layout.shapes.map(shape => [shape.id, shape]))),
    [layout],
  );

  const activeSnap = activeSnapLabelSettings(spec);
  const snapPreviewAvailable = experimentalEnabled && !!activeSnap && !isJig;
  useEffect(() => {
    if (snapPreviewAvailable) setShowInstalledSnapLabels(true);
    else setSelectedSnapLabelIndex(null);
  }, [snapPreviewAvailable, destinationKey]);
  useEffect(() => {
    if (bin.selectedSurfaceTextId && !spec.surfaceTexts.some(label => label.id === bin.selectedSurfaceTextId)) {
      dispatch({ type: "SELECT_SURFACE_TEXT", id: null });
    }
  }, [bin.selectedSurfaceTextId, spec.surfaceTexts, dispatch]);
  const canPreviewInstalledSnapLabels = experimentalEnabled && !isJig && !!activeSnap?.labels.length;
  const {
    geometry,
    artworkMetrics,
    textGeometries,
    pocketFloorGeometry,
    stackingRimGeometry,
    raisedTopGeometry, recessFloorGeometry,
    labelBackgroundGeometry,
    lidGeometry, lidBandGeometry, lidPreviewError,
    installedSnapLabelGeometry,
    installedSnapLabelTextGeometry,
    hasPocketFloor,
    hasStackingRim,
    builtSpec,
    stats,
    statsAreStale,
    validationIssues: solidIssues = [],
    previewIsDraft,
    building,
    progress,
    error,
    retryPreview,
    buildOnce,
    buildFitCheck,
    buildSurfaceFitCheck,
  } = useBinGeometry(
    committedSpec,
    PREVIEW_QUALITY,
    committedLayout,
    section,
    { pocketFloorThicknessMm, stackingRimThicknessMm, borderWidthMm, colorDividerTops, colorSubBinLabelFrontEdges,
      labelBackgroundThicknessMm: labelBackgroundColor !== null ? labelBackgroundThicknessMm : undefined },
    { spec, layout, suspended: browsing, includeInstalledSnapLabels: canPreviewInstalledSnapLabels,
      gesture: spec !== committedSpec || cutouts !== committedCutouts || fingerHoles !== committedFingerHoles ? committedDoc : undefined },
  );

  // Deleted labels and disabled sockets no longer need stale issues. Exact wall errors replace
  // duplicate layout warnings without weakening the worker's export checks.
  const issues = distinctIssues(mergeValidationIssues(layoutIssues, solidIssues.filter(issue =>
    (!issue.surfaceTextIds?.length || issue.surfaceTextIds.some(id => spec.surfaceTexts.some(label => label.id === id)))
    && (issue.code !== "cutout-collapsed" || cutouts.some(c => issue.cutoutIds?.includes(c.id)))
    && (activeSnap !== undefined || (issue.code !== SNAP_LABEL_SOCKET_ISSUE_CODE && issue.code !== SNAP_LABEL_PART_ISSUE_CODE))
    && (!issue.snapLabel || issue.snapLabel.index < (activeSnap?.labels.length ?? 0)))).map(issue =>
      issue.code === "cutouts-require-solid-fill" ? { ...issue,
        message: (fingerHoles.length ? "Pockets and finger access need a solid interior." : "Pockets need a solid interior.")
          + " In Construction, choose Solid for pockets under Interior.",
        cutoutIds: cutouts.filter(pocket => pocket.role !== "hole").map(pocket => pocket.id),
        fingerHoleIds: fingerHoles.map(hole => hole.id) } : issue));
  // Filter only the editor presentation. Validation and export still receive all blockers.
  const warningPreferences = useHiddenWarnings(!bin.hydrated ? "" : folderProject
    ? JSON.stringify([folderProject.connectionId, folderProject.projectId])
    : destinationKey, activityVisit);
  const intentionalKeys = useMemo(() => intentionalWarningKeys(intentionalOverlaps), [intentionalOverlaps]);
  const suppressedKeys = useMemo(() => new Set([...intentionalKeys, ...warningPreferences.keys]), [intentionalKeys, warningPreferences.keys]);
  const visibleIssues = issues.filter(issue => !isHiddenWarning(issue, suppressedKeys));
  const hiddenIssues = issues.filter(issue => !isHiddenWarning(issue, intentionalKeys) && isHiddenWarning(issue, warningPreferences.keys));
  const saveIntentional = (items: readonly ValidationIssue[]) => {
    const pairs = items.filter(isPocketOverlap).map(issue => issue.cutoutIds);
    setSavedPairs(livePocketPairs([...intentionalOverlaps, ...pairs], committedCutouts));
    warningPreferences.forgetPairs(pairs);
  };
  const issueObjects = (issue: ValidationIssue) => [
    ...cutouts.filter(item => issue.cutoutIds?.includes(item.id)).map(item => pocketName(item, library.shapes.find(shape => shape.id === item.shapeId))),
    ...fingerHoles.flatMap((item, index) => issue.fingerHoleIds?.includes(item.id) ? [item.name ?? `Finger access ${index + 1}`] : []),
    ...spec.surfaceTexts.filter(item => issue.surfaceTextIds?.includes(item.id)).map(item => surfaceTextName(item)),
  ].join(" · ");
  const invalidSurfaceTextIds = new Set(issues.flatMap(issue => issue.severity === "error" ? issue.surfaceTextIds ?? [] : []));
  const editablePockets = useMemo(() => cutouts.flatMap(cutout => {
    const shape = library.shapes.find(shape => shape.id === cutout.shapeId);
    return shape ? [{ cutout, shape }] : [];
  }), [cutouts, library.shapes]);

  // Preview state belongs to the visit. Switching positions never rebuilds
  // the model, mutates the project or adds anything to an export.
  const hasLid = !!spec.recessedBorder?.lid && !!recessedBorder(spec)?.hasBand;
  const lidAvailable = hasLid && !!lidGeometry && viewMode === "3d";
  useEffect(() => { setLidView("off"); }, [activityVisit, hasLid, viewMode]);
  const shownLid = lidAvailable && lidView !== "off" ? lidGeometry : null;
  // Lift the entire guide clear of the rim, including deep channels.
  const lidLift = lidView === "lifted" && shownLid
    ? (recessedBorder(builtSpec ?? committedSpec)?.channelDepth ?? 0) + 30 : 0;

  // Keep the camera matched to the mesh that is actually on screen. If the
  // requested dimensions change, the old mesh and framing stay untouched
  // until the worker delivers their replacement together.
  const builtDimensions = useMemo(
    () => binDimensionsMm(builtSpec ?? committedSpec),
    [builtSpec, committedSpec],
  );
  const fitSize = useMemo(() => {
    return {
      widthMm: builtDimensions.widthMm,
      lengthMm: builtDimensions.lengthMm,
      heightMm: Math.max(builtDimensions.totalHeightMm,
        (shownLid?.boundingBox?.max.z ?? 0) + lidLift + pegBottomExtensionMm(builtSpec ?? committedSpec)),
      bottomZMm: -pegBottomExtensionMm(builtSpec ?? committedSpec),
    };
  }, [builtDimensions, builtSpec, committedSpec, shownLid, lidLift]);

  const connected = useMemo(() => hasBorderConnection(spec, cutouts,
    new Map(library.shapes.map(shape => [shape.id, shape]))), [spec, cutouts, library.shapes]);
  const handleAutoArrange = useCallback(() => {
    if ([...cutouts, ...fingerHoles].some(object => object.placementGroup)) return;
    const shapesById = new Map(library.shapes.map((shape) => [shape.id, shape]));
    const result = autoArrangeLayout(
      cutouts,
      shapesById,
      spec.lip,
      spec.gridPitch,
      fingerHoles,
      spec,
      fixedBinSize ? spec : undefined,
    );
    if (!result) return;
    dispatch({
      type: "REPLACE_LAYOUT",
      operation: "auto-arrange",
      cutouts: result.cutouts,
      gridX: result.gridX,
      gridY: result.gridY,
      // Rearranging tools must not silently convert the bin into an irregular
      // footprint. That remains an explicit Layout editing operation.
      footprint: fixedBinSize ? spec.footprint : { kind: "rectangle" },
      historyLabel: "Auto-arrange tool pockets",
    });
    if (result.overflow) {
      toast({
        title: "Does not fit",
        description: fixedBinSize ? "The bin size is fixed. Adjust the highlighted pockets or increase the bin size." : "Even the largest bin cannot hold this arrangement.",
        variant: "destructive",
      });
    }
  }, [cutouts, fingerHoles, library.shapes, spec.lip, spec.gridPitch, dispatch, toast, fixedBinSize, spec]);

  const handleExportLayout = useCallback(
    async (format: "dxf" | "svg") => {
      try {
        const { spec, cutouts, fingerHoles, shapes } = exportProjectDoc;
        const shapesById = new Map(shapes.map((shape) => [shape.id, shape]));
        const jig = format === "svg" && Boolean(spec.pegBottom);
        const baseName = exportBaseName(exportProjectDoc.spec, currentProjectName, jig ? "ultim8-jig-layout" : "layout");
        const model = format === "dxf"
          ? new Blob([await generateLayoutDXF(spec, cutouts, shapesById, fingerHoles)], { type: "application/dxf" })
          : new Blob([await (jig ? generateUltim8JigSVG : generateLayoutSVG)(spec, cutouts, shapesById, fingerHoles)], { type: "image/svg+xml" });
        downloadBlob(model, `${baseName}.${format}`);
      } catch (error) {
        toast({ title: "Layout export failed", description: error instanceof Error ? error.message : String(error), variant: "destructive" });
      }
    },
    [exportProjectDoc, currentProjectName, toast],
  );

  const handleExportProject = useCallback(() => {
    const project = prepareProjectExport(currentProjectDoc, currentProjectName);
    downloadBlob(
      project.backup,
      `${project.baseName}.pocketry.json`,
    );
    toast({
      title: "Backup exported",
      description: "Created a portable Pocketry JSON backup.",
    });
  }, [currentProjectDoc, currentProjectName, toast]);

  const exportCompactProject = useCallback((doc: ProjectDoc, name: string) => {
    const project = prepareProjectExport(withoutProjectHistory(doc), name, "compact");
    if (project.backup.size > PROJECT_FILE_MAX_BYTES) throw new Error("The compact project is still too large for a portable backup.");
    downloadBlob(project.backup, `${project.baseName}.pocketry.json`);
    toast({ title: "Compact copy exported" });
  }, [toast]);

  const handleExportCompactProject = useCallback(async (projectId: string) => {
    setProjectBusy(true);
    try {
      const { doc, name } = await readSavedProject(projectId);
      exportCompactProject(doc, name);
    } catch (cause) {
      toast({ title: "Could not export compact copy", description: cause instanceof Error ? cause.message : undefined, variant: "destructive" });
    } finally {
      setProjectBusy(false);
    }
  }, [exportCompactProject, toast]);

  const handleExportLibrary = useCallback(async (omitHistory = false) => {
    setProjectBusy(true);
    try {
      const draft = bin.hydrated ? currentProjectDoc : undefined;
      let backup: LibraryBackup | undefined;
      if (libraryStorage === "folder") backup = await folderLibrary.exportBackup(omitHistory);
      else if (omitHistory) backup = await exportProjectLibrary(draft, { omitHistory: true });
      else backup = await exportProjectLibrary(draft);
      if (!backup) throw new Error("Open Library to check the local folder before exporting again.");
      const file = new Blob([JSON.stringify(backup, null, libraryStorage === "folder" || omitHistory ? undefined : 2)], { type: "application/json" });
      if (omitHistory && libraryStorage === "browser" && (file.size > LIBRARY_FILE_MAX_BYTES || !withinImportLimits(backup, true))) {
        throw new Error("The compact library is still too large for a portable backup. Export projects individually.");
      }
      downloadBlob(
        file,
        `pocketry-library-${omitHistory ? "compact-" : ""}${new Date().toISOString().replace(/[:.]/g, "-")}.json`,
      );
      toast({ title: omitHistory ? "Compact library exported" : "Library exported", description: `${backup.projects.length} named designs exported as JSON.` });
    } catch (cause) {
      toast({ title: "Could not export library", description: cause instanceof Error ? cause.message : "The library could not be read.", variant: "destructive" });
    } finally {
      setProjectBusy(false);
    }
  }, [currentProjectDoc, bin.hydrated, toast, libraryStorage, folderLibrary]);

  const handleImportLibrary = useCallback(async (file: File, mode: LibraryImportMode): Promise<boolean> => {
    setProjectBusy(true);
    if (mode === "replace") saveProject.cancel();
    try {
      let input: unknown;
      try {
        input = await readImportJson(file, true);
      } catch (cause) {
        if (cause instanceof Error && cause.message === IMPORT_LIMIT_ERROR) throw cause;
        throw new Error("The file could not be read as JSON. No designs were imported.");
      }
      if (libraryStorage === "folder") {
        const imported = await folderLibrary.importBackup(input);
        if (imported === undefined) throw new Error("Open Library to check the local folder before importing again.");
        toast({ title: "Library imported into local folder", description: `${imported} projects added.` });
        return true;
      }
      const result = await importProjectLibrary(input, mode, mode === "replace" ? currentProjectDoc : undefined);
      setProjectLibrary(result.library);
      if (mode === "replace") { setManagedProject(true); setDraftName(null); setLinkedCopyName(null); setFolderProject(null); }
      toast({
        title: mode === "replace" ? "Library replaced" : "Library imported",
        description: mode === "replace"
          ? `${result.imported} designs imported. Your current design is still open as an unnamed draft.`
          : `${result.imported} designs added, ${result.upgraded} upgraded, ${result.renamed} renamed.`,
      });
      return true;
    } catch (cause) {
      toast({ title: "Could not import library", description: cause instanceof Error ? cause.message : "No designs were imported.", variant: "destructive" });
      return false;
    } finally {
      setProjectBusy(false);
    }
  }, [toast, saveProject, currentProjectDoc, libraryStorage, folderLibrary]);

  /** Save while the outgoing named project still owns the autosave target. */
  const saveBeforeReplacingProject = useCallback(async () => {
    saveProject.cancel();
    // Once a conflict is visible, require an explicit recovery decision even
    // if another tab has since undone its edit and restored our old snapshot.
    if (conflict) throw new ProjectStorageConflictError();
    if (!projectLibrary.activeProjectId) return;
    const result = await saveProjectDocResult(browserWorkingDoc, projectLibrary.activeProjectId);
    setSaveStatus(result.success ? "saved" : "error");
    if (!result.success) {
      if (result.error instanceof ProjectStorageConflictError) throw result.error;
      setSaveError("Your current changes could not be saved. Keep this page open and download a backup before switching projects.");
      throw new Error("Your current changes could not be saved. The current project has been kept open.");
    }
  }, [saveProject, browserWorkingDoc, projectLibrary.activeProjectId, conflict]);

  const loadFolderProject = useCallback(async (document: ProjectDoc, target: FolderDraft) => {
    const draft = { ...document, name: undefined };
    const saved = await saveFolderDraft(draft, target);
    setProjectLibrary(saved);
    setFolderProject(target);
    setFolderVersion(JSON.stringify(draft));
    setActivityVisit(Symbol("Opened folder project"));
    setDraftName(null);
    setLinkedCopyName(null);
    setSavedPairs(draft.intentionalOverlaps ?? []);
    setKeepBinSize(draft.keepBinSize ?? false);
    library.replaceShapes(draft.shapes, true);
    setRestoredDestination(projectDestinationKey(draft, null));
    dispatch({
      type: "HYDRATE", materials: draft.materials, spec: draft.spec,
      cutouts: draft.cutouts, fingerHoles: draft.fingerHoles,
      history: draft.history, transformOrigins: draft.transformOrigins,
    });
    setSection(null);
    setSaveStatus("saved");
    setSaveError(null);
    setProjectRestoreFailed(false);
  }, [library, dispatch]);

  const handleOpenFolderProject = async (document: ProjectDoc, target: FolderDraft) => {
    setProjectBusy(true);
    try {
      await saveBeforeReplacingProject();
      await loadFolderProject(document, target);
      toast({ title: "Folder project opened", description: target.name });
    } finally {
      setProjectBusy(false);
    }
  };

  const recordFolderSave = useCallback(async (target: FolderDraft, match: FolderDraftMatch) => {
    const draft = { ...currentProjectDoc, name: undefined };
    if ("base" in match && !await saveProject.flush()) throw new Error("The current draft could not be saved in this browser.");
    const saved = await advanceFolderDraft(target, match);
    if (!saved) return;
    setProjectLibrary(saved);
    setFolderProject(target);
    setFolderVersion(JSON.stringify(draft));
    setManagedProject(true);
    setDraftName(null);
    setLinkedCopyName(null);
    setRestoredDestination(projectDestinationKey(draft, null));
    setProjectRestoreFailed(false);
  }, [currentProjectDoc, saveProject]);

  const saveWorkingFolderDraft = useCallback((name: string, base: FolderDraft | null) =>
    folderLibrary.save(currentProjectDoc, name, base, recordFolderSave, requestId => prepareFolderSave(currentProjectDoc, requestId)),
  [currentProjectDoc, folderLibrary, recordFolderSave]);

  const handleImportProject = useCallback(
    async (input: ProjectDoc, source?: "sample", saveDraft = false): Promise<boolean> => {
      setProjectBusy(true);
      try {
        if (source === "sample" && (projectRestoreFailed || !bin.hydrated || library.pendingIds.length)) {
          throw new Error("Check the current project and any waiting tools before opening a sample.");
        }
        await saveBeforeReplacingProject();
        if (libraryStorage === "folder") {
          if (saveDraft && !folderStatus?.confirmed) {
            const saved = await saveWorkingFolderDraft(currentProjectName || "Untitled project", folderProject);
            if (!saved) throw new Error("Check your local folder in Library. Your current project is still open.");
          }
          const target = await folderLibrary.save(input, input.name ?? "Imported project", null,
            target => loadFolderProject({ ...input, name: target.name }, target));
          if (!target) throw new Error("Open Library to check the local folder before importing again.");
          if (source === "sample") toast({ title: "Sample copy saved to local folder", description: target.name });
          return true;
        }
        const opened = saveDraft
          ? await importProjectToLibrary(input, currentProjectDoc)
          : await importProjectToLibrary(input);
        const { doc } = opened;
        setFolderProject(null);
        setActivityVisit(Symbol("Imported project"));
        setSaveStatus("saved");
        setSaveError(null);
        setDraftName(null);
        setLinkedCopyName(null);
        setSavedPairs(doc.intentionalOverlaps ?? []);
        setKeepBinSize(doc.keepBinSize ?? false);
        library.replaceShapes(doc.shapes, true);
        setRestoredDestination(projectDestinationKey(doc, opened.library.activeProjectId));
        dispatch({
          type: "HYDRATE",
          materials: doc.materials,
          spec: doc.spec,
          cutouts: doc.cutouts,
          fingerHoles: doc.fingerHoles,
          history: doc.history,
          transformOrigins: doc.transformOrigins,
        });
        setSection(null);
        setProjectLibrary(opened.library);
        setProjectRestoreFailed(false);
        const summary = source === "sample" && doc.spec.fill === "none" ? hollowBinSummary(doc.spec)
          : `${doc.shapes.length} shape${doc.shapes.length === 1 ? "" : "s"}, ${doc.cutouts.length} pocket${doc.cutouts.length === 1 ? "" : "s"}`;
        toast({
          title: source === "sample" ? "Sample copy saved to Library" : "Backup imported",
          description: `${summary}. Saved to your library and opened as “${doc.name}”.`,
        });
        return true;
      } catch (cause) {
        if (showConflict(cause)) return false;
        toast({
          title: source === "sample" ? "Could not open sample" : "Could not import backup",
          description: cause instanceof Error ? cause.message : String(cause),
          variant: "destructive",
        });
        return false;
      } finally {
        setProjectBusy(false);
      }
    },
    [library, dispatch, saveBeforeReplacingProject, showConflict, toast, libraryStorage, folderLibrary, loadFolderProject,
      currentProjectDoc, currentProjectName, folderProject, folderStatus, saveWorkingFolderDraft, bin.hydrated, projectRestoreFailed],
  );

  /** Open a URL design as an unnamed working copy, leaving saved projects alone. */
  const handleOpenLinkedProject = useCallback(async (input: ProjectDoc, name: string): Promise<boolean> => {
    setProjectBusy(true);
    try {
      await saveBeforeReplacingProject();
      const opened = await openLinkedProjectCopy(input);
      const { doc } = opened;
      setFolderProject(null);
      setActivityVisit(Symbol("Linked project copy"));
      setSaveStatus("saved");
      setSaveError(null);
      setDraftName(null);
      setLinkedCopyName(name);
      setSavedPairs(doc.intentionalOverlaps ?? []);
      setKeepBinSize(doc.keepBinSize ?? false);
      library.replaceShapes(doc.shapes, true);
      setRestoredDestination(projectDestinationKey(doc, null));
      dispatch({
        type: "HYDRATE", materials: doc.materials, spec: doc.spec,
        cutouts: doc.cutouts, fingerHoles: doc.fingerHoles,
        history: doc.history, transformOrigins: doc.transformOrigins,
      });
      setSection(null);
      setProjectLibrary(opened.library);
      setProjectRestoreFailed(false);
      toast({ title: "Editable copy opened", description: `“${name}” is ready to edit. Save it to your library when you’re ready.` });
      return true;
    } catch (cause) {
      if (showConflict(cause)) return false;
      toast({ title: "Could not open linked design", description: cause instanceof Error ? cause.message : String(cause), variant: "destructive" });
      return false;
    } finally {
      setProjectBusy(false);
    }
  }, [library, dispatch, saveBeforeReplacingProject, showConflict, toast]);

  const handleNewProject = useCallback(async (saveDraftName?: string, fixture = false): Promise<boolean> => {
    const defaults = ultim8Defaults(INITIAL_BIN_SPEC, DEFAULT_ULTIM8_BODY_THICKNESS_MM, DEFAULT_BIN_MATERIALS.binColor, DEFAULT_ULTIM8_FOOTPRINT_MM);
    const doc: ProjectDoc = {
      schemaVersion: PROJECT_SCHEMA_VERSION,
      shapes: [],
      spec: fixture ? parseBinSpec({ ...INITIAL_BIN_SPEC, ...defaults.patch }) : INITIAL_BIN_SPEC,
      ...(fixture ? { materials: { ...DEFAULT_BIN_MATERIALS, ...defaults.materialPatch } } : {}),
      cutouts: [],
      fingerHoles: [],
    };
    setProjectBusy(true);
    try {
      await saveBeforeReplacingProject();
      const saveDraftToFolder = saveDraftName !== undefined && libraryStorage === "folder";
      if (saveDraftToFolder) {
        const target = await saveWorkingFolderDraft(saveDraftName, folderProject);
        if (!target) throw new Error("Open Library to check the local folder before starting a new project.");
      }
      const saved = saveDraftName === undefined || saveDraftToFolder ? await startNewProject(doc)
        : await startNewProject(doc, { doc: currentProjectDoc, name: saveDraftName });
      setFolderProject(null);
      setActivityVisit(Symbol("New project"));
      setSaveStatus("saved");
      setSaveError(null);
      setDraftName(null);
      setLinkedCopyName(null);
      setSavedPairs([]);
      setKeepBinSize(false);
      library.replaceShapes([], true);
      setRestoredDestination(projectDestinationKey(doc, saved.activeProjectId));
      dispatch({
        type: "HYDRATE",
        materials: doc.materials,
        spec: doc.spec,
        cutouts: doc.cutouts,
        fingerHoles: doc.fingerHoles,
        history: doc.history,
        transformOrigins: doc.transformOrigins,
      });
      setSection(null);
      setProjectLibrary(saved);
      setProjectRestoreFailed(false);
      toast({
        title: "New project ready",
        description: saveDraftName === undefined ? "Ready for a new design." : `Your draft was saved as “${saveDraftName.trim()}” ${saveDraftToFolder ? "in the local folder" : "in this browser’s library"}.`,
      });
      return true;
    } catch (cause) {
      if (showConflict(cause)) return false;
      toast({
        title: "Could not start project",
        description: cause instanceof Error ? cause.message : String(cause),
        variant: "destructive",
      });
      return false;
    } finally {
      setProjectBusy(false);
    }
  }, [library, dispatch, saveBeforeReplacingProject, showConflict, currentProjectDoc, toast, libraryStorage, saveWorkingFolderDraft, folderProject]);

  /** Persist the exact fixture destination before Trace unmounts the designer. */
  const traceFixture = async (): Promise<void> => {
    if (browsing || !bin.hydrated || projectBusy || projectRestoreFailed) return;
    setProjectBusy(true);
    saveProject.cancel();
    try {
      if (!await saveProjectDoc(browserWorkingDoc, projectLibrary.activeProjectId)) throw new Error("Could not save this fixture. Keep it open and try again.");
      navigate("/");
    } catch (cause) {
      toast({ title: "Could not open Trace", description: cause instanceof Error ? cause.message : String(cause), variant: "destructive" });
    } finally { setProjectBusy(false); }
  };

  const handleResumeFolderSave = async (intent: FolderIntent) => {
    setProjectBusy(true);
    try {
      await folderLibrary.resume(intent, async (target, draft) => {
        if ("base" in draft && (folderProject?.connectionId !== draft.base.connectionId ||
          folderProject.projectId !== draft.base.projectId || folderProject.revision !== draft.base.revision)) return;
        await recordFolderSave(target, draft);
      });
    } finally { setProjectBusy(false); }
  };

  const handleSaveProject = useCallback(async (name: string, asNew = false): Promise<boolean> => {
    setProjectBusy(true);
    saveProject.cancel();
    try {
      if (conflict) throw new ProjectStorageConflictError();
      if (libraryStorage === "folder") {
        const target = await saveWorkingFolderDraft(name, asNew ? null : folderProject);
        if (!target) return false;
        setLinkedCopyName(null);
        toast({ title: "Project saved to local folder" });
        return true;
      }
      const saved = await saveProjectToLibrary(
        currentProjectDoc,
        name,
        projectLibrary.activeProjectId,
      );
      setProjectLibrary(saved);
      setManagedProject(true);
      setLinkedCopyName(null);
      setFolderProject(null);
      setRestoredDestination(projectDestinationKey(currentProjectDoc, saved.activeProjectId));
      setProjectRestoreFailed(false);
      toast({
        title: "Project saved",
        description: "It will keep updating automatically in this browser’s library.",
      });
      return true;
    } catch (cause) {
      if (showConflict(cause)) return false;
      toast({
        title: "Could not save project",
        description: cause instanceof Error ? cause.message : String(cause),
        variant: "destructive",
      });
      return false;
    } finally {
      setProjectBusy(false);
    }
  }, [currentProjectDoc, projectLibrary.activeProjectId, saveProject, conflict, showConflict, toast, libraryStorage, saveWorkingFolderDraft, folderProject]);

  const handleDuplicateProject = useCallback(async (projectId: string): Promise<string | null> => {
    setProjectBusy(true);
    try {
      const copied = await duplicateProjectInLibrary(projectId, currentProjectDoc);
      setProjectLibrary(copied.library);
      toast({ title: "Project duplicated", description: copied.project.name });
      return copied.project.id;
    } catch (cause) {
      toast({
        title: "Could not duplicate project",
        description: cause instanceof Error ? cause.message : String(cause),
        variant: "destructive",
      });
      return null;
    } finally {
      setProjectBusy(false);
    }
  }, [currentProjectDoc, toast]);

  const handleRenameProject = useCallback(async (projectId: string, name: string): Promise<boolean> => {
    setProjectBusy(true);
    const active = projectId === projectLibrary.activeProjectId;
    if (active) saveProject.cancel();
    try {
      const saved = active
        ? await saveProjectToLibrary(currentProjectDoc, name, projectId)
        : await renameProjectInLibrary(projectId, name);
      setProjectLibrary(saved);
      if (active) { setManagedProject(true); setProjectRestoreFailed(false); }
      toast({ title: "Project renamed" });
      return true;
    } catch (cause) {
      toast({
        title: "Could not rename project",
        description: cause instanceof Error ? cause.message : String(cause),
        variant: "destructive",
      });
      return false;
    } finally {
      setProjectBusy(false);
    }
  }, [currentProjectDoc, projectLibrary.activeProjectId, saveProject, toast]);

  const handleOpenProject = useCallback(async (projectId: string): Promise<boolean> => {
    setProjectBusy(true);
    try {
      await saveBeforeReplacingProject();
      const opened = await openProjectFromLibrary(projectId);
      setFolderProject(null);
      setActivityVisit(Symbol("Opened project"));
      setSaveStatus("saved");
      setSaveError(null);
      setDraftName(opened.project.name);
      setLinkedCopyName(null);
      setSavedPairs(opened.doc.intentionalOverlaps ?? []);
      setKeepBinSize(opened.doc.keepBinSize ?? false);
      library.replaceShapes(opened.doc.shapes, true);
      setRestoredDestination(projectDestinationKey(opened.doc, opened.library.activeProjectId));
      dispatch({
        type: "HYDRATE",
        materials: opened.doc.materials,
        spec: opened.doc.spec,
        cutouts: opened.doc.cutouts,
        fingerHoles: opened.doc.fingerHoles,
        history: opened.doc.history,
        transformOrigins: opened.doc.transformOrigins,
      });
      setSection(null);
      setProjectLibrary(opened.library);
      setProjectRestoreFailed(false);
      toast({
        title: "Project opened",
        description: `“${opened.project.name}” will resume here automatically.`,
      });
      return true;
    } catch (cause) {
      if (showConflict(cause)) return false;
      toast({
        title: "Could not open project",
        description: cause instanceof Error ? cause.message : String(cause),
        variant: "destructive",
      });
      return false;
    } finally {
      setProjectBusy(false);
    }
  }, [library, dispatch, saveBeforeReplacingProject, showConflict, toast]);

  const handleDeleteProject = useCallback(
    async (projectId: string): Promise<boolean> => {
      if (projectId === projectLibrary.activeProjectId) return false;
      setProjectBusy(true);
      try {
        const saved = await deleteProjectFromLibrary(projectId);
        setProjectLibrary(saved);
        toast({
          title: "Removed from library",
          description: "The named library copy was removed.",
        });
        return true;
      } catch (cause) {
        toast({
          title: "Could not remove project",
          description: cause instanceof Error ? cause.message : String(cause),
          variant: "destructive",
        });
        return false;
      } finally {
        setProjectBusy(false);
      }
    },
    [projectLibrary.activeProjectId, toast],
  );

  const handleRefreshProjects = useCallback(() => {
    void loadProjectLibrary().then(saved => {
      // Listing saved entries must not switch this tab's open document.
      setProjectLibrary(current => ({ ...saved, activeProjectId: current.activeProjectId }));
      setProjectLibraryError(null);
    }).catch(cause => setProjectLibraryError(cause instanceof Error ? cause.message : "The browser library could not be read. Try again."));
  }, []);

  // Cmd/Ctrl+Z undoes, Shift+Cmd/Ctrl+Z (or Ctrl+Y) redoes — guarded against
  // text inputs so the shortcuts don't eat form editing.
  useEffect(() => {
    if (browsing) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (shownLid && canHandleCanvasShortcut(event)) {
        if (event.key === "Escape") setLidView("off");
        if (event.key === "Delete" || event.key === "Backspace" ||
          ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === "d")) {
          event.preventDefault();
          return;
        }
      }
      if (viewMode === "3d" && canHandleCanvasShortcut(event)
        && !event.ctrlKey && !event.metaKey && !event.altKey && (event.key === "Delete" || event.key === "Backspace")) {
        if (bin.selectedSurfaceTextId) {
          event.preventDefault();
          dispatch({ type: "PATCH_SPEC", patch: { surfaceTexts: spec.surfaceTexts.filter(label => label.id !== bin.selectedSurfaceTextId) }, historyLabel: "Remove surface text" });
          return;
        }
        if (bin.selection.length) {
          event.preventDefault(); dispatch({ type: "REMOVE_SELECTION" }); return;
        }
      }
      if (!(event.metaKey || event.ctrlKey)) return;
      if (!canHandleCanvasShortcut(event) || event.altKey) return;
      const key = event.key.toLowerCase();
      if (key === "d" && bin.editorMode === "placement" && bin.selection.length) {
        dispatch({ type: "DUPLICATE_SELECTION", ids: bin.selection.map(source => ({ source, id: crypto.randomUUID() })) });
        event.preventDefault(); return;
      }
      if (key === "z") {
        dispatch({ type: event.shiftKey ? "REDO" : "UNDO" });
        event.preventDefault();
      } else if (key === "y") {
        dispatch({ type: "REDO" });
        event.preventDefault();
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [browsing, dispatch, inspectorPrototype, viewMode, shownLid, bin.selection, bin.selectedSurfaceTextId, bin.editorMode, spec.surfaceTexts]);

  // Downloads and Prusa transfers use the same print-quality geometry and bytes.
  const buildModel = useCallback(async (model: ReturnType<typeof prepareModelExport>, omitArtworkIds?: readonly string[]) => {
    const bytes = model.serialize(await buildOnce(EXPORT_QUALITY, omitArtworkIds ? {...model.options,omitArtworkIds} : model.options));
    return new Blob([bytes], {
      type: model.extension === "3mf" ? "model/3mf" : "application/octet-stream",
    });
  }, [buildOnce]);

  const handleExport = useCallback(
    async (format: ModelFormat, omitArtworkIds?: readonly string[]) => {
      setExporting(true);
      try {
        const model = prepareModelExport(exportProjectDoc, format);
        const baseName = exportBaseName(exportProjectDoc.spec, currentProjectName, model.variant);
        downloadBlob(await buildModel(model, omitArtworkIds), `${baseName}.${model.extension}`);
        recordPrintablesExport();
        toast({
          title: omitArtworkIds?.length ? "Saved without selected artwork" : "Saved",
          description: `Exported ${exportProjectDoc.spec.pegBottom ? "fixture" : "bin"} ${model.label} as ${model.displayFormat}.`,
        });
      } catch (cause) {
        if (!(cause instanceof WorkerCancelledError)) {
          toast({
            title: "Export failed",
            description: cause instanceof Error ? cause.message : String(cause),
            variant: "destructive",
          });
        }
      } finally {
        setExporting(false);
      }
    },
    [exportProjectDoc, currentProjectName, buildModel, toast],
  );

  const handleExportSnapLabels = useCallback(async () => {
    setExporting(true);
    try {
      const result = await buildOnce(EXPORT_QUALITY);
      const labelErrors = result.validationIssues?.filter(issue => issue.severity === "error"
        && issue.code === SNAP_LABEL_PART_ISSUE_CODE) ?? [];
      if (labelErrors.length) throw new Error(labelErrors.map(issue => issue.message).join("\n"));
      const labels = result.snapLabelMeshes ?? [];
      if (!labels.length) throw new Error("Add printable snap-in labels in Surface text first.");
      const baseName = exportBaseName(exportProjectDoc.spec, currentProjectName, "snap-labels");
      const bytes = writeSnapLabelModel(labels, (exportProjectDoc.spec.textColor ?? edgeBandColor) as `#${string}`);
      downloadBlob(new Blob([bytes], { type: "model/3mf" }), `${baseName}.3mf`);
      toast({ title: "Saved", description: `Exported ${labels.length} separate snap-in label${labels.length === 1 ? "" : "s"} as 3MF.` });
    } catch (cause) {
      if (!(cause instanceof WorkerCancelledError)) toast({ title: "Export failed",
        description: cause instanceof Error ? cause.message : String(cause), variant: "destructive" });
    } finally {
      setExporting(false);
    }
  }, [buildOnce, exportProjectDoc, currentProjectName, edgeBandColor, toast]);

  // Only local downloads pass a descriptive STL header. The default header
  // keeps the user's tool and project names out of files sent to Prusa.
  const buildFitModel = useCallback(async (request: FitTestRequest, localHeader?: string) => {
    const result = request.kind === "surface"
      ? await buildSurfaceFitCheck(request.thicknessMm, EXPORT_QUALITY, request.style)
      : await buildFitCheck(request.shape, request.cutout, request.thicknessMm, EXPORT_QUALITY);
    if ("pieceCount" in result && typeof result.pieceCount === "number" && result.pieceCount > 1 &&
        !window.confirm(`This surface fit test prints as ${result.pieceCount} separate pieces. The test omits the bin base. Continue?`)) {
      throw new WorkerCancelledError();
    }
    return new Blob([writeBinarySTL(result.mesh, localHeader)], { type: localHeader ? "application/octet-stream" : "model/stl" });
  }, [buildFitCheck, buildSurfaceFitCheck]);

  const handleExportFitCheck = useCallback(
    async (cutoutId: string, depthMm: number) => {
      const cutout = exportProjectDoc.cutouts.find((candidate) => candidate.id === cutoutId);
      const shape = cutout
        ? library.shapes.find((candidate) => candidate.id === cutout.shapeId)
        : null;
      if (!cutout || !shape) {
        toast({
          title: "Fit template unavailable",
          description: "Select a tool pocket before exporting its fit template.",
          variant: "destructive",
        });
        return;
      }

      setExporting(true);
      try {
        const depthLabel = String(depthMm);
        const baseName = exportBaseName(
          exportProjectDoc.spec,
          currentProjectName,
          `${exportFilePart(pocketName(cutout, shape)) || "tool"}-fit-template-${depthLabel}mm`,
        );
        const stl = await buildFitModel(
          { kind: "template", shape, cutout, thicknessMm: depthMm },
          `${pocketName(cutout, shape)} fit template ${depthLabel} mm`,
        );
        downloadBlob(stl, `${baseName}.stl`);
        toast({
          title: "Fit template saved",
          description: `Exported “${pocketName(cutout, shape)}” as a ${depthLabel} mm filled outline.`,
        });
      } catch (cause) {
        if (!(cause instanceof WorkerCancelledError)) {
          toast({
            title: "Fit template export failed",
            description: cause instanceof Error ? cause.message : String(cause),
            variant: "destructive",
          });
        }
      } finally {
        setExporting(false);
      }
    },
    [buildFitModel, exportProjectDoc, currentProjectName, library.shapes, toast],
  );

  const handleExportSurfaceFitCheck = useCallback(
    async (thicknessMm: number, style: SurfaceFitCheckStyle) => {
      setExporting(true);
      try {
        const label = binSizeLabel(exportProjectDoc.spec);
        const thicknessLabel = String(thicknessMm);
        const baseName = exportBaseName(
          exportProjectDoc.spec,
          currentProjectName,
          style === "outline" ? `tool-outlines-${SURFACE_FIT_CHECK_OUTLINE_WIDTH_MM}mm-wide-${thicknessLabel}mm-thick`
            : `surface-fit-test-${thicknessLabel}mm`,
        );
        const stl = await buildFitModel(
          { kind: "surface", thicknessMm, style },
          `${label} ${style === "outline" ? "tool outlines" : "surface fit test"} ${thicknessLabel} mm`,
        );
        downloadBlob(stl, `${baseName}.stl`);
        toast({
          title: "Surface fit test saved",
          description: `Exported ${style === "outline" ? `${SURFACE_FIT_CHECK_OUTLINE_WIDTH_MM} mm wide tool outlines` : "the complete pocket-layout surface"} at ${thicknessLabel} mm thick.`,
        });
      } catch (cause) {
        if (!(cause instanceof WorkerCancelledError)) {
          toast({
            title: "Surface fit test export failed",
            description: cause instanceof Error ? cause.message : String(cause),
            variant: "destructive",
          });
        }
      } finally {
        setExporting(false);
      }
    },
    [buildFitModel, exportProjectDoc, currentProjectName, toast],
  );

  const projectControls = {
    onExportProject: handleExportProject,
    onImportProject: handleImportProject,
    onOpenLinkedProject: handleOpenLinkedProject,
    projectLibraryReady,
    projectBusy,
    activeProjectId: projectLibrary.activeProjectId,
    currentProjectName: currentProjectName,
    projects: projectLibrary.projects,
    onSaveProject: handleSaveProject,
    onRenameProject: handleRenameProject,
    onDuplicateProject: handleDuplicateProject,
    onOpenProject: handleOpenProject,
    onDeleteProject: handleDeleteProject,
    onRefreshProjects: handleRefreshProjects,
    libraryStorage: {
      mode: libraryStorage, choose: setLibraryStorage, refresh: folderLibrary.refresh,
      folderSupported: folderLibrary.supported,
      folderName: folderLibrary.canWrite ? folderLibrary.folder?.name : undefined,
      folderHasProjects: folderLibrary.projects.length > 0,
      legacyFolder: folderLibrary.legacyFolder,
      canSave: folderLibrary.canWrite && !folderLibrary.legacyFolder && folderLibrary.pending.length === 0,
      busy: folderLibrary.busy, error: folderLibrary.error,
      staleFolderBase: !!folderProject && !!folderLibrary.staleDraftSave &&
        folderLibrary.staleDraftSave.connectionId === folderLibrary.folder?.id &&
        folderLibrary.staleDraftSave.base.connectionId === folderProject.connectionId &&
        folderLibrary.staleDraftSave.base.projectId === folderProject.projectId &&
        folderLibrary.staleDraftSave.base.revision === folderProject.revision,
      clearFeedback: folderLibrary.clearFeedback,
    },
    renderFolderLibrary: ({ onOpened, onSave, hasDraft }) => <FolderLibraryContent
      library={folderLibrary} active={folderProject} busy={!bin.hydrated || projectBusy}
      hasDraft={hasDraft} onOpen={handleOpenFolderProject} onOpened={onOpened} onRenameDraft={recordFolderSave}
      onSave={onSave} onResume={handleResumeFolderSave} onExportDraft={handleExportProject} onExportCompact={exportCompactProject} />,
    renderFolderLibrarySettings: onRecovered => <FolderLibrarySettings library={folderLibrary} busy={!bin.hydrated || projectBusy}
      onOpenCopy={projectLibrary.activeProjectId && !folderLibrary.copyReport?.issues.length &&
        folderLibrary.copyReport?.matched.has(projectLibrary.activeProjectId) ? async () => {
          if (!await editor.current?.flush()) return;
          if (await folderLibrary.confirmBrowserCopy(projectLibrary.activeProjectId, (target, _doc, saved) =>
            editor.current?.adopt(target, saved))) onRecovered();
        } : undefined}
      onRecover={async () => { if (await folderLibrary.recoverLegacy()) onRecovered(); }} />,
    folderStatus,
    openedInFolder: !!folderProject,
    onExportLibrary: () => void handleExportLibrary(),
    onExportCompactLibrary: () => void handleExportLibrary(true),
    onExportCompactProject: handleExportCompactProject,
    onImportLibrary: handleImportLibrary,
    onNewProject: handleNewProject,
  } satisfies Partial<ProjectControlsProps> & { projectLibraryReady: boolean; projectBusy: boolean };

  if (browsing) {
    return <div hidden>
      <ProjectControls {...projectControls} ultim8Entry={false} isJig={!!spec.pegBottom}
        saveOpen={browserNameOpen} setSaveOpen={setBrowserNameOpen} onSaveDialogCloseAutoFocus={event => event.preventDefault()}
        libraryReady={projectLibraryReady} libraryError={projectLibraryError} busy={projectBusy}
        hydrated={bin.hydrated} saveStatus={saveStatus} hasDraftWork={!!browseDoc} />
    </div>;
  }

  return (
    <GoToInterior.Provider value={() => { setPanelOpen(true); setSettingsSectionRequest({ ...solidInteriorTarget }); }}>
    <AddLastTrace.Provider value={addLastTrace}>
    {canPlaceTrace && library.pendingIds.length > 0 && <PendingTracePlacement keepBinSize={keepBinSize} />}
    <BinEditingWorkspace
      onObjectProperties={kind => {
        if (!inspectorPrototype || isMobile) setSettingsSectionRequest({ id: (kind === "pocket" || kind === "hole") ? "bin-settings-pockets" : kind === "finger" ? "bin-settings-finger-holes" : "bin-settings-text" });
        setPanelOpen(true);
        setPocketEditorRequest(request => request + 1);
      }}
      enabled={inspectorPrototype}
      inspectorRequest={pocketEditorRequest}
      controlsRequest={settingsSectionRequest}
      autoSaveId="tooltrace:bin"
      panelOpen={panelOpen}
      onPanelOpenChange={setPanelOpen}
      panelTitle={isMobile && settingsSectionRequest?.id === "bin-settings-export" ? isJig ? "Export fixture" : "Export bin" : isJig ? "Wham Bam Systems ULTIM8-compatible fixture · Beta" : "Bin designer"}
      mobileActionsLayout="landscape-side"
      mobileActions={<PendingPocketDepthPrompt request={depthRequest} onEditBinHeight={editBinHeight} fallback={<MobileBinActions open={quickAdjustOpen} onOpenChange={setQuickAdjustOpen}
        onWorkflow={() => { setSettingsSectionRequest(undefined); setPanelOpen(!panelOpen); }}
        onMore={id => { setSettingsSectionRequest({ id }); setPanelOpen(true); }}
        onExport={() => { setSettingsSectionRequest({ id: "bin-settings-export" }); setPanelOpen(true); }} />} />}
      panel={
        <BinControlsPanel
          remainingMm={artworkMetrics?.find(item => item.id === bin.selectedSurfaceTextId)?.remainingMm}
          constructionGroups={constructionGroups}
          onConstructionGroupChange={(group, open) => setConstructionGroups(current => ({ ...current, [group]: open }))}
          showInstalledSnapLabels={showInstalledSnapLabels && canPreviewInstalledSnapLabels}
          onShowInstalledSnapLabelsChange={show => {
            setShowInstalledSnapLabels(show);
            if (show) dispatch({ type: "SET_VIEW_MODE", viewMode: "3d" });
          }}
          ultim8Entry={ultim8Entry}
          onUltim8EntryComplete={() => navigate("/bin", { replace: true })}
          exportOnly={isMobile && settingsSectionRequest?.id === "bin-settings-export"}
          onShowFitCheck={() => { setSettingsSectionRequest({ id: "bin-settings-fit" }); setPanelOpen(true); }}
          issues={visibleIssues}
          issueObjects={issueObjects}
          settingsSectionRequest={settingsSectionRequest}
          onNavigateSettings={request => { setSettingsSectionRequest(request); setPanelOpen(true); }}
          onRevealIssue={revealIssue}
          pocketEditorRequest={pocketEditorRequest}
          saveStatus={saveStatus}
          projectLibraryError={projectLibraryError}
          keepBinSize={keepBinSize}
          onKeepBinSizeChange={setKeepBinSize}
          stats={stats}
          geometryError={error}
          onPositionText={positionText}
          onPositionSnapLabel={positionSnapLabel}
          onSelectSnapLabel={selectSnapLabel}
          selectedSnapLabelIndex={selectedSnapLabelIndex}
          statsAreStale={statsAreStale}
          building={building}
          previewIsDraft={previewIsDraft}
          exporting={exporting}
          onExport={handleExport}
          buildSlicerModel={format => buildModel(prepareModelExport(exportProjectDoc, format))}
          buildFitModel={buildFitModel}
          onExportSnapLabels={() => void handleExportSnapLabels()}
          onExportFitCheck={handleExportFitCheck}
          onExportSurfaceFitCheck={handleExportSurfaceFitCheck}
          onExportLayout={handleExportLayout}
          onAutoArrange={handleAutoArrange}
          {...projectControls}
          section={section}
          onSectionChange={setSection}
          colorPocketFloors={colorPocketFloors}
          onColorPocketFloorsChange={colorPocketFloors => patchMaterials({ colorPocketFloors })}
          binColor={binColor}
          onBinColorChange={binColor => patchMaterials({ binColor })}
          labelBackgroundColor={labelBackgroundColor}
          onLabelBackgroundColorChange={labelBackgroundColor => patchMaterials({ labelBackgroundColor })}
          labelBackgroundThicknessMm={labelBackgroundThicknessMm}
          onLabelBackgroundThicknessChange={labelBackgroundThicknessMm => patchMaterials({ labelBackgroundThicknessMm })}
          pocketFloorColor={pocketFloorColor}
          onPocketFloorColorChange={pocketFloorColor => patchMaterials({ pocketFloorColor })}
          pocketFloorThicknessMm={pocketFloorThicknessMm}
          onPocketFloorThicknessChange={pocketFloorThicknessMm => patchMaterials({ pocketFloorThicknessMm })}
          colorDividerTops={colorDividerTops}
          onColorDividerTopsChange={colorDividerTops => patchMaterials({ colorDividerTops })}
          colorSubBinLabelFrontEdges={colorSubBinLabelFrontEdges}
          onColorSubBinLabelFrontEdgesChange={colorSubBinLabelFrontEdges => patchMaterials({ colorSubBinLabelFrontEdges })}
          colorStackingRim={colorStackingRim}
          onColorStackingRimChange={colorStackingRim => patchMaterials({ colorStackingRim })}
          stackingRimColor={stackingRimColor}
          onStackingRimColorChange={stackingRimColor => patchMaterials({ stackingRimColor })}
          stackingRimThicknessMm={stackingRimThicknessMm}
          onStackingRimThicknessChange={stackingRimThicknessMm => patchMaterials({ stackingRimThicknessMm })}
          borderWidthMm={borderWidthMm}
          onBorderWidthChange={borderWidthMm => patchMaterials({ borderWidthMm })}
        />
      }
      canvas={
        <div className="absolute inset-0 flex flex-col" data-testid="bin-canvas">
          {bin.hydrated && isJig && cutouts.length === 0 && <section className="z-30 shrink-0 space-y-2 border-b bg-background px-3 py-3 sm:px-4" aria-label="Start your fixture" data-testid="jig-empty-state">
            <p className="text-sm font-medium">Wham Bam Systems <Ultim8Link />-compatible fixture <span className="ml-1 rounded border px-1.5 py-0.5 text-[10px] font-normal">Beta</span></p>
            <ol className="flex flex-wrap gap-x-4 gap-y-1 text-xs text-muted-foreground">
              <li>1. Add an object</li><li>2. Set body thickness</li><li>3. Export fixture + alignment SVG</li>
            </ol>
            <Button size="sm" className="h-auto min-h-11 whitespace-normal" disabled={projectBusy || projectRestoreFailed} onClick={() => void traceFixture()}>Trace an object from a photo</Button>
            <p className="text-xs text-muted-foreground">Or use Add pocket for a basic shape. Locating pegs fit Wham Bam Systems <Ultim8Link /> mat spacing.</p>
          </section>}
          {bin.hydrated && pendingDestinationChanged && <div role="alert" className="z-40 flex shrink-0 flex-col items-stretch gap-2 border-b bg-background px-3 py-2 text-sm sm:flex-row sm:items-center" data-testid="queued-destination-changed">
            <p className="min-w-0 flex-1">Tools are waiting for {Array.from(new Set(library.pendingIds.map(id => library.pendingDestinations[id]?.name ?? "the previous project"))).join(", ")}. The destination has changed. Open that project, or choose to add them here.</p>
            <Button variant="outline" size="sm" className="h-auto min-h-11 whitespace-normal" disabled={projectBusy || projectRestoreFailed} onClick={() => {
              setRestoredDestination(destinationKey);
              library.retargetPending({ key: destinationKey, name: currentProjectName ?? "Untitled project" });
            }}>Add waiting tools to {currentProjectName ?? "this unnamed bin"}</Button>
          </div>}
          {saveError && <div role="alert" data-testid="bin-save-error" className="z-40 flex shrink-0 flex-wrap items-center gap-2 border-b border-destructive/40 bg-background px-3 py-2 text-sm text-destructive">
            <p className="min-w-0 flex-[1_1_14rem]">{saveError}</p>
            {conflict && <Button className="min-h-11" disabled={projectBusy} onClick={handleKeepBoth}>Keep both</Button>}
            {bin.hydrated && <Button variant="outline" className="min-h-11 shrink-0" onClick={handleExportProject}>Download backup</Button>}
          </div>}
          <AlertDialog open={conflict === "dialog"} onOpenChange={open => { if (!open && !projectBusy) setConflict("banner"); }}>
            <AlertDialogContent>
              <AlertDialogHeader>
                <AlertDialogTitle>Keep both versions?</AlertDialogTitle>
                <AlertDialogDescription>{saveError} Then retry your previous action.</AlertDialogDescription>
              </AlertDialogHeader>
              <AlertDialogFooter>
                <AlertDialogCancel disabled={projectBusy}>Cancel</AlertDialogCancel>
                <Button variant="outline" onClick={handleExportProject}>Download backup</Button>
                <Button disabled={projectBusy} onClick={handleKeepBoth}>Keep both</Button>
              </AlertDialogFooter>
            </AlertDialogContent>
          </AlertDialog>
          {newerFolderUpdate && newerFolderUpdate.scope === folderUpdateScope && folderLibrary.canWrite && !folderLibrary.legacyFolder && (
            <div role="status" data-testid="folder-newer-version-banner" className="z-40 flex shrink-0 flex-wrap items-center gap-2 border-b bg-amber-500/10 px-3 py-2 text-sm">
              <p className="min-w-0 flex-1">
                {newerFolderUpdate.kind === "conflicted"
                  ? "Competing revisions were saved for this project in your local folder. Your open draft is unchanged."
                  : newerFolderUpdate.kind === "removed"
                    ? "This project was removed from your local folder. Your open draft is unchanged. Save your edits as a new project to keep them."
                    : "Newer version available in your local folder. Your open draft is unchanged."}
              </p>
              <Button variant="outline" size="sm" className="min-h-11 shrink-0" onClick={() => requestLibrary()}>
                {newerFolderUpdate.kind === "removed" ? "Open Library" : "Review latest in Library"}
              </Button>
              <Button variant="ghost" size="sm" className="min-h-11 shrink-0" onClick={() => {
                dismissedFolderUpdate.current = newerFolderUpdate.headSignature;
                setNewerFolderUpdate(null);
              }}>
                Keep editing
              </Button>
            </div>
          )}
          <div className="relative min-h-0 flex-1">
          <CanvasWarnings
            intentionalOverlaps={intentionalOverlaps}
            onMarkIntentional={saveIntentional}
            onUnmarkIntentional={pair => {
              warningPreferences.forgetPairs(pair ? [pair] : intentionalOverlaps);
              setSavedPairs(pair ? intentionalOverlaps.filter(item => item !== pair) : []);
            }}
            hiddenIssues={hiddenIssues}
            preferences={warningPreferences}
            issueActions={labelIssueActions}
            issueObjects={issueObjects}
            panelOpen={!inspectorPrototype && panelOpen}
            holeIds={new Set(bin.cutouts.filter(cutout => cutout.role === "hole").map(cutout => cutout.id))}
            issues={visibleIssues}
            selectedCutoutId={bin.selectedCutoutId}
            selectedFingerHoleId={bin.selectedFingerHoleId}
            selectedSurfaceTextId={bin.selectedSurfaceTextId}
            onRevealIssue={revealIssue}
            onAutoArrange={!connected && ![...cutouts, ...fingerHoles].some(object => object.placementGroup) && cutouts.filter(cutout => cutout.role !== "hole").length > 1 ? handleAutoArrange : undefined}
            fixedBinSize={fixedBinSize}
          />
          {viewMode === "3d" ? (
            <BinViewport
              geometry={geometry}
              lidGeometry={shownLid}
              lidBandGeometry={lidBandGeometry}
              lidLiftMm={lidLift}
              onUncover={() => setLidView("off")}
              showPocketOutlines={!section || !hideInspectionPocketOutline}
              pocketEditor={{ spec, transformOrigins: bin.transformOrigins, originShapes: library.shapes, linkControls: <SelectionLinkControls />, groupControls: <ObjectGroupControls />, pockets: editablePockets, pocketGeometry: profileOutlines, selectedId: bin.selectedCutoutId, fingerHoles, selection: bin.selection,
                onSelectionChange: selection => dispatch({ type: "SET_SELECTION", selection }),
                onCommitObjects: (edits, historyLabel) => dispatch({ type: "UPDATE_OBJECTS", edits, historyLabel }),
                onPreviewObjects: (edits, historyLabel) => dispatch({ type: "UPDATE_OBJECTS", edits, historyLabel, transient: true }),
                onSelect: id => dispatch({ type: "SELECT_CUTOUT", id }),
                onCommit: (id, patch, mode) => dispatch({ type: "UPDATE_CUTOUT", id, patch, historyLabel: mode === "translate" ? "Move pocket in 3D" : "Rotate pocket in 3D" }),
              }}
              pocketFloorGeometry={pocketFloorGeometry}
              stackingRimGeometry={stackingRimGeometry}
              raisedTopGeometry={raisedTopGeometry}
              recessFloorGeometry={recessFloorGeometry}
              raisedTopColor={materials.raisedTopColor ?? edgeBandColor}
              recessFloorColor={materials.recessFloorColor ?? (colorPocketFloors ? pocketFloorColor : binColor)}
              labelBackgroundGeometry={labelBackgroundGeometry}
              labelBackgroundColor={labelBackgroundColor ?? binColor}
              installedSnapLabelGeometry={showInstalledSnapLabels && canPreviewInstalledSnapLabels ? installedSnapLabelGeometry : null}
              installedSnapLabelTextGeometry={showInstalledSnapLabels && canPreviewInstalledSnapLabels ? installedSnapLabelTextGeometry : null}
              textGeometries={textGeometries?.map(part => ({ ...part, color: artworkColor(part.label, spec, materials, edgeBandColor, cutouts) }))}
              selectedSurfaceTextId={bin.selectedSurfaceTextId}
              onSelectSurfaceText={editSurfaceText}
              surfaceTextEditor={editableText ? {
                tool: bin.textTool, snap: bin.textSnap,
                onToolChange: tool => dispatch({ type: "SET_TEXT_TOOL", tool }),
                onSnapChange: snap => dispatch({ type: "SET_TEXT_SNAP", snap }),
                label: editableText,
                z: artworkMetrics?.find(item => item.id === bin.selectedSurfaceTextId)?.z ?? surfaceTextZ(spec, editableText),
                onCommit: (label, mode) => dispatch({ type: "PATCH_SPEC", patch: { surfaceTexts: spec.surfaceTexts.map(item => item.id === label.id ? label : item) }, historyLabel: `${mode === "translate" ? "Move" : "Rotate"} surface text in 3D` }),
              } : undefined}
              textColor={spec.textColor ?? edgeBandColor}
              hasPocketFloor={hasPocketFloor}
              hasStackingRim={hasStackingRim}
              binColor={binColor}
              pocketFloorColor={pocketFloorColor}
              floorColorLabel={(builtSpec ?? committedSpec).fill === "none" ? "Bin floor" : cutouts.some(c => c.role !== "hole" && c.colorCoverage === "interior") ? "Pocket interior" : "Pocket floor"}
              stackingRimColor={stackingRimColor}
              showPocketFloorColor={colorPocketFloors}
              showStackingRimColor={colorStackingRim}
              onEditColor={editMaterialColor}
              building={building}
              previewIsDraft={previewIsDraft}
              progress={progress}
              error={error}
              onRetryPreview={retryPreview}
              onPositionText={spec.surfaceTexts.length > 0 ? positionText : undefined}
              fitSize={fitSize}
              projectVisit={activityVisit}
              measurementOutlines={measurementOutlines}
              measurementSplitBoundaries={measurementSplitBoundaries}
              measurementPlaneZMm={builtDimensions.heightToRimMm}
            />
          ) : (
            <LayoutCanvas hiddenWarnings={suppressedKeys} emptyActions={<>
              <Button variant="outline" size="sm" className="h-11 px-2" onClick={() => navigate("/")}>Trace photo</Button>
              <Button variant="outline" size="sm" className="order-last h-11 px-2" onClick={() => {
                setSettingsSectionRequest({ id: "bin-settings-construction", focusId: "bin-hollow-fill" });
                setPanelOpen(true);
              }}>Set up hollow bin</Button>
            </>} onEditPocket={editSelectedPocket} onSelectSurfaceText={editSurfaceText} edgeBandColor={edgeBandColor} textPositionRequest={textPositionRequest}
              snapLabelSelection={snapPreviewAvailable ? { index: selectedSnapLabelIndex, select: selectSnapLabel } : undefined}
              invalidSurfaceTextIds={invalidSurfaceTextIds} />
          )}
          <ViewToggle
            lidView={lidAvailable ? lidView : undefined}
            onLidView={setLidView}
            viewMode={viewMode}
            onChange={(mode) => dispatch({ type: "SET_VIEW_MODE", viewMode: mode })}
          />
          {viewMode === "3d" && hasLid && lidPreviewError && !building && !section && (
            <div role="status" className="absolute left-3 top-16 z-20 max-w-[min(22rem,75%)] rounded-md border bg-background/95 p-2 text-xs shadow-sm">
              Lid preview unavailable. {lidPreviewError}
            </div>
          )}
          {viewMode === "3d" && section && (
            <div className="absolute left-3 top-16 md:top-12 [@media(pointer:coarse)]:top-16 z-30 flex max-w-[calc(100%_-_4.5rem)] flex-wrap items-center gap-x-3 gap-y-1 rounded-md border bg-background/95 p-2 shadow-sm backdrop-blur">
              <span className="text-xs text-muted-foreground">Section view</span>
              <div className="flex items-center gap-2">
                <Checkbox id="hide-inspection-pocket-outline" checked={hideInspectionPocketOutline}
                  onCheckedChange={checked => setHideInspectionPocketOutline(checked === true)} />
                <Label htmlFor="hide-inspection-pocket-outline" className="cursor-pointer text-xs">Hide pocket outline</Label>
              </div>
              <Button
                variant="outline"
                size="sm"
                className="h-7 px-2 text-xs"
                onClick={() => setSection(null)}
                data-testid="button-show-full-bin"
              >
                <Box className="h-3.5 w-3.5" />
                Show full bin
              </Button>
            </div>
          )}
          {!isMobile && <div data-testid="bin-history-toolbar" className="absolute right-3 top-3 z-30 flex overflow-hidden rounded-md border bg-background/90 shadow-sm backdrop-blur">
            <Button
              variant="ghost"
              size="sm"
              className="h-11 min-w-11 rounded-none px-2 md:h-7 md:min-w-0 [@media(pointer:coarse)]:min-h-11 [@media(pointer:coarse)]:min-w-11"
              disabled={!bin.canUndo}
              onClick={() => dispatch({ type: "UNDO" })}
              aria-label={
                bin.canUndo
                  ? `Undo ${historyEntries[bin.history.index].label}`
                  : "Undo"
              }
              data-testid="button-bin-undo"
            >
              <Undo2 className="h-3.5 w-3.5" />
            </Button>
            <EditHistoryMenu
              entries={historyEntries}
              index={bin.history.index}
              onJump={(index) => dispatch({ type: "JUMP_TO_HISTORY", index })}
              testId="button-bin-history"
              trigger={
                <Button
                  variant="ghost"
                  size="sm"
                  className="h-11 min-w-11 rounded-none px-2 md:h-7 md:min-w-0 [@media(pointer:coarse)]:min-h-11 [@media(pointer:coarse)]:min-w-11"
                  aria-label="Show edit history"
                  title="Show edit history"
                  data-testid="button-bin-history"
                >
                  <History className="h-3.5 w-3.5" />
                </Button>
              }
            />
            <Button
              variant="ghost"
              size="sm"
              className="h-11 min-w-11 rounded-none px-2 md:h-7 md:min-w-0 [@media(pointer:coarse)]:min-h-11 [@media(pointer:coarse)]:min-w-11"
              disabled={!bin.canRedo}
              onClick={() => dispatch({ type: "REDO" })}
              aria-label={
                bin.canRedo
                  ? `Redo ${historyEntries[bin.history.index + 1].label}`
                  : "Redo"
              }
              data-testid="button-bin-redo"
            >
              <Redo2 className="h-3.5 w-3.5" />
            </Button>
          </div>}
          </div>
          {!isMobile && <PendingPocketDepthPrompt request={depthRequest} onEditBinHeight={editBinHeight} />}
        </div>
      }
    />
    </AddLastTrace.Provider>
    </GoToInterior.Provider>
  );
}

type LidView = "off" | "on" | "lifted";

function ViewToggle({
  viewMode,
  onChange,
  lidView,
  onLidView,
}: {
  lidView?: LidView;
  onLidView: (view: LidView) => void;
  viewMode: BinViewMode;
  onChange: (mode: BinViewMode) => void;
}): JSX.Element {
  return (
    <div className={cn("pointer-events-none absolute inset-x-3 top-3 z-30 flex flex-wrap gap-2",
      lidView ? "md:right-32 md:justify-center" : "md:justify-center")}>
    <div role="group" aria-label="View mode" className="pointer-events-auto flex overflow-hidden rounded-md border bg-background/90 shadow-sm backdrop-blur">
      {(
        [
          { mode: "3d", label: "3D" },
          { mode: "2d", label: "Layout" },
        ] as const
      ).map(({ mode, label }) => (
        <Button
          key={mode}
          variant="ghost"
          size="sm"
          aria-pressed={viewMode === mode}
          className={cn(
            "h-11 rounded-none px-3 text-xs md:h-7 [@media(pointer:coarse)]:min-h-11 [@media(pointer:coarse)]:min-w-11",
            viewMode === mode && "bg-accent text-accent-foreground",
          )}
          onClick={() => onChange(mode)}
          data-testid={`view-toggle-${mode}`}
        >
          {label}
        </Button>
      ))}
    </div>
    {lidView && <div role="group" aria-label="Lid preview"
      className="pointer-events-auto flex items-center overflow-hidden rounded-md border bg-background/90 shadow-sm backdrop-blur">
      <span className="px-2 text-xs font-medium text-muted-foreground">Lid</span>
      {(["off", "on", "lifted"] as const).map(view => (
        <Button key={view} type="button" variant="ghost" size="sm"
          className={cn("h-11 min-w-11 rounded-none px-2 text-xs md:h-7 md:min-w-0 [@media(pointer:coarse)]:min-h-11 [@media(pointer:coarse)]:min-w-11",
            lidView === view && "bg-accent text-accent-foreground")}
          aria-pressed={lidView === view} onClick={() => onLidView(view)}
          title={{ off: "Hide the lid and edit the open bin", on: "Seat the lid on the rim", lifted: "Lift the lid above the bin" }[view]}>
          {{ off: "Off", on: "On", lifted: "Lifted" }[view]}
        </Button>
      ))}
    </div>}
    </div>
  );
}
