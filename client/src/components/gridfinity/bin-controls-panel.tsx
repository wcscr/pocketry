import { isExperimentalArtwork } from "@/lib/project/experimental-features";
import { artworkColor } from "@shared/gridfinity/artwork";
import { surfaceTextName } from "@shared/gridfinity/surface-text";
import { InsetLidControls } from "./inset-lid-controls";
import { DEFAULT_EDGE_BAND, DEFAULT_CHANNEL_CHAMFER_MM, newInsetLid, DEFAULT_RECESSED_BORDER, canMatchBorder, recessedBorder, borderError } from "@shared/gridfinity/recessed-border";
import { hasBorderConnection } from "@shared/gridfinity/validate";
import { simplePocketSize } from "@/lib/gridfinity/basic-shape";
import { clearanceSummary } from "@/lib/gridfinity/clearance-summary";
import { useMobileObjectTools } from "./mobile-object-tools-context";
import { MobileObjectHeading, useOpenObject, useRestoreDeletedRow, objectHeadingId } from "./mobile-object-navigation";
import type { FolderRefreshOptions, LibraryStorage } from "@/hooks/use-folder-library";
import { groupForSelection } from "@shared/gridfinity/object-groups";
import { expandGroupSelection, type GroupRef } from "@shared/gridfinity/object-groups";
import { defaultLabelTabWall, DEFAULT_LABEL_TAB_RECESS_MM, labelTabFrontRimHeightMm, labelTabRecessMm, labelTabWidthMm, usesSubBinLabelTabs } from "@shared/gridfinity/label-tab";
import { labelTabSurfaces } from "@shared/gridfinity/label-tab-surfaces";
import { compartmentLayout, compartmentLayoutError, compartmentsEnabled, MAX_COMPARTMENTS_PER_AXIS, updateCompartmentSettings } from "@shared/gridfinity/compartments";
import { effectiveBottomFilletRadiusMm } from "@shared/gridfinity/bottom-fillet";
import { SettingsGroup } from "@/components/layout/settings-group";
import { LabelTabSizeControls } from "./label-tab-size-controls";
import { SnapLabelRows, snapSocketName } from "./snap-label-rows";
import { activeSnapLabelFace, activeSnapLabelSettings, SNAP_LABEL_PART_ISSUE_CODE, type SnapLabelSettings } from "@shared/gridfinity/snap-label";
import { PocketColorControls } from "./pocket-color-controls";
import { hasColorablePocketSurfaces } from "@shared/gridfinity/pocket-color";
import { useBinObjectContextMenu } from "./object-context-menu";
import { contextMenuPoint, usesNativeEditingMenu } from "@/components/ui/pointer-context-menu";
import { arbitrarySizePatch, gridSizeFromArbitrary, supportsLipNotches } from "@shared/gridfinity/bin-size";
import { ultim8Defaults } from "@shared/gridfinity/ultim8-defaults";
import { readImportJson, withinImportLimits, IMPORT_LIMIT_ERROR } from "@shared/gridfinity/import-limits";
import { sameJsonData } from "@shared/json-data-equal";
import { SampleLibraryDialog } from "@/components/project/sample-library-dialog";
import { ProjectBackupPrompt } from "@/components/project/project-backup-prompt";
import { LibraryProjectAction } from "@/components/project/library-project-action";
import type { SampleLibrary } from "@/lib/project/samples";
import { canOpenLinkAutomatically, loadOpenLinkSource, openLinkNeedsFragment, parseOpenLinkSourceUrl } from "@/lib/project/open-link";
import { EditableObjectName, ObjectActions, ObjectName } from "./object-list-controls";
import { hasRigidPocket } from "@shared/gridfinity/rigid-pocket";
import { pocketDepthChangePatch } from "@shared/gridfinity/pocket-depth-change";
import { MaterialColorSwatch } from "./material-color-swatch";
import { DEFAULT_BIN_MATERIALS } from "@shared/gridfinity/materials";
import { createPortal } from "react-dom";
import { ZodError } from "zod";
import {
  fingerMagnetDepthHint, refinedFingerDepthLimit, refinedMagnetFingerConflict, refinedMagnetPocketConflict,
  refinedMagnetsActive, throughChoiceConflict, THROUGH_MAGNET_HINT,
} from "@shared/gridfinity/refined-magnet-compatibility";
import { RefinedMagnetControls } from "./refined-magnet-controls";
import { useSelectionInspector } from "./selection-inspector-context";
import { useExperimentalFeatures } from "@/state/experimental-features";
import { issueKey } from "@/lib/gridfinity/issue-settings";
import { IssueButton } from "./canvas-warnings";
import { hasPocketTilt, pocketAxis } from "@shared/gridfinity/pocket-orientation";
import { wallSlantTopOffsetMm } from "@shared/gridfinity/wall-slant";
import {
  Box,
  Check,
  ChevronDown,
  CircleAlert,
  CircleDot,
  ClipboardCheck,
  Copy,
  Download,
  Eye,
  FileDown,
  FilePlus2,
  FolderOpen,
  LayoutGrid,
  LibraryBig,
  Link2,
  LoaderCircle,
  Magnet,
  MousePointerClick,
  Palette,
  PanelTop,
  Pencil,
  Plus,
  RotateCcw,
  RotateCw,
  Scaling,
  Save,
  Scissors,
  Settings,
  Spline,
  Trash2,
  Upload,
  X,
} from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { useDelayedBusy } from "@/hooks/use-delayed-busy";
import { useLocation, useSearch } from "wouter";
import { useLocationProperty } from "wouter/use-browser-location";
import { LinkedDesignControls } from "./linked-design-controls";
import { AddPocketMenu } from "./add-pocket-menu";
import { ArtworkFix, labelIssueActions } from "./label-recovery";
import { AddFingerAccessButton } from "./add-finger-access-button";
import { binWorkflowSections } from "./bin-workflow";
import { PropertySurface } from "@/components/layout/property-surface";
import { InspectorPanelSections } from "./inspector-panel-sections";
import { DropdownMenu, DropdownMenuTrigger, DropdownMenuContent, DropdownMenuItem } from "@/components/ui/dropdown-menu";
import { projectActivityLabel, projectActionLabel, type FolderStatus } from "@/state/project-activity";
import { usePanelState, useProjectStatusHost } from "@/components/layout/panel-context";
import { Ultim8Link } from "@/components/ui/ultim8-link";
import { FillHeightControl } from "./fill-height-control";
import { pocketSourceSvg } from "@/lib/gridfinity/pocket-source";
import { downloadBlob } from "@/lib/download";
import { SurfaceTextControls, SurfaceTextProperties } from "./surface-text-controls";
import { Type } from "lucide-react";

import {
  DEFAULT_OBLONG_DEEP_SCOOP_LENGTH_MM,
  DEFAULT_TOP_EDGE_FILLET_MM,
  defaultPocketFloorThicknessMm,
  isElongatedFingerHole,
  effectiveFingerHoleDepthMm,
  effectiveFingerHoleTopFilletMm,
  effectiveFingerHoleBottomFilletMm,
  minimumFingerHoleLengthMm,
  maximumFingerHoleBottomFilletMm,
  maximumFingerHoleCornerRoundMm,
  effectiveFingerHoleCornerRoundMm,
  hasFlatFingerHoleBottom,
  hasFlatFingerHoleEnds,
  fingerAccessOptionsPatch,
  fingerHoleSizeLimits,
  resolvePlacedPocketDepth,
  resolvePocketDepth,
  pocketName,
  type DepthSpec,
  type CutoutPlacement,
  type TracedShape,
} from "@shared/gridfinity/cutout";
import { resolvePocketSplit } from "@shared/gridfinity/pocket-split";
import {
  binWallThicknessMm,
  defaultBinWallThicknessMm,
  D_WALL,
  GRID_PITCH_DIVISOR,
  HEIGHT_UNIT_MM,
  MAX_HOLLOW_WALL_THICKNESS_MM,
  resizeGridToStandardCellSpan,
  STACKING_LIP_FILLET_RADIUS,
  STACKING_LIP_HEIGHT,
  STACKING_LIP_HEIGHT_ACTUAL,
  standardCellSpan,
  type GridPitch,
} from "@shared/gridfinity/standard";
import { DEFAULT_PEG_BOTTOM, PEG_DENSITIES, hasSmoothBase, pegBottomExtensionMm } from "@shared/gridfinity/peg-bottom";
import { MAX_GRID, MAX_HEIGHT_UNITS, MAX_WALL_SLANT_ANGLE_DEG, maxGridCells, type BinSpecInput } from "@shared/gridfinity/types";
import { validateLayout, type ValidationIssue } from "@shared/gridfinity/validate";

import {
  PanelSectionFilterContext,
  PanelSection,
  PanelSettingsIndex,
  revealPanelSection,
} from "@/components/layout/panel-section";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
  AlertDialogTrigger,
} from "@/components/ui/alert-dialog";
import { Checkbox } from "@/components/ui/checkbox";
import { Button } from "@/components/ui/button";
import { DraftNumberInput } from "@/components/ui/draft-number-input";
import {
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@/components/ui/dialog";
import { HelpHint } from "@/components/ui/help-hint";
import { TooltipProvider } from "@/components/ui/tooltip";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { RadioGroup, RadioGroupItem } from "@/components/ui/radio-group";
import type { LibraryImportMode } from "@shared/gridfinity/library";
import { ScrollArea } from "@/components/ui/scroll-area";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Slider } from "@/components/ui/slider";
import { Switch } from "@/components/ui/switch";
import { fitRectangularBinToPlacements } from "@/lib/gridfinity/autoplace";
import {
  binDimensionsMm,
  MULTICOLOR_FLOOR_MAX_THICKNESS_MM,
  MULTICOLOR_MIN_THICKNESS_MM,
  MULTICOLOR_RIM_MAX_THICKNESS_MM,
  MULTICOLOR_BORDER_MAX_WIDTH_MM,
} from "@/lib/gridfinity/bin";
import {
  SURFACE_FIT_CHECK_DEFAULT_THICKNESS_MM,
  SURFACE_FIT_CHECK_MAX_THICKNESS_MM,
  SURFACE_FIT_CHECK_MIN_THICKNESS_MM,
  type BuildBinSection,
  type BuildBinStats,
} from "@/lib/gridfinity/worker-api";
import type { ProjectLibraryItem } from "@/lib/project/persist";
import { parseProjectDoc, type ProjectDoc } from "@shared/gridfinity/project";
import { useToast } from "@/hooks/use-toast";
import { SURFACE_FIT_CHECK_OUTLINE_WIDTH_MM, surfaceFitCheckStyleSchema, type SurfaceFitCheckStyle } from "@shared/gridfinity/fit-check";
import { cn } from "@/lib/utils";
import { PocketSplitControls } from "./pocket-split-controls";
import { changeBinGridPitchPreservingSize } from "@shared/gridfinity/grid-pitch";
import { PocketDepthSummary, PocketInsertionControls, PocketMeasurements, PocketSizeInputs, PositionInputs } from "./pocket-measurements";
import { ObjectGroupControls } from "./object-group-controls";
import { ExportConfirmationDialog } from "./export-confirmation-dialog";
import { ThreeMfDialog, type ThreeMfFormat } from "./three-mf-dialog";
import { PrintablesRatingCard } from "./printables-rating";
import { SlicerExport } from "./slicer-export";
import { FingerAccessShapeControls } from "./finger-access-shape-controls";
import { INITIAL_BIN_SPEC, binReducer, useBin, type BinState } from "@/state/bin-store";
import { useShapeLibrary } from "@/state/shape-library";

/** Slider ceiling: at most eight full cells, within the schema hard cap. */
const maxGridUi = (pitch: GridPitch): number =>
  Math.min(maxGridCells(pitch), 8 * GRID_PITCH_DIVISOR[pitch]);

const formatUnitCount = (value: number): string =>
  Number.isInteger(value) ? String(value) : value.toFixed(2).replace(/0$/, "");

// Size each action from its icon and label. When the pair wraps, each fills its own row.
const pocketActionClass = "h-auto min-h-9 max-w-full grow justify-center gap-1 whitespace-normal px-1 py-1";

export type ConstructionGroupId = "walls" | "compartments" | "floor" | "base" | "labels";
export type ConstructionDisclosureState = Partial<Record<ConstructionGroupId, boolean>>;

/** A fit check always uses the chosen test geometry, independently of the full model. */
export type FitTestRequest =
  | { kind: "surface"; style: SurfaceFitCheckStyle; thicknessMm: number }
  | { kind: "template"; shape: TracedShape; cutout: CutoutPlacement; thicknessMm: number };

export interface BinControlsPanelProps {
  remainingMm?: number;
  /** Session UI state survives both inspector navigation and responsive remounts. */
  constructionGroups: ConstructionDisclosureState;
  onConstructionGroupChange: (group: ConstructionGroupId, open: boolean) => void;
  showInstalledSnapLabels: boolean;
  onShowInstalledSnapLabelsChange: (show: boolean) => void;
  /** Entry intent is transient; the project spec remains the profile source. */
  ultim8Entry?: boolean;
  onUltim8EntryComplete?: () => void;
  issues: readonly ValidationIssue[];
  issueObjects?: (issue: ValidationIssue) => string;
  onRevealIssue: (issue: ValidationIssue) => void;
  /** A fresh request reveals settings after the controls drawer mounts. */
  settingsSectionRequest?: { id: string; focusId?: string };
  /** Contextual links use the same cancellable navigation as warning actions. */
  onNavigateSettings: (request: { id: string; focusId?: string }) => void;
  exportOnly?: boolean;
  /** Opens Check fit and leaves the compact mobile Export view. */
  onShowFitCheck: () => void;
  /** Changes when the canvas explicitly requests the selected pocket editor. */
  pocketEditorRequest?: number;
  keepBinSize?: boolean;
  onKeepBinSizeChange?: (fixed: boolean) => void;
  saveStatus?: "saving" | "saved" | "error";
  stats: BuildBinStats | null;
  statsAreStale?: boolean;
  geometryError?: string | null;
  onPositionText: () => void;
  onPositionSnapLabel: (index: number) => void;
  onSelectSnapLabel: (index: number | null) => void;
  selectedSnapLabelIndex: number | null;
  building: boolean;
  previewIsDraft?: boolean;
  exporting: boolean;
  onExport: (format: ThreeMfFormat | "stl", omitArtworkIds?:readonly string[]) => void;
  buildSlicerModel: (format: "3mf" | "3mf-prusa-transfer") => Promise<Blob>;
  buildFitModel: (request: FitTestRequest) => Promise<Blob>;
  onExportSnapLabels: () => void;
  onExportFitCheck: (cutoutId: string, depthMm: number) => void;
  onExportSurfaceFitCheck: (thicknessMm: number, style: SurfaceFitCheckStyle) => void;
  onExportLayout: (format: "dxf" | "svg") => void;
  onAutoArrange: () => void;
  onExportProject: () => void;
  onImportProject: (doc: ProjectDoc, source?: "sample", saveDraft?: boolean) => Promise<boolean>;
  onOpenLinkedProject: (doc: ProjectDoc, name: string) => Promise<boolean>;
  projectLibraryReady: boolean;
  projectLibraryError?: string | null;
  projectBusy: boolean;
  activeProjectId: string | null;
  currentProjectName: string | null;
  projects: ProjectLibraryItem[];
  onSaveProject: (name: string, asNew?: boolean) => Promise<boolean>;
  onRenameProject: (projectId: string, name: string) => Promise<boolean>;
  onDuplicateProject: (projectId: string) => Promise<string | null>;
  onOpenProject: (projectId: string) => Promise<boolean>;
  onDeleteProject: (projectId: string) => Promise<boolean>;
  onRefreshProjects: () => void;
  libraryStorage?: LibraryStorageControls;
  renderFolderLibrary?: (options: FolderLibraryActions) => React.ReactNode;
  renderFolderLibrarySettings?: (onRecovered: () => void) => React.ReactNode;
  folderStatus?: FolderStatus;
  openedInFolder?: boolean;
  onExportLibrary: () => void;
  onExportCompactLibrary: () => void;
  onExportCompactProject: (projectId: string) => Promise<void>;
  onImportLibrary: (file: File, mode: LibraryImportMode) => Promise<boolean>;
  onNewProject: (saveDraftName?: string, fixture?: boolean) => Promise<boolean>;
  section: BuildBinSection | null;
  onSectionChange: (section: BuildBinSection | null) => void;
  colorPocketFloors: boolean;
  onColorPocketFloorsChange: (enabled: boolean) => void;
  labelBackgroundColor: string | null;
  onLabelBackgroundColorChange: (color: string | null) => void;
  labelBackgroundThicknessMm: number;
  onLabelBackgroundThicknessChange: (thicknessMm: number) => void;
  binColor: string;
  onBinColorChange: (color: string) => void;
  pocketFloorColor: string;
  onPocketFloorColorChange: (color: string) => void;
  pocketFloorThicknessMm: number;
  onPocketFloorThicknessChange: (thicknessMm: number) => void;
  colorStackingRim: boolean;
  colorDividerTops: boolean;
  onColorDividerTopsChange: (enabled: boolean) => void;
  colorSubBinLabelFrontEdges: boolean;
  onColorSubBinLabelFrontEdgesChange: (enabled: boolean) => void;
  onColorStackingRimChange: (enabled: boolean) => void;
  stackingRimColor: string;
  onStackingRimColorChange: (color: string) => void;
  stackingRimThicknessMm: number;
  onStackingRimThicknessChange: (thicknessMm: number) => void;
  borderWidthMm: number;
  onBorderWidthChange: (widthMm: number) => void;
}

/**
 * The bin designer's controls column. Consumes the bin store and the shape
 * library directly (the trace panel's pattern); the worker-facing pieces
 * (stats, export) arrive as props from the page, which owns the geometry
 * hook.
 */
