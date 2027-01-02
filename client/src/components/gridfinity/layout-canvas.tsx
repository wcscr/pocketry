import { roundedRectPolygon } from "@/lib/gridfinity/profiles";
import { BASE_TOP_RADIUS } from "@shared/gridfinity/standard";
import { recessedBorder } from "@shared/gridfinity/recessed-border";
import { dividerStripRings } from "@shared/gridfinity/compartments";
import { labelTabSurfaces } from "@shared/gridfinity/label-tab-surfaces";
import { pickBinContextTarget } from "@/lib/gridfinity/context-target";
import { useBinObjectContextMenu, type BinContextTarget } from "./object-context-menu";
import { contextMenuPoint, usesNativeEditingMenu } from "@/components/ui/pointer-context-menu";
import { binWidthMm, binLengthMm } from "@shared/gridfinity/bin-size";
import { hasRigidPocket } from "@shared/gridfinity/rigid-pocket";
import { CanvasNavigationButtons } from "./canvas-navigation-buttons";
import { SelectionToolButtons } from "./selection-tool-buttons";
import { SurfaceTextLayer } from "./surface-text-layer";
import { SnapLabelLayoutLayer, type SnapLabelLayoutSelection } from "./snap-label-layout-layer";
import { SurfaceTextTransformControls } from "./surface-text-controls";
import { useObjectToolbar } from "./object-toolbar-context";
import { useSelectionInspector } from "./selection-inspector-context";
import { SelectionLinkControls } from "./linked-design-controls";
import { ObjectGroupControls } from "./object-group-controls";
import { useExperimentalFeatures } from "@/state/experimental-features";
import { hasPocketTilt } from "@shared/gridfinity/pocket-orientation";
import { profileFootprint, hasProfileRotation } from "@shared/gridfinity/profile-bottom";
import { usePocketGeometryPreview } from "@/hooks/use-pocket-geometry";
import { resolvePocketDepth } from "@shared/gridfinity/cutout";
import {
  Ruler,
  Move3D,
  Spline,
  X,
} from "lucide-react";
import {
  useCallback,
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
  type PointerEvent as ReactPointerEvent,
} from "react";

import {
  binToCanvas,
  canvasToBin,
  fingerHoleFootprintRing,
  elongatedFingerHoleEndpoints,
  isElongatedFingerHole,
  hasFlatFingerHoleBottom,
  placementFootprint,
  pocketName,
  pocketOccupiedOutline,
  resizeCutoutPlacementFromHandle,
  resizeFingerHoleFromWidthHandle,
  resizeElongatedFingerHoleFromEndpoint,
  transformPointPlacement,
  untransformPointPlacement,
  type CutoutPlacement,
  type FingerHole,
  type PocketResizeHandle,
  type TracedShape,
} from "@shared/gridfinity/cutout";
import {
  gridPitchMm,
  binHeightMm,
} from "@shared/gridfinity/standard";
import { wallSlantTopOffsetMm, wallSlantOutlineMm, wallSlantHeightMm } from "@shared/gridfinity/wall-slant";
import { maxGridCells } from "@shared/gridfinity/types";
import {
  OUTER_RING,
  type Outline,
  type Point,
  type Ring,
  type RingRef,
} from "@shared/geometry/types";
import { pointInRing } from "@shared/geometry/rings";
import { isHiddenWarning } from "./use-hidden-warnings";
import { validateLayout, type IssueSeverity } from "@shared/gridfinity/validate";
import { canHandleCanvasShortcut } from "@/lib/canvas-keyboard";
import {
  boundaryEdges,
  canonicalCells,
  cellCenterMm,
  footprintInteriorRingMm,
  footprintOuterRingMm,
  footprintTopologyError,
  isBoundaryEdge,
  normalizeCustomFootprint,
  occupiedCells,
  rectangleCells,
  type BoundaryEdge,
  type GridCell,
} from "@shared/gridfinity/footprint";

import {
  CanvasViewport,
  useCanvasViewportSize,
} from "@/components/canvas/canvas-viewport";
import { Button } from "@/components/ui/button";
import { ContourEditTools } from "@/components/canvas/contour-edit-tools";
import { useCurveEditor } from "@/components/canvas/use-curve-editor";
import { CURVE_TOLERANCE_MM } from "@shared/geometry/curves";
import { MobileContourTools } from "@/components/canvas/mobile-contour-tools";
import { ContourMagnifier } from "@/components/canvas/contour-magnifier";
import { useMobileContourEditor } from "@/hooks/use-mobile-contour-editor";
import { useContourPointFocus } from "@/hooks/use-contour-point-focus";
import { useDraftNavigation } from "@/hooks/use-draft-navigation";
import { pickFootprintCell } from "@/lib/gridfinity/footprint-pick";
import { useHasTouchInput, useIsMobile } from "@/hooks/use-mobile";
import { WorkflowHint } from "@/components/canvas/workflow-hint";
import { useViewportTransform } from "@/hooks/use-viewport-transform";
import { outlineBounds, pointInOutline } from "@/lib/geometry/outline";
import { nearestVertex } from "@/lib/geometry/hit-test";
import {
  contourRing,
  insertContourPoint,
  moveContourPoint,
  removeContourPoint,
  reviseTracedShape,
} from "@/lib/gridfinity/contour-edit";
import {
  measurementDistanceMm,
  placedPocketSplitBoundaries,
  snapToToolContour,
} from "@/lib/gridfinity/layout-measure";
import { resolvePocketSplit, splitSide } from "@shared/gridfinity/pocket-split";
import { usePocketSplit } from "./use-pocket-split";
import { BasicPocketToolbar } from "./basic-pocket-dialog";
import { useBasicPocket } from "./use-basic-pocket";
import { AddPocketMenu } from "./add-pocket-menu";
import { cn } from "@/lib/utils";
import { getCommittedBinDoc, useBin } from "@/state/bin-store";
import { Vector3, Quaternion } from "three";
import { objectRef, sameObject, selectionCenter, selectionBounds, transformObjects, type EditableObject, type RotationPivot, type ObjectEdits } from "@/lib/gridfinity/object-arrangement";
import { ObjectTransformPanel } from "./object-transform-panel";
import type { PocketTransformMode } from "@/lib/gridfinity/pocket-transform";
import { useShapeLibrary } from "@/state/shape-library";

/**
 * The top-down 2D placement editor: bin footprint in millimetres (y-down SVG
 * view of the y-up bin frame — the flip lives entirely in binToCanvas /
 * canvasToBin), with the trace canvas's interaction grammar: plain drag on a
 * cutout moves it, the handle above the selection rotates it, plain click
 * selects, Shift/Space/middle-drag pans, wheel zooms.
 *
 * All pointer math converts through canvasToBin *first*, so angles and
 * positions are computed in model space; the visual sense of rotation on the
 * flipped view is handled at the keyboard mapping (R = visually clockwise =
 * model +15°).
 */

const PICK_RADIUS_PX = 8;
const SNAP_TOLERANCE_PX = 8;
const ROTATE_HANDLE_OFFSET_PX = 24;
const ROTATE_SNAP_DEG = 15;
const ROTATE_SNAP_WITHIN_DEG = 3;
const CLICK_SLOP_PX = 4;
const RULER_SNAP_TOLERANCE_PX = 14;
/** Circular-arrow pointer, with `grab` as the browser fallback. */
const ROTATE_CURSOR = 'url("/cursors/rotate.svg") 16 16, grab';
const POCKET_RESIZE_HANDLES: PocketResizeHandle[] = [
  "nw",
  "n",
  "ne",
  "e",
  "se",
  "s",
  "sw",
  "w",
];

function isPocketResizeHandle(value: string | null): value is PocketResizeHandle {
  return POCKET_RESIZE_HANDLES.includes(value as PocketResizeHandle);
}

function resizeCursor(center: Point, handle: Point): string {
  const angle =
    ((Math.atan2(handle.y - center.y, handle.x - center.x) * 180) / Math.PI +
      180) %
    180;
  if (angle < 22.5 || angle >= 157.5) return "ew-resize";
  if (angle < 67.5) return "nwse-resize";
  if (angle < 112.5) return "ns-resize";
  return "nesw-resize";
}

function pocketHandleLocalPoint(
  bounds: NonNullable<ReturnType<typeof outlineBounds>>,
  handle: PocketResizeHandle,
): Point {
  const centerX = (bounds.minX + bounds.maxX) / 2;
  const centerY = (bounds.minY + bounds.maxY) / 2;
  return {
    x: handle.includes("w")
      ? bounds.minX
      : handle.includes("e")
        ? bounds.maxX
        : centerX,
    y: handle.includes("s")
      ? bounds.minY
      : handle.includes("n")
        ? bounds.maxY
        : centerY,
  };
}

function contourHandle(target: Element):
  | { cutoutId: string; ref: RingRef; index: number }
  | null {
  const cutoutId = target.getAttribute("data-contour-of");
  const shapeIndex = Number(target.getAttribute("data-contour-shape"));
  const ringIndex = Number(target.getAttribute("data-contour-ring"));
  const index = Number(target.getAttribute("data-contour-point"));
  if (
    !cutoutId ||
    !Number.isInteger(shapeIndex) ||
    !Number.isInteger(ringIndex) ||
    !Number.isInteger(index)
  ) {
    return null;
  }
  return { cutoutId, ref: { shapeIndex, ringIndex }, index };
}

function pointSegmentDistance(point: Point, a: Point, b: Point): number {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const lengthSq = dx * dx + dy * dy;
  if (lengthSq === 0) return Math.hypot(point.x - a.x, point.y - a.y);
  const t = Math.max(
    0,
    Math.min(1, ((point.x - a.x) * dx + (point.y - a.y) * dy) / lengthSq),
  );
  return Math.hypot(point.x - (a.x + t * dx), point.y - (a.y + t * dy));
}

function nearestContourEdge(
  outline: Outline,
  point: Point,
  tolerance: number,
): { ref: RingRef; afterIndex: number } | null {
  let best: { ref: RingRef; afterIndex: number; distance: number } | null = null;
  outline.forEach((shape, shapeIndex) => {
    const rings = [
      { ring: shape.outer, ringIndex: OUTER_RING },
      ...shape.holes.map((ring, ringIndex) => ({ ring, ringIndex })),
    ];
    for (const { ring, ringIndex } of rings) {
      for (let index = 0; index < ring.length; index++) {
        const distance = pointSegmentDistance(
          point,
          ring[index],
          ring[(index + 1) % ring.length],
        );
        if (distance <= tolerance && (!best || distance < best.distance)) {
          best = { ref: { shapeIndex, ringIndex }, afterIndex: index, distance };
        }
      }
    }
  });
  return best;
}

export function LayoutCanvas({ hiddenWarnings, emptyActions, onEditPocket, onSelectSurfaceText, edgeBandColor, textPositionRequest = 0, invalidSurfaceTextIds, snapLabelSelection }: {
  hiddenWarnings?: ReadonlySet<string>;
  emptyActions?: React.ReactNode;
  /** Called on a pocket tap or the explicit edit action, after any drag ends. */
  onEditPocket?: () => void;
  onSelectSurfaceText?: (id: string, inline?: boolean) => void;
  edgeBandColor?: string;
  /** A placement request exits canvas tools that intercept label dragging. */
  textPositionRequest?: number;
  /** Labels the last build could not place; outlined until moved. */
  invalidSurfaceTextIds?: ReadonlySet<string>;
  snapLabelSelection?: SnapLabelLayoutSelection;
} = {}): JSX.Element {
  return (
    <CanvasViewport>
      <LayoutStage hiddenWarnings={hiddenWarnings} emptyActions={emptyActions} onEditPocket={onEditPocket} onSelectSurfaceText={onSelectSurfaceText} edgeBandColor={edgeBandColor} textPositionRequest={textPositionRequest}
        invalidSurfaceTextIds={invalidSurfaceTextIds} snapLabelSelection={snapLabelSelection} />
    </CanvasViewport>
  );
}