export function BinControlsPanel({
  remainingMm,
  constructionGroups,
  onConstructionGroupChange,
  showInstalledSnapLabels,
  onShowInstalledSnapLabelsChange,
  ultim8Entry = false,
  onUltim8EntryComplete,
  issues,
  issueObjects,
  onRevealIssue,
  settingsSectionRequest,
  onNavigateSettings,
  exportOnly = false,
  onShowFitCheck,
  stats,
  statsAreStale = false,
  geometryError,
  onPositionText,
  onPositionSnapLabel,
  onSelectSnapLabel,
  selectedSnapLabelIndex,
  building,
  previewIsDraft = false,
  exporting,
  onExport,
  buildSlicerModel,
  buildFitModel,
  onExportSnapLabels,
  onExportFitCheck,
  onExportSurfaceFitCheck,
  onExportLayout,
  onAutoArrange,
  onExportProject,
  onImportProject,
  onOpenLinkedProject,
  projectLibraryReady,
  projectLibraryError,
  projectBusy,
  activeProjectId,
  currentProjectName,
  projects,
  onSaveProject,
  onRenameProject,
  onDuplicateProject,
  onOpenProject,
  onDeleteProject,
  onRefreshProjects,
  libraryStorage,
  renderFolderLibrary,
  renderFolderLibrarySettings,
  folderStatus,
  openedInFolder,
  onExportLibrary,
  onExportCompactLibrary,
  onExportCompactProject,
  onImportLibrary,
  onNewProject,
  section,
  onSectionChange,
  colorPocketFloors,
  onColorPocketFloorsChange,
  binColor,
  onBinColorChange,
  pocketFloorColor,
  onPocketFloorColorChange,
  pocketFloorThicknessMm,
  onPocketFloorThicknessChange,
  colorStackingRim,
  onColorStackingRimChange,
  colorDividerTops,
  onColorDividerTopsChange,
  colorSubBinLabelFrontEdges,
  onColorSubBinLabelFrontEdgesChange,
  stackingRimColor,
  onStackingRimColorChange,
  stackingRimThicknessMm,
  onStackingRimThicknessChange,
  borderWidthMm,
  onBorderWidthChange,
  labelBackgroundColor,
  onLabelBackgroundColorChange,
  labelBackgroundThicknessMm,
  onLabelBackgroundThicknessChange,
  pocketEditorRequest = 0,
  keepBinSize = false,
  onKeepBinSizeChange,
  saveStatus = "saved",
}: BinControlsPanelProps): JSX.Element {
  const showPreviewBusy = useDelayedBusy(building);
  const inspector = useSelectionInspector();
  const projectStatusHost = useProjectStatusHost();
  // Keep project transactions mounted while their standard/workflow section is
  // closed. The stable portal host moves with the visible Project section.
  const [projectControlsHost] = useState(() => document.createElement("div"));
  /** Attach the persistent project controller to the currently visible section. */
  const attachProjectControls = useCallback((slot: HTMLDivElement | null): void => {
    if (slot) slot.appendChild(projectControlsHost);
  }, [projectControlsHost]);
  const openObjectMenu = useBinObjectContextMenu();
  const { enabled: experimentalEnabled, setEnabled: setExperimentalEnabled, setSettingsOpen } = useExperimentalFeatures();
  const bin = useBin();
  const {
    spec,
    adjustFixedPocketDepths,
    editError,
    cutouts,
    fingerHoles,
    selection,
    selectedCutoutId,
    selectedSurfaceTextId,
    selectedPocketSection,
    selectedFingerHoleId,
    pendingRemovalId,
    editorMode,
    viewMode,
    hydrated,
    history,
    dispatch,
  } = bin;
  const isJig = !!spec.pegBottom;
  const canNotchLip = supportsLipNotches(spec);
  const constructionGroup = (key: ConstructionGroupId) => ({
    open: constructionGroups[key] ?? (isJig ? key === "base" : key === "walls"),
    onOpenChange: (open: boolean) => onConstructionGroupChange(key, open),
    testId: `construction-${key}`,
  });
  const internalCompartmentsOn = compartmentsEnabled(spec);
  const compartmentError = compartmentLayoutError(spec);
  const automaticLabelWall = defaultLabelTabWall(spec);
  const labelWallNames = { north: "Back", south: "Front", east: "Right", west: "Left" } as const;
  const BIN_SETTINGS_SECTIONS = binWorkflowSections(isJig);
  const bodyNoun = isJig ? "fixture" : "bin";
  const FootprintSettings = isJig ? "details" : "div";
  // Pocket inspection belongs to the selected pocket. General Check fit
  // cross-sections remain independent of object selection and navigation.
  const inspectedPocketId = useRef<string | null>(null);
  const stopPocketInspection = () => {
    if (!inspectedPocketId.current) return;
    inspectedPocketId.current = null;
    onSectionChange(null);
  };
  const inspectPocket = (next: BuildBinSection | null) => {
    inspectedPocketId.current = next ? selectedCutoutId : null;
    onSectionChange(next);
  };
  const changeBinSection = (next: BuildBinSection | null) => {
    inspectedPocketId.current = null;
    onSectionChange(next);
  };
  useEffect(() => {
    if (!section) inspectedPocketId.current = null;
    if (inspectedPocketId.current && (selectedCutoutId !== inspectedPocketId.current || selection.length !== 1
        || viewMode !== "3d" || editorMode !== "placement" || inspector?.activeSection
        || inspector && inspector.tool !== "properties")) stopPocketInspection();
  }, [section, selectedCutoutId, selection.length, viewMode, editorMode, inspector?.activeSection, inspector?.tool, onSectionChange]);
  const [, navigate] = useLocation();
  const { shapes } = useShapeLibrary();
  const [renamingFingerId, setRenamingFingerId] = useState<string | null>(null);
  const [renamingPocketId, setRenamingPocketId] = useState<string | null>(null);
  const mobile = !!useMobileObjectTools();
  const openObject = useOpenObject();
  useRestoreDeletedRow();
  const selectingPocketFromList = useRef(false);
  useEffect(() => {
    const keepListPosition = selectingPocketFromList.current;
    selectingPocketFromList.current = false;
    if (mobile || keepListPosition || inspector || !selectedCutoutId || renamingPocketId === selectedCutoutId) return;
    // Selection brings the fixed Pockets section into view. Re-selecting the
    // same canvas pocket increments the request so it is reachable from any section.
    revealPanelSection("bin-settings-pockets", BIN_SETTINGS_SECTIONS, "pocket-properties");
  }, [selectedCutoutId, pocketEditorRequest, renamingPocketId]);
  const shapesById = useMemo(
    () => new Map(shapes.map((shape) => [shape.id, shape])),
    [shapes],
  );

  const refinedActive = refinedMagnetsActive(spec);
  const refinedDisabledReason = useMemo(() => {
    if (!spec.magnetHoles && spec.magnetStyle !== "refined") return null;
    if (spec.screwHoles) return "Turn off Screw holes to use refined magnets. Both use the same space in the feet.";
    if (spec.magnetCrushRibs) return "Turn off Crush ribs to use refined magnets. Refined magnets have their own grip adjustment.";
    for (const pocket of cutouts) {
      const reason = refinedMagnetPocketConflict(spec, pocket, shapesById.get(pocket.shapeId));
      if (reason) return reason;
    }
    for (const hole of fingerHoles) {
      const reason = refinedMagnetFingerConflict(spec, hole);
      if (reason) return reason;
    }
    return null;
  }, [spec, cutouts, shapesById, fingerHoles]);

  const pauseMagnetsOnFeet = hasSmoothBase(spec) && spec.magnetHoles && spec.magnetStyle === "refined" && !!refinedDisabledReason;
  const dims = useMemo(() => binDimensionsMm(spec), [spec]);
  const exportDimensions = `Outer size: ${dims.widthMm.toFixed(1)} × ${dims.lengthMm.toFixed(1)} × ${dims.totalHeightMm.toFixed(1)} mm (width × length × height).`;
  const widthCellSpan = standardCellSpan(spec.gridX, spec.gridPitch);
  const lengthCellSpan = standardCellSpan(spec.gridY, spec.gridPitch);
  const hasFloorMaterialWarning = issues.some((issue) => issue.code === "floor-color-on-underside");
  useEffect(() => {
    if (!settingsSectionRequest) return;
    stopPocketInspection();
    const { id, focusId: requestedFocusId } = settingsSectionRequest;
    const focusId = requestedFocusId?.startsWith("bin-label-tab") && isJig ? "select-bin-bottom" : requestedFocusId;
    if (focusId === "pocket-extra" && inspector) {
      inspector.setTool("properties");
      inspector.openInspector();
      return;
    }
    if (id === "bin-settings-text" && selectedSurfaceTextId && !focusId) inspector?.setTool("properties");
    else inspector?.showSection(id);
    if (!inspector) return revealPanelSection(id, BIN_SETTINGS_SECTIONS, focusId ?? (mobile ? objectHeadingId(id) : undefined));
    // Wait for the section and mobile drawer to mount before moving keyboard focus.
    let frame = 0;
    let cancelReveal = () => {};
    const cancel = () => {
      window.cancelAnimationFrame(frame);
      cancelReveal();
      document.removeEventListener("pointerdown", cancel, true);
      document.removeEventListener("keydown", cancel, true);
    };
    // A subsequent explicit action takes precedence over queued navigation.
    document.addEventListener("pointerdown", cancel, true);
    document.addEventListener("keydown", cancel, true);
    frame = window.requestAnimationFrame(() => {
      frame = window.requestAnimationFrame(() => {
        cancelReveal = revealPanelSection(id, id === "bin-settings-text" ? [{ id }] : BIN_SETTINGS_SECTIONS, focusId);
      });
    });
    return cancel;
  }, [settingsSectionRequest]);
  const binExportErrors = issues.filter(issue => issue.severity === "error" && issue.code !== SNAP_LABEL_PART_ISSUE_CODE);
  const snapLabelErrors = issues.filter(issue => issue.severity === "error" && issue.code === SNAP_LABEL_PART_ISSUE_CODE);
  const hasErrors = binExportErrors.length > 0;
  const hasSnapLabelErrors = snapLabelErrors.length > 0;
  // Fit tests and alignment SVGs contain no lettering.
  const hasNonTextErrors = binExportErrors.some(issue => !issue.surfaceTextIds?.length);
  const savedSnap = spec.labelTab?.snap;
  const snap = activeSnapLabelSettings(spec);
  const expandedFace = snap && activeSnapLabelFace(snap);
  const fixedTextCount = spec.surfaceTexts.length;
  const snapLabelTabs = snap && experimentalEnabled ? labelTabSurfaces(spec) : [];
  const showNoCutoutsWarning = !spec.recessedBorder?.enabled && spec.fill === "solid" && cutouts.length === 0 && fingerHoles.length === 0;
  const [fitCheckDepthMm, setFitCheckDepthMm] = useState(0.6);
  const [surfaceFitCheckThicknessMm, setSurfaceFitCheckThicknessMm] = useState(
    SURFACE_FIT_CHECK_DEFAULT_THICKNESS_MM,
  );
  const [surfaceFitCheckStyle, setSurfaceFitCheckStyle] = useState<SurfaceFitCheckStyle>(
    () => (cutouts.length === 0 && fingerHoles.length > 0 ? "full" : "outline"),
  );
  const effectiveSurfaceFitCheckStyle: SurfaceFitCheckStyle =
    cutouts.length === 0 && fingerHoles.length > 0 ? "full" : surfaceFitCheckStyle;
  const [ultim8DialogOpen, setUltim8DialogOpen] = useState(false);
  const [jigThicknessDraft, setJigThicknessDraft] = useState("");
  const jigThicknessRef = useRef<HTMLInputElement>(null);
  const [threeMfDialogOpen, setThreeMfDialogOpen] = useState(false);
  const [projectNameOpen, setProjectNameOpen] = useState(false);
  const projectNameButtonRef = useRef<HTMLButtonElement>(null);
  const projectNameReturnFocusRef = useRef<HTMLButtonElement | null>(null);
  const threeMfTrigger = useRef<HTMLButtonElement>(null);
  const [pendingExport, setPendingExport] = useState<{
    title: string;
    description: string;
    confirmLabel: string;
    onConfirm: () => void;
  } | null>(null);
  const settings: NonNullable<BinSpecInput["recessedBorder"]> = spec.recessedBorder ?? DEFAULT_RECESSED_BORDER;
  const border = recessedBorder(spec);
  const savedExperimentalFeatures = experimentalEnabled ? [] : [
    border && "recessed border",
    spec.surfaceTexts.some(isExperimentalArtwork) && "artwork",
    spec.wallSlant !== null && "slanted walls",
    (cutouts.some(c => c.designLink) || fingerHoles.some(h => h.designLink)) && "linked designs",
    (cutouts.some(c => c.placementGroup) || fingerHoles.some(h => h.placementGroup)) && "grouped objects",
  ].filter(Boolean);
  const connected = useMemo(() => hasBorderConnection(spec, cutouts, shapesById), [spec, cutouts, shapesById]);
  const { raisedTopColor, recessFloorColor } = bin.materials;
  const accents = border ? [raisedTopColor, recessFloorColor].filter((color): color is string => !!color) : [];
  // A custom channel replaces the regular floor material in matched cuts.
  // Full interior coloring can still leave the ordinary color on their walls.
  const hasColorablePocket = (border && !recessFloorColor) || cutouts.some(c =>
    hasColorablePocketSurfaces(c) && !(border && recessFloorColor && c.matchBorderDepth
      && canMatchBorder(c) && c.colorCoverage !== "interior"));
  const hasSelectedFloorColor = colorPocketFloors && (spec.fill === "none" || hasColorablePocket);
  const floorColorLabel = spec.fill === "none" ? "Bin floor" : cutouts.some(c => c.role !== "hole" && c.colorCoverage === "interior") ? "Pocket interiors" : "Pocket floors";
  const hasSelectedRimColor = colorStackingRim;
  const hasSelectedLabelColor = !!spec.labelTab && labelBackgroundColor !== null;
  const edgeBandColor = colorStackingRim ? stackingRimColor : binColor;
  const rimColorLabel = border?.bandOnLid ? "Lid reveal" : spec.lip === "standard" ? "Stacking rim top" : "Top border";
  const materialColors = [
    { id: "input-bin-color", label: isJig ? "Fixture body" : "Bin body", color: binColor },
    { id: "input-pocket-floor-color", label: floorColorLabel, color: pocketFloorColor },
    { id: "input-stacking-rim-color", label: rimColorLabel, color: stackingRimColor },
    ...(border ? [
      { id: "input-raised-top-color", label: "Raised tops", color: raisedTopColor ?? edgeBandColor },
      { id: "input-recess-floor-color", label: "Recessed floor", color: recessFloorColor ?? (colorPocketFloors ? pocketFloorColor : binColor) },
    ] : []),
    { id: "input-label-background-color", label: "Label background", color: labelBackgroundColor ?? binColor },
    { id: "input-text-color", label: "Text", color: spec.textColor ?? edgeBandColor },
  ];
  const hasMaterialEdits = Object.entries({
    raisedTopColor, recessFloorColor,
    binColor, pocketFloorColor, stackingRimColor, colorPocketFloors, colorStackingRim, colorDividerTops, colorSubBinLabelFrontEdges,
    pocketFloorThicknessMm, stackingRimThicknessMm, borderWidthMm, labelBackgroundColor, labelBackgroundThicknessMm,
  }).some(([key, value]) => value !== DEFAULT_BIN_MATERIALS[key as keyof typeof DEFAULT_BIN_MATERIALS]);
  const textLabelCount = fixedTextCount + (experimentalEnabled && !isJig ? snap?.labels.length ?? 0 : 0);
  const coloredMarks = spec.surfaceTexts.filter(label => label.style !== "deboss");
  const invalidMarks = spec.surfaceTexts.filter(l => binExportErrors.some(i => i.surfaceTextIds?.includes(l.id)));
  const hasSelectedMulticolor =
    accents.length > 0 || hasSelectedFloorColor || hasSelectedRimColor || hasSelectedLabelColor || coloredMarks.length > 0;
  const activeColorCount =
    new Set([binColor, ...accents, ...(hasSelectedLabelColor ? [labelBackgroundColor!] : []), ...(hasSelectedFloorColor ? [pocketFloorColor] : []),
      ...(hasSelectedRimColor ? [stackingRimColor] : []), ...coloredMarks.map(l=>artworkColor(l, spec, bin.materials, edgeBandColor, cutouts)), ...(snap?.labels.some(Boolean) ? [spec.textColor ?? edgeBandColor] : [])]
      .map(color => color.toLowerCase())).size;

  const patchSpec = (
    patch: Partial<BinSpecInput>,
    transient = false,
    historyLabel?: string,
  ) => dispatch({ type: "PATCH_SPEC", patch, transient, historyLabel });

  const setBorder = (patch: Partial<typeof settings>) =>
    patchSpec({ recessedBorder: { ...settings, ...patch } });

  const patchSnap = (patch: Partial<SnapLabelSettings>, transient = false) => {
    if (!spec.labelTab) return;
    const settings = savedSnap ?? { widthMm: 22, clearanceMm: 0.25, labels: [] };
    patchSpec({ labelTab: { ...spec.labelTab, snap: { ...settings, ...patch } } }, transient);
  };

  const holeIds = new Set(cutouts.filter(item => item.role === "hole").map(item => item.id));
  const issueList = (items: readonly ValidationIssue[], context: "export" | "panel") => items.length ? <ul className="space-y-2">
    {items.map(issue => <li key={issueKey(issue)} className="space-y-1">
      <IssueButton issue={issue} objects={issueObjects?.(issue)} context={context} onReveal={onRevealIssue} holeIds={holeIds} />
      {context === "export" && labelIssueActions(issue)}
      {experimentalEnabled && (issue.artworkFitScale || issue.remainingMm !== undefined) && <ArtworkFix issue={issue}/>}
    </li>)}
  </ul> : null;
  const selectedIssues = issues.filter(issue => issue.severity === "error" && issue.code !== "pocket-depth-needed" && (
    (selectedCutoutId && issue.cutoutIds?.includes(selectedCutoutId)) ||
    (selectedFingerHoleId && issue.fingerHoleIds?.includes(selectedFingerHoleId))));

  const jigSetup = useMemo(() => {
    if (!ultim8DialogOpen) return null;
    const thicknessMm = jigThicknessDraft.trim() === "" ? NaN : Number(jigThicknessDraft);
    const min = spec.footprint.kind === "rectangle" ? 2 : HEIGHT_UNIT_MM;
    const max = MAX_HEIGHT_UNITS * HEIGHT_UNIT_MM;
    if (!Number.isFinite(thicknessMm) || thicknessMm < min || thicknessMm > max) {
      return { patch: null, error: `Enter a body thickness from ${min} to ${max} mm.`, warnings: [] };
    }
    const { patch } = ultim8Defaults(spec, thicknessMm, binColor);
    // Preview the same validation and adjustments as Apply, without changing the store.
    let next: BinState;
    try { next = binReducer(bin, { type: "PATCH_SPEC", patch }); }
    catch (error) {
      if (error instanceof ZodError) return { patch: null, error: error.issues[0].message, warnings: [] };
      throw error;
    }
    if (next.editError) return { patch: null, error: next.editError, warnings: [] };
    // Check original access depths before the reducer can clamp them to a thinner body.
    const depthIssues = validateLayout(next.spec, next.cutouts, shapesById, fingerHoles).filter(issue =>
      ["too-deep", "too-shallow", "floor-too-thin", "finger-hole-too-deep", "finger-hole-floor-too-thin"].includes(issue.code));
    return { patch, error: depthIssues.filter(issue => issue.severity === "error").map(issue => issue.message).join(" ") || null,
      warnings: depthIssues.filter(issue => issue.severity === "warning") };
  }, [ultim8DialogOpen, jigThicknessDraft, bin, spec, shapesById, fingerHoles, binColor]);

  const applyUltim8Bottom = (useJigSettings: boolean) => {
    if ((!experimentalEnabled && !isJig) || useJigSettings && (!jigSetup?.patch || jigSetup.error)) return;
    dispatch({ type: "PATCH_SPEC", patch: useJigSettings ? jigSetup!.patch! : {
      flatBottom: false, pegBottom: { ...DEFAULT_PEG_BOTTOM },
    }, historyLabel: "Use Wham Bam Systems ULTIM8-compatible pegs", ...(useJigSettings ? { materialPatch: ultim8Defaults(spec, Number(jigThicknessDraft), binColor).materialPatch } : {}) });
    setUltim8DialogOpen(false);
  };

  const setRectangularCellSpan = (
    axis: "x" | "y",
    span: number,
    transient: boolean,
  ) => {
    const resized = resizeGridToStandardCellSpan(spec, axis, span);
    if (resized.gridX > maxGridCells(resized.gridPitch) || resized.gridY > maxGridCells(resized.gridPitch)) return;
    const promotedToFractionalPitch =
      resized.gridPitch !== spec.gridPitch && resized.gridPitch !== "full";
    patchSpec(
      {
        ...resized,
        ...(promotedToFractionalPitch
          ? {
              magnetHoles: false,
              magnetCrushRibs: false,
              screwHoles: false,
            }
          : {}),
      },
      transient,
      axis === "x" ? "Change bin width" : "Change bin length",
    );
  };

  const selectedCutout = cutouts.find((cutout) => cutout.id === selectedCutoutId) ?? null;
  const matchedPocketSlant = (() => {
    if (!selectedCutout || selectedCutout.role === "hole" || !hasPocketTilt(selectedCutout)) return null;
    const direction = pocketAxis(selectedCutout);
    if (direction.z <= 0) return null;
    const axis = Math.abs(direction.x) >= Math.abs(direction.y) ? "x" : "y";
    const across = axis === "x" ? direction.x : direction.y;
    const other = axis === "x" ? direction.y : direction.x;
    const angleDeg = Math.atan2(across, direction.z) * 180 / Math.PI;
    return Math.abs(other / direction.z) < Math.tan(Math.PI / 180) && Math.abs(angleDeg) <= MAX_WALL_SLANT_ANGLE_DEG
      ? { axis, angleDeg } as const : null;
  })();
  const selectedFingerHole =
    fingerHoles.find((hole) => hole.id === selectedFingerHoleId) ?? null;
  const fingerSizeLimits = selectedFingerHole ? fingerHoleSizeLimits(selectedFingerHole, spec) : null;
  const magnetDepthLimit = selectedFingerHole && refinedActive ? refinedFingerDepthLimit(spec, selectedFingerHole) : null;
  const depthCutout = selectedCutout && selectedCutout.split && !selectedCutout.profileBottom
    ? { ...selectedCutout, depth: selectedCutout.split.depths[selectedPocketSection] }
    : selectedCutout;
  const updatePocketDepth = (depth: DepthSpec, transient = false) => {
    if (!selectedCutout || !selectedShape) return;
    dispatch({ type: "UPDATE_CUTOUT", id: selectedCutout.id,
      patch: { ...pocketDepthChangePatch(spec, selectedShape, selectedCutout, depth, selectedPocketSection), matchBorderDepth: undefined },
      transient, historyLabel: selectedCutout.split ? "Change section depth" : selectedCutout.role === "hole" ? "Change kept depth" : "Change pocket depth" });
  };
  const selectedShape = selectedCutout
    ? (shapesById.get(selectedCutout.shapeId) ?? null)
    : null;
  const depthShape = useMemo(() => {
    if (!selectedShape || !selectedCutout?.split || selectedCutout.profileBottom) return selectedShape;
    const split = resolvePocketSplit(selectedShape.outlineMm, selectedCutout.split.boundary);
    return split.regions ? { ...selectedShape, outlineMm: split.regions[selectedPocketSection] } : selectedShape;
  }, [selectedShape, selectedCutout?.split, selectedCutout?.profileBottom, selectedPocketSection]);

  const throughDisabledReason = selectedCutout && selectedShape
    ? throughChoiceConflict(spec, selectedCutout, selectedShape, selectedPocketSection) : null;
  const cutMaterialConflict = refinedActive && selectedCutout?.role === "hole" && selectedShape
    ? refinedMagnetPocketConflict(spec, { ...selectedCutout, role: undefined }, selectedShape) : null;
  const removeSplitConflict = refinedActive && selectedCutout?.split && selectedShape
    ? refinedMagnetPocketConflict(spec, { ...selectedCutout, split: undefined }, selectedShape) : null;

  const setPocketScale = (axis: "x" | "y", percent: number) => {
    if (!selectedCutout) return;
    const requested = Math.min(20, Math.max(0.05, percent / 100));
    const changedScale = axis === "x" ? selectedCutout.scaleX : selectedCutout.scaleY;
    // The number field also commits on blur. Drawing and linked scaling can
    // leave sub-picometre rounding differences; these are not another edit.
    if (Math.abs(requested - changedScale) < 1e-12) return;
    if (!selectedCutout.aspectRatioLocked) {
      dispatch({
        type: "UPDATE_CUTOUT",
        id: selectedCutout.id,
        patch: axis === "x" ? { scaleX: requested } : { scaleY: requested },
        historyLabel: "Scale tool pocket",
      });
      return;
    }
    let factor = requested / changedScale;
    factor = Math.min(
      20 / selectedCutout.scaleX,
      20 / selectedCutout.scaleY,
      Math.max(
        0.05 / selectedCutout.scaleX,
        0.05 / selectedCutout.scaleY,
        factor,
      ),
    );
    dispatch({
      type: "UPDATE_CUTOUT",
      id: selectedCutout.id,
      patch: {
        scaleX: selectedCutout.scaleX * factor,
        scaleY: selectedCutout.scaleY * factor,
      },
      historyLabel: "Scale tool pocket",
    });
  };
  const pendingRemoval =
    cutouts.find((cutout) => cutout.id === pendingRemovalId) ?? null;
  const pendingRemovalShape = pendingRemoval
    ? (shapesById.get(pendingRemoval.shapeId) ?? null)
    : null;

  const fitLayout = (
    nextCutouts: typeof cutouts,
    historyLabel = "Fit bin to contents",
  ) => {
    const fitted = fitRectangularBinToPlacements(
      nextCutouts,
      shapesById,
      spec,
      fingerHoles,
    );
    dispatch({
      type: "REPLACE_LAYOUT",
      ...fitted,
      historyLabel,
    });
  };

  const surfaceDisabled = exporting || hasNonTextErrors || (effectiveSurfaceFitCheckStyle === "outline" && cutouts.length === 0);
  const fitTestControls = (
          <div
            className="space-y-3 rounded-lg border border-indigo-500/25 bg-indigo-500/5 p-3"
            data-testid="export-preview-layout"
          >
            <div className="flex items-center gap-2">
              <FitDiagram surface />
              <div className="min-w-0">
                <SettingLabel label="Surface fit test" hint="Check the whole surface or 5 mm wide bands around openings. Tool outlines omit the bin perimeter and separate finger access. Widely spaced tools print as separate pieces. This test omits the base, walls, label tab and stacking lip. Check depth and baseplate fit separately." />
                <p className="text-xs">Try your tools in the printed openings.</p>
              </div>
            </div>

            {(cutouts.length > 0 || fingerHoles.length > 0) && (
              <div
                className="space-y-2"
                data-testid="surface-fit-test-export"
              >
                <div className="flex items-center gap-2">
                  <Label className="w-20 shrink-0 text-xs">Shape</Label>
                  <Select value={effectiveSurfaceFitCheckStyle} onValueChange={value => setSurfaceFitCheckStyle(surfaceFitCheckStyleSchema.parse(value))}>
                    <SelectTrigger className="h-8" aria-label="Surface fit test shape" data-testid="select-surface-fit-test-style">
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="full">Full surface</SelectItem>
                      <SelectItem value="outline" disabled={cutouts.length === 0}>Tool outlines · {SURFACE_FIT_CHECK_OUTLINE_WIDTH_MM} mm</SelectItem>
                    </SelectContent>
                  </Select>
                </div>
                <div className="flex items-center gap-2">
                  <Label className="w-20 shrink-0 text-xs">Thickness</Label>
                  <DraftNumberInput
                    className="h-8"
                    value={surfaceFitCheckThicknessMm}
                    min={SURFACE_FIT_CHECK_MIN_THICKNESS_MM}
                    max={SURFACE_FIT_CHECK_MAX_THICKNESS_MM}
                    step={0.2}
                    normalize={(value) =>
                      Math.min(
                        SURFACE_FIT_CHECK_MAX_THICKNESS_MM,
                        Math.max(SURFACE_FIT_CHECK_MIN_THICKNESS_MM, value),
                      )
                    }
                    onValueChange={setSurfaceFitCheckThicknessMm}
                    aria-label="Surface fit test thickness in millimeters"
                    data-testid="input-surface-fit-test-thickness"
                  />
                  <span className="text-xs text-muted-foreground">mm</span>
                </div>
                <Button
                  variant="outline"
                  size="sm"
                  className="w-full"
                  disabled={surfaceDisabled}
                  onClick={() =>
                    setPendingExport({
                      title: "Save surface fit test STL?",
                      description: effectiveSurfaceFitCheckStyle === "outline"
                        ? `Download ${SURFACE_FIT_CHECK_OUTLINE_WIDTH_MM} mm wide tool outlines, ${surfaceFitCheckThicknessMm} mm thick.`
                        : `Download the complete pocket layout as a ${surfaceFitCheckThicknessMm} mm thin plate.`,
                      confirmLabel: "Download STL",
                      onConfirm: () => onExportSurfaceFitCheck(surfaceFitCheckThicknessMm, effectiveSurfaceFitCheckStyle),
                    })
                  }
                  data-testid="button-export-surface-fit-test"
                >
                  <Download className="h-4 w-4" />
                  {exporting ? "Building…" : "Save surface fit test STL"}
                </Button>
                <SlicerExport disabled={surfaceDisabled} format="STL"
                  description={effectiveSurfaceFitCheckStyle === "outline"
                    ? `Tool outlines · ${SURFACE_FIT_CHECK_OUTLINE_WIDTH_MM} mm wide · ${surfaceFitCheckThicknessMm} mm thick`
                    : `Full surface · ${surfaceFitCheckThicknessMm} mm thick`}
                  buildModel={() => buildFitModel({ kind: "surface", style: effectiveSurfaceFitCheckStyle, thicknessMm: surfaceFitCheckThicknessMm })} />
              </div>
            )}

            {selectedCutout && selectedShape ? (
              <div className="space-y-2 border-t pt-2.5">
                <div className="flex items-center gap-2">
                  <FitDiagram />
                  <div className="min-w-0">
                  <SettingLabel label="Tool fit template" hint={selectedCutout.profileBottom
                    ? "The source silhouette, including its Trace margin and profile scale. Use a surface fit test to check the straight slot width."
                    : "A filled tool outline without the bin or finger access features. Includes its Trace margin, signed pocket clearance, and outline corner rounding."} />
                  <p className="text-xs">Print a solid silhouette of the selected tool.</p>
                  <p className="truncate text-xs font-medium" title={pocketName(selectedCutout, selectedShape)}>{pocketName(selectedCutout, selectedShape)}</p>
                  </div>
                </div>
                <div className="flex items-center gap-2">
                  <Label className="w-20 shrink-0 text-xs">Thickness</Label>
                  <DraftNumberInput
                    className="h-8"
                    value={fitCheckDepthMm}
                    min={0.5}
                    max={30}
                    step={0.1}
                    normalize={(value) => Math.min(30, Math.max(0.5, value))}
                    onValueChange={setFitCheckDepthMm}
                    aria-label="Fit template thickness in millimeters"
                    data-testid="input-fit-check-depth"
                  />
                  <span className="text-xs text-muted-foreground">mm</span>
                </div>
                <Button
                  variant="outline"
                  size="sm"
                  className="w-full"
                  disabled={exporting}
                  onClick={() => setPendingExport({
                    title: "Save fit template STL?",
                    description: selectedCutout.profileBottom
                      ? `Download the source profile of “${pocketName(selectedCutout, selectedShape)}” at ${fitCheckDepthMm} mm thick. Use a surface fit test to check the slot width.`
                      : `Download the filled outline of “${pocketName(selectedCutout, selectedShape)}” at ${fitCheckDepthMm} mm thick.`,
                    confirmLabel: "Download STL",
                    onConfirm: () => onExportFitCheck(selectedCutout.id, fitCheckDepthMm),
                  })}
                  data-testid="button-export-fit-check"
                >
                  <Download className="h-4 w-4" />
                  {exporting ? "Building…" : "Save fit template STL"}
                </Button>
                <SlicerExport disabled={exporting} format="STL"
                  description={`${selectedCutout.profileBottom ? "Source profile" : "Filled outline"} of “${pocketName(selectedCutout, selectedShape)}” · ${fitCheckDepthMm} mm thick`}
                  buildModel={() => buildFitModel({ kind: "template", cutout: selectedCutout, shape: selectedShape, thicknessMm: fitCheckDepthMm })} />
              </div>
            ) : cutouts.length > 0 ? (
              <p className="border-t pt-2.5 text-[11px] text-muted-foreground">
                Select a tool cutout to export a fit template.
              </p>
            ) : (
              <div
                className="space-y-2 border-t pt-2.5"
                data-testid="export-preview-empty"
              >
                <p className="text-[11px] text-muted-foreground">
                  Add a tool cutout to enable fit templates.
                </p>
                <Button
                  variant="outline"
                  size="sm"
                  className="w-full"
                  onClick={() => navigate("/")}
                  data-testid="button-go-to-trace"
                >
                  Go to Trace
                </Button>
              </div>
            )}
          </div>
  );

  const groupAction = (ref: GroupRef, action: "duplicate" | "remove") => {
    const members = expandGroupSelection({ cutouts, fingerHoles }, [ref]);
    dispatch({ type: "SET_SELECTION", selection: members });
    if (action === "remove") dispatch({ type: "REMOVE_SELECTION" });
    else dispatch({ type: "DUPLICATE_SELECTION", ids: members.map(source => ({ source, id: crypto.randomUUID() })),
      labels: new Map(cutouts.map(c => [c.id, pocketName(c, shapesById.get(c.shapeId))])) });
  };
  const retainedHoleCount = cutouts.filter(c => c.role === "hole").length;
  const pocketCount = cutouts.length - retainedHoleCount;
  const pocketList = cutouts.length > 0 && (
            <div className="space-y-1" aria-label="Choose a pocket to edit">
              {cutouts.map((cutout) => {
                const shape = shapesById.get(cutout.shapeId);
                const name = pocketName(cutout, shape);
                const isSelected = selection.some(ref => ref.kind === "pocket" && ref.id === cutout.id);
                const startRenaming = () => {
                  if (!shape) return;
                  if (!inspector) dispatch({ type: "SELECT_CUTOUT", id: cutout.id });
                  setRenamingPocketId(cutout.id);
                };
                return (
                  <div key={cutout.id} data-testid={`cutout-row-${cutout.id}`} onContextMenu={event => { if (!usesNativeEditingMenu(event.target) && openObjectMenu?.({ kind: "pocket", id: cutout.id }, contextMenuPoint(event))) event.preventDefault(); }} className={cn(
                    "flex items-center rounded-md border text-xs",
                    isSelected ? "border-violet-500/50 bg-violet-500/10" : "border-transparent hover:bg-accent",
                  )}>
                    {<label className="ml-1 flex h-8 w-6 max-md:h-11 max-md:w-11 shrink-0 cursor-pointer items-center justify-center [@media(pointer:coarse)]:h-11 [@media(pointer:coarse)]:w-11"><input type="checkbox" className="h-4 w-4 accent-primary" aria-label={`Include ${name} in selection`} checked={isSelected}
                      onChange={() => { inspector?.keepObjectsOpen(); dispatch({ type: "SELECT_CUTOUT", id: cutout.id, additive: true }); }} /></label>}
                    {renamingPocketId === cutout.id && shape ? (
                      <EditableObjectName key={cutout.id} name={name} kind="shape" onRename={(name) => dispatch({ type: "UPDATE_CUTOUT", id: cutout.id, patch: { name }, historyLabel: cutout.role === "hole" ? "Rename hole" : "Rename pocket" })} onDone={() => setRenamingPocketId(null)} />
                    ) : (() => {
                      const statusBadges = [
                        cutout.role === "hole" ? "Hole" : null,
                        cutout.depthPending ? "Depth needed" : null,
                        cutout.placementGroup ? "Grouped" : null,
                        cutout.designLink ? "Linked geometry" : null,
                      ].filter((badge): badge is string => badge !== null);
                      const statusId = statusBadges.length > 0 ? `pocket-status-${cutout.id}` : undefined;
                      return (
                        <>
                          <button
                            type="button"
                            className="flex min-h-8 max-md:min-h-11 min-w-0 flex-1 items-center gap-2 rounded px-2 py-1 text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring [@media(pointer:coarse)]:min-h-11"
                            aria-label={`${name} — edit ${cutout.role === "hole" ? "hole" : "pocket"} properties`}
                            aria-describedby={statusId}
                            aria-pressed={isSelected}
                            aria-controls="pocket-properties"
                            data-object-id={cutout.id} data-testid={`button-select-${cutout.id}`}
                            title="Double-click to rename"
                            onDoubleClick={startRenaming}
                            onClick={event => {
                              // Keep the name under the pointer for a possible second click.
                              selectingPocketFromList.current = selectedCutoutId !== cutout.id;
                              dispatch({ type: "SELECT_CUTOUT", id: cutout.id, additive: (event.shiftKey || event.metaKey || event.ctrlKey) });
                              if (event.shiftKey || event.metaKey || event.ctrlKey) inspector?.keepObjectsOpen();
                              else openObject("pocket", cutout.id, event.currentTarget);
                            }}
                          >
                            <span className={cn("min-w-0 flex-1 truncate", isSelected && "font-medium text-violet-700 dark:text-violet-300")}><ObjectName name={name} /></span>
                            {cutout.role === "hole" && <span aria-hidden="true" className="text-[10px] text-muted-foreground">Hole</span>}
                            {cutout.depthPending && <span aria-hidden="true" className="text-[10px] text-muted-foreground">Depth needed</span>}
                            {cutout.placementGroup && <span aria-hidden="true" className="text-[10px] text-muted-foreground">Grouped</span>}
                            {cutout.designLink && <Link2 className="h-3 w-3 shrink-0" aria-hidden="true" />}
                          </button>
                          {statusId && <span id={statusId} className="sr-only">{statusBadges.join(", ")}</span>}
                        </>
                      );
                    })()}
                    <ObjectActions name={name}>
                    <button type="button" className="flex h-8 w-7 shrink-0 items-center justify-center rounded text-muted-foreground hover:bg-accent hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring [@media(pointer:coarse)]:h-11 [@media(pointer:coarse)]:w-11" aria-label={`Rename ${name}`} disabled={!shape} data-testid={`button-rename-${cutout.id}`} onClick={startRenaming}>
                      <Pencil className="h-3.5 w-3.5" />
                    </button>
                    <button type="button" className="flex h-8 w-7 shrink-0 items-center justify-center rounded text-muted-foreground hover:bg-accent hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring [@media(pointer:coarse)]:h-11 [@media(pointer:coarse)]:w-11" aria-label={cutout.placementGroup ? `Duplicate group containing ${name}` : `Duplicate ${name}`} data-testid={`button-duplicate-${cutout.id}`} onClick={() => cutout.placementGroup ? groupAction({ kind: "pocket", id: cutout.id }, "duplicate") : dispatch({ type: "DUPLICATE_CUTOUT", id: cutout.id, newId: crypto.randomUUID(), labels: new Map(cutouts.map(c => [c.id, pocketName(c, shapesById.get(c.shapeId))])) })}>
                      <Copy className="h-3.5 w-3.5" />
                    </button>
                    <button type="button" className="flex h-8 w-7 shrink-0 items-center justify-center rounded text-muted-foreground hover:bg-accent hover:text-destructive focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring [@media(pointer:coarse)]:ml-1 [@media(pointer:coarse)]:h-11 [@media(pointer:coarse)]:w-11" aria-label={cutout.placementGroup ? `Remove group containing ${name}` : `Remove ${name}`} data-testid={`button-remove-${cutout.id}`} onClick={() => cutout.placementGroup ? groupAction({ kind: "pocket", id: cutout.id }, "remove") : dispatch({ type: "REQUEST_REMOVE_CUTOUT", id: cutout.id })}>
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                    </ObjectActions>
                  </div>
                );
              })}
            </div>
          );
  const fingerList = fingerHoles.length > 0 && (
              <div className="space-y-1" aria-label="Choose finger access to edit">
                {fingerHoles.map((hole, index) => {
                  const isSelected = selection.some(ref => ref.kind === "finger" && ref.id === hole.id);
                  const name = hole.name ?? `Finger access ${index + 1}`;
                  const startRenaming = () => {
                    if (!inspector) dispatch({ type: "SELECT_FINGER_HOLE", id: hole.id });
                    setRenamingFingerId(hole.id);
                  };
                  return (
                    <div key={hole.id} data-testid={`finger-hole-row-${hole.id}`} onContextMenu={event => { if (!usesNativeEditingMenu(event.target) && openObjectMenu?.({ kind: "finger", id: hole.id }, contextMenuPoint(event))) event.preventDefault(); }} className={cn(
                      "flex items-center rounded-md border text-xs",
                      isSelected ? "border-cyan-500/50 bg-cyan-500/10" : "border-transparent hover:bg-accent",
                    )}>
                      {<label className="ml-1 flex h-8 w-6 max-md:h-11 max-md:w-11 shrink-0 cursor-pointer items-center justify-center [@media(pointer:coarse)]:h-11 [@media(pointer:coarse)]:w-11"><input type="checkbox" className="h-4 w-4 accent-primary" aria-label={`Include ${name} in selection`} checked={isSelected}
                        onChange={() => { inspector?.keepObjectsOpen(); dispatch({ type: "SELECT_FINGER_HOLE", id: hole.id, additive: true }); }} /></label>}
                      {renamingFingerId === hole.id ? (
                        <EditableObjectName key={hole.id} name={name} kind="finger-hole"
                          onRename={(name) => dispatch({ type: "UPDATE_FINGER_HOLE", id: hole.id, patch: { name }, historyLabel: "Rename finger access" })}
                          onDone={() => setRenamingFingerId(null)} />
                      ) : (() => {
                        const statusBadges = [
                          hole.placementGroup ? "Grouped" : null,
                          hole.designLink ? "Linked geometry" : null,
                        ].filter((badge): badge is string => badge !== null);
                        const statusId = statusBadges.length > 0 ? `finger-status-${hole.id}` : undefined;
                        return (
                          <>
                            <button type="button"
                              className="flex min-h-11 min-w-0 flex-1 items-center gap-2 rounded px-2 py-1 text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                              aria-label={`${name} — edit finger access properties`} aria-describedby={statusId} aria-pressed={isSelected} aria-controls="finger-access-properties"
                              data-object-id={hole.id} data-testid={`button-select-finger-hole-${hole.id}`}
                              title="Double-click to rename"
                              onDoubleClick={startRenaming}
                              onClick={event => { dispatch({ type: "SELECT_FINGER_HOLE", id: hole.id, additive: (event.shiftKey || event.metaKey || event.ctrlKey) }); if (event.shiftKey || event.metaKey || event.ctrlKey) inspector?.keepObjectsOpen(); else openObject("finger", hole.id, event.currentTarget); }}>
                              <span className={cn("min-w-0 flex-1 truncate", isSelected && "font-medium text-cyan-700 dark:text-cyan-300")}><ObjectName name={name} /></span>
                              {hole.placementGroup && <span aria-hidden="true" className="text-[10px] text-muted-foreground">Grouped</span>}
                              {hole.designLink && <Link2 className="h-3 w-3 shrink-0" aria-hidden="true" />}
                            </button>
                            {statusId && <span id={statusId} className="sr-only">{statusBadges.join(", ")}</span>}
                          </>
                        );
                      })()}
                      <ObjectActions name={name}>
                      <button type="button" className="flex h-11 w-11 shrink-0 items-center justify-center rounded text-muted-foreground hover:bg-accent hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                        aria-label={`Rename ${name}`} data-testid={`button-rename-finger-hole-${hole.id}`}
                        title={`Rename ${name}`}
                        onClick={startRenaming}>
                        <Pencil className="h-3.5 w-3.5" />
                      </button>
                      <button type="button" className="flex h-11 w-11 shrink-0 items-center justify-center rounded text-muted-foreground hover:bg-accent hover:text-destructive focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring [@media(pointer:coarse)]:ml-1"
                        title={`Remove ${name}`}
                        aria-label={hole.placementGroup ? `Remove group containing ${name}` : `Remove ${name}`} onClick={() => hole.placementGroup ? groupAction({ kind: "finger", id: hole.id }, "remove") : dispatch({ type: "REMOVE_FINGER_HOLE", id: hole.id })}>
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                      </ObjectActions>
                    </div>
                  );
                })}
              </div>
            );
  const pocketTopRounding = selectedCutout && (
                  <MmSlider
                    label="Top edge rounding"
                    value={selectedCutout.topFilletMm}
                    min={0}
                    max={5}
                    step={0.2}
                    onChange={(topFilletMm, transient) =>
                      dispatch({
                        type: "UPDATE_CUTOUT",
                        id: selectedCutout.id,
                        patch: { topFilletMm },
                        historyLabel: "Change top edge round",
                        transient,
                      })
                    }
                    hintAsTooltip
                    hint={selectedCutout.role === "hole" ? "Expands the kept outline near its top edge, reducing the surrounding pocket opening." : "Rounds the pocket wall into the top surface of the bin."}
                  />
  );
  const pocketClearance = selectedCutout && selectedShape && (
              <details className="group/clearance border-t pt-1 text-xs" data-testid="pocket-clearance-settings">
                <summary className="flex cursor-pointer list-none items-center justify-between gap-2 py-2 font-medium [&::-webkit-details-marker]:hidden">
                  <span className="min-w-0 space-y-1">
                    <span className="flex items-center gap-1">{selectedCutout.role === "hole" ? "Hole offset" : "Extra pocket clearance"}
                      <HelpHint label={selectedCutout.role === "hole" ? "hole offset" : "extra pocket clearance"}>
                        {selectedCutout.role === "hole" ? "A positive offset keeps more material and narrows the surrounding pocket. A negative offset keeps less." : "Positive values enlarge the pocket. Negative values shrink it. Narrow features can disappear when shrunk."}
                      </HelpHint>
                    </span>
                    <span className="block font-normal text-muted-foreground">{clearanceSummary(selectedShape, selectedCutout)}</span>
                  </span>
                  <ChevronDown className="h-3.5 w-3.5 shrink-0 transition-transform group-open/clearance:rotate-180" />
                </summary>
                <div className="space-y-2 pb-2" id="pocket-extra" tabIndex={-1} key={selectedCutout.id}>
                  <MmSlider
                    label={selectedCutout.role === "hole" ? "Hole offset" : "Extra pocket clearance"}
                    value={selectedCutout.clearanceMm}
                    centered
                    inline
                    min={-2}
                    max={2}
                    step={0.1}
                    onChange={(clearanceMm, transient) =>
                      dispatch({
                        type: "UPDATE_CUTOUT",
                        id: selectedCutout.id,
                        patch: { clearanceMm },
                        historyLabel: selectedCutout.role === "hole" ? "Change hole offset" : "Change pocket clearance",
                        transient,
                      })
                    }
                  />
                </div>
              </details>
  );
  const basicSize = selectedCutout && selectedShape && simplePocketSize(spec, selectedShape, selectedCutout);
  const pocketProperties = selectedCutout && selectedShape && (
            <PropertySurface tone="violet" id="pocket-properties" role="region" aria-label={selectedCutout.role === "hole" ? "Selected hole properties" : "Selected pocket properties"}>
              <div className="property-heading -mx-3 -mt-3 flex min-w-0 flex-wrap items-center gap-2 rounded-t-lg border-b px-3 py-2" data-testid="pocket-properties-heading">
                {mobile && !inspector ? <MobileObjectHeading kind="pocket" name={pocketName(selectedCutout, selectedShape)} /> : <>
                <h3 className={mobile && inspector && basicSize ? "sr-only" : "text-xs font-semibold"}>{selectedCutout.role === "hole" ? "Hole properties" : "Pocket properties"}</h3>
                <span className={inspector ? "sr-only" : "min-w-0 flex-1 truncate text-xs"} title={pocketName(selectedCutout, selectedShape)}>{pocketName(selectedCutout, selectedShape)}</span>
                </>}
                {basicSize && <p className="min-w-[6rem] flex-1 text-xs text-muted-foreground" data-testid="basic-pocket-dimensions">{basicSize}</p>}
                <Button
                  variant={editorMode === "contour" ? "default" : "outline"}
                  size="sm"
                  className="ml-auto shrink-0"
                  aria-label={editorMode === "contour" ? "Finish contour editing" : "Edit contour"}
                  aria-pressed={editorMode === "contour"}
                  data-testid="button-edit-contour"
                  disabled={hasPocketTilt(selectedCutout)}
                  title={hasPocketTilt(selectedCutout) ? "Reset to X–Y plane before editing the contour." : undefined}
                  onClick={() => {
                    const editing = editorMode === "contour";
                    dispatch({
                      type: "SET_EDITOR_MODE",
                      editorMode: editing ? "placement" : "contour",
                    });
                    if (!editing) {
                      dispatch({ type: "SET_VIEW_MODE", viewMode: "2d" });
                    }
                  }}
                >
                  <Spline className="h-3 w-3" />
                  {editorMode === "contour" ? "Done" : "Edit contour"}
                </Button>
              </div>
              <Button size="sm" variant="link" type="button"
                className="h-auto px-0 text-xs" title="Original outline before placement, clearance and rounding"
                onClick={() => downloadBlob(new Blob([pocketSourceSvg(selectedShape)], { type: "image/svg+xml" }), "pocket-outline.svg")}>
                Save source outline SVG
              </Button>
              {issueList(selectedIssues, "panel")}


              {!inspector && <ObjectGroupControls />}
              {selectedCutout.placementGroup && <p className="py-2 text-xs text-muted-foreground">Geometry below applies to {pocketName(selectedCutout, selectedShape)}{selectedCutout.designLink ? " and its linked copies" : ""}. Move and Rotate affect the whole group.</p>}
              <label className="flex items-center gap-2 py-2 text-xs">
                Type
                <select aria-label="Outline type" className="h-9 min-w-0 flex-1 rounded border border-input bg-background px-2"
                  value={selectedCutout.role ?? "pocket"} onChange={event => dispatch({ type: "UPDATE_CUTOUT", id: selectedCutout.id,
                    patch: { role: event.target.value === "hole" ? "hole" : undefined }, historyLabel: "Change outline type" })}>
                  <option value="pocket" disabled={!!cutMaterialConflict}>Pocket — cut material</option>
                  <option value="hole">Hole — keep material</option>
                </select>
              </label>
              {cutMaterialConflict && <p className="text-xs text-muted-foreground">Switching to a pocket would cut material. {cutMaterialConflict}</p>}
              {selectedCutout.designLink && <p className="pb-2 text-xs text-muted-foreground">Changing type updates every linked copy.</p>}
              {selectedCutout.role === "hole" && <p className="pb-2 text-xs text-muted-foreground">Keeps material wherever this object overlaps a pocket. Move, resize, edit its contour, or remove it independently. Depth sets how far down material is kept.</p>}
              <PocketInsertionControls cutout={selectedCutout} shape={selectedShape} />
              <PocketColorControls key={selectedCutout.id} cutout={selectedCutout} enabled={colorPocketFloors} onEnable={() => onColorPocketFloorsChange(true)} />
              {!inspector && !!selectedCutout.designLink && <LinkedDesignControls kind="pocket" activeId={selectedCutout.id} labels={new Map(cutouts.map(c => [c.id, pocketName(c, shapesById.get(c.shapeId))]))} />}
              {selectedCutout.depthPending ? <Button variant="outline" onClick={() => onRevealIssue({ code: "pocket-depth-needed", severity: "error", message: "Depth needed", cutoutIds: [selectedCutout.id] })}>{selectedCutout.role === "hole" ? "Set hole depth" : "Set pocket depth"}</Button> : <PocketDepthSummary cutout={depthCutout!} shape={depthShape!} section={section} inspect={inspectPocket}>
                {selectedCutout.split && <div className="flex gap-1 pb-2" role="group" aria-label="Section to edit">
                  {([0, 1] as const).map(index => <Button key={index} type="button" size="sm"
                    className="flex-1" variant={selectedPocketSection === index ? "secondary" : "outline"}
                    aria-pressed={selectedPocketSection === index}
                    onClick={() => dispatch({ type: "SELECT_CUTOUT", id: selectedCutout.id, section: index })}>
                    Section {index === 0 ? "A" : "B"}
                  </Button>)}
                </div>}
                <section className="space-y-2 pb-2" aria-label={selectedCutout.role === "hole" ? "Hole depth" : "Pocket depth"} key={`${selectedCutout.id}-${selectedPocketSection}-${!!selectedCutout.split}`}>
                  <div className="flex items-center gap-2">
                    <Select
                      value={selectedCutout.matchBorderDepth ? "border" : depthCutout!.depth.mode}
                      onValueChange={(mode) => {
                        if (mode === "border" && border?.depth) {
                          dispatch({ type: "UPDATE_CUTOUT", id: selectedCutout.id, historyLabel: "Match border depth",
                            patch: { matchBorderDepth: true, depth: { mode: "mm", value: border.depth } } });
                          return;
                        }
                        const resolved = resolvePlacedPocketDepth(spec, depthCutout!.depth, depthShape!, depthCutout!);
                        const depth =
                          mode === "through"
                            ? ({ mode: "through" } as const)
                            : mode === "mm"
                              ? ({ mode: "mm", value: Math.max(0.1, resolved.axialDepthMm ?? resolved.infillTopZ - defaultPocketFloorThicknessMm(spec)) } as const)
                              : ({ mode: "remaining", floorThicknessMm: hasSmoothBase(spec) ? defaultPocketFloorThicknessMm(spec) : Math.max(0, resolved.floorZ ?? defaultPocketFloorThicknessMm(spec)) } as const);
                        updatePocketDepth(depth);
                      }}
                    >
                      <SelectTrigger className="h-9 flex-1" aria-label={selectedCutout.role === "hole" ? "Hole depth mode" : "Pocket depth mode"}>
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        <SelectItem value="remaining">{selectedCutout.role === "hole" ? "Set bottom height" : "Keep floor thickness"}</SelectItem>
                        {((experimentalEnabled && border) || selectedCutout.matchBorderDepth) && canMatchBorder(selectedCutout) &&
                          <SelectItem value="border" disabled={!border?.depth}>{border ? "Match border depth" : "Match paused"}</SelectItem>}
                        <SelectItem value="mm">{selectedCutout.role === "hole" ? "Fixed kept depth" : "Fixed depth"}</SelectItem>
                        <SelectItem value="through" disabled={!!throughDisabledReason}>{selectedCutout.role === "hole" ? hasRigidPocket(selectedCutout) ? "Keep original depth" : "Keep full depth" : "Through"}</SelectItem>
                      </SelectContent>
                    </Select>
                    {selectedCutout.role !== "hole" && hasSmoothBase(spec) && depthCutout!.depth.mode === "remaining" && <HelpHint label="remaining floor thickness">Measured from the flat slab underside above any peg roots. A 2 mm floor lets pockets extend into the former base area.</HelpHint>}
                    {selectedCutout.matchBorderDepth && depthCutout!.depth.mode === "mm" &&
                      <span className="text-xs tabular-nums">{Number(depthCutout!.depth.value.toFixed(3))} mm</span>}
                    {!selectedCutout.matchBorderDepth && depthCutout!.depth.mode === "mm" && (
                      <DraftNumberInput
                        className="h-9 w-20 text-base font-semibold"
                        aria-label={selectedCutout.role === "hole" ? "Hole kept depth in millimeters" : "Pocket cut depth in millimeters"}
                        value={depthCutout!.depth.value}
                        displayPrecision={3}
                        min={1}
                        step={1}
                        onValueChange={(value) => {
                          // Blurring the field also commits; avoid a duplicate undo step.
                          if (depthCutout!.depth.mode !== "mm" || depthCutout!.depth.value !== value) {
                            updatePocketDepth({ mode: "mm", value });
                          }
                        }}
                      />
                    )}
                  </div>

                  {experimentalEnabled && border && !selectedCutout.role && !canMatchBorder(selectedCutout) &&
                    <p className="text-xs text-muted-foreground">Match border depth needs one flat, upright pocket cut from the fill surface.</p>}
                  {selectedCutout.matchBorderDepth && selectedCutout.bottomFilletMm > 0 &&
                    <p className="text-xs text-muted-foreground">Matching flattens the bottom edge. Choose Fixed depth to restore the saved fillet.</p>}
                  {!refinedActive && selectedCutout.role !== "hole" && depthCutout!.depth.mode === "through"
                    && !hasRigidPocket(selectedCutout) && !selectedCutout.profileBottom &&
                    <p role="status" className="text-xs text-muted-foreground">{THROUGH_MAGNET_HINT}</p>}
                  {throughDisabledReason && <p role="status" className="text-xs text-muted-foreground">{throughDisabledReason}</p>}
                  {depthCutout!.depth.mode === "remaining" && <MmSlider label={selectedCutout.role === "hole" ? "Bottom height above underside" : "Remaining floor thickness"} value={depthCutout!.depth.floorThicknessMm} min={0} max={Math.max(7, spec.heightUnits * 7)} step={0.5}
                    onChange={(floorThicknessMm, transient) => updatePocketDepth({ mode: "remaining", floorThicknessMm }, transient)} />}
                  {hasRigidPocket(selectedCutout) && depthCutout!.depth.mode === "remaining" && <p className="text-[11px] text-muted-foreground">{selectedCutout.role === "hole" ? "The bottom height limits the kept volume without changing its original profile." : "The floor limit clips only the cut. Raising the pocket restores its original profile."}</p>}
                  {hasRigidPocket(selectedCutout) && depthCutout!.depth.mode === "through" && <p className="text-[11px] text-muted-foreground">{selectedCutout.role === "hole" ? "Preserves the kept volume. Z movement stops when its lowest point reaches the bin underside." : "Preserves the original shape. Z movement stops when the lowest point reaches the bin underside; raising it restores material."}</p>}
                  {selectedCutout.split && <p className="text-[11px] text-muted-foreground">Depth applies to the selected section. Size and edges apply to the whole object.</p>}
                </section>
              </PocketDepthSummary>}
              {!selectedCutout.depthPending && !selectedCutout.profileBottom && <PocketSplitControls cutout={selectedCutout} removeDisabledReason={removeSplitConflict} />}
              <details className="group/size border-t pt-1 text-xs" aria-label={selectedCutout.role === "hole" ? "Hole size and scale" : "Pocket size and scale"} data-testid="pocket-size-settings">
                <summary className="flex cursor-pointer list-none items-center justify-between gap-2 py-2 font-medium [&::-webkit-details-marker]:hidden">
                  Size &amp; scale
                  <ChevronDown className="h-3.5 w-3.5 shrink-0 transition-transform group-open/size:rotate-180" />
                </summary>
                <div className="pb-2" key={selectedCutout.id}><PocketSizeInputs cutout={selectedCutout} shape={selectedShape} setScale={setPocketScale} /></div>
              </details>

              {!selectedCutout.profileBottom && <details className="group/more border-t pt-1 text-xs" data-testid="pocket-edge-settings">
                <summary className="flex cursor-pointer list-none items-center justify-between py-1.5 font-medium [&::-webkit-details-marker]:hidden">
                  <span className="flex items-center gap-1">Edges &amp; corners <HelpHint label="edges and corners">Soften sharp corners and edges. Values are rounding radii in millimeters; 0 keeps an edge sharp.</HelpHint></span>
                  <ChevronDown className="h-3.5 w-3.5 transition-transform group-open/more:rotate-180" />
                </summary>
                <div className="space-y-3 pt-2" key={selectedCutout.id}>
                  {pocketTopRounding}
                  {selectedCutout.matchBorderDepth
                    ? <p className="text-xs text-muted-foreground">The matched floor stays flat at the border.</p>
                    : <MmSlider
                    label="Bottom edge fillet"
                    value={selectedCutout.bottomFilletMm}
                    min={0}
                    max={4}
                    step={0.2}
                    onChange={(bottomFilletMm, transient) =>
                      dispatch({
                        type: "UPDATE_CUTOUT",
                        id: selectedCutout.id,
                        patch: { bottomFilletMm },
                        historyLabel: "Change bottom fillet",
                        transient,
                      })
                    }
                    hintAsTooltip
                    hint={selectedCutout.role === "hole" ? "Narrows the kept volume near its bottom; the transition ends one radius above the bottom." : "Rounds the wall into the floor; the transition ends one radius above the floor."}
                  />}
                  <MmSlider
                    label="Outline corner rounding"
                    value={selectedCutout.cornerRoundMm}
                    min={0}
                    max={3}
                    step={0.5}
                    onChange={(cornerRoundMm, transient) =>
                      dispatch({
                        type: "UPDATE_CUTOUT",
                        id: selectedCutout.id,
                        patch: { cornerRoundMm },
                        historyLabel: "Change outline corner round",
                        transient,
                      })
                    }
                    hintAsTooltip
                    hint={selectedCutout.role === "hole" ? "Rounds sharp corners in the kept outline from top to bottom." : "Rounds sharp corners in the pocket outline from top to bottom."}
                  />

                </div>
              </details>}

              <PocketMeasurements cutout={selectedCutout} shape={selectedShape}>
                <div className="flex items-center gap-2">
                  <Label className="w-16 shrink-0 text-xs">Rotation</Label>
                  <DraftNumberInput
                    className="h-8"
                    aria-label={selectedCutout.role === "hole" ? "Hole rotation in degrees" : "Pocket rotation in degrees"}
                    value={selectedCutout.rotationDeg}
                    displayPrecision={1}
                    step={15}
                    normalize={(value) => ((value % 360) + 360) % 360}
                    onValueChange={(rotationDeg) =>
                      dispatch({
                        type: "UPDATE_CUTOUT",
                        id: selectedCutout.id,
                        patch: { rotationDeg },
                        historyLabel: selectedCutout.role === "hole" ? "Rotate hole" : "Rotate tool pocket",
                      })
                    }
                  />
                  <FeatureSwitch
                    label="Mirror"
                    description=""
                    checked={selectedCutout.mirrored}
                    onChange={(mirrored) =>
                      dispatch({
                        type: "UPDATE_CUTOUT",
                        id: selectedCutout.id,
                        patch: { mirrored },
                        historyLabel: selectedCutout.role === "hole" ? "Mirror hole" : "Mirror tool pocket",
                      })
                    }
                  />
                </div>

              </PocketMeasurements>

              {editorMode === "contour" && (
                <p className="rounded-md bg-violet-500/10 px-2.5 py-2 text-[11px] text-violet-800 dark:text-violet-200">
                  {selectedShape?.curvesMm
                    ? "Drag an edge to bend it or drag a handle to shape the curve. Use Split edge to add an anchor."
                    : "Drag points to reshape. Click near an edge to add a point; right-click a point for actions."}
                </p>
              )}

              {(inspector || !selectedCutout.designLink) && <AdvancedLinks linked={!!selectedCutout.designLink}><LinkedDesignControls kind="pocket" activeId={selectedCutout.id} labels={new Map(cutouts.map(c => [c.id, pocketName(c, shapesById.get(c.shapeId))]))} /></AdvancedLinks>}
              {!selectedCutout.profileBottom && pocketClearance}
            </PropertySurface>
          );
  const fingerProperties = selectedFingerHole && fingerSizeLimits && (
              <PropertySurface tone="cyan" id="finger-access-properties" role="region" aria-label="Selected finger access properties">
                <div className="property-heading -mx-3 -mt-3 flex min-w-0 flex-wrap items-center gap-2 rounded-t-lg border-b px-3 py-2" data-testid="finger-access-properties-heading">
                  {mobile && !inspector ? <MobileObjectHeading kind="finger" name={selectedFingerHole.name ?? `Finger access ${fingerHoles.indexOf(selectedFingerHole) + 1}`} /> : <>
                  <h3 className="text-xs font-semibold">Finger access properties</h3>
                  <span className={inspector ? "sr-only" : "min-w-0 flex-1 truncate text-xs"}>{selectedFingerHole.name ?? `Finger access ${fingerHoles.indexOf(selectedFingerHole) + 1}`}</span>
                  </>}
                </div>
              {issueList(selectedIssues, "panel")}
              {!inspector && <ObjectGroupControls />}
              {selectedFingerHole.placementGroup && <p className="py-2 text-xs text-muted-foreground">Geometry below applies to {selectedFingerHole.name ?? `Finger access ${fingerHoles.indexOf(selectedFingerHole) + 1}`}{selectedFingerHole.designLink ? " and its linked copies" : ""}. Move and Rotate affect the whole group.</p>}
              {!inspector && !!selectedFingerHole.designLink && <LinkedDesignControls kind="finger" activeId={selectedFingerHole.id} labels={new Map(fingerHoles.map((h, i) => [h.id, h.name ?? `Finger access ${i + 1}`]))} />}


                <FingerAccessShapeControls
                  hole={selectedFingerHole}
                  onChange={(change) => {
                    dispatch({
                      type: "UPDATE_FINGER_HOLE",
                      id: selectedFingerHole.id,
                      patch: fingerAccessOptionsPatch(selectedFingerHole, change),
                      historyLabel: "Change finger access shape",
                    });
                  }}
                />
                {(effectiveFingerHoleDepthMm(selectedFingerHole) > fingerSizeLimits.depthMm ||
                  selectedFingerHole.diameterMm > fingerSizeLimits.diameterMm ||
                  (isElongatedFingerHole(selectedFingerHole) && Math.max(selectedFingerHole.lengthMm ?? DEFAULT_OBLONG_DEEP_SCOOP_LENGTH_MM,
                    minimumFingerHoleLengthMm(selectedFingerHole)) > fingerSizeLimits.lengthMm)) && (
                  <p className="text-xs text-amber-700 dark:text-amber-300" role="status">Opening exceeds this bin's size limits.</p>
                )}

                <section className="space-y-2" aria-label="Finger access depth">
                  {magnetDepthLimit !== null && <p role="status" className="text-xs text-muted-foreground">
                    {fingerMagnetDepthHint(magnetDepthLimit)}
                  </p>}
                  {(magnetDepthLimit === null || magnetDepthLimit >= 1) && <MmSlider
                    label="Depth"
                    hint="New access starts 1 mm above the highest pocket floor, including split sections. Without a pocket floor, it starts at 12 mm. Depth is limited to 1 mm minimum and the bin height."
                    value={effectiveFingerHoleDepthMm(selectedFingerHole)}
                    min={1}
                    max={Math.min(fingerSizeLimits.depthMm, magnetDepthLimit ?? Infinity)}
                    step={0.5}
                    onChange={(depthMm, transient) =>
                      dispatch({
                        type: "UPDATE_FINGER_HOLE",
                        id: selectedFingerHole.id,
                        patch: { depthMm, kind: selectedFingerHole.kind === "scoop" ? "deep-scoop" : selectedFingerHole.kind },
                        historyLabel: "Change finger access depth",
                        transient,
                      })
                    }
                  />}

                </section>
                <details open={!!inspector || undefined} className="group/size border-t pt-1 text-xs" data-testid="finger-size-settings">
                  <summary className="flex cursor-pointer list-none items-center justify-between gap-2 py-2 font-medium [&::-webkit-details-marker]:hidden">
                    Size
                    <ChevronDown className="h-3.5 w-3.5 shrink-0 transition-transform group-open/size:rotate-180" />
                  </summary>
                  <div className="space-y-3 pb-2 pt-2" key={selectedFingerHole.id}>
                <MmSlider
                  label={isElongatedFingerHole(selectedFingerHole) ? "Width" : "Diameter"}
                  value={selectedFingerHole.diameterMm}
                  min={6}
                  max={fingerSizeLimits.diameterMm}
                  step={1}
                  onChange={(diameterMm, transient) =>
                    dispatch({
                      type: "UPDATE_FINGER_HOLE",
                      id: selectedFingerHole.id,
                      patch: {
                        diameterMm,
                        depthMm: effectiveFingerHoleDepthMm(selectedFingerHole),
                        kind: selectedFingerHole.kind === "scoop" ? "deep-scoop" : selectedFingerHole.kind,
                      },
                      historyLabel: "Resize finger access",
                      transient,
                    })
                  }
                  hint="Opening size before top-edge rounding. Curved bottoms become narrower below the opening."
                />

                {isElongatedFingerHole(selectedFingerHole) && (
                  <div className="space-y-2">
                    <MmSlider
                      label="Length"
                      value={Math.max(
                        selectedFingerHole.lengthMm ??
                          DEFAULT_OBLONG_DEEP_SCOOP_LENGTH_MM,
                        minimumFingerHoleLengthMm(selectedFingerHole),
                      )}
                      min={Math.min(minimumFingerHoleLengthMm(selectedFingerHole), fingerSizeLimits.lengthMm)}
                      max={fingerSizeLimits.lengthMm}
                      step={1}
                      onChange={(lengthMm, transient) =>
                        dispatch({
                          type: "UPDATE_FINGER_HOLE",
                          id: selectedFingerHole.id,
                          patch: { lengthMm },
                          historyLabel: "Resize elongated finger access",
                          transient,
                        })
                      }
                    />
                    {(selectedFingerHole.lengthMm ?? DEFAULT_OBLONG_DEEP_SCOOP_LENGTH_MM) < minimumFingerHoleLengthMm(selectedFingerHole) && (
                      <p className="text-xs text-muted-foreground" role="status">
                        Requested {selectedFingerHole.lengthMm ?? DEFAULT_OBLONG_DEEP_SCOOP_LENGTH_MM} mm; increased to fit rounded ends.
                      </p>
                    )}
                  </div>
                )}


                  </div>
                </details>
                <details className="group/edge border-t pt-1 text-xs" data-testid="finger-edge-settings">
                  <summary className="flex cursor-pointer list-none items-center justify-between gap-2 py-2 font-medium [&::-webkit-details-marker]:hidden">
                    Edges &amp; corners
                    <ChevronDown className="h-3.5 w-3.5 shrink-0 transition-transform group-open/edge:rotate-180" />
                  </summary>
                  <div className="space-y-3 pb-2 pt-2" key={selectedFingerHole.id}>
                {hasFlatFingerHoleEnds(selectedFingerHole) && (
                  <>
                  <MmSlider
                    label="Corner round"
                    value={effectiveFingerHoleCornerRoundMm(selectedFingerHole)}
                    min={0}
                    max={maximumFingerHoleCornerRoundMm(selectedFingerHole)}
                    step={0.1}
                    onChange={(cornerRoundMm, transient) => dispatch({
                      type: "UPDATE_FINGER_HOLE",
                      id: selectedFingerHole.id,
                      patch: { cornerRoundMm },
                      historyLabel: "Change finger access corner round",
                      transient,
                    })}
                    hint="Rounds the four corners in the top view, inside the slot's width and length."
                  />
                  {(selectedFingerHole.cornerRoundMm ?? 0) > effectiveFingerHoleCornerRoundMm(selectedFingerHole) && (
                    <p className="text-xs text-muted-foreground" role="status">
                      Requested {selectedFingerHole.cornerRoundMm} mm; limited by width or length.
                    </p>
                  )}
                  </>
                )}
                <MmSlider
                  label="Top edge round"
                  value={effectiveFingerHoleTopFilletMm(selectedFingerHole)}
                  min={0}
                  max={Math.min(5, effectiveFingerHoleDepthMm(selectedFingerHole) / 2)}
                  step={0.1}
                  onChange={(topFilletMm, transient) =>
                    dispatch({
                      type: "UPDATE_FINGER_HOLE",
                      id: selectedFingerHole.id,
                      patch: { topFilletMm },
                      historyLabel: "Change finger access top edge round",
                      transient,
                    })
                  }
                  hint="Rounds the opening into the bin's top surface."
                />
                {selectedFingerHole.topFilletMm > effectiveFingerHoleTopFilletMm(selectedFingerHole) && (
                  <p className="text-xs text-muted-foreground" role="status">
                    Requested {selectedFingerHole.topFilletMm} mm; limited by depth.
                  </p>
                )}

                {hasFlatFingerHoleBottom(selectedFingerHole) && (
                  <>
                  <MmSlider
                    label="Bottom edge round"
                    value={effectiveFingerHoleBottomFilletMm(selectedFingerHole)}
                    min={0}
                    max={maximumFingerHoleBottomFilletMm(selectedFingerHole)}
                    step={0.1}
                    onChange={(bottomFilletMm, transient) =>
                      dispatch({
                        type: "UPDATE_FINGER_HOLE",
                        id: selectedFingerHole.id,
                        patch: { bottomFilletMm },
                        historyLabel: "Change finger access bottom fillet",
                        transient,
                      })
                    }
                    hint="Rounds the straight wall into its flat floor."
                  />
                  {selectedFingerHole.bottomFilletMm > effectiveFingerHoleBottomFilletMm(selectedFingerHole) && (
                    <p className="text-xs text-muted-foreground" role="status">
                      Requested {selectedFingerHole.bottomFilletMm} mm; limited by depth or opening size.
                    </p>
                  )}
                  </>
                )}

                  </div>
                </details>
                {!selectedFingerHole.placementGroup && <details className="group/position border-t pt-1 text-xs" data-testid="finger-position-settings">
                  <summary className="flex cursor-pointer list-none items-center justify-between gap-2 py-2 font-medium [&::-webkit-details-marker]:hidden">
                    Position &amp; rotation
                    <ChevronDown className="h-3.5 w-3.5 shrink-0 transition-transform group-open/position:rotate-180" />
                  </summary>
                  <div className="space-y-3 pb-2 pt-2" key={selectedFingerHole.id}>
                {isElongatedFingerHole(selectedFingerHole) && (
                    <div className="flex items-center gap-1.5">
                      <Label className="w-16 shrink-0 text-xs">Rotation</Label>
                      <Button
                        variant="outline"
                        size="icon"
                        className="h-11 w-11 shrink-0"
                        aria-label="Rotate elongated finger access 90 degrees counterclockwise"
                        title="Rotate counterclockwise"
                        onClick={() =>
                          dispatch({
                            type: "UPDATE_FINGER_HOLE",
                            id: selectedFingerHole.id,
                            patch: {
                              rotationDeg:
                                (((selectedFingerHole.rotationDeg ?? 0) + 90) %
                                  360 +
                                  360) %
                                360,
                            },
                            historyLabel: "Rotate elongated finger access",
                          })
                        }
                      >
                        <RotateCcw className="h-3.5 w-3.5" />
                      </Button>
                      <Button
                        variant="outline"
                        size="icon"
                        className="h-11 w-11 shrink-0"
                        aria-label="Rotate elongated finger access 90 degrees clockwise"
                        title="Rotate clockwise"
                        onClick={() =>
                          dispatch({
                            type: "UPDATE_FINGER_HOLE",
                            id: selectedFingerHole.id,
                            patch: {
                              rotationDeg:
                                (((selectedFingerHole.rotationDeg ?? 0) - 90) %
                                  360 +
                                  360) %
                                360,
                            },
                            historyLabel: "Rotate elongated finger access",
                          })
                        }
                      >
                        <RotateCw className="h-3.5 w-3.5" />
                      </Button>
                      <DraftNumberInput
                        className="h-8 min-w-0"
                        aria-label="Elongated finger access rotation"
                        value={
                          Math.round((selectedFingerHole.rotationDeg ?? 0) * 10) /
                          10
                        }
                        step={15}
                        normalize={(value) => ((value % 360) + 360) % 360}
                        onValueChange={(rotationDeg) =>
                          dispatch({
                            type: "UPDATE_FINGER_HOLE",
                            id: selectedFingerHole.id,
                            patch: { rotationDeg },
                            historyLabel: "Rotate elongated finger access",
                          })
                        }
                      />
                      <span className="text-xs text-muted-foreground">°</span>
                    </div>
                )}
                <PositionInputs position={selectedFingerHole.center} onChange={(center, transient) => dispatch({ type: "UPDATE_FINGER_HOLE", id: selectedFingerHole.id, patch: { center }, transient, historyLabel: "Position finger access" })} />
                  </div>
                </details>}
                {(inspector || !selectedFingerHole.designLink) && <AdvancedLinks linked={!!selectedFingerHole.designLink}><LinkedDesignControls kind="finger" activeId={selectedFingerHole.id} labels={new Map(fingerHoles.map((h, i) => [h.id, h.name ?? `Finger access ${i + 1}`]))} /></AdvancedLinks>}
            </PropertySurface>
            );

  const { requestLibrary } = usePanelState();
  const savingToFolder = libraryStorage?.mode === "folder";
  const projectNameAction = projectActionLabel(savingToFolder, !!activeProjectId);
  const openProjectName = () => {
    if (!hydrated || !projectLibraryReady || projectBusy || (savingToFolder && libraryStorage?.busy)) return;
    if (savingToFolder && !libraryStorage?.canSave) { requestLibrary(); return; }
    libraryStorage?.clearFeedback?.();
    projectNameReturnFocusRef.current = projectNameButtonRef.current;
    setProjectNameOpen(true);
  };

  const projectStatus = (
      <div className={!projectStatusHost && !inspector && exportOnly ? "hidden" : cn("min-w-0 py-2", projectStatusHost ? "px-1" : "px-3", !projectStatusHost && !inspector && "shrink-0 border-b", inspector && "flex-1")} data-testid="project-status">
        <div className="flex min-w-0 items-center gap-1">
          <p className="cursor-text truncate text-sm font-medium" data-testid="project-status-title"
            title={`${currentProjectName ?? "Untitled project"} — double-click to ${savingToFolder ? "save to folder" : "rename"}`}
            onDoubleClick={openProjectName}>{currentProjectName ?? "Untitled project"}</p>
          <Button type="button" variant={activeProjectId ? "ghost" : "outline"} size="sm"
            ref={projectNameButtonRef}
            className="min-h-8 shrink-0 px-2 text-xs [@media(pointer:coarse)]:min-h-11"
            aria-label={projectNameAction} title={projectNameAction}
            data-testid="button-edit-project-name"
            disabled={!hydrated || !projectLibraryReady || projectBusy}
            onClick={openProjectName}>
            {projectNameAction}
          </Button>
        </div>
        <p className="text-[13px] font-medium" role="status">{projectActivityLabel({
          status: !hydrated ? "loading" : projectBusy ? "saving" : saveStatus, activeProjectId, hasDocument: hydrated, folder: folderStatus,
        })}</p>
      </div>
  );

  return (
    <PanelSectionFilterContext.Provider value={!inspector && exportOnly ? "bin-settings-export" : null}>
    <div className="flex h-full flex-col">
      {savedExperimentalFeatures.length > 0 && <div className="shrink-0 border-b bg-amber-50/60 px-3 py-2 text-xs dark:bg-amber-950/20" data-testid="experimental-design-notice">
        <p>Saved experimental features: {savedExperimentalFeatures.join(", ")}. Preserved in previews and exports.</p>
        <Button size="sm" variant="link" className="min-h-11 whitespace-normal px-0 text-xs" onClick={() => setExperimentalEnabled(true)}>Enable experimental features</Button>
      </div>}
      {inspector ? <div className="shrink-0 border-b py-3 pl-3 pr-9">
        <h2 className="text-xs font-semibold">{isJig ? <>Wham Bam Systems <Ultim8Link />-compatible fixture <span className="ml-1 rounded border px-1 text-[10px] font-normal">Beta</span></> : "Design workflow"}</h2>
      </div> : !projectStatusHost && projectStatus}
      {/* On short screens the section headers remain reachable by scrolling;
          reserve the limited height for editable fields instead of shortcuts. */}
      {!inspector && <div className={exportOnly ? "hidden" : mobile ? "shrink-0" : "shrink-0 [@media(max-height:500px)]:hidden"}>
        <PanelSettingsIndex
          ariaLabel={`Find ${bodyNoun} settings`}
          compact={mobile}
          testIdPrefix="bin"
          items={BIN_SETTINGS_SECTIONS}
          onNavigate={id => { stopPocketInspection(); revealPanelSection(id, BIN_SETTINGS_SECTIONS); }}
        />
      </div>}
      <InspectorPanelSections>
        <PanelSection
          id="bin-settings-project"
          title="Project"
          icon={FolderOpen}
          tone="slate"
          summary={projectBusy ? "Working…" : activeProjectId ? "Library" : openedInFolder ? "Local folder" : "Draft"}
          defaultOpen={!!inspector}
          className="scroll-mt-16"
        >
          <div ref={attachProjectControls} />
        </PanelSection>

        <PanelSection
          id="bin-settings-size"
          title={isJig ? "Fixture size" : "Bin size"}
          icon={Scaling}
          tone="blue"
          summary={isJig || spec.arbitrarySizeMm ? `${Number(dims.widthMm.toFixed(2))} × ${Number(dims.lengthMm.toFixed(2))} × ${Number((spec.heightUnits * HEIGHT_UNIT_MM).toFixed(2))} mm` : `${formatUnitCount(widthCellSpan)} × ${formatUnitCount(lengthCellSpan)} × ${formatUnitCount(spec.heightUnits)}u`}
          className="scroll-mt-16"
        >
          {spec.arbitrarySizeMm || isJig && spec.footprint.kind === "rectangle" ? (
            <>
              {(["width", "length"] as const).map(axis => <div key={axis} className="flex items-center justify-between gap-2">
                <Label className="text-xs" htmlFor={`arbitrary-${axis}`}>{axis === "width" ? "Width" : "Length"}</Label>
                <div className="flex items-center gap-1.5">
                  <DraftNumberInput id={`arbitrary-${axis}`} className="h-8 w-24" aria-label={`${isJig ? "Fixture" : "Bin"} ${axis} in millimeters`} value={spec.arbitrarySizeMm?.[axis] ?? (axis === "width" ? dims.widthMm : dims.lengthMm)} displayPrecision={2} min={10} max={671.5} step={0.1}
                    onValueChange={value => patchSpec({ arbitrarySizeMm: { width: dims.widthMm, length: dims.lengthMm, [axis]: value } }, true)}
                    onValueCommit={value => patchSpec({ arbitrarySizeMm: { width: dims.widthMm, length: dims.lengthMm, [axis]: value } })} />
                  <span className="text-xs text-muted-foreground">mm</span>
                </div>
              </div>)}
            </>
          ) : spec.footprint.kind === "rectangle" ? (
            <>
              <CellSlider
                label="Width"
                cells={spec.gridX}
                pitch={spec.gridPitch}
                onChange={(span, transient) =>
                  setRectangularCellSpan("x", span, transient)
                }
              />
              <CellSlider
                label="Length"
                cells={spec.gridY}
                pitch={spec.gridPitch}
                onChange={(span, transient) =>
                  setRectangularCellSpan("y", span, transient)
                }
              />
            </>
          ) : (
            <div className="rounded-md border bg-muted/30 px-2.5 py-2 text-xs text-muted-foreground">
              Custom footprint. Add or remove cells in the Layout view,
              or reset to a rectangle to use the size sliders.
            </div>
          )}
          {isJig || spec.arbitrarySizeMm ? <div className="flex items-center justify-between gap-2">
            <SettingLabel label={isJig ? "Body thickness" : "Height"} htmlFor="arbitrary-height" hint="Body height, excluding the stacking lip and peg length. Pocket floors stay measured from the flat backing." />
            <div className="flex items-center gap-1.5">
              <DraftNumberInput id="arbitrary-height" className="h-8 w-24" aria-label={isJig ? "Fixture body thickness in millimeters" : "Bin height in millimeters"} value={spec.heightUnits * HEIGHT_UNIT_MM} displayPrecision={2} min={spec.footprint.kind === "rectangle" ? 2 : 7} max={MAX_HEIGHT_UNITS * HEIGHT_UNIT_MM} step={spec.footprint.kind === "rectangle" ? 0.1 : 3.5}
                onValueChange={value => patchSpec({ ...(isJig ? arbitrarySizePatch(spec) : {}), heightUnits: value / HEIGHT_UNIT_MM, ...(value < 7 ? { lip: "none" } : {}) }, true)}
                onValueCommit={value => patchSpec({ ...(isJig ? arbitrarySizePatch(spec) : {}), heightUnits: value / HEIGHT_UNIT_MM, ...(value < 7 ? { lip: "none" } : {}) })} />
              <span className="text-xs text-muted-foreground">mm</span>
            </div>
          </div> : <div className="space-y-1.5">
            <Label className="text-xs">Height</Label>
            <div className="flex items-center gap-2">
              <Slider
                className="min-w-12 flex-1"
                value={[spec.heightUnits]}
                onValueChange={([heightUnits]) =>
                  patchSpec({ heightUnits }, true)
                }
                onValueCommit={([heightUnits]) => patchSpec({ heightUnits })}
                min={1}
                max={MAX_HEIGHT_UNITS}
                step={0.5}
                aria-label="Height in 0.5u increments"
              />
              <span className="flex shrink-0 items-center gap-1 whitespace-nowrap text-xs tabular-nums text-muted-foreground">
                <DraftNumberInput id="bin-height-units" className="h-8 w-20" aria-label="Bin height in units" value={spec.heightUnits} min={1} max={MAX_HEIGHT_UNITS} step={0.5} normalize={(value) => Math.round(value * 2) / 2} onValueChange={(heightUnits) => patchSpec({ heightUnits }, true)} onValueCommit={(heightUnits) => patchSpec({ heightUnits })} /> units
              </span>
            </div>
          </div>}
          <div className="flex items-start gap-1">
            <p className="text-sm font-medium tabular-nums">
              Outer size {dims.widthMm.toFixed(1)} × {dims.lengthMm.toFixed(1)} ×{" "}
              {dims.totalHeightMm.toFixed(1)} mm
              {spec.lip === "standard"
                ? ` (rim + ${STACKING_LIP_HEIGHT_ACTUAL.toFixed(1)} mm lip)`
                : ""}
            </p>
            <HelpHint label={`${bodyNoun} dimensions`}>
              {isJig ? <p>Outer size includes the body, any saved lip, and {pegBottomExtensionMm(spec).toFixed(1)} mm of pegs and backing below it. Set body thickness separately from peg length.</p> : <>
              <p>
                Outer size is width × length × total height, measured from the
                bottom of the base, excluding any baseplate. Each height unit is{" "}
                {HEIGHT_UNIT_MM} mm, including the base.
              </p>
              <p className="mt-2">
                {spec.arbitrarySizeMm ? <>Height is the body height in millimeters. Pegs and an enabled lip add to the total height.</> : spec.lip === "standard" ? <>
                  Pocketry uses Gridfinity Rebuilt’s {STACKING_LIP_FILLET_RADIUS} mm
                  lip rounding. The displayed height includes this lip, which adds
                  approximately {STACKING_LIP_HEIGHT_ACTUAL.toFixed(2)} mm above the{" "}
                  {HEIGHT_UNIT_MM} × units height ({STACKING_LIP_HEIGHT} mm before
                  rounding). Rounding preserves the stacking contact surfaces.
                </> : <>
                  The stacking lip is off, so total height is {HEIGHT_UNIT_MM} × height units.
                </>}
              </p>
              </>}
            </HelpHint>
          </div>
          {!isJig && <div className="flex items-center gap-2">
            <SettingLabel label="Grid pitch" hint="Grid pitches preserve the outer size. Arbitrary sizes use millimeters and do not support Gridfinity feet; choose a flat bottom or Wham Bam Systems ULTIM8-compatible pegs. Returning to a grid restores feet only if Arbitrary applied the flat bottom automatically. Explicit bottom choices stay selected. Sizes must fit the grid's pitch and height increments." className="shrink-0" />
            <Select
              value={spec.arbitrarySizeMm ? "arbitrary" : spec.gridPitch}
              onValueChange={(value) => {
                if (value === "arbitrary") {
                  const patch = arbitrarySizePatch(spec);
                  if (patch) { patchSpec(patch); dispatch({ type: "SET_EDITOR_MODE", editorMode: "placement" }); }
                  return;
                }
                const gridPitch = value as GridPitch;
                const resized = spec.arbitrarySizeMm ? gridSizeFromArbitrary(spec, gridPitch) : changeBinGridPitchPreservingSize(spec, gridPitch);
                if (!resized || resized.gridX > maxGridCells(gridPitch) || resized.gridY > maxGridCells(gridPitch)) return;
                patchSpec({
                  ...resized,
                  ...(gridPitch === "full"
                    ? {}
                    : {
                        magnetHoles: false,
                        magnetCrushRibs: false,
                        screwHoles: false,
                      }),
                });
              }}
            >
              <SelectTrigger id="bin-grid-pitch" aria-label="Grid pitch" className="h-8 flex-1" data-testid="select-grid-pitch">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {(["full", "half", "quarter"] as const).map((pitch) => {
                  const resized = spec.arbitrarySizeMm ? gridSizeFromArbitrary(spec, pitch) : changeBinGridPitchPreservingSize(spec, pitch);
                  const available = resized && resized.gridX <= maxGridCells(pitch) && resized.gridY <= maxGridCells(pitch);
                  return <SelectItem key={pitch} value={pitch} disabled={!available}>{pitch === "full" ? "Full · 42 mm" : pitch === "half" ? "Half · 21 mm" : "Quarter · 10.5 mm"}{!available ? " (would change shape)" : ""}</SelectItem>;
                })}
                <SelectItem value="arbitrary" disabled={spec.footprint.kind !== "rectangle"}>Arbitrary · no Gridfinity{spec.footprint.kind !== "rectangle" ? " (rectangles only)" : ""}</SelectItem>
              </SelectContent>
            </Select>
          </div>}
          {!isJig && (spec.arbitrarySizeMm ? <div className="flex items-center justify-between gap-3">
            <SettingLabel label={`Keep ${bodyNoun} size fixed`} hint={`Arbitrary sizes always keep the entered dimensions. Change the millimeter fields or use Fit ${bodyNoun} to contents to resize.`} />
            <Switch checked disabled aria-label={`Keep ${bodyNoun} size fixed`} />
          </div> : <FeatureSwitch label={`Keep ${bodyNoun} size fixed`} description="Adding tools keeps these dimensions. If a trace doesn’t fit a rectangular bin, you can approve a one-time resize." checked={keepBinSize} onChange={(fixed) => onKeepBinSizeChange?.(fixed)} />)}
          {showPreviewBusy && (
            <div
              className="flex items-center gap-1.5 rounded-md border border-blue-500/25 bg-blue-500/10 px-2.5 py-1.5 text-xs font-medium text-blue-800 dark:text-blue-100"
              role="status"
              aria-live="polite"
              data-testid="bin-size-preview-status"
            >
              <LoaderCircle className="h-3.5 w-3.5 animate-spin" />
              Updating 3D preview…
            </div>
          )}
          {(cutouts.length > 0 || fingerHoles.length > 0) && (
            <Button
              variant="outline"
              size="sm"
              className="w-full"
              data-testid="button-fit-bin" disabled={connected} title={connected ? "Fit would move cuts away from the recessed border." : undefined}
              onClick={() => fitLayout(cutouts)}
            >
              Fit {bodyNoun} to contents
            </Button>
          )}
          {(!isJig || spec.footprint.kind === "custom") && <FootprintSettings className="space-y-2">
            {isJig && <summary className="cursor-pointer text-xs">Legacy shape settings</summary>}
          <Button
            variant={editorMode === "footprint" ? "default" : "outline"}
            size="sm"
            className="w-full"
            data-testid="button-edit-footprint"
            disabled={!!spec.arbitrarySizeMm}
            onClick={() => {
              const editing = editorMode === "footprint";
              dispatch({ type: "SET_EDITOR_MODE", editorMode: editing ? "placement" : "footprint" });
              if (!editing) dispatch({ type: "SET_VIEW_MODE", viewMode: "2d" });
            }}
          >
            <LayoutGrid className="h-4 w-4" />
            {editorMode === "footprint" ? "Finish footprint editing" : "Edit footprint"}
          </Button>
          {spec.arbitrarySizeMm && (
            <p className="text-[11px] text-muted-foreground" data-testid="edit-footprint-disabled-reason">
              Choose a Gridfinity pitch above to edit a custom footprint.
            </p>
          )}
          {spec.footprint.kind === "custom" && (
            <Button
              variant="ghost"
              size="sm"
              className="w-full"
              data-testid="button-reset-footprint"
              onClick={() => patchSpec({ footprint: { kind: "rectangle" } })}
            >
              Reset to rectangle
            </Button>
          )}
          </FootprintSettings>}
        </PanelSection>

        <PanelSection
          id="bin-settings-construction"
          title="Construction"
          icon={Magnet}
          tone="rose"
          summary={spec.pegBottom ? "Locating pegs" : spec.fill === "solid" ? "Solid interior" : "Hollow interior"}
          defaultOpen={false}
          className="scroll-mt-16"
        >
          <section id="bin-interior" tabIndex={-1} aria-label="Interior" className="space-y-3 pb-1">
            <h3 className="text-sm font-semibold">Interior</h3>
            <RadioGroup aria-label="Interior" value={spec.fill} className="grid grid-cols-2 gap-2"
              onValueChange={fill => patchSpec({ fill: fill === "solid" ? "solid" : "none" })}>
              <Label className="flex min-h-11 cursor-pointer items-center gap-2 rounded-md border bg-background p-2 text-xs leading-snug has-[[data-state=checked]]:border-primary" htmlFor="bin-hollow-fill">
                <RadioGroupItem id="bin-hollow-fill" value="none" />Hollow
              </Label>
              <Label className="flex min-h-11 cursor-pointer items-center gap-2 rounded-md border bg-background p-2 text-xs leading-snug has-[[data-state=checked]]:border-primary" htmlFor="bin-solid-fill">
                <RadioGroupItem id="bin-solid-fill" value="solid" />Solid for pockets
              </Label>
            </RadioGroup>
            <p className="text-xs text-muted-foreground">{spec.fill === "solid" ? "Solid material supports pockets and cutouts." : "An open interior with optional dividers and scoops."}</p>
          {spec.fill === "solid" && (
            <div className="space-y-2">
              {experimentalEnabled && <FeatureSwitch id="recessed-border" label="Recessed border (experimental)"
                description="Lower the fill around the storage area. Extend a pocket into the border and choose Match border depth for a level join."
                checked={settings.enabled} onChange={enabled => setBorder({ enabled })} />}
              {!experimentalEnabled && settings.enabled && <p className="text-xs text-muted-foreground">Saved recessed border: {settings.widthMm} mm wide, {settings.fullDepth ? "full depth" : `${settings.depthMm} mm deep`}. Enable experimental features in App settings to edit it.</p>}
              {experimentalEnabled && border && <div className="space-y-2 rounded-md border bg-background/60 p-2">
                <div className="flex items-center justify-between gap-2">
                  <SettingLabel label={border.hasBand ? "Channel width" : "Visible width"} hint={border.hasBand
                    ? "Distance between the straight channel walls. The lid guide follows this width."
                    : "Measured from the opening seen from above. A stacking lip makes the physical channel wider."} />
                  <div className="flex items-center gap-1 text-xs">
                    <DraftNumberInput aria-label={border.hasBand ? "Channel width in millimeters" : "Visible border width in millimeters"} className="h-8 w-20 text-right"
                      min={0.2} max={335} step={0.1} value={settings.widthMm}
                      onValueChange={widthMm => setBorder({ widthMm })} /> mm
                  </div>
                </div>
                <div className="flex items-center justify-between gap-2">
                  <SettingLabel label="Depth" hint="Measured down from the fill surface. Matched pockets follow the effective depth." />
                  <div className="flex items-center gap-1 text-xs">
                    <DraftNumberInput aria-label="Border depth in millimeters" className="h-8 w-20 text-right"
                      min={0.1} max={300} step={0.1} disabled={settings.fullDepth}
                      value={settings.fullDepth ? Number(border.depth.toFixed(3)) : settings.depthMm}
                      onValueChange={depthMm => setBorder({ depthMm })} /> mm
                  </div>
                </div>
                {spec.footprint.kind === "rectangle" && !spec.wallSlant?.angleDeg && <>
                  <FeatureSwitch label="Edge band" description="Set the rim width and rise independently. Turning on sets fill to 100% and removes the stacking lip."
                    checked={border.hasBand} onChange={enabled => enabled
                      ? patchSpec({ lip: "none", fillHeightPercent: 100, recessedBorder: { ...settings, edgeWidthMm: settings.edgeWidthMm ?? DEFAULT_EDGE_BAND.edgeWidthMm,
                        edgeRiseMm: settings.edgeRiseMm ?? (settings.edgeWidthMm === undefined ? DEFAULT_EDGE_BAND.edgeRiseMm : 0),
                        openingChamferMm: settings.openingChamferMm ?? DEFAULT_CHANNEL_CHAMFER_MM,
                        floorChamferMm: settings.floorChamferMm ?? DEFAULT_CHANNEL_CHAMFER_MM } })
                      : setBorder({ edgeWidthMm: undefined })} />
                  {border.hasBand && <>
                    <div className="flex items-center justify-between gap-2">
                      <SettingLabel label="Rim width" hint="Width from the outside wall to the straight side of the channel, before chamfering." />
                      <div className="flex items-center gap-1 text-xs">
                        <DraftNumberInput aria-label="Rim width in millimeters" className="h-8 w-20 text-right"
                          min={D_WALL} max={20} step={0.05} value={border.edge}
                          onValueChange={edgeWidthMm => setBorder({ edgeWidthMm })} /> mm
                      </div>
                    </div>
                    <div className="flex items-center justify-between gap-2">
                      <SettingLabel label="Rim rise" hint="Height above the storage surface. Zero keeps the rim flush. Pocket depths stay fixed." />
                      <div className="flex items-center gap-1 text-xs">
                        <DraftNumberInput aria-label="Rim rise in millimeters" className="h-8 w-20 text-right"
                          min={0} max={5} step={0.1} value={border.rise}
                          onValueChange={edgeRiseMm => setBorder({ edgeRiseMm })} /> mm
                      </div>
                    </div>
                    <p className="text-xs text-muted-foreground">{Number(border.channelDepth.toFixed(2))} mm from rim to channel floor.</p>
                    {([["openingChamferMm", "Opening chamfer"], ["floorChamferMm", "Floor chamfer"]] as const).map(([key, label]) =>
                      <label key={key} className="flex items-center justify-between gap-2 text-xs">
                        {label}
                        <span className="flex items-center gap-1">
                          <DraftNumberInput aria-label={label + " in millimeters"} className="h-8 w-20 text-right"
                            min={0} max={2} step={0.05} value={settings[key] ?? 0}
                            onValueChange={value => setBorder({ [key]: value })} /> mm
                        </span>
                      </label>)}
                    <p className="text-xs text-muted-foreground">
                      Each chamfer slopes at 45° on both sides of the channel. Set either to zero for square edges.
                    </p>
                    <FeatureSwitch label="Inset lid" description="Export a removable cover and fit strip. The plain lid rests on the channel floor. A ribbed lid rests on the rim and can carry a color band."
                      checked={!!settings.lid} onChange={enabled => setBorder({ lid: enabled ? newInsetLid(spec) : undefined })} />
                    {settings.lid && <InsetLidControls spec={spec} change={lid => setBorder({ lid })} />}
                  </>}
                </>}
                <FeatureSwitch label="Full depth" description="Recess to the top of the base as fill height changes."
                  checked={settings.fullDepth} onChange={fullDepth => setBorder({ fullDepth })} />
                {borderError(spec) ? <p role="alert" className="text-xs text-destructive">{borderError(spec)}</p>
                  : !settings.fullDepth && border.depth < settings.depthMm &&
                  <p role="status" className="text-xs text-muted-foreground">Limited to {Number(border.depth.toFixed(3))} mm by the available fill.</p>}
              </div>}
              <FillHeightControl
                value={spec.fillHeightPercent}
                onChange={(fillHeightPercent, transient) => patchSpec({ fillHeightPercent }, transient)}
              />
              <div className="flex items-center gap-2">
                <Checkbox
                  id="keep-fixed-pocket-depths"
                  checked={!adjustFixedPocketDepths}
                  onCheckedChange={(checked) => dispatch({ type: "SET_ADJUST_FIXED_POCKET_DEPTHS", enabled: checked === false })}
                />
                <SettingLabel
                  label="Keep fixed pocket depths"
                  htmlFor="keep-fixed-pocket-depths"
                  hint="Keep the same depth below the fill surface as fill height changes. Turn off to keep pocket floors in place. Turn back on to restore the original depths."
                />
              </div>
              {editError && <p role="alert" className="text-xs text-destructive">{editError}</p>}
            </div>
          )}
          </section>
          {spec.fill === "none" && compartmentError && <p role="alert" className="text-xs text-destructive">{compartmentError}</p>}
          <SettingsGroup title="Walls & rim" {...constructionGroup("walls")}
            summary={spec.wallSlant ? `${spec.wallSlant.angleDeg}° slant · ${spec.lip === "standard" ? "Stacking lip on" : "Flush rim"}` : spec.fill === "none" ? `${spec.wallThicknessMm === null ? "Automatic" : "Custom"} walls · ${binWallThicknessMm(spec)} mm` : spec.lip === "standard" ? "Stacking lip on" : "Flush rim"}>
            {isJig && <p className="text-xs text-muted-foreground">Fixture backing uses the current interior and rim settings. Choose a flat bottom or Gridfinity feet in Base &amp; mounting to edit the stacking lip.</p>}
          {spec.fill === "none" && (
            <div className="space-y-1.5">
              <div className="flex items-center justify-between gap-2">
                <SettingLabel label="Wall thickness" htmlFor="bin-wall-thickness"
                  hint={`Recommended for this height: ${defaultBinWallThicknessMm(spec.heightUnits)} mm. Below 8U: 0.95 mm; 8U to below 16U: 1.2 mm; 16U and above: 1.6 mm. Editing the thickness keeps your value fixed when height changes. Use recommended restores automatic thickness. Thicker walls grow inward, reducing storage space. Outside dimensions and stacking fit stay the same. Applies to hollow walls below the stacking lip; retained when solid fill is on.`} />
                <div className="flex items-center gap-1">
                  <DraftNumberInput id="bin-wall-thickness" className="h-8 w-20" aria-label="Wall thickness in millimeters"
                    value={binWallThicknessMm(spec)} displayPrecision={2} min={D_WALL} max={MAX_HOLLOW_WALL_THICKNESS_MM} step={0.05}
                    onValueChange={wallThicknessMm => patchSpec({ wallThicknessMm }, true)}
                    onValueCommit={wallThicknessMm => patchSpec({ wallThicknessMm })} />
                  <span className="text-xs text-muted-foreground">mm</span>
                </div>
              </div>
              <div className="flex items-center justify-between gap-2">
                <p className="text-[11px] text-muted-foreground">{spec.wallThicknessMm === null
                  ? "Recommended · follows bin height"
                  : `Custom · recommended: ${defaultBinWallThicknessMm(spec.heightUnits)} mm`}</p>
                {spec.wallThicknessMm !== null && <Button size="sm" variant="ghost" onClick={() => patchSpec({ wallThicknessMm: null })}>Use recommended</Button>}
              </div>
            </div>
          )}
          {!isJig && <FeatureSwitch
            label="Stacking lip"
            description={spec.wallSlant ? "Slanted bins use a flush rim in this prototype" : hasSmoothBase(spec) ? "Receives a Gridfinity bin on top" : "Lets another bin stack on top"}
            checked={spec.lip === "standard"}
            disabled={spec.wallSlant !== null || spec.heightUnits < 1}
            onChange={(on) => patchSpec({ lip: on ? "standard" : "none" })}
          />}
          {!isJig && <FeatureSwitch label="Top notches"
            description={canNotchLip ? "Shape the perimeter rim around each grid cell" : "Requires a stacking lip and full 42 mm grid pitch"}
            checked={canNotchLip && !!spec.lipNotches}
            disabled={!canNotchLip}
            onChange={lipNotches => patchSpec({ lipNotches })} />}
            {!isJig && (spec.wallSlant !== null || spec.heightUnits < 1) && <p className="text-xs text-muted-foreground">{spec.wallSlant ? "Slanted walls require a flush rim." : "Stacking lips require a height of at least 1u."}</p>}
          {experimentalEnabled && <div className="space-y-3"><FeatureSwitch
            label="Slanted walls (prototype)"
            description="Tilt either opposing wall or both along X or Y, with a flat base"
            checked={spec.wallSlant !== null}
            onChange={(on) => patchSpec(on
              ? { wallSlant: { axis: "y", angleDeg: 20 }, lip: "none" }
              : { wallSlant: null })}
          />
            {spec.wallSlant && <div className="space-y-2" data-testid="wall-slant-settings">
              <div className="flex items-center gap-2">
                <SettingLabel label="Slant axis" hint="Choose the opposing pair of walls. Tilt moves along this axis; the base stays fixed." />
                <Select value={spec.wallSlant.axis} onValueChange={(axis) => patchSpec({ wallSlant: { ...spec.wallSlant!, axis: axis === "x" ? "x" : "y" } })}>
                  <SelectTrigger className="ml-auto h-8 w-36" aria-label="Wall slant axis"><SelectValue /></SelectTrigger>
                  <SelectContent><SelectItem value="x">Width (X)</SelectItem><SelectItem value="y">Length (Y)</SelectItem></SelectContent>
                </Select>
              </div>
              <div className="flex items-center gap-2">
                <SettingLabel label="Walls to tilt" hint="Tilt both opposing walls together, or keep one wall vertical. The connecting side walls taper to meet them." />
                <Select value={spec.wallSlant.side ?? "both"} onValueChange={(side) => patchSpec({ wallSlant: { ...spec.wallSlant!, side: side === "negative" ? "negative" : side === "positive" ? "positive" : "both" } })}>
                  <SelectTrigger className="ml-auto h-8 w-40" aria-label="Walls to tilt"><SelectValue /></SelectTrigger>
                  <SelectContent>
                    <SelectItem value="both">Both walls</SelectItem>
                    <SelectItem value="negative">{spec.wallSlant.axis === "x" ? "Left only (−X)" : "Front only (−Y)"}</SelectItem>
                    <SelectItem value="positive">{spec.wallSlant.axis === "x" ? "Right only (+X)" : "Back only (+Y)"}</SelectItem>
                  </SelectContent>
                </Select>
              </div>
              <div className="flex items-center gap-2">
                <SettingLabel label="Wall angle" hint={`Degrees from vertical. Positive moves the top toward the positive end of the chosen axis; negative moves it the other way. Rim shift: ${Math.hypot(...Object.values(wallSlantTopOffsetMm(spec))).toFixed(1)} mm; the body can extend over adjacent grid cells.`} />
                <DraftNumberInput className="ml-auto h-8 w-20" aria-label="Wall angle in degrees" value={spec.wallSlant.angleDeg} min={-MAX_WALL_SLANT_ANGLE_DEG} max={MAX_WALL_SLANT_ANGLE_DEG} step={0.5} displayPrecision={1}
                  onValueChange={(angleDeg) => patchSpec({ wallSlant: { ...spec.wallSlant!, angleDeg } }, true)}
                  onValueCommit={(angleDeg) => patchSpec({ wallSlant: { ...spec.wallSlant!, angleDeg } })} />
                <span className="text-xs text-muted-foreground">°</span>
              </div>
              {matchedPocketSlant && <Button size="sm" variant="outline" className="w-full" onClick={() => patchSpec({ wallSlant: { ...spec.wallSlant, ...matchedPocketSlant }, lip: "none" })}>Match selected pocket angle</Button>}
            </div>}
          </div>}
            {!experimentalEnabled && spec.wallSlant && <p className="text-xs text-muted-foreground">Saved slant: {spec.wallSlant.angleDeg}°. Enable experimental features in App settings to edit it.</p>}
          </SettingsGroup>
          <SettingsGroup title="Compartments" {...constructionGroup("compartments")}
            summary={spec.fill !== "none" ? "Available with Hollow interior" : compartmentError ? "Check compartment size" : internalCompartmentsOn ? `${spec.compartments.rows} × ${spec.compartments.columns} grid` : "Off"}>
            {spec.fill === "none" ? <>
            <div className="space-y-2" data-testid="internal-compartment-controls">
              <FeatureSwitch label="Internal compartments"
                description="Rows run along the length (Y), columns along the width (X). Dividers follow the wall slant. Custom footprints clip the grid. Turning this off keeps your settings."
                checked={internalCompartmentsOn}
                onChange={enabled => patchSpec({ compartments: updateCompartmentSettings(spec.compartments, { enabled }) })}
                />
                {internalCompartmentsOn && <div className="space-y-2" data-testid="compartment-settings">
                  <div className="grid grid-cols-2 gap-3">
                    {(["rows", "columns"] as const).map(axis => <div key={axis} className="flex items-center justify-between gap-2">
                      <Label className="text-xs" htmlFor={`compartment-${axis}`}>{axis === "rows" ? "Rows" : "Columns"}</Label>
                      <DraftNumberInput id={`compartment-${axis}`} className="h-8 w-16" aria-label={`Sub-bin ${axis}`}
                        value={spec.compartments[axis]} min={1} max={MAX_COMPARTMENTS_PER_AXIS} step={1} normalize={Math.round}
                        onValueChange={value => patchSpec({ compartments: { ...spec.compartments, [axis]: value } }, true)}
                        onValueCommit={value => patchSpec({ compartments: { ...spec.compartments, [axis]: value } })} />
                    </div>)}
                  </div>
                  <div className="flex items-center justify-between gap-2">
                    <SettingLabel label="Divider thickness" htmlFor="divider-thickness" hint="Defaults to 1.2 mm. Divider material is included when spacing the sub-bins." />
                    <div className="flex items-center gap-1">
                      <DraftNumberInput id="divider-thickness" className="h-8 w-20" aria-label="Divider thickness in millimeters"
                        value={spec.compartments.dividerThicknessMm} min={D_WALL} max={MAX_HOLLOW_WALL_THICKNESS_MM} step={0.05}
                        onValueChange={dividerThicknessMm => patchSpec({ compartments: { ...spec.compartments, dividerThicknessMm } }, true)}
                        onValueCommit={dividerThicknessMm => patchSpec({ compartments: { ...spec.compartments, dividerThicknessMm } })} />
                      <span className="text-xs text-muted-foreground">mm</span>
                    </div>
                  </div>
                  {(spec.compartments.rows > 1 || spec.compartments.columns > 1) && <Button
                    variant="link" size="sm" className="h-auto min-h-11 px-0 text-xs" data-testid="button-divider-colors"
                    onClick={() => onNavigateSettings({ id: "bin-settings-materials", focusId: colorStackingRim ? "color-divider-tops" : "divider-top-colors" })}>
                    Divider colors…
                  </Button>}
                </div>}
            </div>
            </> : <p className="text-xs text-muted-foreground">Choose Hollow interior to use dividers. Your compartment settings are retained.</p>}
          </SettingsGroup>
          <SettingsGroup title="Floor & scoops" {...constructionGroup("floor")}
            summary={spec.fill !== "none" ? "Available with Hollow interior" : `${Number(effectiveBottomFilletRadiusMm(spec).toFixed(2))} mm rounding · Scoops ${spec.compartments.scoop ? "on" : "off"}`}>
            {spec.fill === "none" ? <>
            <div className="space-y-1.5" data-testid="bottom-fillet-controls">
              <div className="flex items-center justify-between gap-2">
                <SettingLabel label="Bottom edge fillet" htmlFor="bin-bottom-fillet"
                  hint="Round the interior floor into walls and dividers. Zero leaves sharp edges. Scoops keep the larger curve at their edge. Slanted walls deform the upright radius with the rest of the bin. The radius is limited to fit; your entered value is retained when resizing or enabling Solid fill." />
                <div className="flex items-center gap-1">
                  <DraftNumberInput id="bin-bottom-fillet" className="h-8 w-20" aria-label="Bottom edge fillet in millimeters"
                    value={spec.bottomFilletRadiusMm} min={0} max={50} step={0.5} displayPrecision={2}
                    onValueChange={bottomFilletRadiusMm => patchSpec({ bottomFilletRadiusMm }, true)}
                    onValueCommit={bottomFilletRadiusMm => patchSpec({ bottomFilletRadiusMm })} />
                  <span className="text-xs text-muted-foreground">mm</span>
                </div>
              </div>
              {effectiveBottomFilletRadiusMm(spec) < spec.bottomFilletRadiusMm &&
                <p className="text-[11px] text-muted-foreground" role="status">Limited to {Number(effectiveBottomFilletRadiusMm(spec).toFixed(2))} mm to fit this bin.</p>}
            </div>
            <FeatureSwitch label="Scoop bottoms"
              description={`Curve the floor into the ${compartmentLayout(spec).scoopWall} wall for easier pickup. Slanted scoops face the obtuse angle. Works with or without internal compartments.`}
              checked={spec.compartments.scoop}
              onChange={scoop => patchSpec({ compartments: { ...spec.compartments, scoop } })} />
            </> : <p className="text-xs text-muted-foreground">Choose Hollow interior to use floor rounding and scoops. Your settings are retained.</p>}
          </SettingsGroup>
          <SettingsGroup title="Base & mounting" {...constructionGroup("base")}
            summary={spec.pegBottom ? "ULTIM8-compatible pegs" : spec.autoFlatBottom ? "Flat bottom · Automatic" : spec.flatBottom ? "Flat bottom" : "Gridfinity feet"}>
          <div className="space-y-3">
            <div className="flex items-center gap-2">
              <SettingLabel label="Bottom" htmlFor="select-bin-bottom" hint={<><p>{isJig ? "Tune locating pegs below, or change Bottom to return to regular bin controls." : experimentalEnabled ? "Choose Gridfinity feet, a flat underside, or Wham Bam Systems ULTIM8-compatible locating pegs." : "Choose Gridfinity feet or a flat underside."}</p>{spec.pegBottom && <p className="mt-2">Wham Bam Systems ULTIM8-compatible pegs for the eufyMake E1 mat. The underside adds {pegBottomExtensionMm(spec).toFixed(1)} mm below the fixture.</p>}</>} />
              <Select value={spec.pegBottom ? "ultim8" : spec.autoFlatBottom ? "automatic-flat" : spec.flatBottom ? "flat" : "gridfinity"}
                onValueChange={(bottom) => {
                  if (bottom === "ultim8") {
                    if (experimentalEnabled || isJig) {
                      setJigThicknessDraft(String(Number((spec.heightUnits * HEIGHT_UNIT_MM).toFixed(6))));
                      setUltim8DialogOpen(true);
                    }
                    return;
                  }
                  patchSpec({ flatBottom: bottom === "flat", pegBottom: null,
                    ...(bottom === "gridfinity" && pauseMagnetsOnFeet ? { magnetHoles: false } : {}) });
                }}>
                <SelectTrigger id="select-bin-bottom" className="h-auto min-h-8 min-w-0 flex-1 text-left [&>span]:line-clamp-none" aria-label="Bottom" data-testid="select-bin-bottom"><SelectValue /></SelectTrigger>
                <SelectContent>
                  <SelectItem value="gridfinity" disabled={!!spec.arbitrarySizeMm}>Gridfinity feet</SelectItem>
                  {spec.autoFlatBottom && <SelectItem value="automatic-flat" disabled>Flat bottom (automatic)</SelectItem>}
                  <SelectItem value="flat">Flat bottom</SelectItem>
                  {(experimentalEnabled || spec.pegBottom) && <SelectItem value="ultim8">Wham Bam Systems ULTIM8-compatible pegs</SelectItem>}
                </SelectContent>
              </Select>
            </div>
            {spec.pegBottom && <PropertySurface tone="rose" role="group" aria-label="Wham Bam Systems ULTIM8 peg settings" className="space-y-2">
              <p className="text-xs font-medium"><Ultim8Link /> peg settings</p>
              <div className="flex items-center gap-2">
                <SettingLabel label="Underside" htmlFor="select-peg-underside" hint={spec.pegBottom.underside === "flat" ? "Flat backing removes tall peg roots and exports pocket-side down, with pegs up. Check pocket bridges and overhangs in your slicer." : spec.pegBottom.underside === "bridged" ? "Short bridges join the flared peg collars. Print upright with pegs down and supports off. Print a small fit check before a full fixture." : "Sloped roots print upright with pegs down and supports off."} />
                <Select value={spec.pegBottom.underside} onValueChange={(underside: "sloped" | "bridged" | "flat") => patchSpec({ pegBottom: { ...spec.pegBottom!, underside, density: underside === "flat" ? spec.pegBottom!.density : 1 } })}>
                  <SelectTrigger id="select-peg-underside" className="h-8 flex-1" aria-label="Peg underside"><SelectValue /></SelectTrigger>
                  <SelectContent>
                    <SelectItem value="flat">Flat backing · pegs up</SelectItem>
                    <SelectItem value="sloped">Sloped roots</SelectItem>
                    <SelectItem value="bridged" disabled={spec.footprint.kind !== "rectangle"}>Short bridges</SelectItem>
                  </SelectContent>
                </Select>
              </div>
              {spec.pegBottom.underside === "flat" && <div className="flex items-center gap-2">
                <SettingLabel label="Peg density" htmlFor="select-peg-density" hint="Approximate spacing in both mat directions. Denser settings keep existing pegs and fill the largest gaps between fitting holes. Corner anchors remain; through pockets omit overlapping pegs. Fewer pegs reduce material; check fit and stiffness with a test print." />
                <Select value={String(spec.pegBottom.density)} onValueChange={value => patchSpec({ pegBottom: { ...spec.pegBottom!, density: value === "corners" ? "corners" : Number(value) as 1 | 2 | 3 | 4 | 5 } })}>
                  <SelectTrigger id="select-peg-density" className="h-8 flex-1" aria-label="Peg density"><SelectValue /></SelectTrigger>
                  <SelectContent>{PEG_DENSITIES.map(density => <SelectItem key={density} value={String(density)}>{density === "corners" ? "Corners only" : density === 1 ? "Every hole" : `Every ${density} holes`}</SelectItem>)}</SelectContent>
                </Select>
              </div>}
              {(["diameterMm", "lengthMm"] as const).map((key) => <div key={key} className="flex items-center justify-between gap-3">
                <SettingLabel label={key === "diameterMm" ? "Peg diameter" : "Peg length"} htmlFor={`peg-bottom-${key}`}
                  hint={key === "diameterMm" ? "Locating pegs fit the jig’s 5 mm holes. Print a small fit check before a full fixture." : "Straight peg length below the backing or root; tune it to your mat depth."} />
                <div className="flex items-center gap-1.5">
                  <DraftNumberInput id={`peg-bottom-${key}`} className="h-8 w-20" aria-label={key === "diameterMm" ? "Peg diameter in millimeters" : "Peg length in millimeters"}
                    value={spec.pegBottom![key]} min={key === "diameterMm" ? 4 : 2} max={5} step={0.1}
                    onValueChange={(value) => patchSpec({ pegBottom: { ...spec.pegBottom!, [key]: value } }, true)}
                    onValueCommit={(value) => patchSpec({ pegBottom: { ...spec.pegBottom!, [key]: value } })} />
                  <span className="text-xs text-muted-foreground">mm</span>
                </div>
              </div>)}
            </PropertySurface>}
          </div>

          {!hasSmoothBase(spec) && (
            <>
              <FeatureSwitch
                id="magnet-holes" label="Magnet holes"
                description={
                  spec.gridPitch === "full"
                    ? spec.magnetStyle === "refined" ? "Side entry with retaining skin" : "⌀6.5 × 2.4 mm, four per cell"
                    : "Available on the full 42 mm pitch"
                }
                checked={spec.magnetHoles}
                disabled={spec.gridPitch !== "full" || (!spec.magnetHoles && spec.magnetStyle === "refined" && !!refinedDisabledReason)}
                onChange={(magnetHoles) => patchSpec({ magnetHoles })}
              />
              {(spec.magnetHoles || spec.magnetStyle === "refined") &&
                <RefinedMagnetControls spec={spec} disabledReason={refinedDisabledReason} onChange={patchSpec} />}
              {refinedActive && <p role="status" className="text-xs text-muted-foreground">Refined magnets need a solid floor. Through pockets and screw holes are unavailable. Use Refined crush depth to adjust grip.</p>}
              {spec.magnetHoles && (
                <FeatureSwitch
                  label="Crush ribs"
                  description={refinedActive ? "Use Refined crush depth to adjust grip" : "Press-fit magnets, no glue"}
                  disabled={refinedActive && !spec.magnetCrushRibs}
                  checked={spec.magnetCrushRibs}
                  onChange={(magnetCrushRibs) => patchSpec({ magnetCrushRibs })}
                />
              )}
              <FeatureSwitch
                label="Screw holes"
                description={
                  spec.gridPitch === "full"
                    ? "⌀3 mm M3, through the base"
                    : "Available on the full 42 mm pitch"
                }
                checked={spec.screwHoles}
                disabled={spec.gridPitch !== "full" || (refinedActive && !spec.screwHoles)}
                onChange={(screwHoles) => patchSpec({ screwHoles })}
              />
            </>
          )}

            {pauseMagnetsOnFeet && <p role="status" className="text-xs text-muted-foreground">Switching to Gridfinity feet will leave magnets off. {refinedDisabledReason}</p>}
            {hasSmoothBase(spec) && <p className="text-xs text-muted-foreground">Magnet and screw holes apply to Gridfinity feet. Your hole settings are retained.</p>}
            {!hasSmoothBase(spec) && spec.gridPitch !== "full" && <p className="text-xs text-muted-foreground">Magnet and screw holes require the full 42 mm grid pitch.</p>}
            {isJig && spec.labelTab && <p className="text-xs text-muted-foreground">Saved label tab settings are unavailable with locating pegs. Choose a flat bottom or Gridfinity feet above to edit them.</p>}
          </SettingsGroup>
          {!isJig && <SettingsGroup title="Label tabs" {...constructionGroup("labels")}
            summary={issues.some(issue => issue.code.startsWith("label-tab-")) ? "Check label tab" : spec.labelTab ? `${({ full: "Full width", center: "Center", left: "Left", right: "Right" } as const)[spec.labelTab.width]} · ${spec.labelTab.autoWall ? "Auto" : labelWallNames[spec.labelTab.wall]}` : "Off"}>
          <FeatureSwitch id="bin-tab-switch" label="Label tab"
            description="A sloped shelf under the rim for labeling the bin. Automatic placement follows the acute-angle side of slanted walls, opposite the scoops."
            checked={spec.labelTab !== null}
            disabled={Boolean(savedSnap) && !experimentalEnabled}
            onChange={enabled => {
              patchSpec({ labelTab: enabled ? { wall: automaticLabelWall, autoWall: true, scope: "compartments", width: "full", recessMm: DEFAULT_LABEL_TAB_RECESS_MM, frontRim: true } : null });
              if (!enabled && editorMode === "label-edge") dispatch({ type: "SET_EDITOR_MODE", editorMode: "placement" });
            }}
            />
            {spec.labelTab && (
              <div className="space-y-2" data-testid="label-tab-settings">
                <FeatureSwitch label="Front rim"
                  description="Raise the shelf's free edge to the wall or divider top, using the bin's wall thickness. Follows Recess; 0 mm leaves the shelf flat."
                  checked={spec.labelTab.frontRim ?? false}
                  onChange={frontRim => patchSpec({ labelTab: { ...spec.labelTab!, frontRim } })} />
                <div className="flex items-center justify-between gap-3">
                  <SettingLabel label="Recess" htmlFor="bin-label-tab-recess" hint="Lower the shelf below its wall or divider top. New tabs and raised lettering both default to 0.5 mm, so the lettering finishes flush with the wall. Use 0 for a flush shelf." />
                  <div className="flex items-center gap-1.5">
                    <DraftNumberInput id="bin-label-tab-recess" className="h-8 w-20" aria-label="Label tab recess in millimeters"
                      value={labelTabRecessMm(spec)} min={0} max={10} step={0.1}
                      onValueChange={recessMm => patchSpec({ labelTab: { ...spec.labelTab!, recessMm } }, true)}
                      onValueCommit={recessMm => patchSpec({ labelTab: { ...spec.labelTab!, recessMm } })} />
                    <span className="text-xs text-muted-foreground">mm</span>
                  </div>
                </div>
                <div className="flex items-center gap-2">
                  <Label className="shrink-0 whitespace-nowrap text-xs" htmlFor="bin-label-tab">Style</Label>
                  <Select value={spec.labelTab.width}
                    onValueChange={width => patchSpec({ labelTab: { ...spec.labelTab!, width: width as "full" | "center" | "left" | "right" } })}>
                    <SelectTrigger id="bin-label-tab" aria-label="Label tab style" className="h-8 flex-1" data-testid="select-label-tab"><SelectValue /></SelectTrigger>
                    <SelectContent>
                      <SelectItem value="full">Full width</SelectItem>
                      <SelectItem value="center">Center · {labelTabWidthMm(spec)} mm</SelectItem>
                      <SelectItem value="left">Left · {labelTabWidthMm(spec)} mm</SelectItem>
                      <SelectItem value="right">Right · {labelTabWidthMm(spec)} mm</SelectItem>
                    </SelectContent>
                  </Select>
                </div>
                <LabelTabSizeControls spec={spec} onChange={(patch, transient) =>
                  patchSpec({ labelTab: { ...spec.labelTab!, ...patch } }, transient)} />
                <div className="flex items-center gap-2">
                  <SettingLabel label="Apply to" className="shrink-0 whitespace-nowrap" hint="Repeat tabs inside each sub-bin, following the wall slant. Tab depth is capped at half the compartment. Solid fill uses the outer-wall tab." />
                  <Select value={spec.labelTab.scope ?? "outer"} disabled={spec.fill !== "none"}
                    onValueChange={scope => {
                      patchSpec({ labelTab: { ...spec.labelTab!, scope: scope === "compartments" ? "compartments" : "outer" } });
                      if (editorMode === "label-edge") dispatch({ type: "SET_EDITOR_MODE", editorMode: "placement" });
                    }}>
                    <SelectTrigger aria-label="Label tab placement" className="h-8 flex-1"><SelectValue /></SelectTrigger>
                    <SelectContent><SelectItem value="outer">Outer wall</SelectItem><SelectItem value="compartments">Each sub-bin</SelectItem></SelectContent>
                  </Select>
                </div>

                <div className="flex items-center gap-2">
                  <Label className="shrink-0 whitespace-nowrap text-xs">On wall</Label>
                  <Select
                    value={spec.labelTab.autoWall ? "auto" : spec.labelTab.wall}
                    onValueChange={(wall) =>
                      patchSpec({
                        labelTab: {
                          ...spec.labelTab!,
                          wall: wall === "auto" ? automaticLabelWall : wall as "north" | "south" | "east" | "west",
                          autoWall: wall === "auto",
                          edge: null,
                        },
                      })
                    }
                  >
                    <SelectTrigger aria-label="Label tab wall" className="h-8 flex-1">
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="auto">Auto · {labelWallNames[automaticLabelWall]}</SelectItem>
                      <SelectItem value="north">Back</SelectItem>
                      <SelectItem value="south">Front</SelectItem>
                      <SelectItem value="east">Right</SelectItem>
                      <SelectItem value="west">Left</SelectItem>
                    </SelectContent>
                  </Select>
                </div>
                <Button
                  variant={editorMode === "label-edge" ? "default" : "outline"}
                  size="sm"
                  className="w-full"
                  data-testid="button-choose-label-edge"
                  disabled={!!spec.arbitrarySizeMm || (spec.fill === "none" && spec.labelTab.scope === "compartments")}
                  onClick={() => {
                    const editing = editorMode === "label-edge";
                    dispatch({ type: "SET_EDITOR_MODE", editorMode: editing ? "placement" : "label-edge" });
                    if (!editing) dispatch({ type: "SET_VIEW_MODE", viewMode: "2d" });
                  }}
                >
                  <MousePointerClick className="h-4 w-4" />
                  {editorMode === "label-edge" ? "Cancel edge selection" : "Choose any edge"}
                </Button>
                {(spec.arbitrarySizeMm || (spec.fill === "none" && spec.labelTab.scope === "compartments")) && (
                  <p className="text-[11px] text-muted-foreground" data-testid="choose-label-edge-disabled-reason">
                    {spec.arbitrarySizeMm
                      ? "Choose a Gridfinity pitch in Size to pick a custom label edge."
                      : "Switch Label placement to Outer edge to choose a single edge."}
                  </p>
                )}
                {experimentalEnabled && <FeatureSwitch label="Snap-in labels"
                  description="Cut a socket in each tab for a separately printed label. Turning this off keeps your label and fit settings. The retaining profile adapts Cullenect Labels v2 by Cullen J Webb (MIT)."
                  checked={!!snap}
                  onChange={enabled => patchSnap({ enabled })} />}
                {savedSnap && !experimentalEnabled && <div className="rounded-md border px-2.5 py-1.5 text-xs" data-testid="saved-snap-labels">
                  <p>{snap ? "Saved snap-in labels" : "Saved snap-in label settings"}</p>
                  <Button id="enable-snap-label-editing" type="button" size="sm" variant="link" className="h-auto min-h-9 whitespace-normal px-0 text-xs"
                    onClick={() => setExperimentalEnabled(true)}>Enable experimental features to edit</Button>
                </div>}
                {snap && experimentalEnabled && <div className="space-y-3 rounded-md border p-2.5" data-testid="snap-label-settings">
                  <div className="space-y-1">
                    <SettingLabel label="Label face" hint="Flush sits at the socket opening. Expanded follows the shelf and uses the same socket. Switching to Flush keeps your expanded-face settings." />
                    <RadioGroup aria-label="Label face" value={expandedFace ? "expanded" : "flush"} className="grid grid-cols-2 gap-2"
                      onValueChange={style => patchSnap({
                        ...(!snap.face && style === "expanded" && !snap.textStyle ? { textStyle: "inset" } : {}),
                        face: {
                          ...(snap.face ?? { mode: "auto", marginMm: 0.6, widthMm: 24, heightMm: 13, thicknessMm: 0.4, textSizeMm: 3.2 }),
                          enabled: style === "expanded",
                        },
                      })}>
                      <Label className="flex min-h-9 cursor-pointer items-center gap-2 rounded-md border px-2 py-1 text-xs">
                        <RadioGroupItem value="flush" aria-label="Flush" />Flush
                      </Label>
                      <Label className="flex min-h-9 cursor-pointer items-center gap-2 rounded-md border px-2 py-1 text-xs">
                        <RadioGroupItem value="expanded" aria-label="Expanded" />Expanded
                      </Label>
                    </RadioGroup>
                  </div>
                  <FeatureSwitch label="Preview installed labels"
                    description="Show the first printable label for each assigned socket in 3D. Add at least one label to use the preview."
                    checked={showInstalledSnapLabels} disabled={!snap.labels.length}
                    onChange={onShowInstalledSnapLabelsChange} />
                  <Button type="button" variant="outline" size="sm" className="w-full"
                    onClick={() => onNavigateSettings({ id: "bin-settings-text", focusId: "snap-label-text-editor" })}>Edit label text</Button>
                  <details className="space-y-2 border-t pt-2" data-testid="snap-label-advanced-fit">
                    <summary className="min-h-8 cursor-pointer text-xs font-medium">Advanced fit</summary>
                    <div className="flex items-center justify-between gap-3">
                      <SettingLabel label="Latch width" htmlFor="snap-label-width" hint="Width of the retaining base and socket. The visible face has separate sizing." />
                      <DraftNumberInput id="snap-label-width" className="h-8 w-20" aria-label="Snap label width in millimeters"
                        value={snap.widthMm} min={8} max={100} step={0.5}
                        onValueChange={widthMm => patchSnap({ widthMm }, true)} onValueCommit={widthMm => patchSnap({ widthMm })} />
                    </div>
                    <div className="flex items-center justify-between gap-3">
                      <SettingLabel label="Default clearance" htmlFor="snap-label-clearance" hint="Added to both socket dimensions. Start at 0.25 mm and adjust after a physical fit test." />
                      <DraftNumberInput id="snap-label-clearance" className="h-8 w-20" aria-label="Default snap label clearance in millimeters"
                        value={snap.clearanceMm} min={0.05} max={0.5} step={0.05}
                        onValueChange={clearanceMm => patchSnap({ clearanceMm }, true)} onValueCommit={clearanceMm => patchSnap({ clearanceMm })} />
                    </div>
                    {expandedFace && <div className="space-y-2 border-t pt-2">
                      <div className="flex items-center gap-2">
                        <SettingLabel label="Face size" htmlFor="snap-face-mode" hint="Auto follows the exposed shelf. Manual sizes are trimmed to the shelf contour." />
                        <Select value={expandedFace.mode} onValueChange={mode => patchSnap({ face: { ...expandedFace, mode: mode as "auto" | "manual" } })}>
                          <SelectTrigger id="snap-face-mode" aria-label="Snap face size mode" className="h-8 w-28"><SelectValue /></SelectTrigger>
                          <SelectContent><SelectItem value="auto">Auto</SelectItem><SelectItem value="manual">Manual</SelectItem></SelectContent>
                        </Select>
                      </div>
                      {([[
                        "marginMm", "Edge margin", 0, 5, 0.1,
                      ], ["thicknessMm", "Face thickness", 0.2, 1.2, 0.1],
                      ["textSizeMm", "Text size", 1, 8, 0.1],
                      ...(expandedFace.mode === "manual" ? [
                        ["widthMm", "Face width", 8, 100, 0.5], ["heightMm", "Face height", 6, 40, 0.5],
                      ] : [])] as ["marginMm" | "thicknessMm" | "textSizeMm" | "widthMm" | "heightMm", string, number, number, number][]).map(([field, label, min, max, step]) =>
                        <div key={field} className="flex items-center justify-between gap-3">
                          <SettingLabel label={label} htmlFor={`snap-face-${field}`} />
                          <DraftNumberInput id={`snap-face-${field}`} className="h-8 w-20" aria-label={`Snap ${label.toLowerCase()} in millimeters`}
                            value={expandedFace[field]} min={min} max={max} step={step}
                            onValueChange={value => patchSnap({ face: { ...expandedFace, [field]: value } }, true)}
                            onValueCommit={value => patchSnap({ face: { ...expandedFace, [field]: value } })} />
                        </div>)}
                    </div>}
                    {snapLabelTabs.length > 0 && <div className="space-y-2 border-t pt-2">
                      <SettingLabel label="Socket clearance overrides" hint="Use a different clearance on individual sockets when printing a fit test." />
                      {snapLabelTabs.map(({ key }) => {
                        const name = snapSocketName(key);
                        const override = snap.clearanceByTab?.[key];
                        return <div key={key} className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1">
                          <SettingLabel label={name} htmlFor={`snap-clearance-${key}`} />
                          <DraftNumberInput id={`snap-clearance-${key}`} className="h-8 w-20" aria-label={`Clearance for ${name} in millimeters`}
                            value={override ?? snap.clearanceMm} min={0.05} max={0.5} step={0.05}
                            onValueChange={clearanceMm => patchSnap({ clearanceByTab: { ...snap.clearanceByTab, [key]: clearanceMm } }, true)}
                            onValueCommit={clearanceMm => patchSnap({ clearanceByTab: { ...snap.clearanceByTab, [key]: clearanceMm } })} />
                          {override !== undefined && <Button type="button" variant="link" size="sm" className="h-auto min-h-8 px-0 text-xs"
                            aria-label={`Use default clearance for ${name}`} onClick={() => {
                              const clearanceByTab = { ...snap.clearanceByTab };
                              delete clearanceByTab[key];
                              patchSnap({ clearanceByTab: Object.keys(clearanceByTab).length ? clearanceByTab : undefined });
                            }}>Use default</Button>}
                        </div>;
                      })}
                    </div>}
                    <p className="text-xs text-muted-foreground">
                      Retaining profile adapted from{" "}
                      <a href="https://github.com/CullenJWebb/Cullenect-Labels" target="_blank" rel="noreferrer" className="underline underline-offset-2">Cullenect Labels v2</a>{" "}
                      by Cullen J Webb · <a href="/NOTICE.txt" target="_blank" rel="noreferrer" className="underline underline-offset-2">MIT license</a>
                    </p>
                  </details>
                </div>}
              </div>
            )}
          </SettingsGroup>}
        </PanelSection>

        {/* Keyed on emptiness: defaultOpen is uncontrolled, and the section
            should reveal itself the moment the first pocket arrives. */}
        <PanelSection
          key={cutouts.length > 0 ? "pockets" : "pockets-empty"}
          id="bin-settings-pockets"
          title={retainedHoleCount ? "Pockets & holes" : "Pockets"}
          icon={Scissors}
          tone="violet"
          summary={`${pocketCount} pocket${pocketCount === 1 ? "" : "s"}${retainedHoleCount ? ` · ${retainedHoleCount} hole${retainedHoleCount === 1 ? "" : "s"}` : ""}`}
          defaultOpen={!!inspector || cutouts.length > 0}
          className="scroll-mt-16"
        >
          {pocketList}
          <div className="flex flex-wrap gap-1">
            <AddPocketMenu className={pocketActionClass} />
            <Button variant="outline" size="sm" className={pocketActionClass} onClick={onAutoArrange} disabled={connected || cutouts.length === 0 || [...cutouts, ...fingerHoles].some(object => object.placementGroup)} title={[...cutouts, ...fingerHoles].some(object => object.placementGroup) ? "Ungroup objects before auto-arranging" : undefined} data-testid="button-auto-arrange">
              <LayoutGrid className="h-4 w-4" />Arrange &amp; rotate
            </Button>
          </div>
          {connected && <p role="status" className="text-xs text-muted-foreground">Auto-arrange and Fit are paused while a pocket opens into the recessed border. Move pockets manually.</p>}
          {!inspector && !selectedCutout && (
            <p className="rounded-md border border-dashed px-3 py-4 text-xs text-muted-foreground" id="pocket-properties" data-testid="pocket-selection-help">
              {cutouts.length === 0
                ? "Choose Add pocket to draw a basic shape, or trace a tool and press “Add to bin”."
                : "Select a pocket on the canvas or in the list above. Its properties appear here."}
            </p>
          )}
          {!inspector && pocketProperties}

        </PanelSection>

        <PanelSection
          key={fingerHoles.length > 0 ? "finger-holes" : "finger-holes-empty"}
          id="bin-settings-finger-holes"
          title="Finger access"
          hint={`Allow room beside the ${isJig ? "object" : "tool"} at the depth where you will grip it. Wider slots can accommodate more fingers or gloves. Check the fit with the actual ${isJig ? "object" : "tool"} and hand before printing the full ${bodyNoun}.`}
          icon={CircleDot}
          tone="cyan"
          summary={<span>{fingerHoles.length}<span className="sr-only"> feature{fingerHoles.length === 1 ? "" : "s"}</span></span>}
          defaultOpen={!!inspector || fingerHoles.length > 0}
          className="scroll-mt-16"
        >
          <div className="space-y-3">
            {fingerList}
            <AddFingerAccessButton className="w-full" />

            {!inspector && fingerProperties}
          </div>
        </PanelSection>

        <PanelSection key={fixedTextCount ? "text" : "text-empty"} id="bin-settings-text" title="Surface text" icon={Type} tone="cyan"
          hint={experimentalEnabled
            ? "Add text or SVG logos to the bin top or a pocket floor. Hollow bins require label tabs. Drag text in Layout. Double-click a label to edit its text."
            : "Add text or symbols to a solid bin or label tab. Drag text in Layout, clear of openings. Double-click a label to edit its text."}
          summary={`${textLabelCount} label${textLabelCount === 1 ? "" : "s"}`} defaultOpen={textLabelCount > 0} className="scroll-mt-16">
          <SurfaceTextControls remainingMm={remainingMm} onPositionText={onPositionText} />
          {snap && experimentalEnabled && !isJig && <div id="snap-label-text-editor" tabIndex={-1} role="group"
            aria-label="Snap-in label text" className="space-y-2 border-t pt-2 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">
            <div className="text-xs font-medium">Snap-in labels</div>
            <div className="space-y-1">
              <SettingLabel label="Lettering" hint="Inset fills the lettering with the text color up to the face. Raised prints it above the face. Leave the wording blank for a smooth label." />
              <RadioGroup aria-label="Snap-in label lettering" value={snap.textStyle ?? "raised"} className="grid grid-cols-2 gap-2"
                onValueChange={value => patchSnap({ textStyle: value === "inset" ? "inset" : "raised" })}>
                <Label className="flex min-h-9 cursor-pointer items-center gap-2 rounded-md border px-2 py-1 text-xs">
                  <RadioGroupItem value="inset" aria-label="Inset" />Inset
                </Label>
                <Label className="flex min-h-9 cursor-pointer items-center gap-2 rounded-md border px-2 py-1 text-xs">
                  <RadioGroupItem value="raised" aria-label="Raised" />Raised
                </Label>
              </RadioGroup>
            </div>
            <SnapLabelRows snap={snap} surfaces={snapLabelTabs} selectedIndex={selectedSnapLabelIndex} onChange={patchSnap} onPosition={onPositionSnapLabel} onSelect={onSelectSnapLabel} />
          </div>}
          {/* Misplaced labels are left out of the preview and block export until moved. */}
          {issueList(issues.filter(issue => issue.surfaceTextIds?.length), "panel")}
          {geometryError && fixedTextCount > 0 && <p role="alert" className="text-xs text-destructive">{geometryError}</p>}
        </PanelSection>

        <PanelSection
          id="bin-settings-materials"
          title="Materials & Colors"
          icon={Palette}
          tone="amber"
          summary={`${activeColorCount} colors`}
          defaultOpen={false}
          className="scroll-mt-16"
        >
          <div
            className="flex items-center justify-between gap-3 rounded-md border bg-background/60 px-2.5 py-2"
            data-testid="view-color-row-bin"
          >
            <div className="min-w-0">
              <SettingLabel label={isJig ? "Fixture body" : "Bin body"} htmlFor="input-bin-color" hint="Main preview and 3MF material." />
            </div>
            <MaterialColorSwatch
              id="input-bin-color"
              sources={materialColors}
              label={isJig ? "Fixture body" : "Bin body"}
              value={binColor}
              onChange={onBinColorChange}
            />
          </div>
          <div className="space-y-2 rounded-md border bg-background/60 px-2.5 py-2" data-testid="view-color-row-label-background">
            <div className="flex items-center justify-between gap-3">
              <SettingLabel label="Label background" htmlFor="input-label-background-color"
                hint="Colors the flat label-tab faces beneath text and symbols. Raised borders follow the rim setting. By default, label faces match the bin body." />
              <MaterialColorSwatch id="input-label-background-color" sources={materialColors} label="Label background"
                value={labelBackgroundColor ?? binColor} disabled={!spec.labelTab} onChange={onLabelBackgroundColorChange} />
            </div>
            {!spec.labelTab && <p className="text-xs text-muted-foreground">Add a label tab to color its background. Your color choice is retained.</p>}
            {labelBackgroundColor !== null && <>
              <Button variant="link" size="sm" className="h-auto p-0 text-xs"
                onClick={() => onLabelBackgroundColorChange(null)}>Use bin-body color</Button>
              <div className="flex items-center justify-between gap-3">
                <SettingLabel label="Color thickness" htmlFor="input-label-background-thickness"
                  hint="Replaces material beneath the label face without changing its height or the lettering." />
                <div className="flex items-center gap-1.5">
                  <DraftNumberInput id="input-label-background-thickness" className="h-7 w-20 text-right text-xs"
                    value={labelBackgroundThicknessMm} min={MULTICOLOR_MIN_THICKNESS_MM} max={MULTICOLOR_FLOOR_MAX_THICKNESS_MM}
                    step={0.2} disabled={!spec.labelTab} onValueChange={onLabelBackgroundThicknessChange}
                    aria-label="Label background color thickness in millimeters" />
                  <span className="text-[11px] text-muted-foreground">mm down</span>
                </div>
              </div>
            </>}
          </div>
          {border && ([
            ["raisedTopColor", "Raised tops", "rim", edgeBandColor],
            ["recessFloorColor", "Recessed floor", "pocket floors", colorPocketFloors ? pocketFloorColor : binColor],
          ] as const).map(([key, label, parent, fallback]) =>
            <div key={key} className="rounded-md border bg-background/60 px-2.5 py-2">
              <div className="flex items-center justify-between gap-2">
                <SettingLabel label={label} hint={key === "raisedTopColor"
                  ? "Color the top of the raised storage surface. Uses the rim color thickness."
                  : "Color the channel and matched pocket floors. Uses the pocket floor color thickness."} />
                <MaterialColorSwatch id={key === "raisedTopColor" ? "input-raised-top-color" : "input-recess-floor-color"} sources={materialColors} label={label}
                  value={bin.materials[key] ?? fallback}
                  onChange={color => dispatch({ type: "PATCH_MATERIALS", patch: { [key]: color } })} />
              </div>
              {bin.materials[key] ? <Button variant="link" size="sm" className="h-auto p-0 text-xs"
                onClick={() => dispatch({ type: "PATCH_MATERIALS", patch: { [key]: undefined } })}>Match {parent}</Button>
                : <p className="text-xs text-muted-foreground">Matches {parent}</p>}
            </div>)}
          <div className="space-y-2 rounded-md border bg-background/60 px-2.5 py-2" data-testid="view-color-row-text">
            <div className="flex items-center justify-between gap-3">
              <SettingLabel label="Text color" htmlFor="input-text-color" hint="Shared by raised and inset text, logos and snap-in lettering. Select an item to override its color. By default, text matches the edge band." />
              <MaterialColorSwatch id="input-text-color" sources={materialColors} label="Text" value={spec.textColor ?? edgeBandColor}
                onChange={textColor => dispatch({ type: "PATCH_SPEC", patch: { textColor }, historyLabel: "Change text color" })} />
            </div>
            {spec.textColor !== null && <Button variant="link" size="sm" className="h-auto p-0 text-xs"
              onClick={() => dispatch({ type: "PATCH_SPEC", patch: { textColor: null }, historyLabel: "Match text to edge band" })}>Use edge-band color</Button>}
          </div>
          <div
            className="space-y-2 rounded-md border bg-background/60 px-2.5 py-2"
            data-testid="view-color-row-floor"
          >
            <div className="flex items-center justify-between gap-3">
              <div className="min-w-0">
                <SettingLabel label={floorColorLabel} hint={spec.fill === "none"
                  ? "Uses the pocket-floor color and thickness for the interior floor of a hollow bin."
                  : "Separate material on pocket floors or entire interiors. Choose coverage in each pocket’s properties."} />
              </div>
              <div className="flex shrink-0 items-center gap-2">
                <MaterialColorSwatch
                  id="input-pocket-floor-color"
                  sources={materialColors}
                  label={floorColorLabel}
                  value={pocketFloorColor}
                  disabled={!colorPocketFloors}
                  onChange={onPocketFloorColorChange}
                />
                <Switch
                  checked={colorPocketFloors}
                  onCheckedChange={onColorPocketFloorsChange}
                  aria-label={`Color ${floorColorLabel.toLowerCase()}`}
                />
              </div>
            </div>
            <div className="flex items-center justify-between gap-3">
              <SettingLabel label="Color thickness" htmlFor="input-pocket-floor-thickness" hint="Accent thickness replaces existing material behind the selected pocket surfaces; it never changes pocket dimensions." />
              <div className="flex items-center gap-1.5">
                <DraftNumberInput
                  id="input-pocket-floor-thickness"
                  className="h-7 w-20 text-right text-xs"
                  value={pocketFloorThicknessMm}
                  min={MULTICOLOR_MIN_THICKNESS_MM}
                  max={MULTICOLOR_FLOOR_MAX_THICKNESS_MM}
                  step={0.2}
                  disabled={!colorPocketFloors}
                  normalize={(value) =>
                    Number(
                      Math.min(
                        MULTICOLOR_FLOOR_MAX_THICKNESS_MM,
                        Math.max(MULTICOLOR_MIN_THICKNESS_MM, value),
                      ).toFixed(1),
                    )
                  }
                  onValueChange={onPocketFloorThicknessChange}
                  aria-label={spec.fill === "none" ? "Bin floor color thickness in millimeters" : "Pocket floor color thickness in millimeters"}
                  data-testid="input-pocket-floor-thickness"
                />
                <span className="text-[11px] text-muted-foreground">mm down</span>
              </div>
            </div>

          </div>
          <div
            className="space-y-2 rounded-md border bg-background/60 px-2.5 py-2"
            data-testid="view-color-row-rim"
          >
            <div className="flex items-center justify-between gap-3">
              <div className="min-w-0">
                <SettingLabel label={rimColorLabel} hint={border?.bandOnLid
                  ? "Color the lower edge of the lid. Select the placement under Construction → Inset lid."
                  : spec.lip === "standard"
                  ? "Separate material below the original rim surface. Raised outer-wall label edges share this color and depth. Label faces use their own background setting."
                  : "Color a band around the top perimeter without adding a stacking lip or changing the bin's height. Raised outer-wall label edges share this color and depth. Label faces use their own background setting."} />
              </div>
              <div className="flex shrink-0 items-center gap-2">
                <MaterialColorSwatch
                  id="input-stacking-rim-color"
                  sources={materialColors}
                  label={rimColorLabel}
                  value={stackingRimColor}
                  disabled={!colorStackingRim}
                  onChange={onStackingRimColorChange}
                />
                <Switch
                  checked={colorStackingRim}
                  onCheckedChange={onColorStackingRimChange}
                  aria-label={`Color ${rimColorLabel.toLowerCase()}`}
                />
              </div>
            </div>
            <div className="flex items-center justify-between gap-3">
              <SettingLabel label={spec.lip === "standard" ? "Color thickness" : "Color depth"} htmlFor="input-stacking-rim-thickness" hint={border?.bandOnLid ? "Height of the lid reveal, up to the inside height. Also sets the raised top color depth." : "Accent thickness replaces existing material downward from the original surface. It never adds height to the bin."} />
              <div className="flex items-center gap-1.5">
                <DraftNumberInput
                  id="input-stacking-rim-thickness"
                  className="h-7 w-20 text-right text-xs"
                  value={stackingRimThicknessMm}
                  min={MULTICOLOR_MIN_THICKNESS_MM}
                  max={MULTICOLOR_RIM_MAX_THICKNESS_MM}
                  step={0.05}
                  disabled={!colorStackingRim && !raisedTopColor}
                  normalize={(value) =>
                    Number(
                      Math.min(
                        MULTICOLOR_RIM_MAX_THICKNESS_MM,
                        Math.max(MULTICOLOR_MIN_THICKNESS_MM, value),
                      ).toFixed(2),
                    )
                  }
                  onValueChange={onStackingRimThicknessChange}
                  aria-label={spec.lip === "standard" ? "Stacking rim color thickness in millimeters" : "Top border color depth in millimeters"}
                  data-testid="input-stacking-rim-thickness"
                />
                <span className="text-[11px] text-muted-foreground">mm down</span>
              </div>
            </div>
            {spec.fill === "none" && internalCompartmentsOn && (spec.compartments.rows > 1 || spec.compartments.columns > 1) &&
              <div id="divider-top-colors" role="group" aria-label="Divider top colors" tabIndex={-1}
                aria-describedby={!colorStackingRim ? "divider-top-colors-help" : undefined}
                className="space-y-1 rounded-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">
                <FeatureSwitch id="color-divider-tops" label="Match divider tops to rim color"
                  description="Use the rim color and depth on the tops of internal dividers. Follows slanted walls without changing their dimensions."
                  checked={colorDividerTops} disabled={!colorStackingRim}
                  onChange={onColorDividerTopsChange} />
                {!colorStackingRim && <p id="divider-top-colors-help" className="text-xs text-muted-foreground">
                  Turn on “Color {rimColorLabel.toLowerCase()}” above to use this option. Your divider color choice is retained.
                </p>}
              </div>}
            {usesSubBinLabelTabs(spec) && labelTabFrontRimHeightMm(spec) > 0 &&
              <FeatureSwitch id="color-sub-bin-label-front-edges" label="Match label front edges to rim color"
                description="Use the rim color and depth on the raised front edges of sub-bin label tabs. Turn on rim or top-border coloring to use this option."
                checked={colorSubBinLabelFrontEdges} disabled={!colorStackingRim}
                onChange={onColorSubBinLabelFrontEdgesChange} />}
            {spec.lip === "none" && !border?.bandOnLid && <div className="flex items-center justify-between gap-3">
              <SettingLabel label="Color width" htmlFor="input-border-width" hint="Width inward from the outer edge. Colors existing material only; hollow bins are limited to their walls." />
              <div className="flex items-center gap-1.5">
                <DraftNumberInput
                  id="input-border-width"
                  className="h-7 w-20 text-right text-xs"
                  value={borderWidthMm}
                  min={MULTICOLOR_MIN_THICKNESS_MM}
                  max={MULTICOLOR_BORDER_MAX_WIDTH_MM}
                  step={0.05}
                  disabled={!colorStackingRim}
                  normalize={value => Number(Math.min(MULTICOLOR_BORDER_MAX_WIDTH_MM,
                    Math.max(MULTICOLOR_MIN_THICKNESS_MM, value)).toFixed(2))}
                  onValueChange={onBorderWidthChange}
                  aria-label="Top border color width in millimeters"
                  data-testid="input-border-width"
                />
                <span className="text-[11px] text-muted-foreground">mm in</span>
              </div>
            </div>}
          </div>
        </PanelSection>
        <PanelSection id="bin-settings-fit" title="Check fit" icon={ClipboardCheck} tone="indigo" defaultOpen={!!inspector || section !== null} summary={section ? "Cut open" : "Inspect & test"}>
          <details className="group/section rounded-lg border px-3" data-testid="cross-section-settings">
            <summary className="flex cursor-pointer items-center justify-between gap-2 py-2 text-xs font-semibold">
              <span className="flex items-center gap-2"><Eye className="h-4 w-4 shrink-0" /><span>Inspect inside<span className="block text-[10px] font-normal text-muted-foreground">Cross-section view · {section ? "Cut open" : `Whole ${bodyNoun}`}</span></span></span>
              <ChevronDown className="h-3.5 w-3.5 shrink-0 transition-transform group-open/section:rotate-180" />
            </summary>
            <div className="space-y-3 border-t pb-3 pt-2">
              <FeatureSwitch
                label="Cut the preview open"
                description={`Slice the 3D view to inspect pockets. These controls only change the preview; exports always contain the complete ${bodyNoun}.`}
                checked={section !== null}
                onChange={(on) => {
                  changeBinSection(on ? { axis: "x", offsetMm: 0 } : null);
                  if (on) dispatch({ type: "SET_VIEW_MODE", viewMode: "3d" });
                }}
              />
              {section && (
                <>
                  <div className="flex items-center gap-2">
                    <Label className="w-16 shrink-0 text-xs">Axis</Label>
                    <Select
                      value={section.axis}
                      onValueChange={(axis) =>
                        changeBinSection({ ...section, axis: axis as "x" | "y" })
                      }
                    >
                      <SelectTrigger className="h-8 flex-1" aria-label="Cross-section axis">
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        <SelectItem value="x">Across width (X)</SelectItem>
                        <SelectItem value="y">Across length (Y)</SelectItem>
                      </SelectContent>
                    </Select>
                  </div>
                  <MmSlider
                    label="Position"
                    value={section.offsetMm}
                    min={
                      -(section.axis === "x" ? dims.widthMm : dims.lengthMm) / 2
                    }
                    max={
                      (section.axis === "x" ? dims.widthMm : dims.lengthMm) / 2
                    }
                    step={0.5}
                    onChange={(offsetMm) => changeBinSection({ ...section, offsetMm })}
                  />
                </>
              )}
            </div>
          </details>
          {fitTestControls}
        </PanelSection>

        <PanelSection
          id="bin-settings-export"
          title="Export"
          icon={Download}
          tone="emerald"
          summary={
            hasErrors || hasSnapLabelErrors
              ? "Needs attention"
              : issues.length > 0
                ? `${issues.length} ${issues.length === 1 ? "warning" : "warnings"}`
              : showPreviewBusy
                ? stats
                  ? "Updating"
                  : "Building"
                : !building && statsAreStale
                  ? "Preview unavailable"
                : showNoCutoutsWarning
                  ? "No cutouts"
                : stats
                  ? "Ready"
                  : "No preview"
          }
          defaultOpen={!!inspector || hasErrors || hasSnapLabelErrors}
          className="scroll-mt-16"
        >
          <div className="space-y-1">
            <SettingLabel label="Model validation" hint="Estimate filament weight in your slicer using your infill and wall settings." />
            {stats ? (
              <div className="space-y-1 text-xs text-muted-foreground">
                <p className="tabular-nums">
                  {stats.triangles.toLocaleString()} triangles ·{" "}
                  {(stats.volumeMm3 / 1000).toFixed(1)} cm³ model volume
                </p>
                {statsAreStale ? <p>{building ? "Previous model · updating…" : "Previous model · preview unavailable"}</p> : null}
              </div>
            ) : (
              <p className="text-xs text-muted-foreground">
                {previewIsDraft
                  ? building ? "Simplified preview. Model volume will appear when details are ready." : "Simplified preview. Detailed model statistics are unavailable."
                  : building ? "Building preview…" : "No preview yet."}
              </p>
            )}
          </div>
          {fixedTextCount>0 && <p className="text-xs text-muted-foreground">Fit checks omit surface artwork. Check seating and engraving in the full model. Flush insets need a multicolor export for contrast.</p>}
          {showNoCutoutsWarning ? (
            <div
              className="rounded-md border border-amber-500/40 bg-amber-500/10 p-2.5 text-xs text-amber-900 dark:text-amber-100"
              role="status"
              data-testid="export-no-cutouts-warning"
            >
              <p className="font-medium">This {bodyNoun} has no tool cutouts.</p>
              <p className="mt-1 text-[11px] text-muted-foreground">
                Solid fill is enabled at {spec.fillHeightPercent}% height. Add a
                pocket, turn off Solid fill for a hollow {bodyNoun}, or export with the
                current fill.
              </p>
            </div>
          ) : null}

          {hasErrors && <div className="space-y-2 rounded-md border border-destructive/50 bg-destructive/5 p-3 text-sm" data-testid="export-blocked-reasons">
            <p className="font-medium">{binExportErrors.length} {binExportErrors.length === 1 ? "problem blocks" : "problems block"} 3D export</p>
            <p>Fix these problems before exporting the {bodyNoun} or a fit test.</p>
            {issueList(binExportErrors, "export")}
            {!hasNonTextErrors && invalidMarks.length>0 && <>
              <p>Omit for this download only — {invalidMarks.map(surfaceTextName).join(", ")}</p>
              <div className="flex flex-wrap gap-2">
                {(["stl","3mf-prusa"] as const).map(format => <Button key={format} variant="outline" size="sm" disabled={exporting}
                  onClick={() => onExport(format,invalidMarks.map(mark => mark.id))}>
                  {format==="stl"?"STL":"3MF"} without flagged artwork</Button>)}
              </div>
            </>}
          </div>}

          <Button
            variant="outline"
            className="min-h-11 h-auto w-full whitespace-normal"
            onClick={onShowFitCheck}
            data-testid="button-export-open-fit-check"
          >
            <ClipboardCheck className="h-4 w-4 shrink-0" />Export fit check
          </Button>

          <div
            className="space-y-2 rounded-md border border-emerald-500/30 bg-emerald-500/5 p-2.5"
            data-testid="export-final-model"
          >
            <div>
              {isJig && <p className="mb-1 text-xs font-medium">{spec.pegBottom?.underside === "flat" ? "STL / 3MF · pegs up" : "STL / 3MF · pegs down"}</p>}
              <SettingLabel label={isJig ? "Export fixture" : "Export bin design"} hint={`Export the complete ${bodyNoun} at print quality. Use 3MF to preserve optional material colors. Choose Download editable backup separately to keep your tools and settings.`} />
            </div>
            <div className="flex gap-2">
              <Button
                className="flex-1"
                size="sm"
                disabled={exporting || hasErrors}
                ref={threeMfTrigger}
                onClick={() => setThreeMfDialogOpen(true)}
                id="save-3mf" data-testid="button-export-3mf"
              >
                <Box className="h-4 w-4" />
                {exporting ? "Exporting…" : "Save 3MF"}
              </Button>
              <Button
                className="flex-1"
                variant="outline"
                size="sm"
                disabled={exporting || hasErrors}
                onClick={() => setPendingExport({
                  title: hasSelectedMulticolor ? "STL will not include your colors" : `Save ${bodyNoun} STL?`,
                  description: exportDimensions + (fixedTextCount ? ` STL joins text to the ${bodyNoun}; use 3MF to keep labels as separate parts. ` : " ") + (hasSelectedMulticolor
                    ? "STL stores geometry only. Use Save 3MF → Multicolor to keep your colors."
                    : `Download the complete ${bodyNoun} at print quality.`),
                  confirmLabel: hasSelectedMulticolor ? "Export STL without colors" : "Download STL",
                  onConfirm: () => onExport("stl"),
                })}
                data-testid="button-export-stl"
              >
                Save STL
              </Button>
            </div>
            <SlicerExport disabled={exporting || hasErrors} format="3MF" description={exportDimensions}
              painted={hasSelectedMulticolor} floorWarning={hasFloorMaterialWarning}
              buildModel={() => buildSlicerModel(hasSelectedMulticolor ? "3mf-prusa-transfer" : "3mf")} />
          </div>
          <PrintablesRatingCard />
          {hasSnapLabelErrors && <div className="space-y-2 rounded-md border border-destructive/50 bg-destructive/5 p-3 text-sm" data-testid="export-snap-label-blocked-reasons">
            <p className="font-medium">Fix these problems before exporting the snap-in labels.</p>
            {issueList(snapLabelErrors, "export")}
          </div>}
          {!!snap?.labels.length && <Button variant="outline" className="w-full"
            disabled={exporting || hasErrors || hasSnapLabelErrors} onClick={onExportSnapLabels} data-testid="button-export-snap-labels">
            <Download className="h-4 w-4" />Save snap labels 3MF
          </Button>}

          {(cutouts.length > 0 || spec.pegBottom) && (
            <div className="space-y-2 rounded-md border border-emerald-500/30 bg-emerald-500/5 p-2.5">
              <SettingLabel label={spec.pegBottom ? "Alignment layout" : "Export layout"}
                hint={spec.pegBottom
                  ? "The alignment SVG includes the fixture outline, pocket openings, finger access, and actual peg locations at 1:1 scale. Align its peg circles with a zero-point-calibrated mat template. The origin is the fixture’s top-left, not a bed position. DXF saves the ordinary pocket layout without pegs."
                  : "Bin footprint and pocket silhouettes in millimeters, for CNC or laser shadow boards."} />
              <div className="flex gap-2">
                <Button
                  variant="outline"
                  size="sm"
                  className="flex-1"
                  onClick={() => setPendingExport({
                    title: "Save layout DXF?",
                    description: "Download the footprint and pocket outlines in millimeters.",
                    confirmLabel: "Download DXF",
                    onConfirm: () => onExportLayout("dxf"),
                  })}
                  style={isJig ? { order: 1 } : undefined}
                  data-testid="button-layout-dxf"
                >
                  Save DXF
                </Button>
                <Button
                  variant="outline"
                  size="sm"
                  className="flex-1"
                  onClick={() => setPendingExport({
                    title: spec.pegBottom ? "Save Wham Bam Systems ULTIM8-compatible alignment SVG?" : "Save layout SVG?",
                    description: spec.pegBottom
                      ? "Installed top view at 1:1 millimeters: fixture outline, pocket openings, finger access, and retained pegs. Align the blue peg circles with matching holes in your calibrated mat template. The SVG origin is the fixture’s top-left; it does not set a bed position."
                      : "Download the footprint and pocket outlines in millimeters.",
                    confirmLabel: "Download SVG",
                    onConfirm: () => onExportLayout("svg"),
                  })}
                  disabled={Boolean(spec.pegBottom) && (exporting || hasNonTextErrors)}
                  data-testid="button-layout-svg"
                >
                  {spec.pegBottom ? "Save alignment SVG" : "Save SVG"}
                </Button>
              </div>
            </div>
          )}
          <div className="space-y-2 rounded-md border bg-background/60 p-2.5" role="group" aria-label="Editable backups">
            <p className="text-xs font-medium">Editable backups</p>
            <div className="flex items-center gap-1">
              <Button
                variant="outline"
                size="sm"
                className="min-h-11 h-auto min-w-0 flex-1 whitespace-normal"
                disabled={!hydrated || !projectLibraryReady || projectBusy}
                onClick={onExportProject}
                data-testid="button-export-current-project-backup"
              >
                <Download className="h-3.5 w-3.5 shrink-0" />Download editable backup
              </Button>
              <HelpHint label="current project export">
                Download this design, tools, and settings as an editable .pocketry.json file.
              </HelpHint>
            </div>
            <div className="flex items-center gap-1">
              <Button
                variant="outline"
                size="sm"
                className="min-h-11 h-auto min-w-0 flex-1 whitespace-normal"
                disabled={!projectLibraryReady || projectBusy || (libraryStorage?.mode === "folder" && (!libraryStorage.folderName || libraryStorage.busy))}
                onClick={onExportLibrary}
                data-testid="button-export-library-backup"
              >
                <Download className="h-3.5 w-3.5 shrink-0" />{libraryStorage?.mode === "folder" ? "Export folder library" : "Export Full Library"}
              </Button>
              <HelpHint label="library export">
                {libraryStorage?.mode === "folder" ? "Download all named projects in the connected folder as JSON." : "Download all named projects saved in this browser as JSON."} Unnamed drafts are not included. Use Download editable backup to keep a draft.
              </HelpHint>
            </div>
          </div>
        </PanelSection>
      </InspectorPanelSections>
      {createPortal(
          <ProjectControls
            ultim8Entry={ultim8Entry}
            isJig={!!spec.pegBottom}
            onUltim8EntryComplete={onUltim8EntryComplete}
            saveOpen={projectNameOpen}
            setSaveOpen={setProjectNameOpen}
            onSaveDialogCloseAutoFocus={event => {
              const opener = projectNameReturnFocusRef.current;
              projectNameReturnFocusRef.current = null;
              // The shared header is outside the properties panel; its opener
              // stays usable even when the dialog's ordinary trigger is hidden.
              if (event.defaultPrevented || !opener?.isConnected || opener.closest("[hidden], [inert]")) return;
              event.preventDefault();
              opener.focus();
            }}
            hydrated={hydrated}
            libraryReady={projectLibraryReady}
            libraryError={projectLibraryError}
            busy={projectBusy}
            saveStatus={saveStatus}
            activeProjectId={activeProjectId}
            hasDraftWork={!!currentProjectName || keepBinSize || shapes.length > 0 || cutouts.length > 0
              || fingerHoles.length > 0 || history.stack.length > 1 || hasMaterialEdits
              || !sameJsonData(spec, INITIAL_BIN_SPEC)}
            currentProjectName={currentProjectName}
            projects={projects}
            onSaveProject={onSaveProject}
            onRenameProject={onRenameProject}
            onDuplicateProject={onDuplicateProject}
            onOpenProject={onOpenProject}
            onDeleteProject={onDeleteProject}
            onRefreshProjects={onRefreshProjects}
            libraryStorage={libraryStorage}
            renderFolderLibrary={renderFolderLibrary}
            renderFolderLibrarySettings={renderFolderLibrarySettings}
            folderStatus={folderStatus}
            openedInFolder={openedInFolder}
            onExportLibrary={onExportLibrary}
            onExportCompactLibrary={onExportCompactLibrary}
            onExportCompactProject={onExportCompactProject}
            onImportLibrary={onImportLibrary}
            onNewProject={onNewProject}
            onExportProject={onExportProject}
            onImportProject={onImportProject}
            onOpenLinkedProject={onOpenLinkedProject}
          />
      , projectControlsHost)}

      <AlertDialog open={ultim8DialogOpen && (experimentalEnabled || isJig)} onOpenChange={setUltim8DialogOpen}>
        <AlertDialogContent onOpenAutoFocus={event => {
          event.preventDefault(); jigThicknessRef.current?.focus(); jigThicknessRef.current?.select();
        }}>
          <AlertDialogHeader>
            <AlertDialogTitle>Use jig settings?</AlertDialogTitle>
            <AlertDialogDescription>
              Remove the stacking lip, set Solid fill to 100%, {spec.footprint.kind === "rectangle" ? "switch Grid pitch to Arbitrary, " : ""}and use the bin body color for floors, rim, and text?
            </AlertDialogDescription>
          </AlertDialogHeader>
          <div className="flex items-center justify-between gap-3">
            <SettingLabel label="Jig body thickness" htmlFor="ultim8-jig-thickness" hint={<>
              <p>Body height only; peg length is added below it. The field starts at the current body height.</p>
              {spec.footprint.kind !== "rectangle" && <p className="mt-2">Custom footprints use 3.5 mm height increments.</p>}
            </>} />
            <div className="flex shrink-0 items-center gap-1.5">
              <Input ref={jigThicknessRef} id="ultim8-jig-thickness" type="number" className="h-8 w-24"
                aria-label="Jig body thickness in millimeters" aria-invalid={!!jigSetup?.error}
                aria-describedby={jigSetup?.error ? "ultim8-jig-thickness-error" : undefined}
                min={spec.footprint.kind === "rectangle" ? 2 : HEIGHT_UNIT_MM} max={MAX_HEIGHT_UNITS * HEIGHT_UNIT_MM}
                step={spec.footprint.kind === "rectangle" ? 0.1 : HEIGHT_UNIT_MM / 2}
                value={jigThicknessDraft} onChange={event => setJigThicknessDraft(event.target.value)} />
              <span className="text-xs text-muted-foreground">mm</span>
            </div>
          </div>
          {jigSetup?.error && <p id="ultim8-jig-thickness-error" role="alert" className="text-xs text-destructive">{jigSetup.error}</p>}
          {!!jigSetup?.warnings.length && <ul aria-label="Jig thickness warnings" className="list-disc space-y-1 pl-4 text-xs text-amber-800 dark:text-amber-200">
            {jigSetup.warnings.map((issue, index) => <li key={index}>{issue.message}</li>)}
          </ul>}
          <AlertDialogFooter className="flex-wrap gap-2 sm:space-x-0">
            <AlertDialogCancel>Cancel</AlertDialogCancel>
            <AlertDialogAction className="bg-secondary text-secondary-foreground hover:bg-secondary/80"
              onClick={() => applyUltim8Bottom(false)}>Keep current settings</AlertDialogAction>
            <AlertDialogAction disabled={!jigSetup?.patch || !!jigSetup.error} onClick={() => applyUltim8Bottom(true)}>Use jig settings</AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      <AlertDialog
        open={pendingRemoval !== null}
        onOpenChange={(open) => {
          if (!open) dispatch({ type: "CANCEL_REMOVE_CUTOUT" });
        }}
      >
        <AlertDialogContent className="grid-cols-1">
          <AlertDialogHeader className="min-w-0 [overflow-wrap:anywhere]">
            <AlertDialogTitle>
              Resize the {bodyNoun} after removing “{pendingRemoval ? pocketName(pendingRemoval, pendingRemovalShape) : "this part"}”?
            </AlertDialogTitle>
            <AlertDialogDescription>
              Pocketry can recenter the remaining layout objects and shrink the{" "}
              {bodyNoun} to the smallest {isJig ? "footprint" : "Gridfinity size"} that contains them.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel data-testid="button-cancel-remove-pocket">
              Cancel
            </AlertDialogCancel>
            <AlertDialogAction
              className="bg-secondary text-secondary-foreground hover:bg-secondary/80"
              data-testid="button-remove-pocket-only"
              onClick={() => {
                if (pendingRemoval) {
                  dispatch({ type: "REMOVE_CUTOUT", id: pendingRemoval.id });
                }
              }}
            >
              Remove only
            </AlertDialogAction>
            <AlertDialogAction
              data-testid="button-remove-pocket-and-fit"
              onClick={() => {
                if (!pendingRemoval) return;
                fitLayout(
                  cutouts.filter((cutout) => cutout.id !== pendingRemoval.id),
                  "Remove tool pocket and resize bin",
                );
              }}
            >
              Remove &amp; resize
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      {threeMfDialogOpen && <ThreeMfDialog trigger={threeMfTrigger} dimensions={exportDimensions}
        hasText={!!fixedTextCount} floorWarning={hasFloorMaterialWarning} disabled={exporting || hasErrors}
        onClose={() => setThreeMfDialogOpen(false)} onExport={onExport}
        parts={hasSelectedMulticolor ? new Intl.ListFormat("en").format([
          border && (raisedTopColor || hasSelectedRimColor) ? "raised tops" : null,
          border && (recessFloorColor || hasSelectedFloorColor) ? "recessed floor" : null,
          hasSelectedFloorColor ? `${floorColorLabel.toLowerCase()} (${pocketFloorThicknessMm} mm thick)` : null,
          hasSelectedRimColor && !border?.bandOnLid
            ? `${spec.lip === "standard" ? "rim top" : "top border"} (${spec.lip === "none" ? `${borderWidthMm} mm wide, ` : ""}${stackingRimThicknessMm} mm down)`
            : null,
          hasSelectedLabelColor ? `label backgrounds (${labelBackgroundThicknessMm} mm thick)` : null,
          fixedTextCount ? "colored text parts" : null,
        ].filter(part => part !== null)) : null} />}

      {pendingExport && (
        <ExportConfirmationDialog
          {...pendingExport}
          onCancel={() => setPendingExport(null)}
          onConfirm={() => {
            setPendingExport(null);
            pendingExport.onConfirm();
          }}
        />
      )}

    </div>
      {projectStatusHost && createPortal(projectStatus, projectStatusHost)}
      {inspector?.projectHeader && createPortal(<div className="flex flex-wrap items-center justify-end gap-1 pr-2" data-testid="editor-project-header">
        {!projectStatusHost && projectStatus}
        <div className="flex shrink-0 items-center gap-1 max-[500px]:w-full max-[500px]:justify-end max-[500px]:border-t max-[500px]:py-1">
          <Button size="sm" variant="ghost" className="gap-1.5" onClick={() => inspector.showSection("bin-settings-fit")}><ClipboardCheck className="h-4 w-4" />Check fit</Button>
          <Button size="sm" className="gap-1.5" onClick={() => inspector.showSection("bin-settings-export")}><Download className="h-4 w-4" />Export</Button>
        </div>
      </div>, inspector.projectHeader)}
      {inspector?.properties && createPortal(<SurfaceTextProperties remainingMm={remainingMm} />, inspector.properties)}
      {inspector?.properties && (selection.length === 1 || groupForSelection({ cutouts, fingerHoles }, selection)) && createPortal(<>{pocketProperties}{fingerProperties}</>, inspector.properties)}
    </PanelSectionFilterContext.Provider>
  );
}

interface LibraryStorageControls {
  mode: LibraryStorage;
  folderSupported: boolean;
  choose: (storage: LibraryStorage) => void;
  refresh: (options?: FolderRefreshOptions) => void;
  folderName?: string;
  folderHasProjects: boolean;
  legacyFolder?: boolean;
  canSave: boolean;
  busy: boolean;
  error: string;
  staleFolderBase?: boolean;
  clearFeedback?: () => void;
}

interface FolderLibraryActions {
  hasDraft: boolean;
  onOpened: () => void;
  onSave: () => void;
}

export interface ProjectControlsProps {
  ultim8Entry: boolean;
  isJig: boolean;
  onUltim8EntryComplete?: () => void;
  saveOpen: boolean;
  setSaveOpen: (open: boolean) => void;
  onSaveDialogCloseAutoFocus: (event: Event) => void;
  saveStatus?: "saving" | "saved" | "error";
  hydrated: boolean;
  libraryReady: boolean;
  libraryError?: string | null;
  busy: boolean;
  activeProjectId: string | null;
  hasDraftWork: boolean;
  currentProjectName: string | null;
  projects: ProjectLibraryItem[];
  onSaveProject: (name: string, asNew?: boolean) => Promise<boolean>;
  onRenameProject: (projectId: string, name: string) => Promise<boolean>;
  onDuplicateProject: (projectId: string) => Promise<string | null>;
  onOpenProject: (projectId: string) => Promise<boolean>;
  onDeleteProject: (projectId: string) => Promise<boolean>;
  onRefreshProjects: () => void;
  libraryStorage?: LibraryStorageControls;
  renderFolderLibrary?: (options: FolderLibraryActions) => React.ReactNode;
  renderFolderLibrarySettings?: (onRecovered: () => void) => React.ReactNode;
  folderStatus?: FolderStatus;
  openedInFolder?: boolean;
  onExportLibrary: () => void;
  onExportCompactLibrary: () => void;
  onExportCompactProject: (projectId: string) => Promise<void>;
  onImportLibrary: (file: File, mode: LibraryImportMode) => Promise<boolean>;
  onNewProject: (saveDraftName?: string, fixture?: boolean) => Promise<boolean>;
  onExportProject: () => void;
  onImportProject: (doc: ProjectDoc, source?: "sample", saveDraft?: boolean) => Promise<boolean>;
  onOpenLinkedProject: (doc: ProjectDoc, name: string) => Promise<boolean>;
}