function LayoutStage({ hiddenWarnings, emptyActions, onEditPocket, onSelectSurfaceText, edgeBandColor, textPositionRequest, invalidSurfaceTextIds, snapLabelSelection }: { hiddenWarnings?: ReadonlySet<string>; emptyActions?: React.ReactNode; onEditPocket?: () => void; onSelectSurfaceText?: (id: string, inline?: boolean) => void; edgeBandColor?: string; textPositionRequest: number; invalidSurfaceTextIds?: ReadonlySet<string>; snapLabelSelection?: SnapLabelLayoutSelection }): JSX.Element {
  const openObjectMenu = useBinObjectContextMenu();
  const toolbar = useObjectToolbar();
  const inspector = useSelectionInspector();
  const { enabled: experimentalEnabled } = useExperimentalFeatures();
  const isMobile = useIsMobile();
  const hasTouchInput = useHasTouchInput();
  const touchControls = isMobile || hasTouchInput;
  const {
    spec,
    cutouts,
    fingerHoles,
    selection,
    history,
    transformOrigins,
    selectedCutoutId,
    selectedPocketSection,
    selectedFingerHoleId,
    selectedSurfaceTextId,
    editorMode,
    dispatch,
  } = useBin();
  const { shapes, storeShape } = useShapeLibrary();
  const shapesById = useMemo(
    () => new Map(shapes.map((shape) => [shape.id, shape])),
    [shapes],
  );

  const pitchMm = gridPitchMm(spec.gridPitch);
  const arrangementObjects = useMemo<EditableObject[]>(() => [
    ...cutouts.flatMap(cutout => { const shape = shapesById.get(cutout.shapeId); return shape ? [{ kind: "pocket" as const, cutout, shape }] : []; }),
    ...fingerHoles.map(hole => ({ kind: "finger" as const, hole })),
  ], [cutouts, fingerHoles, shapesById]);
  const selectedObjects = selection.flatMap(ref => arrangementObjects.filter(o => sameObject(objectRef(o), ref)));
  const [objectControlsOpen, setObjectControlsOpen] = useState(false);
  const [objectMode, setObjectMode] = useState<PocketTransformMode>("translate");
  const [modeRequest, setModeRequest] = useState(0);
  const [objectPivot, setObjectPivot] = useState<RotationPivot>("individual");
  const [objectSnap, setObjectSnap] = useState(false);
  const widthMm = binWidthMm(spec);
  const lengthMm = binLengthMm(spec);
  const topOffset = wallSlantTopOffsetMm(spec);
  const footprintEditorPaddingMm = Math.max(editorMode === "footprint" ? pitchMm : 0,
    Math.abs(topOffset.x), Math.abs(topOffset.y));

  const containerSize = useCanvasViewportSize();
  const svgRef = useRef<SVGSVGElement | null>(null);
  const sceneRef = useRef<SVGGElement | null>(null);

  const [panActive, setPanActive] = useState(false);
  useEffect(() => setPanActive(false), [editorMode]);
  const [removeVertices, setRemoveVertices] = useState(false);
  const showRemoval = !isMobile && removeVertices;
  const sceneId = useId();
  useEffect(() => setRemoveVertices(false), [editorMode, selectedCutoutId]);
  const viewport = useViewportTransform({
    contentWidth: widthMm + footprintEditorPaddingMm * 2,
    contentHeight: lengthMm + footprintEditorPaddingMm * 2,
    containerWidth: containerSize.width,
    containerHeight: containerSize.height,
    panEnabled: panActive,
  });

  useEffect(() => {
    viewport.attachWheel(svgRef.current);
    return () => viewport.attachWheel(null);
  }, [viewport]);

  /** Screen client px → bin-frame mm. */
  const toBin = (clientX: number, clientY: number): Point | null => {
    const svg = svgRef.current;
    const scene = sceneRef.current;
    if (!svg || !scene) return null;
    const ctm = scene.getScreenCTM();
    if (!ctm) return null;
    const pt = svg.createSVGPoint();
    pt.x = clientX;
    pt.y = clientY;
    const local = pt.matrixTransform(ctm.inverse());
    return canvasToBin({ x: local.x, y: local.y }, spec);
  };

  const scale = viewport.transform.scale;
  const basicPocket = useBasicPocket({ toBin, viewport: viewport.handlers });
  const pickRadius = PICK_RADIUS_PX / Math.max(scale, 1e-6);

  const [draftContour, setDraftContourState] = useState<{
    cutoutId: string;
    shapeId: string;
    outline: Outline;
  } | null>(null);
  const draftContourRef = useRef(draftContour);
  const setDraftContour = (next: typeof draftContour) => {
    draftContourRef.current = next;
    setDraftContourState(next);
  };

  useEffect(() => {
    if (
      editorMode !== "contour" ||
      (draftContour && draftContour.cutoutId !== selectedCutoutId)
    ) {
      setDraftContour(null);
    }
    // The state setter is intentionally local; selection/mode are the reset
    // boundaries for a gesture draft.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [editorMode, selectedCutoutId]);

  // Transformed pocket outlines, recomputed per change — pure math over
  // recomputed per change — pure math over ≤150-point rings, cheap enough
  // per drag frame.
  const { outlines: profileOutlines, status: outlineStatus } = usePocketGeometryPreview(cutouts, shapesById, spec);
  const placed = useMemo(
    () =>
      cutouts.flatMap((cutout) => {
        const storedShape = shapesById.get(cutout.shapeId);
        if (!storedShape) return [];
        const shape =
          draftContour?.cutoutId === cutout.id &&
          draftContour.shapeId === storedShape.id
            ? { ...storedShape, outlineMm: draftContour.outline }
            : storedShape;
        const footprint = hasRigidPocket(cutout) && cutout.insertionMode === "vertical"
          ? {outline:pocketOccupiedOutline(shape,cutout,spec)} : placementFootprint(shape, cutout);
        return [{ cutout, shape, outline: profileOutlines.get(cutout.id)?.full ?? footprint.outline }];
      }).sort((a, b) => Number(a.cutout.role === "hole") - Number(b.cutout.role === "hole")),
    [cutouts, shapesById, draftContour, profileOutlines, spec],
  );

  const placedFingerHoles = useMemo(
    () =>
      fingerHoles.map((hole) => {
        const endpoints =
          isElongatedFingerHole(hole)
            ? elongatedFingerHoleEndpoints(hole)
            : null;
        const radians = ((hole.rotationDeg ?? 0) * Math.PI) / 180;
        return {
          hole,
          ring: fingerHoleFootprintRing(hole, {
            position: { x: 0, y: 0 },
            rotationDeg: 0,
            mirrored: false,
          }),
          endpoints,
          widthHandle: {
            x: hole.center.x - Math.sin(radians) * hole.diameterMm / 2,
            y: hole.center.y + Math.cos(radians) * hole.diameterMm / 2,
          },
        };
      }),
    [fingerHoles],
  );

  // The bin is not always the whole layout: fixed-size bins and rejected
  // arrivals can leave editable pockets outside its footprint.
  const layoutFit = useMemo(() => {
    let minX = -widthMm / 2, maxX = widthMm / 2;
    let minY = -lengthMm / 2, maxY = lengthMm / 2;
    for (const item of placed) {
      const bounds = outlineBounds(item.outline);
      if (!bounds) continue;
      minX = Math.min(minX, bounds.minX); maxX = Math.max(maxX, bounds.maxX);
      minY = Math.min(minY, bounds.minY); maxY = Math.max(maxY, bounds.maxY);
    }
    for (const { ring } of placedFingerHoles) for (const point of ring) {
      minX = Math.min(minX, point.x); maxX = Math.max(maxX, point.x);
      minY = Math.min(minY, point.y); maxY = Math.max(maxY, point.y);
    }
    return {
      outsideBin: minX < -widthMm / 2 || maxX > widthMm / 2 || minY < -lengthMm / 2 || maxY > lengthMm / 2,
      rect: { x: minX + widthMm / 2 + footprintEditorPaddingMm,
        y: lengthMm / 2 - maxY + footprintEditorPaddingMm,
        width: maxX - minX, height: maxY - minY },
    };
  }, [widthMm, lengthMm, placed, placedFingerHoles, footprintEditorPaddingMm]);
  const layoutFitRef = useRef(layoutFit);
  layoutFitRef.current = layoutFit;
  const currentLayoutRect = useCallback(() => layoutFitRef.current.rect, []);
  const fitLayout = () => layoutFit.outsideBin ? viewport.fitToRect(layoutFit.rect, { followResizes: true, getCurrentRect: currentLayoutRect }) : viewport.fit();
  const seenPocketIds = useRef<Set<string>>(new Set());
  const fitNewPocket = useRef(false);
  useEffect(() => {
    const next = new Set(placed.map(item => item.cutout.id));
    if ([...next].some(id => !seenPocketIds.current.has(id))) fitNewPocket.current = true;
    seenPocketIds.current = next;
  }, [placed]);
  useEffect(() => {
    if (!fitNewPocket.current || !containerSize.width || !containerSize.height) return;
    if (layoutFit.outsideBin) viewport.fitToRect(layoutFit.rect, { followResizes: true, getCurrentRect: currentLayoutRect });
    fitNewPocket.current = false;
  }, [layoutFit, containerSize.width, containerSize.height, viewport.fitToRect, currentLayoutRect]);

  const layoutIssues = useMemo(
    () => validateLayout(spec, cutouts, shapesById, fingerHoles)
      .filter(issue => !hiddenWarnings || !isHiddenWarning(issue, hiddenWarnings)),
    [spec, cutouts, shapesById, fingerHoles, hiddenWarnings],
  );
  const overlappingCutouts = useMemo(
    () => new Set(layoutIssues
      .filter((issue) => issue.code === "cutout-overlap")
      .flatMap((issue) => issue.cutoutIds ?? [])),
    [layoutIssues],
  );
  const boundaryCutouts = useMemo(
    () => new Set(layoutIssues
      .filter((issue) => ["out-of-bounds", "wall-breach", "lip-collision"].includes(issue.code))
      .flatMap((issue) => issue.cutoutIds ?? [])),
    [layoutIssues],
  );
  const severityByCutout = useMemo(() => {
    const map = new Map<string, IssueSeverity>();
    for (const issue of layoutIssues) {
      for (const id of issue.cutoutIds ?? []) {
        if (issue.severity === "error" || !map.has(id)) map.set(id, issue.severity);
      }
    }
    return map;
  }, [layoutIssues]);

  const severityByFingerHole = useMemo(() => {
    const map = new Map<string, IssueSeverity>();
    for (const issue of layoutIssues) {
      for (const id of issue.fingerHoleIds ?? []) {
        if (issue.severity === "error" || !map.has(id)) {
          map.set(id, issue.severity);
        }
      }
    }
    return map;
  }, [layoutIssues]);

  const selected = placed.find((p) => p.cutout.id === selectedCutoutId) ?? null;
  const curveEditor = useCurveEditor({
    outline: selected?.shape.outlineMm ?? [], curves: selected?.shape.curvesMm,
    enabled: editorMode === "contour" && !!selected && !panActive && !selected.cutout.profileBottom && !hasPocketTilt(selected.cutout),
    contextKey: selectedCutoutId ?? "", scale, tolerance: CURVE_TOLERANCE_MM,
    fitUnitsPerUnit: selected ? Math.max(selected.cutout.scaleX, selected.cutout.scaleY) : 1,
    onDone: () => dispatch({ type: "SET_EDITOR_MODE", editorMode: "placement" }),
    viewport: viewport.handlers, panRequested: viewport.isSpaceHeld,
    fromClient: (x, y) => { const p = toBin(x, y); return p && selected ? untransformPointPlacement(p, selected.cutout) : null; },
    toCanvas: p => selected ? binToCanvas(transformPointPlacement(p, selected.cutout), spec) : p,
    onCommit: (curves, label) => {
      if (!selected) return;
      const revision = reviseTracedShape(selected.shape, selected.shape.outlineMm, crypto.randomUUID(), curves);
      storeShape(revision);
      dispatch({ type: "UPDATE_CUTOUT", id: selected.cutout.id, patch: { shapeId: revision.id }, historyLabel: label });
    },
  });
  useEffect(() => {
    if ((selected?.cutout.profileBottom || (selected && hasPocketTilt(selected.cutout))) && (editorMode === "contour" || editorMode === "split")) {
      dispatch({ type: "SET_EDITOR_MODE", editorMode: "placement" });
    }
  }, [selected?.cutout.profileBottom, editorMode, dispatch]);
  const desktopPoint = useContourPointFocus({
    outline: selected?.shape.outlineMm ?? [],
    enabled: !curveEditor.active && !isMobile && editorMode === "contour" && !!selected && !selected.cutout.profileBottom && !hasPocketTilt(selected.cutout) && !panActive,
    contextKey: selectedCutoutId,
  });
  const splitEditor = usePocketSplit({ cutout: selected?.cutout ?? null, shape: selected?.shape ?? null,
    scale, toBin, viewport: viewport.handlers, onComplete: onEditPocket });
  const selectPocketAt = (cutout: CutoutPlacement, point: Point) => dispatch({
    type: "SELECT_CUTOUT", id: cutout.id,
    section: cutout.split && !cutout.profileBottom ? (splitSide(cutout.split.boundary, untransformPointPlacement(point, cutout)) >= 0 ? 0 : 1) : 0,
  });
  const selectedFingerHole =
    placedFingerHoles.find((item) => item.hole.id === selectedFingerHoleId) ?? null;

  const commitContour = (
    cutoutId: string,
    sourceShape: TracedShape,
    outline: Outline,
    historyLabel: string,
  ) => {
    const revision = reviseTracedShape(sourceShape, outline, crypto.randomUUID());
    if (revision === sourceShape) return;
    storeShape(revision);
    dispatch({
      type: "UPDATE_CUTOUT",
      id: cutoutId,
      patch: { shapeId: revision.id },
      historyLabel,
    });
    setDraftContour(null);
  };

  // --- interactions -------------------------------------------------------

  const dragRef = useRef<
    | { kind: "selection-transform"; objects: EditableObject[]; allObjects: EditableObject[]; start: Point; center: Point; mode: PocketTransformMode; pivot: RotationPivot; latest: ObjectEdits | null }
    | { kind: "move"; id: string; grabOffset: Point }
    | { kind: "rotate"; id: string; center: Point; startPointerDeg: number; startRotationDeg: number }
    | {
        kind: "resize";
        id: string;
        handle: PocketResizeHandle;
        startPlacement: CutoutPlacement;
        localBounds: NonNullable<ReturnType<typeof outlineBounds>>;
        grabOffset: Point;
        startClient: Point;
        slop: number;
        moved: boolean;
      }
    | { kind: "finger-hole-move"; id: string; grabOffset: Point }
    | {
        kind: "feature-end";
        featureId: string;
        endpoint: "start" | "end";
      }
    | { kind: "feature-width"; featureId: string }
    | {
        kind: "contour";
        id: string;
        shapeId: string;
        ref: RingRef;
        index: number;
        operation: "add" | "move";
      }
    | null
  >(null);
  const clickRef = useRef<{ clientX: number; clientY: number; slop: number } | null>(null);
  const committedHistory = useRef(history);
  committedHistory.current = history;
  useEffect(() => {
    const cancelGroup = () => {
      if (dragRef.current?.kind !== "selection-transform") return;
      dragRef.current = null; clickRef.current = null; setIsRotating(false);
      dispatch({ type: "UPDATE_OBJECTS", edits: getCommittedBinDoc({ history: committedHistory.current }), transient: true, historyLabel: "Cancel move" });
    };
    window.addEventListener("blur", cancelGroup);
    return () => { window.removeEventListener("blur", cancelGroup); cancelGroup(); };
  }, [dispatch]);
  useEffect(() => {
    // Undo, redo or switching selection during a gesture replaces its baseline.
    if (dragRef.current?.kind === "selection-transform" && (history !== dragOrigin.current?.history
      || selection.length !== dragRef.current.objects.length || dragRef.current.objects.some(o => !selection.some(ref => sameObject(ref, objectRef(o)))))) {
      dragRef.current = null; clickRef.current = null; setIsRotating(false);
      dispatch({ type: "UPDATE_OBJECTS", edits: getCommittedBinDoc({ history }), transient: true, historyLabel: "Cancel move" });
    }
  }, [history, selection, dispatch, experimentalEnabled]);
  const [isRotating, setIsRotating] = useState(false);
  const dragOrigin = useRef<{ cutouts: CutoutPlacement[]; fingerHoles: FingerHole[]; history: typeof history } | null>(null);
  const cancelPlacement = () => {
    const drag = dragRef.current;
    const origin = dragOrigin.current;
    if (drag?.kind === "contour") { setDraftContour(null); desktopPoint.clear(); }
    else if (drag && origin) {
      // Restore the complete transaction, including linked copies and its
      // pending history label. Replaying one object's patch leaves a live edit.
      dispatch({ type: "CANCEL_PREVIEW", expectedHistory: origin.history });
    }
    dragRef.current = null; clickRef.current = null; dragOrigin.current = null; setIsRotating(false);
  };
  const placementNavigation = useDraftNavigation(editorMode === "placement" || editorMode === "contour", viewport.handlers, cancelPlacement);
  const [rulerActive, setRulerActive] = useState(false);
  useEffect(() => {
    if (!textPositionRequest && !selectedSurfaceTextId) return;
    setRulerActive(false);
    setPanActive(false);
    setObjectControlsOpen(false);
  }, [textPositionRequest, selectedSurfaceTextId]);
  useEffect(() => {
    if (inspector?.tool === "translate" || inspector?.tool === "rotate") setObjectMode(inspector.tool);
    if (inspector && inspector.tool !== "properties") setRulerActive(false);
  }, [inspector?.tool]);
  const showObjectControls = true
    && (objectControlsOpen || !!inspector && selection.length > 0) && editorMode === "placement" && !rulerActive;
  useEffect(() => {
    if (!toolbar) return;
    setObjectControlsOpen(toolbar.tool !== "properties");
    if (toolbar.tool === "translate" || toolbar.tool === "rotate") setObjectMode(toolbar.tool);
    setRulerActive(false);
  }, [toolbar?.tool]);
  const rotateActive = (inspector ?? toolbar)?.tool === "rotate" || (!inspector && !toolbar && objectControlsOpen && objectMode === "rotate");
  useEffect(() => { if (rulerActive) setPanActive(false); }, [rulerActive]);
  const [measurementPoints, setMeasurementPoints] = useState<Point[]>([]);
  const hasPlacedCutouts = placed.length > 0;
  const hasPlacedObjects = hasPlacedCutouts || placedFingerHoles.length > 0 || spec.surfaceTexts.length > 0;

  useEffect(() => {
    if (hasPlacedObjects && editorMode !== "split" && !editorMode.startsWith("draw-")) return;
    setRulerActive(false);
    setMeasurementPoints([]);
  }, [hasPlacedObjects, editorMode]);

  const hitCutout = (point: Point): CutoutPlacement | null => {
    // In Rotate mode, an already selected pocket stays grabbable even when a
    // later pocket covers it. The object list can select either layer.
    if (rotateActive) {
      const selectedPocket = placed.find(item => item.cutout.id === selectedCutoutId);
      if (selectedPocket && pointInOutline(selectedPocket.outline, point)) return selectedPocket.cutout;
    }
    // Use the same order as rendering: retained holes sit above pocket bodies.
    for (let i = placed.length - 1; i >= 0; i--) {
      if (pointInOutline(placed[i].outline, point)) return placed[i].cutout;
    }
    return null;
  };

  const hitFingerHole = (point: Point): FingerHole | null => {
    for (let i = placedFingerHoles.length - 1; i >= 0; i--) {
      if (pointInRing(placedFingerHoles[i].ring, point)) {
        return placedFingerHoles[i].hole;
      }
    }
    return null;
  };

  /**
   * Re-dispatches the dragged value once without `transient`, so the whole
   * gesture lands in history as a single undo step.
   */
  const commitDrag = (drag: NonNullable<typeof dragRef.current>) => {
    if (drag.kind === "selection-transform") {
      if (drag.latest) dispatch({ type: "UPDATE_OBJECTS", edits: drag.latest, historyLabel: drag.mode === "rotate" ? "Rotate selected objects" : "Move selected objects" });
      return;
    }
    if (
      drag.kind === "finger-hole-move" ||
      drag.kind === "feature-end" ||
      drag.kind === "feature-width"
    ) {
      const id = drag.kind === "finger-hole-move" ? drag.id : drag.featureId;
      const current = fingerHoles.find((hole) => hole.id === id);
      if (!current) return;
      dispatch({
        type: "UPDATE_FINGER_HOLE",
        id,
        patch: current,
        historyLabel:
          drag.kind === "finger-hole-move"
            ? "Move finger access"
            : drag.kind === "feature-end"
              ? "Resize oblong finger access"
              : "Resize finger access diameter",
      });
      return;
    }

    const current = cutouts.find((cutout) => cutout.id === drag.id);
    if (!current) return;
    if (drag.kind === "move") {
      dispatch({
        type: "UPDATE_CUTOUT",
        id: current.id,
        patch: { position: current.position },
        historyLabel: "Move tool pocket",
      });
    } else if (drag.kind === "rotate") {
      dispatch({
        type: "UPDATE_CUTOUT",
        id: current.id,
        patch: { rotationDeg: current.rotationDeg },
        historyLabel: "Rotate tool pocket",
      });
    } else if (drag.kind === "resize") {
      dispatch({
        type: "UPDATE_CUTOUT",
        id: current.id,
        patch: {
          position: current.position,
          scaleX: current.scaleX,
          scaleY: current.scaleY,
        },
        historyLabel: "Resize tool pocket",
      });
    }
  };

  const snapAxis = (value: number, candidates: number[], tolerance: number): number => {
    let best = value;
    let bestDistance = tolerance;
    for (const candidate of candidates) {
      const d = Math.abs(value - candidate);
      if (d < bestDistance) {
        best = candidate;
        bestDistance = d;
      }
    }
    return best;
  };

  /** Snap targets: bin centre, cell centres, cell boundaries. */
  const snapTargets = (cells: number): number[] => {
    if (spec.arbitrarySizeMm) return [0];
    const targets = [0];
    for (let i = 0; i < cells; i++) {
      targets.push((i - (cells - 1) / 2) * pitchMm);
      if (i < cells - 1) {
        targets.push((i - (cells - 1) / 2) * pitchMm + pitchMm / 2);
      }
    }
    return targets;
  };

  const removeContourVertex = (handle: NonNullable<ReturnType<typeof contourHandle>>) => {
    if (!selected || handle.cutoutId !== selected.cutout.id) return;
    const sourceShape = shapesById.get(selected.cutout.shapeId);
    const ring = sourceShape ? contourRing(sourceShape.outlineMm, handle.ref) : null;
    if (!sourceShape || !ring || ring.length <= 3) return;
    desktopPoint.clear();
    commitContour(
      selected.cutout.id,
      sourceShape,
      removeContourPoint(sourceShape.outlineMm, handle.ref, handle.index),
      "Remove contour node",
    );
  };

  const mobileEditor = useMobileContourEditor({
    enabled: !curveEditor.active && isMobile && editorMode === "contour" && !!selected && !selected.cutout.profileBottom && !hasPocketTilt(selected.cutout) && !panActive,
    outline: selected?.shape.outlineMm ?? [],
    selectionKey: selectedCutoutId,
    toLocal: point => {
      const binPoint = toBin(point.x, point.y);
      return binPoint && selected ? untransformPointPlacement(binPoint, selected.cutout) : null;
    },
    getScreenProjection: () => {
      const matrix = sceneRef.current?.getScreenCTM();
      return point => {
        const canvas = selected ? binToCanvas(transformPointPlacement(point, selected.cutout), spec) : point;
        return matrix ? { x: matrix.a * canvas.x + matrix.c * canvas.y + matrix.e,
          y: matrix.b * canvas.x + matrix.d * canvas.y + matrix.f } : canvas;
      };
    },
    viewport: viewport.handlers,
    onPreview: outline => {
      if (selected) setDraftContour({ cutoutId: selected.cutout.id, shapeId: selected.cutout.shapeId, outline });
    },
    onCancel: () => setDraftContour(null),
    onCommit: (outline, label) => {
      const source = selected && shapesById.get(selected.cutout.shapeId);
      if (source && selected) commitContour(selected.cutout.id, source, outline, label);
    },
  });
  const focusedPoint = isMobile ? mobileEditor.selectedPoint : desktopPoint.selectedPoint;
  const magnifiedPoint = isMobile ? mobileEditor.activePoint : desktopPoint.activePoint;
  const deleteFocusedPoint = () => {
    if (!selected || !desktopPoint.selectedPoint || !desktopPoint.canDelete) return;
    removeContourVertex({ cutoutId: selected.cutout.id, ...desktopPoint.selectedPoint });
  };

  const footprintTouch = useRef<{ cell: GridCell; x: number; y: number } | null>(null);
  const [footprintPreview, setFootprintPreview] = useState<GridCell | null>(null);
  const clearFootprintTouch = () => { footprintTouch.current = null; setFootprintPreview(null); };
  const footprintNavigation = useDraftNavigation(editorMode === "footprint", viewport.handlers, clearFootprintTouch);
  const applyFootprintCell = (cell: GridCell | null) => {
    if (!cell) return;
    const current = occupiedCells(spec);
    const occupied = current.some(
      (candidate) => candidate.x === cell.x && candidate.y === cell.y,
    );
    if (!occupied && !isFaceAdjacentToCells(cell, current)) return;
    const nextCells = occupied
      ? current.filter((candidate) => candidate.x !== cell.x || candidate.y !== cell.y)
      : [...current, cell];
    if (nextCells.length === 0) return;

    // Empty perimeter rows/columns are discarded after every edit. All
    // placed objects and an explicit label anchor receive the same lattice
    // translation so their positions relative to retained cells do not jump.
    const normalized = normalizeCustomFootprint(nextCells);
    if (normalized.gridX > maxGridCells(spec.gridPitch) || normalized.gridY > maxGridCells(spec.gridPitch)) return;
    if (
      footprintTopologyError(
        normalized.gridX,
        normalized.gridY,
        normalized.cells,
      )
    ) {
      return;
    }
    const footprint = normalized.cells.length === normalized.gridX * normalized.gridY
      ? { kind: "rectangle" as const }
      : { kind: "custom" as const, cells: canonicalCells(normalized.cells) };
    const delta = footprintEditTranslationMm(
      spec,
      normalized.gridX,
      normalized.gridY,
      normalized.shiftCells,
      pitchMm,
    );
    const nextCutouts = cutouts.map((cutout) => ({
      ...cutout,
      position: {
        x: cutout.position.x + delta.x,
        y: cutout.position.y + delta.y,
      },
    }));
    const nextFingerHoles = fingerHoles.map(hole => ({
      ...hole,
      center: { x: hole.center.x + delta.x, y: hole.center.y + delta.y },
    }));
    const nextSurfaceTexts = spec.surfaceTexts.map(label => ({
      ...label,
      position: { x: label.position.x + delta.x, y: label.position.y + delta.y },
    }));
    const tabEdge = spec.labelTab?.edge;
    const nextTabEdge = tabEdge
      ? {
          ...tabEdge,
          cell: {
            x: tabEdge.cell.x + normalized.shiftCells.x,
            y: tabEdge.cell.y + normalized.shiftCells.y,
          },
        }
      : null;
    const nextLabelTab = spec.labelTab
      ? { ...spec.labelTab, edge: nextTabEdge }
      : null;
    const nextSpec = {
      ...spec,
      gridX: normalized.gridX,
      gridY: normalized.gridY,
      footprint,
      labelTab: nextLabelTab,
    };
    if (nextTabEdge && !isBoundaryEdge(nextSpec, nextTabEdge)) return;
    dispatch({
      type: "REPLACE_LAYOUT",
      cutouts: nextCutouts,
      fingerHoles: nextFingerHoles,
      gridX: normalized.gridX,
      gridY: normalized.gridY,
      footprint,
      specPatch: { labelTab: nextLabelTab, surfaceTexts: nextSurfaceTexts },
      historyLabel: occupied ? "Remove footprint cell" : "Add footprint cell",
    });
  };

  const handlePointerDown = (event: ReactPointerEvent<SVGSVGElement>) => {
    if (curveEditor.down(event)) return;
    if (mobileEditor.down(event)) return;
    if (!panActive && editorMode === "placement" && !rulerActive && event.button === 0 && !viewport.isSpaceHeld && (event.shiftKey || event.metaKey || event.ctrlKey)) {
      const point = toBin(event.clientX, event.clientY);
      const hole = point ? hitFingerHole(point) : null, pocket = !hole && point ? hitCutout(point) : null;
      if (hole || pocket) {
        dispatch(hole ? { type: "SELECT_FINGER_HOLE", id: hole.id, additive: true } : { type: "SELECT_CUTOUT", id: pocket!.id, additive: true });
        clickRef.current = null; return;
      }
    }
    if (panActive || event.button !== 0 || event.shiftKey || viewport.isSpaceHeld) {
      viewport.handlers.onPointerDown(event);
      return;
    }
    if (basicPocket.pointerDown(event)) return;
    if (splitEditor.pointerDown(event)) return;
    if (editorMode === "placement" && placementNavigation.down(event)) return;
    dragOrigin.current = { cutouts, fingerHoles, history };
    const point = toBin(event.clientX, event.clientY);
    if (!point) return;

    if (editorMode === "footprint") {
      if (event.pointerType !== "touch") { applyFootprintCell(pointToGridCell(point, spec, pitchMm, true)); return; }
      if (footprintNavigation.down(event)) return;
      const eligible = editableFootprintCells(spec, occupiedCells(spec)).filter(cell =>
        occupiedCells(spec).some(current => current.x === cell.x && current.y === cell.y) || isFaceAdjacentToCells(cell, occupiedCells(spec)));
      const cell = pickFootprintCell(point, eligible, spec.gridX, spec.gridY, pitchMm, 12 / scale);
      footprintTouch.current = cell ? { cell, x: event.clientX, y: event.clientY } : null;
      setFootprintPreview(cell);
      return;
    }

    if (editorMode === "label-edge") {
      const target = event.target as Element;
      const x = Number(target.getAttribute("data-edge-cell-x"));
      const y = Number(target.getAttribute("data-edge-cell-y"));
      const side = target.getAttribute("data-edge-side") as BoundaryEdge["side"] | null;
      if (Number.isInteger(x) && Number.isInteger(y) && side) {
        dispatch({
          type: "PATCH_SPEC",
          patch: {
            labelTab: {
              ...(spec.labelTab ?? { width: "full" as const, wall: side }),
              wall: side,
              autoWall: false,
              edge: { cell: { x, y }, side },
            },
          },
          historyLabel: "Choose label tab edge",
        });
        dispatch({ type: "SET_EDITOR_MODE", editorMode: "placement" });
      }
      return;
    }

    if (rulerActive) {
      const snapped = snapToToolContour(
        point,
        placed.map(item => item.cutout.profileBottom || hasRigidPocket(item.cutout)
          ? profileOutlines.get(item.cutout.id)?.opening ?? [] : item.outline),
        RULER_SNAP_TOLERANCE_PX / Math.max(scale, 1e-6),
        placedPocketSplitBoundaries(placed.map(item => item.cutout), shapesById),
      );
      if (snapped) {
        setMeasurementPoints((current) =>
          current.length < 2 ? [...current, snapped.point] : [snapped.point],
        );
      }
      event.preventDefault();
      return;
    }

    const target = event.target as Element;
    if (editorMode === "contour") {
      // Keep source point order (also for mirrored pockets) while measuring the
      // pick distance after placement scaling, in the displayed bin frame.
      const displayedOutline = selected?.shape.outlineMm.map(shape => ({
        outer: shape.outer.map(vertex => transformPointPlacement(vertex, selected.cutout)),
        holes: shape.holes.map(ring => ring.map(vertex => transformPointPlacement(vertex, selected.cutout))),
      }));
      let handle = contourHandle(target);
      if (!handle && selected && displayedOutline) {
        // Existing points win over the nearby edge, including near misses.
        const hit = nearestVertex(displayedOutline, point,
          (event.pointerType === "touch" ? 22 : PICK_RADIUS_PX) / Math.max(scale, 1e-6));
        if (hit) handle = { cutoutId: selected.cutout.id, ref: hit.ref, index: hit.index };
      }
      if (removeVertices) {
        if (handle) removeContourVertex(handle);
        event.preventDefault();
        return;
      }
      if (handle && selected && handle.cutoutId === selected.cutout.id) {
        const sourceShape = shapesById.get(selected.cutout.shapeId);
        if (!sourceShape) return;
        desktopPoint.select(handle.ref, handle.index, contourRing(sourceShape.outlineMm, handle.ref)![handle.index], true);
        const draft = {
          cutoutId: selected.cutout.id,
          shapeId: sourceShape.id,
          outline: sourceShape.outlineMm,
        };
        setDraftContour(draft);
        dragRef.current = {
          kind: "contour",
          id: selected.cutout.id,
          shapeId: sourceShape.id,
          ref: handle.ref,
          index: handle.index,
          operation: "move",
        };
        event.currentTarget.setPointerCapture(event.pointerId);
        return;
      }

      if (selected && displayedOutline) {
        const sourceShape = shapesById.get(selected.cutout.shapeId);
        if (!sourceShape) return;
        const local = untransformPointPlacement(point, selected.cutout);
        const edge = nearestContourEdge(
          displayedOutline,
          point,
          14 / Math.max(scale, 1e-6),
        );
        if (edge) {
          const outline = insertContourPoint(
            sourceShape.outlineMm,
            edge.ref,
            edge.afterIndex,
            local,
          );
          const draft = {
            cutoutId: selected.cutout.id,
            shapeId: sourceShape.id,
            outline,
          };
          setDraftContour(draft);
          desktopPoint.select(edge.ref, edge.afterIndex + 1, local, true);
          dragRef.current = {
            kind: "contour",
            id: selected.cutout.id,
            shapeId: sourceShape.id,
            ref: edge.ref,
            index: edge.afterIndex + 1,
            operation: "add",
          };
          event.currentTarget.setPointerCapture(event.pointerId);
          return;
        }
      }

      const hit = hitCutout(point);
      desktopPoint.clear();
      if (hit) dispatch({ type: "SELECT_CUTOUT", id: hit.id });
      else viewport.handlers.onPointerDown(event);
      return;
    }

    const beginSelectionDrag = (objects: EditableObject[], mode: PocketTransformMode = rotateActive ? "rotate" : "translate") => {
      dragRef.current = { kind: "selection-transform", objects, allObjects: arrangementObjects, start: point,
        center: selectionCenter(objects), mode, pivot: objectPivot, latest: null };
      clickRef.current = { clientX: event.clientX, clientY: event.clientY, slop: event.pointerType === "touch" ? 8 : CLICK_SLOP_PX };
      setIsRotating(mode === "rotate");
      event.currentTarget.setPointerCapture(event.pointerId);
    };
    if (selectionRotationControl && (target.hasAttribute?.("data-selection-rotate-handle")
      || event.pointerType === "touch" && Math.hypot(binToCanvas(point, spec).x - selectionRotationControl.handle.x,
        binToCanvas(point, spec).y - selectionRotationControl.handle.y) < 28 / scale)) {
      beginSelectionDrag(selectedObjects, "rotate"); return;
    }

    // Choose the nearest target in screen space instead of overlapping SVG
    // hit rectangles. Rotation stays separated from the northern resize handle.
    let touchHandle: PocketResizeHandle | "rotate" | null = null;
    if (event.pointerType === "touch" && selectedControls && editorMode === "placement") {
      const canvasPoint = binToCanvas(point, spec);
      let best = 28 / scale;
      for (const [handle, position] of [...selectedControls.handles.entries(), ["rotate", selectedControls.rotate] as const]) {
        const distance = Math.hypot(position.x - canvasPoint.x, position.y - canvasPoint.y);
        if (distance < best) { best = distance; touchHandle = handle; }
      }
    }
    const resizeHandle = touchHandle ?? target.getAttribute?.("data-pocket-resize-handle") ?? null;
    if (
      editorMode === "placement" &&
      selected &&
      !(hasProfileRotation(selected.cutout) || (hasRigidPocket(selected.cutout) && hasPocketTilt(selected.cutout))) &&
      isPocketResizeHandle(resizeHandle)
    ) {
      const localBounds = outlineBounds(selected.cutout.profileBottom
        ? profileFootprint(selected.shape.outlineMm, { ...selected.cutout, position: { x: 0, y: 0 }, rotationDeg: 0 })
        : selected.shape.outlineMm);
      if (!localBounds) return;
      const handlePoint = transformPointPlacement(pocketHandleLocalPoint(localBounds, resizeHandle), selected.cutout);
      dragRef.current = {
        kind: "resize",
        id: selected.cutout.id,
        handle: resizeHandle,
        startPlacement: selected.cutout,
        localBounds,
        // Keep the original grab offset, including the extra space around a
        // small pocket. A generous target must not jump to the finger on grab.
        grabOffset: { x: point.x - handlePoint.x, y: point.y - handlePoint.y },
        startClient: { x: event.clientX, y: event.clientY },
        slop: event.pointerType === "touch" ? 8 : 4,
        moved: false,
      };
      event.currentTarget.setPointerCapture(event.pointerId);
      return;
    }

    if ((touchHandle === "rotate" || target.getAttribute?.("data-rotate-handle")) && selected) {
      const center = selected.cutout.position;
      dragRef.current = {
        kind: "rotate",
        id: selected.cutout.id,
        center,
        startPointerDeg:
          (Math.atan2(point.y - center.y, point.x - center.x) * 180) / Math.PI,
        startRotationDeg: selected.cutout.rotationDeg,
      };
      setIsRotating(true);
      event.currentTarget.setPointerCapture(event.pointerId);
      return;
    }

    const featureEndpoint = target.getAttribute?.("data-feature-end");
    const featureId = target.getAttribute?.("data-feature-id");
    if (
      featureId &&
      (featureEndpoint === "start" || featureEndpoint === "end") &&
      selectedFingerHole?.hole.id === featureId &&
      isElongatedFingerHole(selectedFingerHole.hole)
    ) {
      dragRef.current = {
        kind: "feature-end",
        featureId,
        endpoint: featureEndpoint,
      };
      event.currentTarget.setPointerCapture(event.pointerId);
      return;
    }

    if (
      target.getAttribute?.("data-feature-width") &&
      featureId &&
      selectedFingerHole?.hole.id === featureId
    ) {
      dragRef.current = { kind: "feature-width", featureId };
      event.currentTarget.setPointerCapture(event.pointerId);
      return;
    }

    // Independent finger access features grab before pocket bodies when they overlap.
    const hitHole = hitFingerHole(point);
    if (hitHole?.placementGroup) {
      const members = selection.some(ref => ref.kind === "finger" && ref.id === hitHole.id) ? selectedObjects
        : arrangementObjects.filter(o => (o.kind === "pocket" ? o.cutout.placementGroup : o.hole.placementGroup)?.id === hitHole.placementGroup!.id);
      dispatch({ type: "SET_SELECTION", selection: members.map(objectRef) });
      beginSelectionDrag(members); return;
    }
    if (hitHole && selectedObjects.length > 1 && selection.some(ref => ref.kind === "finger" && ref.id === hitHole.id)) {
      beginSelectionDrag(selectedObjects); return;
    }
    if (hitHole) {
      dispatch({ type: "SELECT_FINGER_HOLE", id: hitHole.id });
      if (rotateActive) { beginSelectionDrag(arrangementObjects.filter(o => o.kind === "finger" && o.hole.id === hitHole.id)); return; }
      dragRef.current = {
        kind: "finger-hole-move",
        id: hitHole.id,
        grabOffset: {
          x: point.x - hitHole.center.x,
          y: point.y - hitHole.center.y,
        },
      };
      event.currentTarget.setPointerCapture(event.pointerId);
      return;
    }

    const hit = hitCutout(point);
    if (hit?.placementGroup) {
      const members = selection.some(ref => ref.kind === "pocket" && ref.id === hit.id) ? selectedObjects
        : arrangementObjects.filter(o => (o.kind === "pocket" ? o.cutout.placementGroup : o.hole.placementGroup)?.id === hit.placementGroup!.id);
      dispatch({ type: "SET_SELECTION", selection: members.map(objectRef) });
      beginSelectionDrag(members); return;
    }
    if (hit) {
      if (selectedObjects.length > 1 && selection.some(ref => ref.kind === "pocket" && ref.id === hit.id)) {
        beginSelectionDrag(selectedObjects); return;
      }
      selectPocketAt(hit, point);
      if (rotateActive) { beginSelectionDrag(arrangementObjects.filter(o => o.kind === "pocket" && o.cutout.id === hit.id)); return; }
      clickRef.current = { clientX: event.clientX, clientY: event.clientY, slop: event.pointerType === "touch" ? 8 : CLICK_SLOP_PX };
      dragRef.current = {
        kind: "move",
        id: hit.id,
        grabOffset: { x: point.x - hit.position.x, y: point.y - hit.position.y },
      };
      event.currentTarget.setPointerCapture(event.pointerId);
      return;
    }

    clickRef.current = { clientX: event.clientX, clientY: event.clientY, slop: event.pointerType === "touch" ? 8 : CLICK_SLOP_PX };
    viewport.handlers.onPointerDown(event);
  };

  const handlePointerMove = (event: ReactPointerEvent<SVGSVGElement>) => {
    if (curveEditor.move(event)) return;
    if (mobileEditor.move(event)) return;
    if (panActive) { viewport.handlers.onPointerMove(event); return; }
    if (editorMode === "footprint" && event.pointerType === "touch") {
      if (footprintNavigation.move(event)) return;
      const draft = footprintTouch.current;
      if (draft && Math.hypot(event.clientX - draft.x, event.clientY - draft.y) > 8) {
        clearFootprintTouch(); viewport.handlers.startPan(event);
      }
      return;
    }
    if (basicPocket.pointerMove(event)) return;
    if (splitEditor.pointerMove(event)) return;
    if (editorMode === "placement" && placementNavigation.move(event)) return;
    const click = clickRef.current;
    if (
      click &&
      Math.hypot(event.clientX - click.clientX, event.clientY - click.clientY) >
        click.slop
    ) {
      clickRef.current = null;
    }

    const drag = dragRef.current;
    if (!drag) {
      if (rulerActive && !viewport.isPanning) return;
      viewport.handlers.onPointerMove(event);
      return;
    }
    const point = toBin(event.clientX, event.clientY);
    if (!point) return;

    if (drag.kind === "selection-transform") {
      if (clickRef.current) return;
      const rotating = drag.mode === "rotate";
      const delta = rotating ? new Vector3() : new Vector3(point.x - drag.start.x, point.y - drag.start.y, 0);
      let angle = (Math.atan2(point.y - drag.center.y, point.x - drag.center.x)
        - Math.atan2(drag.start.y - drag.center.y, drag.start.x - drag.center.x)) * 180 / Math.PI;
      if (objectSnap && !event.altKey) { delta.x = Math.round(delta.x); delta.y = Math.round(delta.y); angle = Math.round(angle / 5) * 5; }
      const rotation = rotating ? new Quaternion().setFromAxisAngle(new Vector3(0, 0, 1), angle * Math.PI / 180) : undefined;
      const edits = transformObjects(drag.objects, spec, delta, rotation, drag.pivot, drag.allObjects);
      if (edits) { drag.latest = edits; dispatch({ type: "UPDATE_OBJECTS", edits, transient: true,
        historyLabel: rotating ? "Rotate selected objects" : "Move selected objects" }); }
      return;
    }
    if (drag.kind === "contour") {
      const current = cutouts.find((cutout) => cutout.id === drag.id);
      const draft = draftContourRef.current;
      if (!current || !draft || draft.shapeId !== drag.shapeId) return;
      const local = untransformPointPlacement(point, current);
      desktopPoint.move(local);
      setDraftContour({
        ...draft,
        outline: moveContourPoint(draft.outline, drag.ref, drag.index, local),
      });
      return;
    }

    if (drag.kind === "move") {
      // A tap must not snap or move the pocket, even with slight hand jitter.
      if (clickRef.current) return;
      let x = point.x - drag.grabOffset.x;
      let y = point.y - drag.grabOffset.y;
      if (!event.altKey) {
        const tolerance = SNAP_TOLERANCE_PX / Math.max(scale, 1e-6);
        x = snapAxis(x, snapTargets(spec.gridX), tolerance);
        y = snapAxis(y, snapTargets(spec.gridY), tolerance);
      }
      dispatch({
        type: "UPDATE_CUTOUT",
        id: drag.id,
        patch: { position: { x, y } },
        transient: true,
      });
      return;
    }

    if (drag.kind === "finger-hole-move") {
      const current = fingerHoles.find((hole) => hole.id === drag.id);
      if (!current) return;
      let x = point.x - drag.grabOffset.x;
      let y = point.y - drag.grabOffset.y;
      if (!event.altKey) {
        const tolerance = SNAP_TOLERANCE_PX / Math.max(scale, 1e-6);
        x = snapAxis(x, snapTargets(spec.gridX), tolerance);
        y = snapAxis(y, snapTargets(spec.gridY), tolerance);
      }
      dispatch({
        type: "UPDATE_FINGER_HOLE",
        id: current.id,
        patch: { center: { x, y } },
        transient: true,
      });
      return;
    }

    if (drag.kind === "feature-width") {
      const current = fingerHoles.find((hole) => hole.id === drag.featureId);
      if (!current) return;
      const resized = resizeFingerHoleFromWidthHandle(current, point, spec);
      dispatch({
        type: "UPDATE_FINGER_HOLE",
        id: current.id,
        patch: resized,
        transient: true,
      });
      return;
    }

    if (drag.kind === "feature-end") {
      const current = fingerHoles.find((hole) => hole.id === drag.featureId);
      if (!current) return;
      const resized = resizeElongatedFingerHoleFromEndpoint(
        current,
        drag.endpoint,
        point,
        spec,
      );
      dispatch({
        type: "UPDATE_FINGER_HOLE",
        id: current.id,
        patch: resized,
        transient: true,
      });
      return;
    }

    if (drag.kind === "resize") {
      if (!drag.moved && Math.hypot(event.clientX - drag.startClient.x, event.clientY - drag.startClient.y) <= drag.slop) return;
      drag.moved = true;
      const resized = resizeCutoutPlacementFromHandle(
        drag.startPlacement,
        drag.localBounds,
        drag.handle,
        { x: point.x - drag.grabOffset.x, y: point.y - drag.grabOffset.y },
        event.altKey,
      );
      dispatch({
        type: "UPDATE_CUTOUT",
        id: drag.id,
        patch: {
          position: resized.position,
          scaleX: resized.scaleX,
          scaleY: resized.scaleY,
          ...(resized.profileBottom ? { profileBottom: resized.profileBottom } : {}),
        },
        transient: true,
      });
      return;
    }

    const pointerDeg =
      (Math.atan2(point.y - drag.center.y, point.x - drag.center.x) * 180) / Math.PI;
    let rotation = drag.startRotationDeg + pointerDeg - drag.startPointerDeg;
    if (!event.altKey) {
      const nearest = Math.round(rotation / ROTATE_SNAP_DEG) * ROTATE_SNAP_DEG;
      if (Math.abs(nearest - rotation) <= ROTATE_SNAP_WITHIN_DEG) rotation = nearest;
    }
    dispatch({
      type: "UPDATE_CUTOUT",
      id: drag.id,
      patch: { rotationDeg: ((rotation % 360) + 360) % 360 },
      transient: true,
    });
  };

  const endDrag = (event: ReactPointerEvent<SVGSVGElement>) => {
    if (curveEditor.end(event)) return;
    if (mobileEditor.end(event)) return;
    desktopPoint.finish();
    if (panActive) { viewport.handlers.onPointerUp(event); return; }
    if (editorMode === "footprint" && event.pointerType === "touch") {
      const cancelled = footprintNavigation.end(event);
      const draft = footprintTouch.current;
      clearFootprintTouch();
      if (!cancelled && draft && Math.hypot(event.clientX - draft.x, event.clientY - draft.y) <= 8) applyFootprintCell(draft.cell);
      return;
    }
    if (basicPocket.pointerUp(event)) return;
    if (splitEditor.pointerUp(event)) return;
    if (editorMode === "placement" && placementNavigation.end(event)) return;
    if (event.type === "pointercancel") { cancelPlacement(); viewport.handlers.onPointerUp(event); return; }
    const drag = dragRef.current;
    dragOrigin.current = null;
    dragRef.current = null;
    setIsRotating(false);
    const click = clickRef.current;
    clickRef.current = null;

    if (event.currentTarget.hasPointerCapture?.(event.pointerId)) {
      event.currentTarget.releasePointerCapture(event.pointerId);
    }
    if (!drag) {
      if (rulerActive && !viewport.isPanning) return;
      if (click && event.button === 0) {
        const point = toBin(event.clientX, event.clientY);
        const hole = point ? hitFingerHole(point) : null;
        const cutout = !hole && point ? hitCutout(point) : null;
        if (hole) {
          dispatch({ type: "SELECT_FINGER_HOLE", id: hole.id });
        } else if (cutout) {
          selectPocketAt(cutout, point!);
        } else {
          dispatch({ type: "SELECT_CUTOUT", id: null });
          dispatch({ type: "SELECT_FINGER_HOLE", id: null });
        }
      }
      viewport.handlers.onPointerUp(event);
      return;
    }
    if (drag.kind === "selection-transform" && event.type === "pointercancel") {
      dispatch({ type: "UPDATE_OBJECTS", edits: getCommittedBinDoc({ history }), transient: true, historyLabel: "Cancel move" }); return;
    }
    if (drag.kind === "contour") {
      const sourceShape = shapesById.get(drag.shapeId);
      const draft = draftContourRef.current;
      if (event.type === "pointercancel") {
        setDraftContour(null);
        desktopPoint.clear();
        return;
      }
      // Focusing an existing point is not a contour revision or an undo step.
      if (sourceShape && draft?.outline === sourceShape.outlineMm) {
        setDraftContour(null);
        return;
      }
      if (sourceShape && draft?.shapeId === drag.shapeId) {
        commitContour(
          drag.id,
          sourceShape,
          draft.outline,
          drag.operation === "add" ? "Add contour node" : "Move contour node",
        );
      }
      return;
    }
    if (drag.kind === "move" && click) {
      // Open properties after a click or tap, leaving drag gestures uninterrupted.
      if (
        event.type === "pointerup" &&
        Math.hypot(event.clientX - click.clientX, event.clientY - click.clientY) <= click.slop
      ) {
        onEditPocket?.();
      }
      return;
    }
    // The gesture's frames were transient; one commit makes it undoable.
    if (drag.kind === "resize" && !drag.moved) return;
    commitDrag(drag);
  };

  const handleContextMenu = (event: React.MouseEvent<SVGSVGElement>) => {
    if (usesNativeEditingMenu(event.target)) return;
    if (editorMode === "placement" && !rulerActive && !panActive) {
      const element = event.target as Element;
      const text = element.closest("[data-surface-text-id]")?.getAttribute("data-surface-text-id");
      const finger = element.closest("[data-feature-id]")?.getAttribute("data-feature-id");
      const pocket = element.closest("[data-cutout-id]")?.getAttribute("data-cutout-id");
      const point = toBin(event.clientX, event.clientY);
      const hit = point ? pickBinContextTarget(arrangementObjects, point, profileOutlines) : null;
      const target: BinContextTarget | null = text ? { kind: "text", id: text } : finger ? { kind: "finger", id: finger }
        : hit ?? (pocket ? { kind: "pocket", id: pocket } : null);
      if (target && openObjectMenu?.(target, contextMenuPoint(event))) event.preventDefault();
      return;
    }
    if (curveEditor.contextMenu(event)) return;
    if (editorMode !== "contour") return;
    event.preventDefault();
    const handle = contourHandle(event.target as Element);
    if (handle) removeContourVertex(handle);
  };

  // Keyboard: nudge, rotate (visually clockwise = model +deg on the flipped
  // view), delete, deselect. Native controls and open dialogs own their keys.
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (!canHandleCanvasShortcut(event) || event.altKey) return;
      if (panActive) {
        if (event.key === "Escape") { setPanActive(false); event.preventDefault(); }
        return;
      }
      if (editorMode === "placement" && selection.length && !event.ctrlKey && !event.metaKey
        && (event.key === "Delete" || event.key === "Backspace")) {
        event.preventDefault(); dispatch({ type: "REMOVE_SELECTION" }); return;
      }
      if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === "a" && editorMode === "placement") {
        event.preventDefault(); dispatch({ type: "SET_SELECTION", selection: arrangementObjects.map(objectRef) }); return;
      }
      if (event.ctrlKey || event.metaKey) return;
      if (!selectedSurfaceTextId && (selection.length > 0) && editorMode === "placement" && ["w", "e"].includes(event.key.toLowerCase())) {
        event.preventDefault(); setRulerActive(false); setObjectControlsOpen(true);
        setObjectMode(event.key.toLowerCase() === "w" ? "translate" : "rotate");
        (inspector ?? toolbar)?.setTool(event.key.toLowerCase() === "w" ? "translate" : "rotate");
        setModeRequest(value => value + 1); return;
      }
      if (event.key === "Escape" && dragRef.current?.kind === "selection-transform") {
        dragRef.current = null; clickRef.current = null; setIsRotating(false);
        dispatch({ type: "UPDATE_OBJECTS", edits: getCommittedBinDoc({ history }), transient: true, historyLabel: "Cancel move" });
        event.preventDefault(); return;
      }
      if (editorMode === "placement" && selectedObjects.length > 1) {
        if (event.key === "Escape") { dispatch({ type: "SET_SELECTION", selection: [] }); event.preventDefault(); return; }
        const step = event.shiftKey ? 0.1 : 1;
        const delta = new Vector3(event.key === "ArrowLeft" ? -step : event.key === "ArrowRight" ? step : 0,
          event.key === "ArrowDown" ? -step : event.key === "ArrowUp" ? step : 0, 0);
        if (delta.lengthSq() > 0 || event.key.toLowerCase() === "r") {
          const rotation = event.key.toLowerCase() === "r" ? new Quaternion().setFromAxisAngle(new Vector3(0, 0, 1), (event.shiftKey ? -15 : 15) * Math.PI / 180) : new Quaternion();
          const edits = transformObjects(selectedObjects, spec, delta, rotation, objectPivot, arrangementObjects);
          if (edits) dispatch({ type: "UPDATE_OBJECTS", edits, historyLabel: delta.lengthSq() > 0 ? "Move selected objects" : "Rotate selected objects" });
          event.preventDefault(); return;
        }
        return;
      }
      if (rulerActive && event.key === "Escape") {
        setRulerActive(false);
        setMeasurementPoints([]);
        event.preventDefault();
        return;
      }
      if (editorMode !== "placement") {
        if (event.key === "Escape") {
          dispatch({ type: "SET_EDITOR_MODE", editorMode: "placement" });
          event.preventDefault();
        }
        return;
      }
      if (selectedFingerHoleId) {
        const hole = fingerHoles.find(
          (candidate) => candidate.id === selectedFingerHoleId,
        );
        if (!hole) return;
        const nudge = event.shiftKey ? 0.1 : 1;
        let patch: Partial<FingerHole> | null = null;
        if (event.key === "ArrowLeft") {
          patch = { center: { x: hole.center.x - nudge, y: hole.center.y } };
        } else if (event.key === "ArrowRight") {
          patch = { center: { x: hole.center.x + nudge, y: hole.center.y } };
        } else if (event.key === "ArrowUp") {
          patch = { center: { x: hole.center.x, y: hole.center.y + nudge } };
        } else if (event.key === "ArrowDown") {
          patch = { center: { x: hole.center.x, y: hole.center.y - nudge } };
        } else if (
          (event.key === "r" || event.key === "R") &&
          isElongatedFingerHole(hole)
        ) {
          patch = {
            rotationDeg:
              (((hole.rotationDeg ?? 0) + (event.shiftKey ? -15 : 15)) % 360 +
                360) %
              360,
          };
        } else if (event.key === "Delete" || event.key === "Backspace") {
          dispatch({ type: "REMOVE_FINGER_HOLE", id: hole.id });
          event.preventDefault();
          return;
        } else if (event.key === "Escape") {
          dispatch({ type: "SELECT_FINGER_HOLE", id: null });
          event.preventDefault();
          return;
        }
        if (patch) {
          dispatch({
            type: "UPDATE_FINGER_HOLE",
            id: hole.id,
            patch,
            historyLabel:
              "rotationDeg" in patch
                ? "Rotate oblong finger access"
                : "Move finger access",
          });
          event.preventDefault();
        }
        return;
      }
      if (!selectedCutoutId) return;
      const current = cutouts.find((cutout) => cutout.id === selectedCutoutId);
      if (!current) return;

      const nudge = event.shiftKey ? 0.1 : 1;
      let handled = true;
      switch (event.key) {
        case "ArrowLeft":
          dispatch({
            type: "UPDATE_CUTOUT",
            id: current.id,
            patch: { position: { x: current.position.x - nudge, y: current.position.y } },
          });
          break;
        case "ArrowRight":
          dispatch({
            type: "UPDATE_CUTOUT",
            id: current.id,
            patch: { position: { x: current.position.x + nudge, y: current.position.y } },
          });
          break;
        case "ArrowUp":
          // Screen-up is +y in the bin frame (the view flip).
          dispatch({
            type: "UPDATE_CUTOUT",
            id: current.id,
            patch: { position: { x: current.position.x, y: current.position.y + nudge } },
          });
          break;
        case "ArrowDown":
          dispatch({
            type: "UPDATE_CUTOUT",
            id: current.id,
            patch: { position: { x: current.position.x, y: current.position.y - nudge } },
          });
          break;
        case "r":
        case "R":
          dispatch({
            type: "UPDATE_CUTOUT",
            id: current.id,
            patch: {
              rotationDeg:
                (((current.rotationDeg + (event.shiftKey ? -15 : 15)) % 360) + 360) % 360,
            },
          });
          break;
        case "Delete":
        case "Backspace":
          dispatch({ type: "REQUEST_REMOVE_CUTOUT", id: current.id });
          break;
        case "Escape":
          dispatch({ type: "SELECT_CUTOUT", id: null });
          break;
        default:
          handled = false;
      }
      if (handled) event.preventDefault();
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [
    selectedCutoutId,
    selectedFingerHoleId,
    selectedSurfaceTextId,
    arrangementObjects, selectedObjects, selection, history, objectPivot, experimentalEnabled, !!inspector,
    cutouts,
    fingerHoles,
    editorMode,
    rulerActive,
    panActive,
    dispatch,
  ]);

  const cursor =
    panActive ? viewport.isPanning ? "grabbing" : "grab" :
    rulerActive
      ? "crosshair"
      : editorMode !== "placement"
      ? "crosshair"
      : isRotating
        ? ROTATE_CURSOR
        : viewport.isPanning
          ? "grabbing"
          : viewport.isSpaceHeld
            ? "grab"
            : "default";

  // --- rendering ----------------------------------------------------------

  const { translateX, translateY } = viewport.transform;
  const inv = 1 / Math.max(scale, 1e-6);
  const measuredDistanceMm =
    measurementPoints.length === 2
      ? measurementDistanceMm(measurementPoints[0], measurementPoints[1])
      : null;

  const gridLines = useMemo(() => {
    const lines: { x1: number; y1: number; x2: number; y2: number }[] = [];
    if (spec.arbitrarySizeMm) return lines;
    for (let i = 0; i < spec.gridX - 1; i++) {
      const xBin = (i - (spec.gridX - 1) / 2) * pitchMm + pitchMm / 2;
      const x = xBin + widthMm / 2;
      lines.push({ x1: x, y1: 0, x2: x, y2: lengthMm });
    }
    for (let j = 0; j < spec.gridY - 1; j++) {
      const yBin = (j - (spec.gridY - 1) / 2) * pitchMm + pitchMm / 2;
      const y = lengthMm / 2 - yBin;
      lines.push({ x1: 0, y1: y, x2: widthMm, y2: y });
    }
    return lines;
  }, [spec.gridX, spec.gridY, spec.arbitrarySizeMm, pitchMm, widthMm, lengthMm]);

  const border = recessedBorder(spec);
  const outerFootprint = useMemo(() => footprintOuterRingMm(spec), [spec]);
  const topFootprint = useMemo(() => spec.wallSlant && spec.wallSlant.angleDeg !== 0
    ? wallSlantOutlineMm(spec, outerFootprint, wallSlantHeightMm(spec))
    : null, [outerFootprint, spec.wallSlant, topOffset.x, topOffset.y]);
  const edgeInset = border?.hasBand ? border.edge : 0;
  const interiorFootprint = useMemo(() => {
    const w = widthMm - 2 * edgeInset, l = lengthMm - 2 * edgeInset;
    if (!edgeInset || w <= 0 || l <= 0) return footprintInteriorRingMm(spec);
    return roundedRectPolygon(w, l, Math.min(BASE_TOP_RADIUS, w / 2, l / 2), 64)
      .map(([x, y]) => ({ x, y }));
  }, [spec, edgeInset, widthMm, lengthMm]);
  const footprintCells = useMemo(() => occupiedCells(spec), [spec]);
  const footprintEditorCells = useMemo(
    () => editableFootprintCells(spec, footprintCells),
    [spec, footprintCells],
  );
  const selectableEdges = useMemo(() => boundaryEdges(spec), [spec]);

  const selectionRotationControl = (() => {
    if (editorMode !== "placement" || !rotateActive || selectedObjects.length < 2) return null;
    const center = binToCanvas(selectionCenter(selectedObjects), spec);
    const bounds = selectionBounds(selectedObjects);
    const top = binToCanvas({ x: selectionCenter(selectedObjects).x, y: bounds.maxY }, spec);
    return { center, top, handle: { x: top.x, y: top.y - (touchControls ? 48 : 28) * inv } };
  })();

  const selectedControls = useMemo(() => {
    // Hidden single-object handles must not intercept touch group drags.
    if (!selected || selection.length !== 1) return null;
    const controlsPlacement = selected.cutout.profileBottom
      ? { ...selected.cutout, profileBottom: undefined, mirrored: false, tilt: undefined, zOffsetMm: undefined, scaleX: 1, scaleY: 1 }
      : selected.cutout;
    const bounds = outlineBounds(selected.cutout.profileBottom
      ? profileFootprint(selected.shape.outlineMm, { ...selected.cutout, position: { x: 0, y: 0 }, rotationDeg: 0 })
      : selected.shape.outlineMm);
    if (!bounds) return null;
    const localCenter = {
      x: (bounds.minX + bounds.maxX) / 2,
      y: (bounds.minY + bounds.maxY) / 2,
    };
    // Eight touch targets need space even when the pocket is zoomed out. Keep
    // the actual boundary visible and connect it to an expanded control frame.
    const halfWidth = Math.max((bounds.maxX - bounds.minX) / 2, 48 * inv / controlsPlacement.scaleX);
    const halfHeight = Math.max((bounds.maxY - bounds.minY) / 2, 48 * inv / controlsPlacement.scaleY);
    const controlBounds = touchControls ? {
      minX: localCenter.x - halfWidth, maxX: localCenter.x + halfWidth,
      minY: localCenter.y - halfHeight, maxY: localCenter.y + halfHeight,
    } : bounds;
    const controlPoints = (box: typeof bounds) => new Map(
      POCKET_RESIZE_HANDLES.map((handle) => {
        const point = binToCanvas(
          transformPointPlacement(
            pocketHandleLocalPoint(box, handle),
            controlsPlacement,
          ),
          spec,
        );
        return [handle, point] as const;
      }),
    );
    const handles = controlPoints(controlBounds);
    const actualHandles = controlPoints(bounds);
    const center = binToCanvas(
      transformPointPlacement(localCenter, controlsPlacement),
      spec,
    );
    // Cursor direction follows an oriented unit square, not the silhouette's
    // aspect ratio. Otherwise a corner on a wide tool can be misclassified as
    // horizontal even though it is still a diagonal resize handle.
    const cursorPlacement = {
      ...controlsPlacement,
      scaleX: 1,
      scaleY: 1,
    };
    const cursorCenter = binToCanvas(
      transformPointPlacement(localCenter, cursorPlacement),
      spec,
    );
    const cursors = new Map(
      POCKET_RESIZE_HANDLES.map((handle) => {
        const direction = {
          x: handle.includes("w") ? -1 : handle.includes("e") ? 1 : 0,
          y: handle.includes("s") ? -1 : handle.includes("n") ? 1 : 0,
        };
        const directionPoint = binToCanvas(
          transformPointPlacement(
            {
              x: localCenter.x + direction.x,
              y: localCenter.y + direction.y,
            },
            cursorPlacement,
          ),
          spec,
        );
        return [handle, resizeCursor(cursorCenter, directionPoint)] as const;
      }),
    );
    const top = handles.get("n")!;
    const outward = { x: top.x - center.x, y: top.y - center.y };
    const length = Math.hypot(outward.x, outward.y) || 1;
    const rotate = {
      x: top.x + (outward.x / length) * (touchControls ? 64 : ROTATE_HANDLE_OFFSET_PX) * inv,
      y: top.y + (outward.y / length) * (touchControls ? 64 : ROTATE_HANDLE_OFFSET_PX) * inv,
    };
    return { handles, actualHandles, cursors, center, top, rotate };
  }, [selected, selection.length, spec, inv, touchControls]);

  // Seven buttons and the hint need 8 × 44px plus the toolbar padding.
  const rulerInTools = isMobile && containerSize.width < 360;
  const toggleRuler = () => {
    const next = !rulerActive;
    setRulerActive(next);
    setMeasurementPoints([]);
    if (next && editorMode !== "placement") dispatch({ type: "SET_EDITOR_MODE", editorMode: "placement" });
  };
  const rulerButton = (
    <Button
      variant="ghost"
      size="icon"
      className={cn(
        isMobile ? "h-11 w-11 shrink-0" : "h-11 w-11 md:h-9 md:w-9 [@media(pointer:coarse)]:min-h-11 [@media(pointer:coarse)]:min-w-11 rounded-none",
        rulerActive && "bg-accent text-accent-foreground",
      )}
      aria-label={
        hasPlacedCutouts
          ? rulerActive
            ? "Stop measuring"
            : "Measure between contours"
          : "Add a tool cutout before measuring"
      }
      aria-pressed={rulerActive}
      title={
        hasPlacedCutouts
          ? "Ruler: measure between points on contours or split lines"
          : "Add a tool cutout before measuring"
      }
      disabled={panActive || !hasPlacedCutouts}
      onClick={toggleRuler}
      data-testid="button-layout-ruler"
    >
      <Ruler className="h-4 w-4" />
    </Button>
  );

  return (
    <>
      <svg
        tabIndex={-1}
        aria-label="Bin layout canvas"
        ref={svgRef}
        className={cn("absolute inset-0 block h-full w-full touch-none select-none", splitEditor.active && "cursor-crosshair")}
        style={{ cursor }}
        data-testid="layout-canvas"
        aria-busy={outlineStatus === "pending"}
        onPointerDown={handlePointerDown}
        onPointerMove={handlePointerMove}
        onPointerUp={endDrag}
        onPointerCancel={endDrag}
        onLostPointerCapture={event => { basicPocket.cancel(); curveEditor.lostCapture(event); mobileEditor.lostCapture(event); }}
        onContextMenu={handleContextMenu}
      >
        <g
          ref={sceneRef}
          id={sceneId}
          transform={`translate(${translateX + footprintEditorPaddingMm * scale} ${translateY + footprintEditorPaddingMm * scale}) scale(${scale})`}
        >
          {/* Bin footprint. */}
          <path
            d={ringToCanvasPath(outerFootprint, spec)}
            className="fill-background stroke-foreground/60"
            strokeWidth={1.5}
            vectorEffect="non-scaling-stroke"
          />
          {topFootprint && <path
            d={ringToCanvasPath(topFootprint, spec)}
            data-testid="slanted-rim-outline"
            fill="none"
            className="stroke-primary/75"
            strokeWidth={1.5}
            strokeDasharray="5 3"
            vectorEffect="non-scaling-stroke"
          />}
          {/* Interior boundary the pockets must respect. */}
          <path
            d={ringToCanvasPath(interiorFootprint, spec)}
            fill="none"
            className="stroke-muted-foreground/40"
            strokeWidth={1}
            strokeDasharray="3 3"
            vectorEffect="non-scaling-stroke"
          />
          <defs><clipPath id={`${sceneId}-compartments`}><path d={ringToCanvasPath(interiorFootprint, spec)} /></clipPath></defs>
          {border && <path data-testid="layout-recessed-border" pointerEvents="none"
            d={ringToCanvasPath(outerFootprint, spec)} fill="none"
            clipPath={`url(#${sceneId}-compartments)`} strokeLinejoin="round"
            className="stroke-foreground/15" strokeWidth={2 * border.topInset} />}
          <g clipPath={`url(#${sceneId}-compartments)`} className="pointer-events-none fill-foreground/35" data-testid="layout-dividers">
            <title>Divider footprints at the floor; inspect slants and scoops in 3D</title>
            {dividerStripRings(spec).map((ring, i) => <path key={i} d={ringToCanvasPath(ring, spec)} />)}
          </g>
          <g className="pointer-events-none fill-primary/10 stroke-primary/60" data-testid="layout-label-tabs">
            <title>Label tab tops — place text on these shelves using the Label tabs surface</title>
            {labelTabSurfaces(spec).map((surface, i) => <g key={i}>
              <defs><clipPath id={`${sceneId}-tab-${i}`}><path d={ringToCanvasPath(surface.clip, spec)} /></clipPath></defs>
              <path d={ringToCanvasPath(surface.ring, spec)} clipPath={`url(#${sceneId}-tab-${i})`}
                strokeWidth={1} vectorEffect="non-scaling-stroke" data-testid="layout-label-tab" />
            </g>)}
          </g>
          {/* 42 mm cell boundaries. */}
          {gridLines.map((line, index) => (
            <line
              key={index}
              {...line}
              className="stroke-muted-foreground/30"
              strokeWidth={1}
              vectorEffect="non-scaling-stroke"
            />
          ))}

          {editorMode === "footprint" &&
            footprintEditorCells.map((cell) => {
              const centre = binToCanvas(cellCenterMm(spec, cell), spec);
              const filled = footprintCells.some(
                (candidate) => candidate.x === cell.x && candidate.y === cell.y,
              );
              const inside =
                cell.x >= 0 &&
                cell.y >= 0 &&
                cell.x < spec.gridX &&
                cell.y < spec.gridY;
              return (
                <rect
                  key={`footprint-${cell.x}-${cell.y}`}
                  x={centre.x - pitchMm / 2}
                  y={centre.y - pitchMm / 2}
                  width={pitchMm}
                  height={pitchMm}
                  className={
                    filled
                      ? "fill-blue-500/15 stroke-blue-500/70"
                      : "fill-muted/20 stroke-muted-foreground/40"
                  }
                  strokeWidth={1}
                  strokeDasharray={filled ? undefined : "3 3"}
                  vectorEffect="non-scaling-stroke"
                  data-touch-preview={footprintPreview?.x === cell.x && footprintPreview?.y === cell.y || undefined}
                  style={footprintPreview?.x === cell.x && footprintPreview?.y === cell.y ? { fill: "hsl(var(--primary) / 0.35)" } : undefined}
                  data-testid={inside ? "footprint-cell" : "footprint-halo-cell"}
                />
              );
            })}

          {editorMode === "label-edge" &&
            selectableEdges.map((edge) => {
              const line = boundaryEdgeCanvasLine(edge, spec, pitchMm);
              return (
                <line
                  key={`${edge.cell.x}-${edge.cell.y}-${edge.side}`}
                  {...line}
                  className="stroke-rose-500 hover:stroke-rose-700"
                  strokeWidth={8}
                  strokeLinecap="round"
                  vectorEffect="non-scaling-stroke"
                  data-edge-cell-x={edge.cell.x}
                  data-edge-cell-y={edge.cell.y}
                  data-edge-side={edge.side}
                  data-testid="label-boundary-edge"
                />
              );
            })}

          {placed.map(({ cutout, shape, outline }) => {
            const placementGuide = !!(cutout.profileBottom || hasRigidPocket(cutout)) && !profileOutlines.has(cutout.id);
            const severity = severityByCutout.get(cutout.id);
            const isSelected = selection.some(ref => ref.kind === "pocket" && ref.id === cutout.id);
            const tone = cutout.role === "hole" ? "fill-background/80 stroke-emerald-600" : cutout.depthPending ? "fill-primary/10 stroke-primary" :
              overlappingCutouts.has(cutout.id) && !boundaryCutouts.has(cutout.id)
                ? "fill-orange-500/25 stroke-orange-600"
                : severity === "error"
                ? "fill-destructive/30 stroke-destructive"
                : severity === "warning"
                  ? "fill-amber-500/25 stroke-amber-600"
                  : isSelected
                    ? "fill-primary/30 stroke-primary"
                    : "fill-primary/15 stroke-primary/60";
            return (
              <g key={cutout.id}>
                {(cutout.profileBottom || hasRigidPocket(cutout)) && profileOutlines.has(cutout.id) && <path d={outlineToCanvasPath(outline, spec)} fill="none" className="stroke-muted-foreground/50"
                  strokeWidth={1} strokeDasharray="4 4" vectorEffect="non-scaling-stroke" data-testid="profile-pocket-envelope"><title>Full profile footprint; raised portions may be above the fill surface</title></path>}
                {isSelected && hasPocketTilt(cutout) && !hasRigidPocket(cutout) && <path d={outlineToCanvasPath(pocketOccupiedOutline(shape, cutout, spec), spec)} fill="none" className="pointer-events-none stroke-muted-foreground" strokeWidth={1} strokeDasharray="4 4" vectorEffect="non-scaling-stroke" data-testid="tilted-pocket-envelope"><title>Conservative shaft extent below the opening and through the rim</title></path>}
                <path
                  d={outlineToCanvasPath(hasRigidPocket(cutout) ? profileOutlines.get(cutout.id)?.opening ?? outline : cutout.profileBottom ? profileOutlines.get(cutout.id)?.opening ?? profileFootprint(shape.outlineMm, cutout, resolvePocketDepth(spec, { mode: "through" }).infillTopZ) : outline, spec)}
                  fillRule={cutout.profileBottom ? "nonzero" : "evenodd"}
                  className={tone}
                  strokeWidth={isSelected ? 2 : 1.25}
                  vectorEffect="non-scaling-stroke"
                  data-cutout-id={cutout.id}
                  data-placement-guide={placementGuide || undefined}
                  strokeDasharray={placementGuide || cutout.role === "hole" || cutout.depthPending || overlappingCutouts.has(cutout.id) ? "5 3" : undefined}
                ><title>{placementGuide ? "Placement guide; exact opening unavailable. " : ""}{cutout.role === "hole" ? "Hole: keeps material. " : ""}{cutout.depthPending ? "Depth needed. " : ""}{boundaryCutouts.has(cutout.id) ? "Boundary conflict. " : ""}{overlappingCutouts.has(cutout.id) ? "Overlapping pockets. " : ""}{pocketName(cutout, shapesById.get(cutout.shapeId))}</title></path>
                {cutout.split && !cutout.profileBottom && !hasPocketTilt(cutout) && (() => {
                  const split = resolvePocketSplit(shape.outlineMm, cutout.split.boundary);
                  const boundary = (split.boundary ?? cutout.split.boundary).map(p => binToCanvas(transformPointPlacement(p, cutout), spec));
                  return <g className="pointer-events-none" data-testid={`pocket-split-${cutout.id}`}>
                    {isSelected && split.regions && <path
                      d={outlineToCanvasPath(placementFootprint({ outlineMm: split.regions[selectedPocketSection] }, cutout).outline, spec)}
                      fillRule="evenodd" className="fill-primary/25" data-testid="selected-pocket-section" />}
                    <path d={`M${boundary[0].x},${boundary[0].y} L${boundary[1].x},${boundary[1].y}`}
                      className="stroke-primary" strokeWidth={1.5} strokeDasharray="5 3" vectorEffect="non-scaling-stroke" />
                  </g>;
                })()}

              </g>
            );
          })}

          {placedFingerHoles.map(({ hole, ring, endpoints, widthHandle }) => {
            const severity = severityByFingerHole.get(hole.id);
            const isSelected = selection.some(ref => ref.kind === "finger" && ref.id === hole.id);
            const tone =
              severity === "error"
                ? "fill-destructive/30 stroke-destructive"
                : severity === "warning"
                  ? "fill-amber-500/25 stroke-amber-600"
                  : isSelected
                    ? "fill-fuchsia-500/30 stroke-fuchsia-700"
                    : "fill-fuchsia-500/15 stroke-fuchsia-600/70";
            const widthCanvas = binToCanvas(widthHandle, spec);
            return (
              <g key={hole.id}>
                <path
                  d={ringToCanvasPath(ring, spec)}
                  className={cn(tone, "cursor-move")}
                  strokeWidth={isSelected ? 2 : 1.25}
                  strokeDasharray={hasFlatFingerHoleBottom(hole) ? undefined : "3 2"}
                  vectorEffect="non-scaling-stroke"
                  data-feature-id={hole.id}
                  data-testid={`finger-hole-${hole.kind}-${hole.id}`}
                />
                {isSelected && selection.length === 1 && (
                  <>
                    <circle
                      cx={widthCanvas.x}
                      cy={widthCanvas.y}
                      r={5 * inv}
                      className="fill-background stroke-fuchsia-700"
                      strokeWidth={2}
                      vectorEffect="non-scaling-stroke"
                      style={{ cursor: "nwse-resize" }}
                      data-feature-width="diameter"
                      data-feature-id={hole.id}
                      data-testid={`finger-hole-width-${hole.id}`}
                    />
                    {endpoints
                      ? (["start", "end"] as const).map((endpoint) => {
                          const canvasPoint = binToCanvas(endpoints[endpoint], spec);
                          return (
                            <circle
                              key={endpoint}
                              cx={canvasPoint.x}
                              cy={canvasPoint.y}
                              r={5 * inv}
                              className="fill-background stroke-fuchsia-700"
                              strokeWidth={2}
                              vectorEffect="non-scaling-stroke"
                              style={{ cursor: "grab" }}
                              data-feature-end={endpoint}
                              data-feature-id={hole.id}
                              data-testid={`finger-hole-oblong-end-${endpoint}-${hole.id}`}
                            />
                          );
                        })
                      : null}
                  </>
                )}
              </g>
            );
          })}

          {measurementPoints.length > 0 ? (
            <g className="pointer-events-none" data-testid="layout-measurement">
              {measurementPoints.length === 2 ? (
                <>
                  <line
                    x1={binToCanvas(measurementPoints[0], spec).x}
                    y1={binToCanvas(measurementPoints[0], spec).y}
                    x2={binToCanvas(measurementPoints[1], spec).x}
                    y2={binToCanvas(measurementPoints[1], spec).y}
                    className="stroke-fuchsia-600"
                    strokeWidth={2.5}
                    vectorEffect="non-scaling-stroke"
                  />
                  <text
                    x={
                      (binToCanvas(measurementPoints[0], spec).x +
                        binToCanvas(measurementPoints[1], spec).x) /
                      2
                    }
                    y={
                      (binToCanvas(measurementPoints[0], spec).y +
                        binToCanvas(measurementPoints[1], spec).y) /
                        2 -
                      8 * inv
                    }
                    textAnchor="middle"
                    fontSize={12 * inv}
                    strokeWidth={3 * inv}
                    className="fill-fuchsia-700 stroke-background font-semibold"
                    style={{ paintOrder: "stroke" }}
                    data-testid="layout-measurement-label"
                  >
                    {measuredDistanceMm!.toFixed(2)} mm
                  </text>
                </>
              ) : null}
              {measurementPoints.map((point, index) => {
                const canvasPoint = binToCanvas(point, spec);
                return (
                  <circle
                    key={index}
                    cx={canvasPoint.x}
                    cy={canvasPoint.y}
                    r={5 * inv}
                    className="fill-fuchsia-600 stroke-background"
                    strokeWidth={2}
                    vectorEffect="non-scaling-stroke"
                  />
                );
              })}
            </g>
          ) : null}

          {/* Labels must remain visible and receive pointer events above the
              pockets/openings they may overlap while being positioned. */}
          <SurfaceTextLayer inverseScale={inv} onSelect={onSelectSurfaceText} edgeBandColor={edgeBandColor} invalidIds={invalidSurfaceTextIds} interactive={editorMode === "placement" && !rulerActive && !panActive && !viewport.isSpaceHeld} />

          {snapLabelSelection && <SnapLabelLayoutLayer selection={snapLabelSelection} inverseScale={inv} edgeBandColor={edgeBandColor}
            invalidIds={invalidSurfaceTextIds} interactive={editorMode === "placement" && !rulerActive && !panActive && !viewport.isSpaceHeld} />}

          {curveEditor.overlay}
          {!curveEditor.active && editorMode === "contour" &&
            selected &&
            selected.shape.outlineMm.flatMap((shape, shapeIndex) => {
              const rings = [
                { ring: shape.outer, ringIndex: OUTER_RING },
                ...shape.holes.map((ring, ringIndex) => ({ ring, ringIndex })),
              ];
              return rings.flatMap(({ ring, ringIndex }) =>
                ring.map((point, pointIndex) => {
                  const canvasPoint = binToCanvas(
                    transformPointPlacement(point, selected.cutout),
                    spec,
                  );
                  const pointSelected = focusedPoint?.index === pointIndex &&
                    focusedPoint.ref.shapeIndex === shapeIndex && focusedPoint.ref.ringIndex === ringIndex;
                  return (
                    <circle
                      key={`${shapeIndex}-${ringIndex}-${pointIndex}`}
                      cx={canvasPoint.x}
                      cy={canvasPoint.y}
                      r={(pointSelected ? 8 : isMobile ? 3.5 : 4.5) * inv}
                      className={pointSelected ? "fill-primary stroke-background" : cn("fill-background", showRemoval ? "stroke-destructive" : "stroke-violet-600")}
                      data-point-selected={pointSelected || undefined}
                      strokeWidth={2}
                      vectorEffect="non-scaling-stroke"
                      style={{ cursor: showRemoval ? "pointer" : "move",
                        visibility: "var(--contour-handle-visibility, visible)" as "visible" }}
                      data-contour-of={selected.cutout.id}
                      data-contour-shape={shapeIndex}
                      data-contour-ring={ringIndex}
                      data-contour-point={pointIndex}
                      data-testid="contour-vertex-handle"
                    />
                  );
                }),
              );
            })}

          {splitEditor.active && selected && <g className="pointer-events-none" data-testid="pocket-split-draft">
            {splitEditor.start && splitEditor.hover && (() => {
              const a = binToCanvas(transformPointPlacement(splitEditor.start, selected.cutout), spec);
              const b = binToCanvas(transformPointPlacement(splitEditor.hover, selected.cutout), spec);
              return <path d={`M${a.x},${a.y} L${b.x},${b.y}`} className="stroke-primary" strokeWidth={2} strokeDasharray="5 3" vectorEffect="non-scaling-stroke" />;
            })()}
            {[splitEditor.start, splitEditor.hover].filter((p): p is Point => !!p).map((p, i) => {
              const c = binToCanvas(transformPointPlacement(p, selected.cutout), spec);
              return <circle key={i} cx={c.x} cy={c.y} r={4 * inv} className="fill-background stroke-primary" strokeWidth={1.5} vectorEffect="non-scaling-stroke" />;
            })}
          </g>}
          {selectionRotationControl && <g data-testid="selection-rotation-control">
            <line x1={selectionRotationControl.center.x} y1={selectionRotationControl.center.y}
              x2={selectionRotationControl.handle.x} y2={selectionRotationControl.handle.y}
              className="pointer-events-none stroke-primary/70" strokeWidth={1} strokeDasharray="4 3" vectorEffect="non-scaling-stroke" />
            <circle cx={selectionRotationControl.center.x} cy={selectionRotationControl.center.y} r={3 * inv}
              className="pointer-events-none fill-background stroke-primary" strokeWidth={1.5} vectorEffect="non-scaling-stroke" />
            <circle cx={selectionRotationControl.handle.x} cy={selectionRotationControl.handle.y} r={(touchControls ? 22 : 10) * inv}
              className="fill-primary stroke-background" strokeWidth={1.5} vectorEffect="non-scaling-stroke"
              data-selection-rotate-handle="true" data-testid="selection-rotate-handle" style={{ cursor: ROTATE_CURSOR }}>
              <title>Drag to rotate selected objects</title>
            </circle>
          </g>}
          {editorMode === "placement" && selection.length === 1 && selectedControls && selected && (
            <g>
              <polygon
                points={(["nw", "ne", "se", "sw"] as const)
                  .map((handle) => {
                    const point = selectedControls.actualHandles.get(handle)!;
                    return `${point.x},${point.y}`;
                  })
                  .join(" ")}
                fill="none"
                className="stroke-primary/70"
                strokeWidth={1}
                strokeDasharray="4 3"
                vectorEffect="non-scaling-stroke"
              />
              <line
                x1={selectedControls.top.x}
                y1={selectedControls.top.y}
                x2={selectedControls.rotate.x}
                y2={selectedControls.rotate.y}
                className="stroke-primary/70"
                strokeWidth={1}
                vectorEffect="non-scaling-stroke"
              />
              <circle
                cx={selectedControls.rotate.x}
                cy={selectedControls.rotate.y}
                r={(touchControls ? 10 : 6) * inv}
                className="fill-primary stroke-background"
                strokeWidth={1.5}
                vectorEffect="non-scaling-stroke"
                data-rotate-handle
                style={{ cursor: ROTATE_CURSOR }}
                data-testid="pocket-rotate-handle"
              />
              {!(hasProfileRotation(selected.cutout) || (hasRigidPocket(selected.cutout) && hasPocketTilt(selected.cutout))) && POCKET_RESIZE_HANDLES.map((handle) => {
                const point = selectedControls.handles.get(handle)!;
                const actual = selectedControls.actualHandles.get(handle)!;
                const size = touchControls ? 28 : 10;
                return (
                  <g key={handle}>
                  {touchControls && <line x1={actual.x} y1={actual.y} x2={point.x} y2={point.y}
                    className="pointer-events-none stroke-primary/50" strokeWidth={1} vectorEffect="non-scaling-stroke" />}
                  <rect
                    x={point.x - size / 2 * inv}
                    y={point.y - size / 2 * inv}
                    width={size * inv}
                    height={size * inv}
                    rx={(touchControls ? 7 : 1.5) * inv}
                    className="fill-background stroke-primary"
                    strokeWidth={1.75}
                    vectorEffect="non-scaling-stroke"
                    style={{
                      cursor: selectedControls.cursors.get(handle),
                    }}
                    data-pocket-resize-handle={handle}
                    data-testid={`pocket-resize-handle-${handle}`}
                  />
                  </g>
                );
              })}
            </g>
          )}
          {basicPocket.draft && (() => {
            const draft = basicPocket.draft;
            const center = binToCanvas(draft.position, spec);
            return <g className="pointer-events-none fill-violet-500/20 stroke-violet-600 dark:stroke-violet-300" data-testid="basic-pocket-draft">
              {basicPocket.kind === "circle"
                ? <circle cx={center.x} cy={center.y} r={draft.width / 2} strokeWidth={1.5} strokeDasharray="5 3" vectorEffect="non-scaling-stroke" />
                : <rect x={center.x - draft.width / 2} y={center.y - draft.length / 2} width={draft.width} height={draft.length} strokeWidth={1.5} strokeDasharray="5 3" vectorEffect="non-scaling-stroke" />}
            </g>;
          })()}
        </g>
      </svg>

      {!hasPlacedObjects && editorMode === "placement" && !panActive && spec.fill === "solid" && !spec.pegBottom && !spec.labelTab && (
        <div className="pointer-events-none absolute inset-0 z-10 flex items-center justify-center px-2"
          data-testid="layout-empty-state">
          <div className="max-w-sm rounded-lg border border-dashed bg-background/95 p-2 text-center shadow-sm">
            <p className="text-sm font-medium">No layout objects yet</p>
            <div className="mt-1 flex flex-wrap justify-center gap-1 [&_button]:pointer-events-auto">
              {emptyActions}
              <AddPocketMenu label="Draw" className="h-11 px-2" testId="empty-layout-draw" />
            </div>
          </div>
        </div>
      )}

      {!inspector && !toolbar && editorMode === "placement" && !basicPocket.kind && !showObjectControls && <div className="absolute left-3 top-16 md:top-12 [@media(pointer:coarse)]:top-16 z-30" data-testid="layout-add-pocket">
        <AddPocketMenu label="Add" includeFingerAccess />
      </div>}

      {(!isMobile || !inspector && !toolbar) && <div
        className="absolute right-3 top-16 md:top-12 [@media(pointer:coarse)]:top-16 z-30 flex max-h-[calc(100%-5rem)] flex-col overflow-y-auto rounded-md md:max-h-[calc(100%-4rem)] [@media(pointer:coarse)]:max-h-[calc(100%-5rem)] [&>button]:shrink-0 border bg-background/90 shadow-sm backdrop-blur"
        data-testid="layout-tool-toolbar"
      >
        <CanvasNavigationButtons panLabel="Pan layout" panning={panActive}
          onPan={() => { setPanActive(active => !active); setRulerActive(false); }}
          fitLabel="Fit layout to screen" onFit={fitLayout} />
        {rulerButton}
        {!inspector && !isMobile && <Button variant="ghost" size="icon"
          className={cn("h-11 w-11 rounded-none border-t md:h-9 md:w-9 [@media(pointer:coarse)]:min-h-11 [@media(pointer:coarse)]:min-w-11", objectControlsOpen && !rulerActive && !panActive && "bg-accent text-accent-foreground")}
          aria-label="Object controls" title="Move, rotate and arrange objects" disabled={panActive} aria-expanded={objectControlsOpen && !rulerActive && !panActive}
          onClick={() => { setObjectControlsOpen(open => !open || rulerActive); setRulerActive(false); dispatch({ type: "SET_EDITOR_MODE", editorMode: "placement" }); }}><Move3D className="h-4 w-4" /></Button>}
        {selected && (editorMode === "placement" || editorMode === "contour") && (
          <Button
            variant="ghost"
            size="icon"
            className={cn("h-11 w-11 md:h-9 md:w-9 [@media(pointer:coarse)]:min-h-11 [@media(pointer:coarse)]:min-w-11 rounded-none border-t", editorMode === "contour" && !panActive && "bg-accent text-accent-foreground")}
            aria-label={editorMode === "contour" ? "Finish contour editing" : "Edit contour"}
            aria-pressed={!panActive && editorMode === "contour"}
            title={editorMode === "contour" ? "Finish contour editing" : "Edit contour"}
            data-testid="button-layout-edit-contour"
            disabled={panActive || !!selected.cutout.profileBottom || hasPocketTilt(selected.cutout)}
            onClick={() => {
              setRulerActive(false);
              setMeasurementPoints([]);
              dispatch({ type: "SET_EDITOR_MODE", editorMode: editorMode === "contour" ? "placement" : "contour" });
            }}
          >
            <Spline className="h-4 w-4" />
          </Button>
        )}
        {measurementPoints.length > 0 ? (
          <Button
            variant="ghost"
            size="icon"
            className="h-11 w-11 md:h-9 md:w-9 [@media(pointer:coarse)]:min-h-11 [@media(pointer:coarse)]:min-w-11 rounded-none border-t"
            aria-label="Clear measurement"
            title="Clear measurement"
            onClick={() => setMeasurementPoints([])}
            data-testid="button-clear-layout-measurement"
          >
            <X className="h-4 w-4" />
          </Button>
        ) : null}
      </div>}
      {(inspector || toolbar) && <SelectionToolButtons count={selection.length} inactive={rulerActive} panning={panActive} onActivate={() => { setPanActive(false); setRulerActive(false); dispatch({ type: "SET_EDITOR_MODE", editorMode: "placement" }); }} ruler={!rulerInTools && rulerButton}
        navigation={[
          ...(rulerInTools ? [{ label: rulerActive ? "Stop measuring" : "Measure between contours",
            disabled: panActive || !hasPlacedCutouts, onSelect: toggleRuler, testId: "button-layout-ruler" }] : []),
          { label: panActive ? "Stop panning" : "Pan layout", onSelect: () => { setPanActive(active => !active); setRulerActive(false); } },
          { label: "Fit layout to screen", onSelect: fitLayout },
          ...(selected && (editorMode === "placement" || editorMode === "contour") ? [{ label: editorMode === "contour" ? "Finish contour editing" : "Edit contour", testId: "button-layout-edit-contour",
            disabled: panActive || !!selected.cutout.profileBottom || hasPocketTilt(selected.cutout),
            onSelect: () => { setRulerActive(false); setMeasurementPoints([]); dispatch({ type: "SET_EDITOR_MODE", editorMode: editorMode === "contour" ? "placement" : "contour" }); } }] : []),
          ...(measurementPoints.length ? [{ label: "Clear measurement", testId: "button-clear-layout-measurement", onSelect: () => setMeasurementPoints([]) }] : []),
        ]} />}

      {basicPocket.kind && <div className="absolute left-3 right-14 top-16 md:top-12 [@media(pointer:coarse)]:top-16 [@media(pointer:coarse)]:right-16 z-20 flex flex-col gap-2 rounded border bg-background/95 px-3 py-2 text-xs shadow-sm">
        <p className="flex-1" role="status">{basicPocket.draft
          ? basicPocket.kind === "circle" ? `Diameter ${basicPocket.draft.width.toFixed(2)} mm`
            : `${basicPocket.draft.width.toFixed(2)} × ${basicPocket.draft.length.toFixed(2)} mm`
          : basicPocket.kind === "circle" ? "Drag from the center to the edge of the circle. Release to add."
            : `Drag between opposite corners of the ${basicPocket.kind}. Release to add.`}</p>
        {!inspector && !toolbar && <BasicPocketToolbar onCancel={() => {
          basicPocket.cancel();
          dispatch({ type: "SET_EDITOR_MODE", editorMode: "placement" });
        }} />}
      </div>}
      {splitEditor.active && <div className="absolute left-3 right-14 top-28 md:top-24 [@media(pointer:coarse)]:top-28 [@media(pointer:coarse)]:right-16 flex items-center gap-2 rounded border bg-background/95 px-3 py-2 text-xs shadow-sm">
        <p className="flex-1" role="status">{splitEditor.error ?? (splitEditor.start ? "Choose the second edge point · Esc cancels" : "Draw from edge to edge, or click two edge points")}</p>
        <Button type="button" variant="ghost" size="sm" className="h-7 [@media(pointer:coarse)]:min-h-11" onClick={() => dispatch({ type: "SET_EDITOR_MODE", editorMode: "placement" })}>Cancel</Button>
      </div>}
      {rulerActive ? (
        <div
          className="pointer-events-none absolute right-14 top-12 [@media(pointer:coarse)]:right-16 [@media(pointer:coarse)]:top-16 z-20 rounded-md border bg-background/90 px-2.5 py-1.5 text-xs font-medium shadow-sm backdrop-blur"
          role="status"
          data-testid="layout-ruler-status"
        >
          {measurementPoints.length === 0
            ? "Click the first contour or split line"
            : measurementPoints.length === 1
              ? "Click the second contour or split line"
              : `${measuredDistanceMm!.toFixed(2)} mm · click to start a new measurement`}
        </div>
      ) : null}

      {(outlineStatus !== "ready" || overlappingCutouts.size > 0 || boundaryCutouts.size > 0) && <div className="pointer-events-none absolute right-3 top-14 max-w-[calc(100%-1.5rem)] rounded border bg-background/95 px-2 py-1 text-xs shadow-sm" aria-label="Layout issue legend">
        {outlineStatus !== "ready" && <p role="status">{outlineStatus === "pending" ? "Updating pocket outlines…" : "Pocket outlines unavailable."} Dashed guides show placement.</p>}
        {boundaryCutouts.size > 0 && <p className="text-destructive">Red: boundary conflict</p>}
        {overlappingCutouts.size > 0 && <p className="text-orange-700 dark:text-orange-300">Orange: overlapping pockets</p>}
      </div>}

      {showObjectControls && !selectedSurfaceTextId && <ObjectTransformPanel view="2d" disabled={panActive}
        editor={{ spec, transformOrigins, originShapes: shapes, linkControls: <SelectionLinkControls />, groupControls: <ObjectGroupControls />, pockets: arrangementObjects.flatMap(o => o.kind === "pocket" ? [o] : []), fingerHoles, selectedId: selectedCutoutId, selection,
          onSelect: id => dispatch({ type: "SELECT_CUTOUT", id }), onCommit: () => {},
          onSelectionChange: selection => dispatch({ type: "SET_SELECTION", selection }),
          onCommitObjects: (edits, historyLabel) => dispatch({ type: "UPDATE_OBJECTS", edits, historyLabel }),
          onPreviewObjects: (edits, historyLabel) => dispatch({ type: "UPDATE_OBJECTS", edits, historyLabel, transient: true }) }}
        objects={arrangementObjects} selected={selectedObjects} displayed={selectedObjects} mode={objectMode} modeRequest={modeRequest} setMode={setObjectMode}
        snap={objectSnap} setSnap={setObjectSnap} pivot={objectPivot} setPivot={setObjectPivot} limited={false} onClose={() => { setObjectControlsOpen(false); toolbar?.setTool("properties"); }} />}
      {showObjectControls && selectedSurfaceTextId && !inspector && !isMobile && <div className="property-surface property-floating absolute left-3 top-16 z-30 max-h-[calc(100%-5rem)] w-64 max-w-[calc(100%-5rem)] overflow-y-auto rounded-xl border bg-background p-2">
        <Button variant="ghost" className="min-h-11 w-full" onClick={() => { setObjectControlsOpen(false); toolbar?.setTool("properties"); }}>Done</Button>
        <SurfaceTextTransformControls />
      </div>}

      {editorMode === "contour" && selected && !panActive ? (
        <div className="bin-canvas-guidance absolute bottom-2 left-2 z-30">
          {curveEditor.active ? curveEditor.controls : isMobile ? <MobileContourTools selected={!!mobileEditor.selectedPoint} canRemove={mobileEditor.canRemove} onRemove={mobileEditor.removeSelected}
            onDone={() => dispatch({ type: "SET_EDITOR_MODE", editorMode: "placement" })} /> :
            <ContourEditTools removeActive={removeVertices} onChange={setRemoveVertices}
              onDeletePoint={desktopPoint.selectedPoint ? deleteFocusedPoint : undefined} canDeletePoint={desktopPoint.canDelete} />}
          {curveEditor.startButton}
          <WorkflowHint hintKey="contour-edit" className="mt-1 max-w-[min(22rem,calc(100vw-1rem))]">
            {curveEditor.active ? "Drag an edge to bend · Drag handles to shape · Esc cancels a drag" :
            isMobile ? "Drag points to move. Tap the line to add; tap a point for Delete. Pinch to zoom."
              : removeVertices ? "Tap a vertex to remove it · Undo restores it" : "Drag points to move · Click near an edge to add · Select a point for Delete"}
          </WorkflowHint>
        </div>
      ) : !basicPocket.kind && !showObjectControls && (
      <WorkflowHint hintKey={`${editorMode}:${panActive ? "pan" : rulerActive ? "ruler" : selectedCutoutId ? "pocket" : selectedFingerHoleId ? "finger" : "selection"}`} className="bin-canvas-guidance absolute bottom-2 left-2 right-2 md:right-auto md:max-w-lg">
        {panActive
          ? "Drag to pan · Pinch to zoom · Tap the hand to resume editing"
          : rulerActive
          ? isMobile ? "Tap two contours to measure. Tap the ruler to finish." : "Ruler · snap to contours or split lines · Esc exits"
          : editorMode === "footprint"
          ? isMobile ? "Tap cells to change the footprint. Tap Done to finish." : "Footprint edit · click cells or the dashed outer halo · Esc finishes"
          : editorMode === "label-edge"
          ? "Label tab · tap a highlighted boundary edge"
          : !hasPlacedObjects
          ? spec.fill === "none" ? "Adjust dividers and scoops in Construction." : "Trace a tool from a photo or choose Add to draw a pocket."
          : editorMode === "split" ? `${selected?.cutout.role === "hole" ? "Split hole" : "Split pocket"} · draw a straight line between two outer edge points` : editorMode === "contour"
          ? selectedCutoutId
            ? "Contour edit · drag points · click near an edge to add · right-click a point to remove · Esc finishes"
            : "Contour edit · tap an object to select it"
          : selectedFingerHoleId
            ? isMobile ? "Drag the finger access to move. Drag its white handle to resize." : "Finger access · drag moves · white handle resizes · arrows nudge · Del removes"
            : selectedCutoutId
              ? selected && (hasProfileRotation(selected.cutout) || hasPocketTilt(selected.cutout)) ? "Object · drag to move · round handle rotates · edit dimensions in Depth and Size & scale"
                : isMobile ? "Drag the object to move. Drag corners to resize or the round handle to rotate." : "Drag to move · Option skips position snap · corners resize (Option from center) · round handle rotates"
              : spec.surfaceTexts.length > 0
                ? isMobile ? "Drag text to move. Drag the round handle to rotate. Tap text to edit it." : "Drag text to move · Drag the round handle to rotate · Double-click to edit text"
              : touchControls ? "Tap an object to select it. Use the hand to pan and pinch to zoom." : "Click an object to select · Shift-drag pans · Ctrl-scroll zooms"}
      </WorkflowHint>
      )}
      {selected && magnifiedPoint && (() => {
        const point = binToCanvas(transformPointPlacement(magnifiedPoint, selected.cutout), spec);
        return <ContourMagnifier sceneId={sceneId} canvasWidth={containerSize.width} canvasHeight={containerSize.height} compact={isMobile}
          point={{ x: translateX + (point.x + footprintEditorPaddingMm) * scale,
            y: translateY + (point.y + footprintEditorPaddingMm) * scale }} />;
      })()}
    </>
  );
}