type ProjectOpenTarget =
  | { kind: "library"; project: ProjectLibraryItem }
  | { kind: "file"; doc: ProjectDoc }
  | { kind: "link"; doc: ProjectDoc; name: string; key: string };

type LinkedProject = Extract<Awaited<ReturnType<typeof loadOpenLinkSource>>, { kind: "library" }>["projects"][number];
type OpenLinkState =
  | { kind: "confirm"; key: string; origin: string }
  | { kind: "loading"; key: string }
  | { kind: "picker"; key: string; projects: LinkedProject[] }
  | { kind: "error"; key: string; message: string };

const projectActionClass = "h-auto min-h-11 min-w-0 gap-1.5 whitespace-normal px-2 py-2 text-xs";

export function ProjectControls({
  ultim8Entry,
  isJig,
  onUltim8EntryComplete,
  saveOpen,
  setSaveOpen,
  onSaveDialogCloseAutoFocus,
  hydrated,
  libraryReady,
  libraryError,
  busy,
  activeProjectId,
  hasDraftWork,
  currentProjectName,
  projects,
  onSaveProject,
  onRenameProject,
  onDuplicateProject,
  onOpenProject,
  onDeleteProject,
  onRefreshProjects,
  libraryStorage,
  renderFolderLibrary,
  renderFolderLibrarySettings,
  folderStatus,
  openedInFolder,
  onExportLibrary,
  onExportCompactLibrary,
  onExportCompactProject,
  onImportLibrary,
  onNewProject,
  onExportProject,
  onImportProject,
  onOpenLinkedProject,
  saveStatus = "saved",
}: ProjectControlsProps): JSX.Element {
  const ready = hydrated && libraryReady;
  const usingFolder = libraryStorage?.mode === "folder";
  const storageLabel = usingFolder ? "Local folder" : "Browser storage";
  const folderSaveBlocked = usingFolder && !libraryStorage?.canSave;
  const folderBusy = usingFolder && !!libraryStorage?.busy;
  const hasLibraryProjects = usingFolder ? libraryStorage.folderHasProjects : projects.length > 0;
  const [location, navigate] = useLocation();
  const search = useSearch();
  const hash = useLocationProperty(() => window.location.hash, () => "");
  const hashParams = new URLSearchParams(hash.slice(1));
  const fromFragment = hashParams.has("source");
  const linkParams = fromFragment ? hashParams : new URLSearchParams(search);
  const linkedSource = /^\/bin\/?$/.test(location) ? linkParams.get("source") : null;
  // Never let a sample parameter bypass the external file trust checks.
  const linkedSampleId = /^\/bin\/?$/.test(location) && linkedSource === null ? new URLSearchParams(search).get("sample") : null;
  const linkedProjectId = linkParams.get("project");
  const linkedKey = linkedSource === null ? null : JSON.stringify([linkedSource, linkedProjectId, fromFragment]);
  const approvedLinkedKey = useRef<string | null>(null);
  const currentLinkedKey = useRef(linkedKey);
  if (currentLinkedKey.current !== linkedKey) approvedLinkedKey.current = null;
  currentLinkedKey.current = linkedKey;
  const handledLinkedKey = useRef<string | null>(null);
  const [linkRetry, setLinkRetry] = useState(0);
  const [openLinkState, setOpenLinkState] = useState<OpenLinkState | null>(null);
  const clearOpenLink = () => {
    handledLinkedKey.current = null;
    approvedLinkedKey.current = null;
    const params = new URLSearchParams(search);
    params.delete("source");
    params.delete("project");
    // A handled source must not turn into a second import when its dialog closes.
    params.delete("sample");
    const remaining = params.toString();
    navigate(`${location}${remaining ? `?${remaining}` : ""}${fromFragment ? "" : hash}`, { replace: true });
  };
  const retryOpenLink = () => {
    handledLinkedKey.current = null;
    setOpenLinkState(null);
    setLinkRetry(value => value + 1);
  };
  const [renameProjectId, setRenameProjectId] = useState<string | null>(null);
  const [libraryOpen, setLibraryOpen] = useState(false);
  const [librarySettingsOpen, setLibrarySettingsOpen] = useState(false);
  const [samplesOpen, setSamplesOpen] = useState(false);
  const [sampleAction, setSampleAction] = useState<{ kind: "project"; doc: ProjectDoc } | { kind: "library"; library: SampleLibrary } | null>(null);
  const clearSampleLink = () => {
    if (linkedSampleId === null) return;
    const params = new URLSearchParams(search);
    params.delete("sample");
    const remaining = params.toString();
    navigate(`${location}${remaining ? `?${remaining}` : ""}${hash}`, { replace: true });
  };
  const [removeProject, setRemoveProject] = useState<ProjectLibraryItem | null>(null);
  const [newProjectOpen, setNewProjectOpen] = useState(false);
  const [newProjectName, setNewProjectName] = useState("");
  const [newProjectError, setNewProjectError] = useState(false);
  useEffect(() => { setNewProjectError(false); }, [activeProjectId]);
  const unsavedDraft = !activeProjectId && hasDraftWork;
  /** One transaction serves the New Project button and the fixture entry. */
  const createNewProject = async (saveDraftName?: string): Promise<void> => {
    if (!ready || busy) return;
    projectFileReadRevision.current += 1;
    setNewProjectError(false);
    if (await onNewProject(saveDraftName, ultim8Entry)) {
      setNewProjectOpen(false);
      if (ultim8Entry) onUltim8EntryComplete?.();
    } else { setNewProjectError(true); setNewProjectOpen(true); }
  };
  const entryHandled = useRef(false);
  useEffect(() => {
    if (!ultim8Entry) { entryHandled.current = false; return; }
    if (!ready || busy || entryHandled.current) return;
    entryHandled.current = true;
    if (isJig) { onUltim8EntryComplete?.(); return; }
    if (hasDraftWork || activeProjectId) {
      setNewProjectName(currentProjectName ?? "");
      setNewProjectError(false);
      setNewProjectOpen(true);
    } else void createNewProject();
  }, [ultim8Entry, ready, busy, isJig, hasDraftWork, activeProjectId, currentProjectName, onUltim8EntryComplete]);
  const returnToLibrary = useRef(false);
  const { settingsOpen } = useExperimentalFeatures();
  useEffect(() => { if (settingsOpen) { setSamplesOpen(false); setSampleAction(null); setLibraryOpen(false); setLibrarySettingsOpen(false); setSaveOpen(false); setRenameProjectId(null); setRemoveProject(null); setNewProjectOpen(false); } }, [settingsOpen, setSaveOpen]);
  useEffect(() => { if (activeProjectId) setSelectedProjectId(activeProjectId); }, [activeProjectId]);
  const refreshSelectedLibrary = () => {
    if (usingFolder) libraryStorage.refresh({ requestAccess: true });
    else onRefreshProjects();
  };
  const requestSave = () => {
    if (!ready || busy || folderBusy) return;
    if (folderSaveBlocked) { setSaveOpen(false); setLibraryOpen(true); return; }
    libraryStorage?.clearFeedback?.();
    setSaveOpen(true);
  };
  const saveDraftFromLibrary = () => {
    if (!ready || busy || folderBusy) return;
    if (folderSaveBlocked) return;
    returnToLibrary.current = true;
    setLibraryOpen(false);
    requestSave();
  };
  const returnAfterNaming = () => {
    if (returnToLibrary.current) { returnToLibrary.current = false; setLibraryOpen(true); }
  };

  const [pendingLibraryFile, setPendingLibraryFile] = useState<File | null>(null);
  const [libraryImportMode, setLibraryImportMode] = useState<LibraryImportMode>("merge");
  const [pendingOpenProject, setPendingOpenProject] = useState<ProjectOpenTarget | null>(null);
  const pendingProjectName = pendingOpenProject?.kind === "library" ? pendingOpenProject.project.name
    : pendingOpenProject?.kind === "link" ? pendingOpenProject.name : pendingOpenProject?.doc.name ?? "Imported project";
  const keepDraftButtonRef = useRef<HTMLButtonElement>(null);
  const { toast } = useToast();
  const [selectedProjectId, setSelectedProjectId] = useState<string | null>(null);
  const { dialogs, sampleLibraryRequested, setSampleLibraryRequested, newProjectRequested, setNewProjectRequested } = usePanelState();
  const visit = dialogs.layer?.kind === "library" ? dialogs.layer : null;
  const handledVisit = useRef<string | null>(null);
  const openedProject = () => {
    setLibraryOpen(false);
    if (visit) dialogs.finish(/^\/(bin|ultim8)\/?$/.test(location) ? undefined : "/bin", false);
  };
  useEffect(() => {
    if (!visit || handledVisit.current === visit.token || !libraryReady || busy) return;
    handledVisit.current = visit.token;
    setLibraryOpen(true);
    setSelectedProjectId(activeProjectId);
    refreshSelectedLibrary();
  }, [visit, libraryReady, busy, activeProjectId, onRefreshProjects, usingFolder]);
  useEffect(() => {
    if (!sampleLibraryRequested || !ready || busy) return;
    setLibraryOpen(false);
    setSamplesOpen(true);
    setSampleLibraryRequested(false);
  }, [sampleLibraryRequested, ready, busy, setSampleLibraryRequested]);
  useEffect(() => {
    if (!newProjectRequested || !ready || busy) return;
    setLibraryOpen(false);
    setNewProjectName(currentProjectName ?? "");
    setNewProjectError(false);
    setNewProjectOpen(true);
    setNewProjectRequested(false);
  }, [newProjectRequested, ready, busy, currentProjectName, setNewProjectRequested]);

  const completeSampleAction = async (action: NonNullable<typeof sampleAction>, saveDraft = false) => {
    if (!ready || busy) return false;
    const opened = action.kind === "project"
      ? await onImportProject(action.doc, "sample", saveDraft)
      : await onImportLibrary(new File([JSON.stringify(action.library)], "pocketry-sample-library.json", { type: "application/json" }), "merge");
    if (!opened) return false;
    setSampleAction(null);
    setSamplesOpen(false);
    clearSampleLink();
    if (action.kind === "library") setLibraryOpen(true);
    else openedProject();
    return true;
  };
  const chooseSampleAction = (action: NonNullable<typeof sampleAction>) => {
    if (!ready || busy) return;
    if (folderSaveBlocked) { setSamplesOpen(false); setLibraryOpen(true); return; }
    // A sample choice supersedes a project file still being read.
    projectFileReadRevision.current += 1;
    if (hasDraftWork || activeProjectId || projects.length) setSampleAction(action);
    else void completeSampleAction(action);
  };
  const [projectName, setProjectName] = useState("");
  useEffect(() => {
    if (saveOpen) setProjectName(currentProjectName ?? "");
  }, [saveOpen, currentProjectName]);
  const importInputRef = useRef<HTMLInputElement | null>(null);
  const importProjectButtonRef = useRef<HTMLButtonElement | null>(null);
  const libraryImportInputRef = useRef<HTMLInputElement | null>(null);
  const libraryDialogRef = useRef<HTMLDivElement | null>(null);
  const librarySettingsRef = useRef<HTMLDivElement | null>(null);
  const returnFromLibrarySettings = useRef(false);
  const openProjectSourceRef = useRef<HTMLElement | null>(null);
  const projectFileReadRevision = useRef(0);
  useEffect(() => () => { projectFileReadRevision.current += 1; }, []);
  useEffect(() => { projectFileReadRevision.current += 1; }, [activeProjectId]);

  const openProject = async (target: ProjectOpenTarget, discardDraft = false, source?: HTMLElement | null) => {
    if (!ready || busy || (target.kind === "library" && (target.project.id === activeProjectId || target.project.unavailable))) return;
    if (target.kind === "link" && currentLinkedKey.current !== target.key) return;
    // A later open choice supersedes any file still being validated.
    if (target.kind !== "file") projectFileReadRevision.current += 1;
    if (!activeProjectId && hasDraftWork && !discardDraft) {
      openProjectSourceRef.current = source ?? (document.activeElement instanceof HTMLElement ? document.activeElement : null);
      setPendingOpenProject(target);
      if (target.kind === "link") setOpenLinkState(null);
      return;
    }
    const opened = target.kind === "library"
      ? await onOpenProject(target.project.id)
      : target.kind === "link" ? await onOpenLinkedProject(target.doc, target.name) : await onImportProject(target.doc);
    if (opened) {
      setPendingOpenProject(null);
      openedProject();
      if (target.kind === "link" && currentLinkedKey.current === target.key) {
        setOpenLinkState(null);
        clearOpenLink();
      }
    } else if (target.kind === "link" && !pendingOpenProject) {
      setOpenLinkState({ kind: "error", key: target.key, message: "The linked design could not be opened. Your current project is still open. Try again." });
    }
  };
  // File reads may finish after the draft, active project, or persistence
  // callbacks have changed. Decide using this render's state, not the state
  // captured when the picker first selected the file.
  const latestOpenProject = useRef(openProject);
  latestOpenProject.current = openProject;

  useEffect(() => {
    if (linkedSource === null) { handledLinkedKey.current = null; return; }
    if (!ready || busy || linkedKey === null || handledLinkedKey.current === linkedKey) return;
    handledLinkedKey.current = linkedKey;
    setPendingOpenProject(current => current?.kind === "link" ? null : current);

    let url: URL;
    try {
      url = parseOpenLinkSourceUrl(linkedSource);
      if (!fromFragment && openLinkNeedsFragment(url)) {
        throw new Error("Use #source= in Pocketry links for file URLs with query parameters or resource keys.");
      }
    } catch (cause) {
      setOpenLinkState({ kind: "error", key: linkedKey, message: cause instanceof Error ? cause.message : "The link could not be opened." });
      return;
    }
    if (!canOpenLinkAutomatically(url) && approvedLinkedKey.current !== linkedKey) {
      setOpenLinkState({ kind: "confirm", key: linkedKey, origin: url.origin });
      return;
    }

    const controller = new AbortController();
    let active = true;
    let fetching = true;
    setOpenLinkState({ kind: "loading", key: linkedKey });
    void loadOpenLinkSource(linkedSource, controller.signal).then(async result => {
      fetching = false;
      if (!active || currentLinkedKey.current !== linkedKey) return;
      if (result.kind === "project") {
        if (linkedProjectId) throw new Error("This is a standalone project file; remove the project ID from the link.");
        await latestOpenProject.current({ kind: "link", doc: result.doc, name: result.doc.name ?? "Linked design", key: linkedKey });
        return;
      }
      if (!linkedProjectId) {
        if (result.projects.length === 0) throw new Error("This Pocketry library contains no projects to open.");
        setOpenLinkState({ kind: "picker", key: linkedKey, projects: result.projects });
        return;
      }
      const selected = result.projects.find(project => project.id === linkedProjectId);
      if (!selected) throw new Error(`Project ID “${linkedProjectId}” was not found in this library. Check the ID, or remove it from the link to choose a project.`);
      await latestOpenProject.current({ kind: "link", doc: selected.doc, name: selected.name, key: linkedKey });
    }).catch(cause => {
      fetching = false;
      if (!active || controller.signal.aborted || currentLinkedKey.current !== linkedKey) return;
      setOpenLinkState({ kind: "error", key: linkedKey, message: cause instanceof Error ? cause.message : "The link could not be opened." });
    });
    return () => {
      active = false;
      controller.abort();
      // Another project operation can interrupt a download. Try the current
      // link again when the editor is ready, while keeping completed downloads.
      if (fetching && handledLinkedKey.current === linkedKey) handledLinkedKey.current = null;
    };
  }, [ready, busy, linkedSource, linkedProjectId, linkedKey, fromFragment, linkRetry]);

  const readProjectFile = async (file: File) => {
    if (busy) return;
    const revision = ++projectFileReadRevision.current;
    let parsed: unknown;
    let limitError = false;
    try {
      parsed = await readImportJson(file);
      limitError = !withinImportLimits(parsed);
    } catch (cause) {
      limitError = cause instanceof Error && cause.message === IMPORT_LIMIT_ERROR;
      parsed = null;
    }
    if (revision !== projectFileReadRevision.current) return;
    const doc = parseProjectDoc(parsed);
    if (!doc) {
      toast({
        title: "Not a Pocketry project",
        description: limitError ? IMPORT_LIMIT_ERROR : `${file.name} is not a readable .pocketry.json or legacy .tooltrace.json file.`,
        variant: "destructive",
      });
      return;
    }
    doc.name ??= file.name.replace(/\.(?:pocketry|tooltrace)\.json$/i, "").replace(/\.json$/i, "").replace(/[-_]+/g, " ").trim().slice(0, 80) || "Imported project";
    // Validate before asking to replace anything; the retained document is also
    // the exact snapshot retried if opening it fails.
    await latestOpenProject.current({ kind: "file", doc }, false, importProjectButtonRef.current);
  };

  const renderNameDialog = (project?: ProjectLibraryItem): JSX.Element => {
    const renaming = !!project || (!usingFolder && !!activeProjectId);
    const updatingFolderProject = usingFolder && openedInFolder && !project;
    const staleFolderBase = updatingFolderProject && !!libraryStorage?.staleFolderBase;
    const saveAction = projectActionLabel(usingFolder, renaming);
    const setOpen = (open: boolean) => {
      if (project) setRenameProjectId(open ? project.id : null);
      else if (open) requestSave();
      else { libraryStorage?.clearFeedback?.(); setSaveOpen(false); }
      if (open) setProjectName(project?.name ?? currentProjectName ?? "");
      else returnAfterNaming();
    };
    const reviewLatestInLibrary = () => {
      returnToLibrary.current = false;
      libraryStorage?.clearFeedback?.();
      setSaveOpen(false);
      setLibraryOpen(true);
      refreshSelectedLibrary();
    };
    return (
      <Dialog open={project ? renameProjectId === project.id : saveOpen} onOpenChange={setOpen}>
        {!project && <DialogTrigger asChild>
          <Button
            variant={renaming ? "ghost" : "outline"}
            size="icon"
            className="h-8 w-8 shrink-0 text-muted-foreground [@media(pointer:coarse)]:h-11 [@media(pointer:coarse)]:w-11"
            aria-label={saveAction}
            title={saveAction}
            disabled={!ready || busy}
            data-testid="button-save-library"
          >
            {renaming ? <Pencil className="h-3.5 w-3.5 shrink-0" /> : <Save className="h-3.5 w-3.5 shrink-0" />}
          </Button>
        </DialogTrigger>}
        <DialogContent aria-describedby={undefined} className="grid-cols-1" onCloseAutoFocus={event => {
          if (libraryOpen || returnToLibrary.current) event.preventDefault();
          if (!project) onSaveDialogCloseAutoFocus(event);
        }}>
          <form className="contents" onSubmit={async (event) => {
            event.preventDefault();
            if (busy || folderBusy) return;
            const asNew = staleFolderBase || ((event.nativeEvent as SubmitEvent).submitter as HTMLButtonElement | null)?.value === "save-as-new";
            const saved = project ? await onRenameProject(project.id, projectName) : await onSaveProject(projectName, asNew);
            if (saved) setOpen(false);
          }}>
            <DialogHeader className="min-w-0 [overflow-wrap:anywhere]">
              <DialogTitle>{renaming ? "Rename project" : usingFolder ? "Save project to local folder" : "Save project to library"}</DialogTitle>
            </DialogHeader>
            {usingFolder && !project && libraryStorage?.folderName && <p className="break-words text-sm">
              Save to <strong>{libraryStorage.folderName}</strong>.
              {!updatingFolderProject && activeProjectId && " This creates a new folder project. To edit an existing copy, open it in Library first."}
            </p>}
            <div className="min-w-0 space-y-2">
              <div className="flex items-center gap-1">
                <Label htmlFor="project-library-name">Project name</Label>
                <HelpHint label="saving this project">
                  {project ? `Change the name of “${project.name}”.` : updatingFolderProject ? `Update “${currentProjectName}” or save the current design as a new project in your folder.`
                    : usingFolder ? "Save the current design to your connected folder. Draft recovery stays in this browser."
                    : "Named projects stay in this browser’s library and update automatically as you work."}
                </HelpHint>
              </div>
              <Input
                id="project-library-name"
                value={projectName}
                onChange={(event) => setProjectName(event.target.value)}
                maxLength={80}
                autoFocus
                placeholder="Socket wrench tray"
                data-testid="input-project-name"
              />
            </div>
            {usingFolder && libraryStorage?.error && <p role="alert" className="break-words text-sm text-destructive">{libraryStorage.error}</p>}
            {folderSaveBlocked && <Button type="button" variant="outline" onClick={reviewLatestInLibrary}>Check folder in Library</Button>}
            <DialogFooter className="flex-wrap gap-2">
              <Button type="button" variant="outline" onClick={() => setOpen(false)}>Cancel</Button>
              {staleFolderBase ? <>
                <Button type="button" variant="outline" onClick={reviewLatestInLibrary} data-testid="button-review-latest-library">
                  Review latest in Library
                </Button>
                <Button type="submit" value="save-as-new" disabled={busy || folderBusy || folderSaveBlocked || !projectName.trim()} data-testid="button-save-edits-as-new">
                  {busy ? "Saving…" : "Save my edits as a new project"}
                </Button>
              </> : <>
                <Button type="submit" disabled={busy || folderBusy || folderSaveBlocked || projectName.trim().length === 0} data-testid="button-confirm-save-library">
                  {busy ? "Saving…" : renaming ? "Save name" : updatingFolderProject ? "Save changes" : usingFolder && activeProjectId ? "Save as new project" : "Save project"}
                </Button>
                {updatingFolderProject && <Button type="submit" variant="outline" value="save-as-new"
                  disabled={busy || folderBusy || folderSaveBlocked || !projectName.trim()}>Save as new project</Button>}
              </>}
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>
    );
  };

  const librarySubdialogOpen = samplesOpen || sampleAction || saveOpen || renameProjectId || removeProject || pendingLibraryFile || pendingOpenProject || openLinkState || settingsOpen;

  useEffect(() => {
    if (!visit) return;
    visit.onBack = () => {
      if (busy || folderBusy || librarySettingsOpen || librarySubdialogOpen) {
        // Back belongs to the topmost confirmation. Retain the outer visit.
        history.pushState({ pocketryDialog: visit.token }, "", visit.url);
        if (!busy && !folderBusy) document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true }));
        return;
      }
      setLibraryOpen(false);
      dialogs.finish();
    };
    return () => { delete visit.onBack; };
  }, [visit, dialogs.finish, busy, folderBusy, librarySettingsOpen, librarySubdialogOpen]);

  const renderLibraryDialog = (): JSX.Element => (
    <Dialog
      open={libraryOpen && !librarySettingsOpen && !librarySubdialogOpen}
      onOpenChange={(open) => {
        if (!open && (busy || folderBusy)) return;
        if (!open && visit) dialogs.finish();
        setLibraryOpen(open);
        if (open) { setSelectedProjectId(activeProjectId); refreshSelectedLibrary(); }
        else setLibrarySettingsOpen(false);
      }}
    >
      <DialogTrigger asChild>
        <Button
          variant="outline"
          size="sm"
          disabled={!libraryReady || busy}
          data-testid="button-manage-library"
          aria-label="Open project library"
          className={cn(projectActionClass, "w-full")}
        >
          <LibraryBig className="h-3.5 w-3.5 shrink-0" />
          <span>Library</span>
          <span className="ml-auto text-[13px] font-medium">{storageLabel}{folderSaveBlocked ? libraryStorage?.legacyFolder ? " · Recovery needed" : libraryStorage?.folderName ? " · Check pending save" : " · Setup needed" : ""}</span>
        </Button>
      </DialogTrigger>
      <DialogContent
        aria-describedby={undefined}
        ref={libraryDialogRef}
        onCloseAutoFocus={event => { if (visit || librarySettingsOpen || librarySubdialogOpen) event.preventDefault(); }}
        className="flex max-h-[85dvh] flex-col overflow-hidden p-4 sm:p-6 [&>button]:hidden [@media(max-height:500px)]:max-h-[calc(100dvh_-_2rem)] [@media(max-height:500px)]:overflow-y-auto [@media(max-height:500px)]:scroll-pt-[var(--library-header-height)]"
        onOpenAutoFocus={(event) => {
          event.preventDefault();
          const header = libraryDialogRef.current?.querySelector<HTMLElement>('[data-testid="library-manager-header"]');
          // Reserve the sticky header when revealing a row on short screens.
          libraryDialogRef.current?.style.setProperty("--library-header-height", `${(header?.offsetHeight ?? 0) + 24}px`);
          // Keep opening an empty library from focusing and expanding its help hint.
          const rows = [...(libraryDialogRef.current?.querySelectorAll<HTMLElement>(
            '[data-testid="managed-project-list"] [data-project-id]',
          ) ?? [])];
          // Compare the data value rather than interpolating a saved ID into CSS.
          const settingsButton = libraryDialogRef.current?.querySelector<HTMLElement>('[data-testid="button-library-settings"]');
          const target = (returnFromLibrarySettings.current ? settingsButton : undefined)
            ?? (usingFolder ? libraryDialogRef.current?.querySelector<HTMLElement>('[data-testid="button-save-folder-project"]:not(:disabled)') : undefined)
            ?? rows.find((row) => row.dataset.projectId === (selectedProjectId ?? activeProjectId)) ?? rows[0]
            ?? libraryDialogRef.current?.querySelector<HTMLElement>('[data-testid="button-save-draft-library"]')
            ?? settingsButton;
          returnFromLibrarySettings.current = false;
          target?.focus({ preventScroll: true });
          target?.scrollIntoView?.({ block: "nearest", inline: "nearest" });
        }}
      >
        <DialogHeader data-testid="library-manager-header" className="relative shrink-0 pr-10 bg-background before:pointer-events-none before:absolute before:-inset-x-4 before:-top-4 before:h-4 before:bg-background [@media(max-height:500px)]:sticky [@media(max-height:500px)]:top-0 [@media(max-height:500px)]:z-10">
          <div className="flex flex-wrap items-center justify-between gap-x-2">
            <DialogTitle>Project Library</DialogTitle>
            <Button type="button" size="sm" variant="outline" className="min-h-11" disabled={!ready || busy || folderBusy || folderSaveBlocked}
              id="library-import" data-testid="button-import-library-direct" onClick={() => libraryImportInputRef.current?.click()}>Import library</Button>
            <Button id="library-samples" type="button" size="sm" variant="outline" className="min-h-11"
              disabled={!ready || busy} onClick={() => setSamplesOpen(true)}>Open a sample</Button>
            <Button type="button" variant="ghost" size="sm" className="min-h-11" aria-haspopup="dialog"
              data-testid="button-library-settings" onClick={() => setLibrarySettingsOpen(true)}>
              <Settings className="h-4 w-4" aria-hidden />Settings
            </Button>
          </div>
          <p className="flex min-w-0 items-center gap-1.5 text-sm font-medium" data-testid="library-active-storage">
            <span className="shrink-0">Storage:{" "}</span>
            <span className="truncate rounded bg-muted px-2 py-1">
              {storageLabel}{usingFolder && libraryStorage.folderName ? ` · ${libraryStorage.folderName}` : ""}
            </span>
          </p>
          <DialogClose asChild>
            <Button variant="ghost" size="icon" className="absolute -right-2 -top-2 !mt-0 h-11 w-11" aria-label="Close">
              <X className="h-4 w-4" />
            </Button>
          </DialogClose>
        </DialogHeader>
        <TooltipProvider delayDuration={300}>
        <ScrollArea
          type="auto"
          className="min-h-0 [&_[data-radix-scroll-area-viewport]]:max-h-[min(20rem,calc(85dvh_-_15rem))] [@media(max-height:500px)]:shrink-0 [@media(max-height:500px)]:[&_[data-radix-scroll-area-viewport]]:max-h-none [&_[data-orientation=vertical]]:bg-muted/50 [&_[data-orientation=vertical]>div]:bg-muted-foreground/50"
          data-testid="manage-library-scroll"
        >
        {usingFolder ? renderFolderLibrary?.({
          hasDraft: unsavedDraft,
          onOpened: openedProject,
          onSave: saveDraftFromLibrary,
        }) : <>
        {!libraryError && projects.length > 0 && <p className="mb-2 text-xs text-muted-foreground">{projects.length} saved {projects.length === 1 ? "project" : "projects"}</p>}
        <div className="space-y-1.5 pr-2" data-testid="managed-project-list">
          {libraryError ? (
            <div className="rounded-md border border-destructive/40 p-3 text-sm" role="alert">
              <p>{libraryError}</p>
              <Button variant="outline" className="mt-2 min-h-11" onClick={onRefreshProjects}>Try again</Button>
            </div>
          ) : projects.length === 0 ? (
            <div className="rounded-md border border-dashed p-5 text-center text-sm text-muted-foreground">
              <p>No named projects yet.</p>
              <Button className="mt-3 min-h-11 h-auto w-full whitespace-normal" data-testid="button-save-draft-library" disabled={!ready || busy} onClick={saveDraftFromLibrary}>Save to Library</Button>
            </div>
          ) : (
            projects.map((project) => {
              const active = project.id === activeProjectId;
              const updated = `Updated ${formatProjectTime(project.updatedAt)}`;
              const openLibraryProject = () => openProject({ kind: "library", project });
              return (
                <div
                  key={project.id}
                  className={cn(
                    "rounded-md border px-2 py-1",
                    "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2",
                    (project.id === selectedProjectId) && "border-primary/50 bg-primary/5",
                  )}
                  data-testid={`library-project-${project.id}`}
                  data-project-id={project.id}
                  data-selected={project.id === selectedProjectId}
                  role="group"
                  aria-label={project.name}
                  aria-description={updated}
                  tabIndex={0}
                  onFocus={(event) => {
                    if (event.currentTarget.contains(event.target)) setSelectedProjectId(project.id);
                  }}
                  onClick={(event) => {
                    if (!(event.target instanceof Element)) return;
                    if (!event.currentTarget.contains(event.target)) return;
                    setSelectedProjectId(project.id);
                    if (!event.target.closest("button")) event.currentTarget.focus();
                  }}
                  onKeyDown={(event) => {
                    if (event.target !== event.currentTarget || event.key !== "Enter") return;
                    event.preventDefault();
                    void openLibraryProject();
                  }}
                  onDoubleClick={(event) => {
                    if (!(event.target instanceof Element)) return;
                    if (!event.currentTarget.contains(event.target) || event.target.closest("button")) return;
                    void openLibraryProject();
                  }}
                >
                  <div className="flex min-w-0 items-center gap-1.5 max-[380px]:flex-wrap" data-testid={`library-project-name-${project.id}`}>
                    <p className="min-w-0 flex-1 truncate text-sm font-medium max-[380px]:basis-full [@media(pointer:coarse)]:line-clamp-2 [@media(pointer:coarse)]:whitespace-normal [@media(pointer:coarse)]:break-words" title={`${project.name}\n${updated}`}>
                      {project.name}
                    </p>
                    <div className="flex shrink-0 items-center">
                      <LibraryProjectAction action="open" icon={project.unavailable ? CircleAlert : active ? Check : undefined}
                        disabled={!ready || busy || active || !!project.unavailable}
                        onClick={() => void openLibraryProject()}
                        label={project.unavailable ? `${project.name} cannot be opened in this version` : active ? `${project.name} is currently open` : `Open ${project.name}`}
                        data-testid={`button-open-project-${project.id}`} />
                      <LibraryProjectAction action="copy" disabled={!ready || busy || !!project.unavailable}
                        label={`Duplicate ${project.name}`} data-testid={`button-duplicate-project-${project.id}`}
                        onClick={(event) => {
                          event.currentTarget.closest<HTMLElement>('[role="group"]')?.focus();
                          void onDuplicateProject(project.id);
                        }} />
                      <LibraryProjectAction action="compact" disabled={!ready || busy || !!project.unavailable}
                        label={`Export compact copy of ${project.name}`} data-testid={`button-export-compact-project-${project.id}`}
                        onClick={() => void onExportCompactProject(project.id)} />
                      <LibraryProjectAction action="rename" disabled={!ready || busy || !!project.unavailable}
                        label={`Rename ${project.name}`} data-testid={`button-rename-project-${project.id}`}
                        onClick={() => { returnToLibrary.current = true; setProjectName(project.name); setLibraryOpen(false); setRenameProjectId(project.id); }} />
                      <LibraryProjectAction action="remove" disabled={!ready || busy || active}
                        label={`Remove ${project.name} from library`} data-testid={`button-remove-project-${project.id}`} onClick={() => setRemoveProject(project)} />
                    </div>
                  </div>
                  {project.unavailable && <div className="flex items-center gap-1 text-xs text-muted-foreground">
                    {project.unavailable === "newer-version" ? "Update Pocketry to open" : "Unreadable project"}
                    <HelpHint label="this saved project">
                      {project.unavailable === "newer-version"
                        ? "Saved by a newer Pocketry version. Reload Pocketry to update."
                        : "This project could not be read by this version of Pocketry."}
                      {" "}The original is included in library backups.
                    </HelpHint>
                  </div>}
                </div>
              );
            })
          )}
        </div>
        </>}
        </ScrollArea>
        </TooltipProvider>
      </DialogContent>
    </Dialog>
  );

  const renderLibrarySettings = (): JSX.Element => (
    <Dialog open={libraryOpen && librarySettingsOpen && !librarySubdialogOpen} onOpenChange={open => {
      if (!open) returnFromLibrarySettings.current = true;
      setLibrarySettingsOpen(open);
    }}>
      <DialogContent aria-describedby={undefined} ref={librarySettingsRef} data-testid="library-settings"
        onOpenAutoFocus={event => {
          event.preventDefault();
          const selected = librarySettingsRef.current?.querySelector<HTMLElement>('[aria-current="true"]:not(:disabled)');
          (selected ?? librarySettingsRef.current?.querySelector<HTMLElement>('[data-testid="button-close-library-settings"]'))?.focus();
        }} onCloseAutoFocus={event => event.preventDefault()}>
        <DialogHeader>
          <div className="flex items-center gap-1.5">
            <DialogTitle>Library settings</DialogTitle>
            <HelpHint label="library storage">
              {libraryStorage && <p className="mb-2"><strong>Local folder</strong> saves named projects as files on your device. Use Save current project to write edits to the folder. Draft recovery uses this browser.</p>}
              <p><strong>Browser storage</strong> autosaves named projects in this browser. Clearing site data can remove them.</p>
            </HelpHint>
          </div>
        </DialogHeader>
        {libraryStorage && <div role="group" aria-label="Library storage" className="grid shrink-0 grid-cols-2 gap-2">
          {([
            { mode: "folder", label: "Local folder", icon: FolderOpen },
            { mode: "browser", label: "Browser storage", icon: PanelTop },
          ] as const).map(({ mode, label, icon: Icon }) => {
            const selected = libraryStorage.mode === mode;
            const unavailable = mode === "folder" && !libraryStorage.folderSupported;
            return <Button key={mode} type="button" variant={selected ? "default" : "outline"}
              aria-current={selected || undefined}
              aria-describedby={unavailable ? "folder-storage-unavailable" : undefined}
              className="h-auto min-h-12 justify-start gap-2 whitespace-normal px-2.5 py-2 text-left"
              data-testid={`library-storage-${mode}`} disabled={busy || folderBusy || unavailable}
              onClick={() => {
                libraryStorage.choose(mode);
                if (mode === "folder") libraryStorage.refresh({ requestAccess: true });
                else onRefreshProjects();
              }}>
              <Icon className="hidden h-4 w-4 shrink-0 min-[420px]:block" aria-hidden />
              <span className="min-w-0 leading-tight">{label}</span>
              {selected && <Check className="ml-auto h-4 w-4 shrink-0" aria-hidden />}
            </Button>;
          })}
        </div>}
        {libraryStorage && !libraryStorage.folderSupported && (
          <p id="folder-storage-unavailable" className="text-xs text-muted-foreground">
            Local folders are unavailable here. To connect a folder, open Pocketry in desktop Chrome or Edge.
          </p>
        )}
        {usingFolder && renderFolderLibrarySettings?.(() => setLibrarySettingsOpen(false))}
        {(!usingFolder || (libraryStorage?.folderName && !libraryStorage.legacyFolder)) && <div className="shrink-0 space-y-1.5 border-t pt-3" data-testid="library-file-backup">
          <div className="flex items-center justify-between gap-2">
            <SettingLabel label="Library backups" hint={usingFolder
              ? "Export the saved folder projects as one JSON file, or import a backup as new projects in the connected folder. Compact exports leave out undo and redo history."
              : "Export named browser projects as one JSON file. Compact exports leave out undo and redo history. Import lets you merge the backup into this library or replace it."} />
          </div>
          <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
            <Button size="sm" variant="outline" className={projectActionClass} disabled={!libraryReady || busy || folderBusy}
              onClick={onExportLibrary} data-testid="button-export-library">
              <Download className="h-3.5 w-3.5 shrink-0" />Export library
            </Button>
            <Button size="sm" variant="outline" className={projectActionClass} disabled={!libraryReady || busy || folderBusy}
              onClick={onExportCompactLibrary} data-testid="button-export-compact-library">
              <FileDown className="h-3.5 w-3.5 shrink-0" />Export compact library
            </Button>
            <Button size="sm" variant="outline" className={cn(projectActionClass, "col-span-2 sm:col-span-1")} disabled={!ready || busy || folderBusy || folderSaveBlocked}
              onClick={() => libraryImportInputRef.current?.click()} data-testid="button-import-library">
              <Upload className="h-3.5 w-3.5 shrink-0" />Import library
            </Button>
          </div>
        </div>}
        <DialogFooter className="sm:justify-between">
          <Button size="sm" variant="ghost" className={projectActionClass} disabled={!ready || busy}
            data-testid="button-open-sample-library" onClick={() => { setLibrarySettingsOpen(false); setSamplesOpen(true); }}>
            <LibraryBig className="h-3.5 w-3.5 shrink-0" />Open a sample
          </Button>
          <DialogClose asChild><Button type="button" className="min-h-11" data-testid="button-close-library-settings">Done</Button></DialogClose>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );

  return (
    <>
      <section aria-label={usingFolder ? "Local folder library" : "Browser library"} className="space-y-2">
      <div
        className="space-y-2"
        data-testid="project-autosave-status"
      >
        <div
          className="flex min-h-8 items-center gap-1.5"
          data-testid="current-project-name-row"
          role="group"
          aria-labelledby="current-project-label"
        >
        <div className="flex min-w-0 items-baseline gap-1.5">
        <p id="current-project-label" className="shrink-0 text-xs text-muted-foreground">Current Project:</p>
        <p className="min-w-0 cursor-text truncate text-sm font-medium" data-testid="current-project-title"
          title={`${currentProjectName ?? "Untitled project"} — double-click to ${usingFolder ? "save to folder" : "rename"}`}
          onDoubleClick={() => {
            if (!ready || busy) return;
            requestSave();
          }}>
          {!ready ? "Checking for saved projects…" : (currentProjectName ?? "Untitled project")}
        </p>
        </div>
        {renderNameDialog()}
        </div>
        <p className="text-[11px] text-muted-foreground">{projectActivityLabel({
          status: !ready ? "loading" : busy ? "saving" : saveStatus, activeProjectId, hasDocument: hydrated, folder: folderStatus,
        })}</p>
      </div>
      <div className="grid grid-cols-3 gap-2" role="group" aria-label="Project actions">
        <AlertDialog open={newProjectOpen} onOpenChange={open => {
          if (busy) return;
          setNewProjectOpen(open);
          if (!open && ultim8Entry) onUltim8EntryComplete?.();
          if (open) { setNewProjectName(currentProjectName ?? ""); setNewProjectError(false); }
        }}>
          <AlertDialogTrigger asChild>
            <Button
              variant="outline"
              size="sm"
              className={projectActionClass}
              disabled={!ready || busy}
              data-testid="button-new-project"
            >
              <FilePlus2 className="h-3.5 w-3.5 shrink-0" />
              New project
            </Button>
          </AlertDialogTrigger>
          <AlertDialogContent className="max-h-[85dvh] overflow-y-auto" onOpenAutoFocus={event => {
            if (unsavedDraft) { event.preventDefault(); document.getElementById("new-project-draft-name")?.focus(); }
          }}>
            <form className="contents" onSubmit={event => {
              event.preventDefault();
              if (!unsavedDraft || (!folderSaveBlocked && newProjectName.trim())) void createNewProject(unsavedDraft ? newProjectName : undefined);
            }}>
            <AlertDialogHeader>
              <AlertDialogTitle>{unsavedDraft ? "Save this draft before starting over?" : ultim8Entry ? <>Start a Wham Bam Systems <Ultim8Link />-compatible fixture?</> : "Start a new project?"}</AlertDialogTitle>
              <AlertDialogDescription>
                {unsavedDraft
                  ? <>Save this draft {usingFolder ? "to the local folder" : "in your library"} before starting {ultim8Entry ? <>a Wham Bam Systems <Ultim8Link />-compatible fixture</> : "an empty project"}, or explicitly discard it.</>
                  : activeProjectId
                    ? <>Saves the latest changes to “{currentProjectName}” in this browser’s library, then starts {ultim8Entry ? <>a Wham Bam Systems <Ultim8Link />-compatible fixture</> : "an empty project"}.</>
                    : ultim8Entry ? "Start a fixture with locating pegs and a flat backing." : "Your current project is empty. Start again with the default bin settings."}
              </AlertDialogDescription>
            </AlertDialogHeader>
            {unsavedDraft && <div className="space-y-2">
              <Label htmlFor="new-project-draft-name">{usingFolder ? "Save draft to local folder as" : "Save draft as"}</Label>
              <Input id="new-project-draft-name" data-testid="input-new-project-draft-name" value={newProjectName}
                onChange={event => setNewProjectName(event.target.value)} maxLength={80} placeholder="Socket wrench tray" disabled={busy} />
            </div>}
            {unsavedDraft && folderSaveBlocked && <Button type="button" variant="outline"
              onClick={() => { setNewProjectOpen(false); setLibraryOpen(true); }}>Set up local storage in Library</Button>}
            {newProjectError && <p role="alert" className="text-sm text-destructive">Could not start a new project. Your current work is still open. Try again or download a backup.</p>}
            <AlertDialogFooter className="flex-wrap gap-2 sm:space-x-0">
              <AlertDialogCancel type="button" disabled={busy}>Keep current project</AlertDialogCancel>
              <AlertDialogAction
                type="button" disabled={busy}
                className={unsavedDraft ? "border border-input bg-background text-destructive hover:bg-accent" : undefined}
                onClick={event => { event.preventDefault(); void createNewProject(); }}
                data-testid="button-confirm-new-project"
              >
                {unsavedDraft ? "Discard draft and start new" : busy ? "Starting…" : "Start new project"}
              </AlertDialogAction>
              {unsavedDraft && <Button type="submit" disabled={busy || folderBusy || folderSaveBlocked || !newProjectName.trim()} data-testid="button-save-draft-start-new">
                {busy ? "Saving…" : usingFolder ? "Save to folder and start new" : "Save and start new"}
              </Button>}
            </AlertDialogFooter>
            </form>
          </AlertDialogContent>
        </AlertDialog>
        <Button
          variant="outline"
          size="sm"
          className={projectActionClass}
          disabled={!ready || busy}
          onClick={() => folderSaveBlocked ? setLibraryOpen(true) : importInputRef.current?.click()}
          ref={importProjectButtonRef}
          title={usingFolder ? "Import an editable project into the local folder" : "Import an editable Pocketry project file"}
          data-testid="button-import-project"
        >
          <FolderOpen className="h-3.5 w-3.5 shrink-0" />{usingFolder ? "Import to folder" : "Import project"}
        </Button>
        <Button
          variant="outline"
          size="sm"
          className={projectActionClass}
          disabled={!ready || busy}
          onClick={onExportProject}
          title="Download this design as an editable .pocketry.json file"
          id="project-backup" data-testid="button-export-project"
        >
          <Download className="h-3.5 w-3.5 shrink-0" />Download editable backup
        </Button>
      </div>
      {(!activeProjectId || usingFolder) && <Button variant="outline" className="min-h-11 h-auto w-full whitespace-normal"
        disabled={!ready || busy || folderBusy} onClick={requestSave}>
        {usingFolder ? folderSaveBlocked ? "Set up local storage" : "Save to local folder" : "Save to Library"}
      </Button>}
      {renderLibraryDialog()}
      {renderLibrarySettings()}
        <input ref={libraryImportInputRef} type="file" accept=".json,application/json"
          className="hidden" aria-label="Import library JSON" data-testid="input-import-library"
          onChange={(event) => {
            const file = event.currentTarget.files?.[0];
            event.currentTarget.value = "";
            if (file && !busy) { setLibraryImportMode("merge"); setPendingLibraryFile(file); }
          }} />
      <SampleLibraryDialog destination={usingFolder ? libraryStorage.folderName ? `the local folder “${libraryStorage.folderName}”` : "a local folder after setup" : undefined} open={(samplesOpen || (linkedSampleId !== null && ready)) && !sampleAction && !settingsOpen} busy={busy}
        sampleId={linkedSampleId}
        link={linkedSampleId === null ? undefined : {
          current: activeProjectId || hasDraftWork ? currentProjectName || "Untitled project" : null,
          draft: unsavedDraft && !folderStatus?.confirmed,
          writesToFolder: usingFolder,
          blocked: folderSaveBlocked || !!libraryError,
          busy: folderBusy,
          open: project => {
            projectFileReadRevision.current += 1;
            return completeSampleAction({ kind: "project", doc: project.doc }, unsavedDraft);
          },
          discard: project => {
            projectFileReadRevision.current += 1;
            return completeSampleAction({ kind: "project", doc: project.doc });
          },
        }}
        onBrowseAll={() => { setSamplesOpen(true); clearSampleLink(); }}
        onOpenChange={open => { setSamplesOpen(open); if (!open) clearSampleLink(); }}
        onOpenSample={project => chooseSampleAction({ kind: "project", doc: project.doc })}
        onImportAll={library => chooseSampleAction({ kind: "library", library })} />
      <ProjectBackupPrompt open={sampleAction !== null} busy={busy}
        targetName={sampleAction?.kind === "project" ? sampleAction.doc.name ?? "Sample project" : "Sample Library"}
        replacesProject={sampleAction?.kind === "project"}
        hasProject={hasDraftWork || !!activeProjectId} hasLibrary={hasLibraryProjects}
        saveLabel={usingFolder ? "Save project to local folder" : undefined}
        currentProjectName={currentProjectName}
        onCancel={() => setSampleAction(null)}
        onContinue={() => { if (sampleAction) void completeSampleAction(sampleAction); }}
        onSave={onSaveProject} onExportProject={onExportProject} onExportLibrary={onExportLibrary} />
      {renameProjectId && projects.find(project => project.id === renameProjectId) && renderNameDialog(projects.find(project => project.id === renameProjectId))}
      <AlertDialog open={!!removeProject} onOpenChange={open => { if (!open) setRemoveProject(null); }}>
        <AlertDialogContent><AlertDialogHeader><AlertDialogTitle>Remove “{removeProject?.name}” from library?</AlertDialogTitle>
          <AlertDialogDescription>This removes the saved copy from this browser. Your current project and exported backups will not change.</AlertDialogDescription></AlertDialogHeader>
          <AlertDialogFooter><AlertDialogCancel>Keep project</AlertDialogCancel><AlertDialogAction data-testid="button-confirm-remove-project" disabled={busy}
            onClick={async event => { event.preventDefault(); if (removeProject && await onDeleteProject(removeProject.id)) setRemoveProject(null); }}>Remove from library</AlertDialogAction></AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
      </section>

      <Dialog open={pendingLibraryFile !== null} onOpenChange={(open) => { if (!open && !busy) setPendingLibraryFile(null); }}>
        <DialogContent className="max-h-[85dvh] overflow-y-auto" onCloseAutoFocus={(event) => {
          event.preventDefault();
          librarySettingsRef.current?.querySelector<HTMLButtonElement>('[data-testid="button-import-library"]')?.focus();
        }}>
          <DialogHeader>
            <DialogTitle>Import library</DialogTitle>
            <DialogDescription className="break-words">Choose how to import {pendingLibraryFile?.name}.</DialogDescription>
          </DialogHeader>
          {!usingFolder && <RadioGroup aria-label="Library import mode" value={libraryImportMode} disabled={busy}
            onValueChange={(value) => setLibraryImportMode(value === "replace" ? "replace" : "merge")}>
            <label className="flex cursor-pointer items-start gap-3 rounded-md border p-3">
              <RadioGroupItem value="merge" id="library-import-merge" aria-label="Merge with current library" className="mt-0.5 shrink-0" aria-describedby="library-import-merge-description" />
              <span className="min-w-0">
                <span className="block text-sm font-medium">Merge with current library</span>
                <span id="library-import-merge-description" className="mt-1 block text-xs text-muted-foreground">Keep existing projects and add the imported ones. Conflicting names get an imported suffix.</span>
              </span>
            </label>
            <label className="flex cursor-pointer items-start gap-3 rounded-md border p-3">
              <RadioGroupItem value="replace" id="library-import-replace" aria-label="Replace current library" className="mt-0.5 shrink-0" aria-describedby="library-import-replace-description" />
              <span className="min-w-0">
                <span className="block text-sm font-medium">Replace current library</span>
                <span id="library-import-replace-description" className="mt-1 block text-xs text-muted-foreground">Start fresh with only the imported projects. Removes the saved library from this browser.</span>
              </span>
            </label>
          </RadioGroup>}
          <p className="text-sm text-muted-foreground">
            {usingFolder ? "Add the backup’s projects to the local folder. Your current design stays open." : libraryImportMode === "replace"
              ? "Your current design stays open as an unnamed draft. Export your library first if you want to keep its saved projects."
              : "Your current design stays open."}
          </p>
          {(hasDraftWork || activeProjectId || hasLibraryProjects) && <div className="space-y-2 rounded-md border p-3">
            <p className="text-sm">Would you like to export a backup before importing?</p>
            <div className="flex flex-wrap gap-2">
              {(hasDraftWork || activeProjectId) && <Button variant="outline" disabled={busy} onClick={onExportProject}>Download editable backup</Button>}
              {hasLibraryProjects && <Button variant="outline" disabled={busy} onClick={onExportLibrary}>Export existing library</Button>}
            </div>
          </div>}
          {usingFolder && libraryStorage.error && <p role="alert" className="break-words text-sm text-destructive">{libraryStorage.error}</p>}
          <DialogFooter>
            <Button variant="outline" disabled={busy} onClick={() => setPendingLibraryFile(null)}>Cancel</Button>
            <Button variant={libraryImportMode === "replace" ? "destructive" : "default"} disabled={busy || folderBusy || folderSaveBlocked || !pendingLibraryFile}
              data-testid="button-confirm-import-library" onClick={async () => {
                if (!pendingLibraryFile || busy) return;
                if (await onImportLibrary(pendingLibraryFile, libraryImportMode)) {
                  setPendingLibraryFile(null);
                  setLibrarySettingsOpen(false);
                }
              }}>{busy ? "Importing…" : usingFolder ? "Import to folder" : libraryImportMode === "replace" ? "Replace library" : "Merge library"}</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <Dialog open={openLinkState !== null && openLinkState.key === linkedKey} onOpenChange={open => {
        if (!open) { setOpenLinkState(null); clearOpenLink(); }
      }}>
        <DialogContent className="max-h-[85dvh] overflow-y-auto" data-testid="open-link-dialog">
          <DialogHeader>
            <DialogTitle>{openLinkState?.kind === "confirm" ? "Open a linked design?" : openLinkState?.kind === "picker" ? "Choose a design to open" : openLinkState?.kind === "error" ? "Could not open this link" : "Opening linked design…"}</DialogTitle>
            <DialogDescription role={openLinkState?.kind === "error" ? "alert" : undefined}
              className={openLinkState?.kind === "error" ? "break-words text-destructive" : undefined}>
              {openLinkState?.kind === "confirm" ? <>Download the Pocketry file from <strong className="break-all">{openLinkState.origin}</strong>?</>
                : openLinkState?.kind === "picker" ? "Choose a design from this library to open as an editable copy."
                : openLinkState?.kind === "error" ? openLinkState.message : "Loading and checking the Pocketry JSON file."}
            </DialogDescription>
          </DialogHeader>
          {openLinkState?.kind === "picker" && <div className="max-h-[50dvh] space-y-2 overflow-y-auto" data-testid="open-link-project-picker">
            {openLinkState.projects.map(project => <Button key={project.id} variant="outline" className="h-auto min-h-11 w-full justify-start whitespace-normal text-left" disabled={busy}
              onClick={() => { setOpenLinkState(null); void latestOpenProject.current({ kind: "link", doc: project.doc, name: project.name, key: openLinkState.key }); }}>
              {project.name}
            </Button>)}
          </div>}
          <DialogFooter>
            <Button variant="outline" onClick={() => { setOpenLinkState(null); clearOpenLink(); }}>Close</Button>
            {openLinkState?.kind === "confirm" && <Button data-testid="button-confirm-link-download" onClick={() => {
              approvedLinkedKey.current = openLinkState.key;
              retryOpenLink();
            }}>Download and open</Button>}
            {openLinkState?.kind === "error" && <Button onClick={retryOpenLink}>Try again</Button>}
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <AlertDialog open={pendingOpenProject !== null} onOpenChange={(open) => {
        if (!open && !busy) {
          if (pendingOpenProject?.kind === "link" && currentLinkedKey.current === pendingOpenProject.key) clearOpenLink();
          setPendingOpenProject(null);
        }
      }}>
        <AlertDialogContent className="grid-cols-1" onOpenAutoFocus={(event) => {
          event.preventDefault();
          keepDraftButtonRef.current?.focus();
        }} onCloseAutoFocus={(event) => {
          event.preventDefault();
          if (openProjectSourceRef.current?.isConnected) openProjectSourceRef.current.focus({ preventScroll: true });
        }}>
          <AlertDialogHeader className="min-w-0 [overflow-wrap:anywhere]">
            <AlertDialogTitle>{activeProjectId ? `Open “${pendingProjectName}”?` : "Replace the current draft?"}</AlertDialogTitle>
            <AlertDialogDescription>
              {activeProjectId ? `Your edits are saved as “${currentProjectName}” in this browser’s library.`
                : `This draft has work that is not saved in your library. Opening “${pendingProjectName}” will replace it. Keep working to save or export the draft first.`}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <div className="flex flex-wrap gap-2">
            <Button variant="outline" className="min-h-11" disabled={busy} onClick={onExportProject}>Download editable backup</Button>
            {hasLibraryProjects && <Button variant="outline" className="min-h-11" disabled={busy} onClick={onExportLibrary}>Export existing library</Button>}
          </div>
          <AlertDialogFooter>
            <AlertDialogCancel ref={keepDraftButtonRef} className="min-h-11" disabled={busy}>Keep working</AlertDialogCancel>
            <AlertDialogAction
              disabled={busy}
              className={cn("min-h-11", !activeProjectId && "bg-destructive text-destructive-foreground hover:bg-destructive/90")}
              onClick={(event) => {
                // Keep the choice available if opening the project fails.
                event.preventDefault();
                if (pendingOpenProject) void openProject(pendingOpenProject, true);
              }}
              data-testid="button-discard-draft-open"
            >
              {busy ? "Opening…" : activeProjectId ? "Open project" : "Discard draft and open"}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      <input
        ref={importInputRef}
        type="file"
        accept=".json,.pocketry.json,.tooltrace.json,application/json"
        className="hidden"
        onChange={(event) => {
          const file = event.target.files?.[0];
          if (file) void readProjectFile(file);
          event.target.value = "";
        }}
      />
    </>
  );
}

function formatProjectTime(updatedAt: string): string {
  const date = new Date(updatedAt);
  if (Number.isNaN(date.getTime())) return "recently";
  return date.toLocaleString(undefined, {
    dateStyle: "medium",
    timeStyle: "short",
  });
}

function CellSlider({
  label,
  cells,
  pitch,
  onChange,
}: {
  label: string;
  cells: number;
  pitch: GridPitch;
  onChange: (cells: number, transient: boolean) => void;
}): JSX.Element {
  const divisor = GRID_PITCH_DIVISOR[pitch];
  const standardCells = standardCellSpan(cells, pitch);
  const step = pitch === "quarter" ? 0.25 : 0.5;
  return (
    <div className="space-y-1.5">
      <SettingLabel label={label} hint={`Standard cells are 42 mm. Outer size includes the 0.5 mm fitting gap. Snaps to ${step * 42} mm grid increments.`} />
      <div className="flex items-center gap-2">
        <Slider
          className="min-w-12 flex-1"
          value={[standardCells]}
          onValueChange={([value]) => onChange(value, true)}
          onValueCommit={([value]) => onChange(value, false)}
          min={step}
          max={Math.max(standardCells, maxGridUi(pitch) / divisor)}
          step={step}
          aria-label={`${label} in standard Gridfinity cells`}
        />
        <span className="flex shrink-0 items-center gap-1 whitespace-nowrap text-xs tabular-nums text-muted-foreground">
          <DraftNumberInput className="h-8 w-20" aria-label={`${label} in standard cells`} value={standardCells} min={step} max={MAX_GRID} step={step} normalize={(value) => Math.round(value / step) * step} onValueChange={(value) => onChange(value, true)} onValueCommit={(value) => onChange(value, false)} /> units
        </span>
      </div>
    </div>
  );
}