function pointToGridCell(
  point: Point,
  spec: { gridX: number; gridY: number },
  pitchMm: number,
  includeHalo = false,
): GridCell | null {
  const x = Math.floor((point.x + (spec.gridX * pitchMm) / 2) / pitchMm);
  const y = Math.floor((point.y + (spec.gridY * pitchMm) / 2) / pitchMm);
  const minimum = includeHalo ? -1 : 0;
  const maximumX = includeHalo ? spec.gridX : spec.gridX - 1;
  const maximumY = includeHalo ? spec.gridY : spec.gridY - 1;
  return x >= minimum && y >= minimum && x <= maximumX && y <= maximumY
    ? { x, y }
    : null;
}

function isFaceAdjacentToCells(cell: GridCell, cells: readonly GridCell[]): boolean {
  return cells.some(
    (candidate) =>
      Math.abs(candidate.x - cell.x) + Math.abs(candidate.y - cell.y) === 1,
  );
}

function editableFootprintCells(
  spec: { gridX: number; gridY: number },
  occupied: readonly GridCell[],
): GridCell[] {
  const cells = new Map<string, GridCell>();
  for (const cell of rectangleCells(spec.gridX, spec.gridY)) {
    cells.set(`${cell.x},${cell.y}`, cell);
  }
  for (const cell of occupied) {
    for (const candidate of [
      { x: cell.x - 1, y: cell.y },
      { x: cell.x + 1, y: cell.y },
      { x: cell.x, y: cell.y - 1 },
      { x: cell.x, y: cell.y + 1 },
    ]) {
      if (
        candidate.x >= -1 &&
        candidate.y >= -1 &&
        candidate.x <= spec.gridX &&
        candidate.y <= spec.gridY
      ) {
        cells.set(`${candidate.x},${candidate.y}`, candidate);
      }
    }
  }
  return canonicalCells([...cells.values()]);
}