function MmSlider({
  label,
  value,
  min,
  max,
  step,
  hint,
  hintAsTooltip = true,
  centered = false,
  inline = false,
  onChange,
}: {
  label: string;
  value: number;
  min: number;
  max: number;
  step: number;
  hint?: ReactNode;
  hintAsTooltip?: boolean;
  centered?: boolean;
  /** The enclosing section supplies the visible label; show slider and number together. */
  inline?: boolean;
  onChange: (value: number, transient: boolean) => void;
}): JSX.Element {
  const decimalPlaces = Math.max(0, (String(step).split(".")[1] ?? "").length);
  return (
    <div className={cn("space-y-1.5", inline && "grid grid-cols-[minmax(0,1fr)_auto] items-start gap-x-3 space-y-0")}>
      <div className={cn("flex items-baseline justify-between gap-2", inline && "col-start-2 row-start-1")}>
        {!inline && <div className="flex items-center gap-1">
          <Label className="text-xs">{label}</Label>
          {hint && hintAsTooltip && <HelpHint label={label.toLowerCase()}>{hint}</HelpHint>}
        </div>}
        <span className="shrink-0 whitespace-nowrap text-xs tabular-nums text-muted-foreground">
          <DraftNumberInput className="inline-block h-8 w-16" aria-label={`${label} in millimeters`} value={value} displayPrecision={2} min={min} max={max} step={step} onValueChange={(next) => onChange(next, true)} onValueCommit={(next) => onChange(next, false)} /> mm
        </span>
      </div>
      <div className={cn("space-y-1.5", inline && "col-start-1 row-start-1 pt-3")}>
        <Slider
          data-mm-slider-track
          centerOrigin={centered}
          value={[value]}
          onValueChange={([next]) =>
            onChange(Number(next.toFixed(decimalPlaces)), true)
          }
          onValueCommit={([next]) =>
            onChange(Number(next.toFixed(decimalPlaces)), false)
          }
          min={min}
          max={max}
          step={step}
          aria-label={label}
        />
        {centered && <div className="relative flex justify-between text-[10px] tabular-nums text-muted-foreground" aria-hidden="true"><span>{min} · Shrink</span><span className="absolute left-1/2 -translate-x-1/2">0</span><span>Enlarge · +{max}</span></div>}
      </div>
      {hint && !hintAsTooltip && <p className="text-[11px] text-muted-foreground">{hint}</p>}
    </div>
  );
}