function footprintEditTranslationMm(
  previous: { gridX: number; gridY: number },
  nextGridX: number,
  nextGridY: number,
  shiftCells: GridCell,
  pitchMm: number,
): Point {
  return {
    x: (shiftCells.x + (previous.gridX - nextGridX) / 2) * pitchMm,
    y: (shiftCells.y + (previous.gridY - nextGridY) / 2) * pitchMm,
  };
}

function ringToCanvasPath(
  ring: Ring,
  spec: { gridX: number; gridY: number },
): string {
  if (ring.length === 0) return "";
  return `${ring
    .map((point, index) => {
      const canvas = binToCanvas(point, spec);
      return `${index === 0 ? "M" : "L"} ${canvas.x.toFixed(3)} ${canvas.y.toFixed(3)}`;
    })
    .join(" ")} Z`;
}

function boundaryEdgeCanvasLine(
  edge: BoundaryEdge,
  spec: { gridX: number; gridY: number },
  pitchMm: number,
): { x1: number; y1: number; x2: number; y2: number } {
  const centre = cellCenterMm(spec, edge.cell);
  const half = pitchMm / 2;
  const [a, b]: [Point, Point] =
    edge.side === "north"
      ? [
          { x: centre.x - half, y: centre.y + half },
          { x: centre.x + half, y: centre.y + half },
        ]
      : edge.side === "south"
        ? [
            { x: centre.x - half, y: centre.y - half },
            { x: centre.x + half, y: centre.y - half },
          ]
        : edge.side === "east"
          ? [
              { x: centre.x + half, y: centre.y - half },
              { x: centre.x + half, y: centre.y + half },
            ]
          : [
              { x: centre.x - half, y: centre.y - half },
              { x: centre.x - half, y: centre.y + half },
            ];
  const ca = binToCanvas(a, spec);
  const cb = binToCanvas(b, spec);
  return { x1: ca.x, y1: ca.y, x2: cb.x, y2: cb.y };
}

/** Transformed bin-frame outline → SVG path in the y-down canvas frame. */
function outlineToCanvasPath(
  outline: Outline,
  spec: { gridX: number; gridY: number },
): string {
  const ringPath = (ring: Ring): string => {
    if (ring.length === 0) return "";
    const parts = ring.map((point, index) => {
      const c = binToCanvas(point, spec);
      return `${index === 0 ? "M" : "L"} ${c.x.toFixed(3)} ${c.y.toFixed(3)}`;
    });
    return `${parts.join(" ")} Z`;
  };
  return outline
    .flatMap((shape) => [ringPath(shape.outer), ...shape.holes.map(ringPath)])
    .join(" ");
}