/** Field guidance stays beside its label without taking another panel row. */
function SettingLabel({ label, hint, htmlFor, className }: {
  label: string;
  hint?: ReactNode;
  htmlFor?: string;
  className?: string;
}): JSX.Element {
  return <div className={cn("flex min-w-0 items-center gap-1", className)}>
    <Label htmlFor={htmlFor} className="text-xs">{label}</Label>
    {hint && <HelpHint label={label.toLowerCase()}>{hint}</HelpHint>}
  </div>;
}

function FeatureSwitch({
  id,
  label,
  description,
  checked,
  disabled = false,
  onChange,
}: {
  id?: string;
  label: string;
  description: string;
  checked: boolean;
  disabled?: boolean;
  onChange: (checked: boolean) => void;
}): JSX.Element {
  return (
    <div className="flex items-center justify-between gap-3">
      <div className="min-w-0">
        <SettingLabel label={label} hint={description} />
      </div>
      <Switch
        id={id}
        checked={checked}
        disabled={disabled}
        onCheckedChange={onChange}
        aria-label={label}
      />
    </div>
  );
}

/** Optional linking stays collapsed; existing links always show their scope. */
function AdvancedLinks({ linked, children }: { linked: boolean; children: ReactNode }): JSX.Element | null {
  const { enabled } = useExperimentalFeatures();
  if (!enabled && !linked) return null;
  return linked ? <>{children}</> : <details className="group/links border-t pt-1 text-xs" data-testid="linked-copies-disclosure"><summary className="flex cursor-pointer items-center justify-between gap-2 py-2 font-medium">Linked copies<ChevronDown className="h-3.5 w-3.5 shrink-0 transition-transform group-open/links:rotate-180" /></summary>{children}</details>;
}

/** A cut-through surface and its filled counterpart use the same silhouette. */
function FitDiagram({ surface = false }: { surface?: boolean }) {
  const tool = "M18 10h13a8 8 0 0 1 0 16H18a8 8 0 0 1 0-16Z";
  return <svg aria-hidden data-fit-diagram={surface ? "surface" : "tool"} width="58" height="36" viewBox="0 0 58 36"
    className="shrink-0 text-indigo-700 dark:text-indigo-300" stroke="currentColor" strokeWidth="1.5" strokeLinejoin="round">
    <path fillRule="evenodd" fill="currentColor" fillOpacity={surface ? 0.18 : 0.8}
      d={surface ? "M7 3H51Q55 3 55 7V29Q55 33 51 33H7Q3 33 3 29V7Q3 3 7 3Z M44 12h6v12h-6Z " + tool : tool} />
  </svg>;
}
