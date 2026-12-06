import { updateCompartmentSettings } from "@shared/gridfinity/compartments";
import { arbitrarySizePatch, binLengthMm, binWidthMm, gridCellsForMm } from "@shared/gridfinity/bin-size";
import { changeBinGridPitchPreservingSize } from "@shared/gridfinity/grid-pitch";
import type { ProjectEdit } from "@shared/gridfinity/project-edits";
import type { ProjectDoc } from "@shared/gridfinity/project";
import { surfaceTextOutline, tryPlaceSurfaceTextOnTab } from "@/lib/gridfinity/surface-text";
import { surfaceTextObstacles, tryPlaceSurfaceTextOnSurface } from "@/lib/gridfinity/surface-text-placement";
import { createParametricBasicShape, type ParametricBasicPocketSpec } from "@/lib/gridfinity/basic-shape";
import { extendLocalFont } from "@/lib/gridfinity/local-font";
import { DEFAULT_LABEL_TAB_RECESS_MM, defaultLabelTabWall } from "@shared/gridfinity/label-tab";
import { labelTabSurfaces, preserveSnapLabelLocations, textsAfterLabelTabEdit } from "@shared/gridfinity/label-tab-surfaces";
import { activeSnapLabelSettings } from "@shared/gridfinity/snap-label";
import { hasSmoothBase } from "@shared/gridfinity/peg-bottom";
import { rotatePocketVector } from "@shared/gridfinity/pocket-orientation";
import { pocketInsertionError } from "@shared/gridfinity/pocket-insertion";
import { surfaceTextSchema, surfaceTextSurface, type SurfaceText } from "@shared/gridfinity/surface-text";
import { sameJsonData } from "@shared/json-data-equal";
import { binMaterialsSchema, DEFAULT_BIN_MATERIALS, type BinMaterials } from "@shared/gridfinity/materials";
import { adjustPocketsForFillHeight, reconcileFillHeightReferences } from "@shared/gridfinity/fill-height-edit";
import { retainTransformOrigins, recordTransformOrigins, type TransformOrigins } from "@shared/gridfinity/transform-origins";
import { hasRigidPocket, rigidPocket } from "@shared/gridfinity/rigid-pocket";
import { pocketDepthChangePatch } from "@shared/gridfinity/pocket-depth-change";
import { applyLinkedEdits, clampLinkedFingerHoles, pocketDesign, fingerDesign, type DesignObjectKind } from "@shared/gridfinity/design-links";
import { sameObject, type ObjectRef, type ObjectEdits } from "@/lib/gridfinity/object-arrangement";
import { expandGroupSelection, groupForRef, objectGroupSchema, pruneObjectGroups, rebaseLayoutGroups, type ObjectGroup } from "@shared/gridfinity/object-groups";
import { NumericEditContext, type NumericEditSession } from "@/components/ui/numeric-edit-context";
import { autoArrangeLayout, linkedPocketCopyPosition } from "@/lib/gridfinity/autoplace";
import { useExperimentalFeatures } from "./experimental-features";

import {
  createContext,
  useContext,
  useEffect,
  useMemo,
  useReducer,
  useRef,
  useCallback,
  type Dispatch,
  type ReactNode,
} from "react";

import { clampFingerHoleToBin, defaultPocketFloorThicknessMm, effectiveFingerHoleBottomFilletMm, effectiveFingerHoleTopFilletMm, effectivePocketBottomFilletMm, effectivePocketSectionBottomFilletMm, effectivePocketTopFilletMm, fingerHoleSchema, hasFlatFingerHoleBottom, hasPocketFloor, hasSolidFillCutouts, isElongatedFingerHole, maximumFingerHoleBottomFilletMm, maximumPocketOpeningRadiusMm, minimumFingerHoleLengthMm, parseCutoutPlacement, pocketDepths, pocketName, type CutoutPlacement, type DepthSpec, type FingerHole, type PocketSectionIndex, type TracedShape } from "@shared/gridfinity/cutout";
import { BIN_HISTORY_LIMIT, type BinDoc, type BinHistory, type BinHistoryEntry } from "@shared/gridfinity/history";
export type { BinDoc, BinHistoryEntry } from "@shared/gridfinity/history";

import { parseBinSpec, type BinSpec, type BinSpecInput } from "@shared/gridfinity/types";

/**
 * The bin designer's state: spec + placed cutouts + editor selection. Same
 * reducer-provider shape as the trace store, scoped to the /bin page.
 *
 * Undo/redo covers the **material document** — `{spec, cutouts, fingerHoles}`.
 * Compound commands can also retain their appearance changes. Selection,
 * view mode and hydration are transient UI state
 * that undoing should not yank around. The stack holds full snapshots with
 * `index` pointing at the present; drag frames dispatch with
 * `transient: true` so a whole gesture collapses into one undo step (the
 * pre-drag snapshot stays at `stack[index]` until release or a selection change
 * finishes the edit).
 */

export type BinViewMode = "3d" | "2d";
export type BinEditorMode = "placement" | "contour" | "footprint" | "label-edge" | "split"
  | "draw-rectangle" | "draw-square" | "draw-circle";

const BIN_SIZE_KEYS = ["gridX", "gridY", "gridPitch", "arbitrarySizeMm", "heightUnits", "lip", "fillHeightPercent"] as const;

export interface PendingPocketClearance { cutoutIds: string[]; checkpoint: BinHistory }

/** Uncommitted recovery input; kept per pocket, outside saved geometry/history. */
export interface PendingPocketDepthDraft {
  value: string;
  mode: DepthSpec["mode"];
  all: boolean;
}

export interface BinState {
  /** Session-only permissions and field ownership; never serialized. */
  experimentalEditing: boolean;
  editingEpoch: number;
  textTool: "translate" | "rotate";
  textSnap: boolean;
  fieldEdit: { owner: string; token: string; checkpoint: BinHistory; valid: boolean } | null;
  transformOrigins: TransformOrigins;
  materials: BinMaterials;
  spec: BinSpec;
  cutouts: CutoutPlacement[];
  fingerHoles: FingerHole[];
  selection: ObjectRef[];
  editError: string | null;
  selectedCutoutId: string | null;
  selectedPocketSection: PocketSectionIndex;
  selectedFingerHoleId: string | null;
  /** Surface text has its own single selection, exclusive of pockets and finger access. */
  selectedSurfaceTextId: string | null;
  /** Pocket awaiting the user's remove/resize decision. */
  pendingRemovalId: string | null;
  /** Session-only guidance after a committed rotation; never part of project history. */
  pendingPocketClearance: PendingPocketClearance | null;
  pendingDepthDrafts: Record<string, PendingPocketDepthDraft>;
  clearancePromptedIds: string[];
  viewMode: BinViewMode;
  /** Active interaction grammar in the 2D layout view. */
  editorMode: BinEditorMode;
  /** Session-only depth from the dimension dialog; cleared when leaving drawing. */
  drawDepthMm?: number;
  /** True once persistence has had its chance to restore a project. */
  hydrated: boolean;
  history: BinHistory;
  /** A live field/gesture edit awaiting release or a change of selection. */
  pendingHistoryLabel: string | null;
}

/**
 * The last pointer-up/keyboard commit. Transient slider and drag frames update
 * the visible state but deliberately leave this document unchanged, allowing
 * expensive consumers such as the geometry worker to wait for release.
 */
/** Labels follow their shelves whenever an edit moves them (grid, recess, slant, resize). */
function withLabelsOnTabs(state: Pick<BinState, "history" | "spec">, spec: BinSpec): BinSpec {
  preserveSnapLabelLocations(state.spec, spec);
  spec.surfaceTexts = textsAfterLabelTabEdit(getCommittedBinDoc(state).spec, state.spec, spec);
  return spec;
}

/** Moving a stranded label explicitly assigns its location; wording/size edits do not. */
function afterSurfaceTextPlacementEdit(previous: SurfaceText | undefined, next: SurfaceText): SurfaceText {
  if (!next.orphanedTab || (previous?.orphanedTab && previous.position.x === next.position.x
    && previous.position.y === next.position.y && previous.surface === next.surface)) return next;
  const { orphanedTab: _anchor, ...placed } = next;
  return placed;
}

export function getCommittedBinDoc(
  state: Pick<BinState, "history">,
): BinDoc {
  return state.history.stack[state.history.index].doc;
}

export type BinAction = (
  | { type: "GROUP_SELECTION"; group: ObjectGroup }
  | { type: "UNGROUP_SELECTION" }
  | { type: "SET_PENDING_DEPTH_DRAFT"; id: string; draft: PendingPocketDepthDraft }
  | { type: "SET_EDITING_CAPABILITY"; enabled: boolean }
  | { type: "SET_TEXT_TOOL"; tool: "translate" | "rotate" }
  | { type: "SET_TEXT_SNAP"; snap: boolean }
  | { type: "CANCEL_PREVIEW"; expectedHistory: BinHistory }
  | { type: "DISMISS_POCKET_CLEARANCE"; checkpoint: BinHistory }
  | { type: "APPLY_POCKET_CLEARANCE"; checkpoint: BinHistory; edits: ObjectEdits }
  | { type: "BEGIN_FIELD_EDIT"; owner: string; token: string }
  | { type: "FIELD_VALIDITY"; valid: boolean }
  | { type: "FINISH_FIELD_EDIT"; cancel?: boolean }
  | {
      type: "HYDRATE";
      materials?: BinMaterials;
      spec: BinSpec;
      cutouts: CutoutPlacement[];
      fingerHoles?: FingerHole[];
      /** Validated saved history, absent on legacy projects and new designs. */
      history?: BinHistory;
      transformOrigins?: TransformOrigins;
    }
  | { type: "MARK_HYDRATED" }
  | { type: "PATCH_MATERIALS"; patch: Partial<BinMaterials> }
  | { type: "SET_ADJUST_FIXED_POCKET_DEPTHS"; enabled: boolean }
  | {
      type: "PATCH_SPEC";
      patch: Partial<BinSpecInput>;
      /** Applied and undone atomically with this construction change. */
      materialPatch?: Partial<BinMaterials>;
      transient?: boolean;
      historyLabel?: string;
    }
  | {
      type: "ADD_PLACED";
      cutouts: CutoutPlacement[];
      gridX: number;
      gridY: number;
      footprint?: BinSpec["footprint"];
      preserveDepth?: boolean;
      historyLabel?: string;
    }
  | {
      type: "UPDATE_CUTOUT";
      id: string;
      patch: Partial<CutoutPlacement>;
      transient?: boolean;
      historyLabel?: string;
    }
  | {
      /** An async wording edit may finish after selection changes, but never after undo or another document edit. */
      type: "COMMIT_SURFACE_TEXT_WORDING";
      id: string;
      expectedHistory: BinHistory;
      expectedEditingEpoch?: number;
      expectedText: string;
      text: string;
      font: SurfaceText["font"];
      /** Present (including undefined) when a content edit also replaces the symbol. */
      symbol?: SurfaceText["symbol"];
    }
  | { type: "ADD_FINGER_HOLE"; hole: FingerHole }
  | {
      type: "UPDATE_FINGER_HOLE";
      id: string;
      patch: Partial<FingerHole>;
      transient?: boolean;
      historyLabel?: string;
    }
  | { type: "REMOVE_FINGER_HOLE"; id: string }
  | { type: "REQUEST_REMOVE_CUTOUT"; id: string }
  | { type: "CANCEL_REMOVE_CUTOUT" }
  | { type: "REMOVE_CUTOUT"; id: string }
  | { type: "DUPLICATE_CUTOUT"; id: string; newId: string; labels?: ReadonlyMap<string, string> }
  | { type: "DUPLICATE_LINKED"; kind: DesignObjectKind; id: string; newId: string; linkId: string; labels?: ReadonlyMap<string, string>; shapes?: readonly TracedShape[] }
  | { type: "LINK_DESIGNS"; kind: DesignObjectKind; ids: string[]; sourceId: string; linkId: string; tilt: boolean; shapes?: readonly TracedShape[] }
  | { type: "UNLINK_DESIGNS"; kind: DesignObjectKind | "selection"; ids: string[] }
  | { type: "SET_LINKED_TILT"; id: string; enabled: boolean }
  | {
      type: "REPLACE_LAYOUT";
      /** Packing changes individual poses; resizing/recentering preserves groups. */
      operation?: "auto-arrange";
      cutouts: CutoutPlacement[];
      fingerHoles?: FingerHole[];
      gridX: number;
      gridY: number;
      footprint?: BinSpec["footprint"];
      /** Additional spec fields that must move atomically with the layout. */
      specPatch?: Partial<BinSpecInput>;
      historyLabel?: string;
    }
  | { type: "SELECT_CUTOUT"; id: string | null; section?: PocketSectionIndex; additive?: boolean }
  | { type: "SELECT_FINGER_HOLE"; id: string | null; additive?: boolean }
  | { type: "SELECT_SURFACE_TEXT"; id: string | null }
  | { type: "SET_SELECTION"; selection: ObjectRef[] }
  | { type: "REMOVE_SELECTION" }
  | { type: "DUPLICATE_SELECTION"; ids: { source: ObjectRef; id: string }[]; labels?: ReadonlyMap<string, string> }
  | { type: "UPDATE_OBJECTS"; edits: ObjectEdits; historyLabel: string; transient?: boolean }
  | { type: "SET_VIEW_MODE"; viewMode: BinViewMode }
  | { type: "SET_EDITOR_MODE"; editorMode: BinEditorMode; drawDepthMm?: number }
  | { type: "SET_GRID"; gridX: number; gridY: number; historyLabel?: string }
  | { type: "UNDO" }
  | { type: "REDO" }
  | { type: "JUMP_TO_HISTORY"; index: number }) & { fieldEditToken?: string };

export const INITIAL_BIN_SPEC: BinSpec = parseBinSpec({
  gridX: 2,
  gridY: 2,
  heightUnits: 6,
});

const INITIAL: BinState = {
  experimentalEditing: false,
  editingEpoch: 0,
  textTool: "translate",
  textSnap: false,
  fieldEdit: null,
  transformOrigins: { pockets: [], fingerHoles: [] },
  materials: DEFAULT_BIN_MATERIALS,
  spec: INITIAL_BIN_SPEC,
  cutouts: [],
  fingerHoles: [],
  selection: [],
  editError: null,
  selectedCutoutId: null,
  selectedPocketSection: 0,
  selectedFingerHoleId: null,
  selectedSurfaceTextId: null,
  pendingRemovalId: null,
  pendingPocketClearance: null,
  pendingDepthDrafts: {},
  clearancePromptedIds: [],
  viewMode: "3d",
  editorMode: "placement",
  hydrated: false,
  pendingHistoryLabel: null,
  history: {
    stack: [
      {
        doc: { spec: INITIAL_BIN_SPEC, cutouts: [], fingerHoles: [] },
        label: "Start",
      },
    ],
    index: 0,
  },
};

/** Labels supply legacy shape-name fallbacks; copy names stay placement-local.
 * Reserve each generated name so a batch cannot create duplicate labels. */
function copyNameAllocator(state: BinDoc, labels?: ReadonlyMap<string, string>): (id: string) => string {
  const names = new Map([
    ...state.cutouts.map(c => [c.id, c.name ?? labels?.get(c.id) ?? "Pocket"] as const),
    ...state.fingerHoles.map((h, i) => [h.id, h.name ?? labels?.get(h.id) ?? `Finger access ${i + 1}`] as const),
  ]);
  const used = new Set([...names.values()].map(name => name.toLowerCase()));
  return id => {
    const base = names.get(id)!.replace(/ \(copy(?: \d+)?\)$/i, "");
    let number = 1;
    let name = `${base} (copy)`;
    while (used.has(name.toLowerCase())) name = `${base} (copy ${++number})`;
    used.add(name.toLowerCase());
    return name;
  };
}

/** Inclination ignores bin Z heading and equivalent full-turn Euler values. */
function pocketInclination(cutout: CutoutPlacement): number[] {
  return [{ x: 1, y: 0, z: 0 }, { x: 0, y: 1, z: 0 }, { x: 0, y: 0, z: 1 }]
    .map(axis => rotatePocketVector(axis, cutout).z);
}
function isInclinedPocket(cutout: CutoutPlacement): boolean {
  return !cutout.profileBottom && pocketInclination(cutout).some((value, i) => Math.abs(value - (i === 2 ? 1 : 0)) > 1e-9);
}
function clearancePromptIds(state: BinState, doc: BinDoc): string[] {
  const previous = new Map(getCommittedBinDoc(state).cutouts.map(c => [c.id, c]));
  const prompted = new Set(state.clearancePromptedIds);
  return doc.cutouts.filter(next => {
    const before = previous.get(next.id);
    if (!before || before.profileBottom || next.profileBottom) return false;
    const inclination = pocketInclination(before);
    if (!pocketInclination(next).some((value, i) => Math.abs(value - inclination[i]) > 1e-9)) return false;
    return !prompted.has(next.id) && !isInclinedPocket(before) && isInclinedPocket(next)
      || before.insertionMode === "axis" && !pocketInsertionError(before) && !!pocketInsertionError(next);
  }).map(c => c.id);
}

/** Applies a material change: new doc becomes present, redo tail is cut. */
function commit(
  state: BinState,
  doc: BinDoc,
  label: string,
  rest: Partial<BinState> = {},
  materialPatch?: Partial<BinMaterials>,
): BinState {
  const materials = materialPatch ? binMaterialsSchema.parse({ ...state.materials, ...materialPatch }) : state.materials;
  const materialChange = sameJsonData(materials, state.materials) ? undefined : { before: state.materials, after: materials };
  doc = reconcileFillHeightReferences(state, doc);
  doc = limitFingerAccessForBinChange(state, doc);
  doc = pruneObjectGroups(doc);
  const stack = [
    ...state.history.stack.slice(0, state.history.index + 1),
    { doc, label, ...(materialChange ? { materialChange } : {}) },
  ];
  const overflow = Math.max(0, stack.length - BIN_HISTORY_LIMIT);
  const history = { stack: stack.slice(overflow), index: stack.length - 1 - overflow };
  const cutoutIds = clearancePromptIds(state, doc);
  return {
    ...state,
    ...rest,
    materials,
    editError: null,
    pendingHistoryLabel: null,
    ...selectionState(expandGroupSelection(doc, existingSelection(rest.selection ?? state.selection, doc))),
    spec: doc.spec,
    cutouts: doc.cutouts,
    fingerHoles: doc.fingerHoles,
    history,
    pendingPocketClearance: cutoutIds.length ? { cutoutIds, checkpoint: history } : null,
    clearancePromptedIds: [...new Set([...state.clearancePromptedIds, ...doc.cutouts.filter(isInclinedPocket).map(c => c.id)])],
  };
}

function limitFingerAccessForBinChange(state: BinState, doc: BinDoc): BinDoc {
  const previous = getCommittedBinDoc(state).spec;
  if (!BIN_SIZE_KEYS.some(key => previous[key] !== doc.spec[key])) return doc;
  return { ...doc, fingerHoles: clampLinkedFingerHoles(doc.fingerHoles, doc.spec) };
}

function specPatchLabel(patch: Partial<BinSpecInput>): string {
  const keys = Object.keys(patch);
  if (keys.length > 1) return "Change bin construction";
  if ("gridX" in patch) return "Change bin width";
  if ("gridY" in patch) return "Change bin depth";
  if ("heightUnits" in patch) return "Change bin height";
  if ("gridPitch" in patch) return "Change grid pitch";
  if ("lip" in patch) return "Change stacking lip";
  if ("fill" in patch) return "Change solid fill";
  if ("compartments" in patch) return "Change compartments";
  if ("wallThicknessMm" in patch) return "Change wall thickness";
  if ("fillHeightPercent" in patch) return "Change fill height";
  if ("labelTab" in patch) return "Change label tab";
  return "Change bin construction";
}

function cutoutPatchLabel(patch: Partial<CutoutPlacement>): string {
  if ("shapeId" in patch) return "Edit contour";
  if ("position" in patch || "zOffsetMm" in patch) return "Move tool pocket";
  if ("rotationDeg" in patch || "tilt" in patch || "profileRotation" in patch) return "Rotate tool pocket";
  if ("mirrored" in patch) return "Mirror tool pocket";
  if ("scaleX" in patch || "scaleY" in patch) return "Scale tool pocket";
  if ("aspectRatioLocked" in patch) return "Change pocket aspect ratio lock";
  if ("depth" in patch) return "Change pocket depth";
  if ("clearanceMm" in patch) return "Change pocket clearance";
  if ("cornerRoundMm" in patch) return "Change outline corner round";
  if ("topFilletMm" in patch) return "Change top edge round";
  if ("bottomFilletMm" in patch) return "Change bottom fillet";
  return "Edit tool pocket";
}

/** A transient change: present state moves, the history does not. */
function preview(state: BinState, doc: BinDoc, pendingHistoryLabel: string | null = null): BinState {
  doc = reconcileFillHeightReferences(state, doc);
  doc = limitFingerAccessForBinChange(state, doc);
  return {
    ...state,
    editError: null,
    pendingHistoryLabel,
    spec: doc.spec,
    cutouts: doc.cutouts,
    fingerHoles: doc.fingerHoles,
  };
}

/** A focused field may unmount before native blur when selection changes on
 * pointer-down. Finish its already validated preview before changing owners. */
function changeSelection(state: BinState, selection: ObjectRef[], section: PocketSectionIndex, textId: string | null = null): BinState {
  selection = expandGroupSelection(state, existingSelection(selection, state));
  const changed = textId !== state.selectedSurfaceTextId || section !== state.selectedPocketSection || JSON.stringify(selection) !== JSON.stringify(state.selection);
  if (changed && state.pendingHistoryLabel) {
    const doc = { spec: state.spec, cutouts: state.cutouts, fingerHoles: state.fingerHoles };
    state = sameJsonData(doc, getCommittedBinDoc(state))
      ? { ...state, pendingHistoryLabel: null }
      : commit(state, doc, state.pendingHistoryLabel);
  }
  return { ...state, ...selectionState(selection), selectedPocketSection: section, selectedSurfaceTextId: textId };
}

function patchCutouts(
  cutouts: CutoutPlacement[],
  id: string,
  patch: Partial<CutoutPlacement>,
): CutoutPlacement[] {
  return cutouts.map((cutout) =>
    cutout.id === id ? { ...cutout, ...patch, id: cutout.id } : cutout,
  );
}

function changeDefaultFloor(cutout: CutoutPlacement, previous: number, next: number): CutoutPlacement {
  const update = (depth: DepthSpec): DepthSpec => depth.mode === "remaining" && depth.floorThicknessMm === previous
    ? { ...depth, floorThicknessMm: next } : depth;
  return { ...cutout, depth: update(cutout.depth), ...(cutout.split ? {
    split: { ...cutout.split, depths: [update(cutout.split.depths[0]), update(cutout.split.depths[1])] },
  } : {}) };
}

function selectionState(selection: ObjectRef[]): Pick<BinState, "selection" | "selectedCutoutId" | "selectedFingerHoleId"> {
  const active = selection.at(-1);
  return { selection, selectedCutoutId: active?.kind === "pocket" ? active.id : null,
    selectedFingerHoleId: active?.kind === "finger" ? active.id : null };
}
function existingSelection(selection: ObjectRef[], doc: BinDoc): ObjectRef[] {
  return selection.filter((ref, i) => selection.findIndex(r => sameObject(r, ref)) === i &&
    (ref.kind === "pocket" ? doc.cutouts : doc.fingerHoles).some(o => o.id === ref.id));
}
function linkedEditError(state: BinState): BinState {
  return { ...state, editError: "Linked copies received different design changes. Edit one copy, or make the copies independent first." };
}

function finishFieldEdit(state: BinState, cancel = false): BinState {
  if (!state.fieldEdit) return state;
  const baseline = getCommittedBinDoc(state);
  const doc = { spec: state.spec, cutouts: state.cutouts, fingerHoles: state.fingerHoles };
  const changed = !sameJsonData(doc, baseline);
  const valid = state.fieldEdit.valid;
  const label = state.pendingHistoryLabel ?? "Edit dimensions";
  state = { ...state, fieldEdit: null, pendingHistoryLabel: null };
  return !cancel && valid && changed
    ? commit(state, doc, label)
    : { ...state, ...baseline };
}

/** Compare material design fields after all linked propagation and bin clamps.
 * X/Y placement, names, independent copies and removal remain available. */
function changesLinkedDesign(before: BinDoc, after: BinDoc): boolean {
  return before.cutouts.some(old => {
    const next = after.cutouts.find(item => item.id === old.id);
    return old.designLink && next && (JSON.stringify(old.designLink) !== JSON.stringify(next.designLink)
      || JSON.stringify(pocketDesign(old)) !== JSON.stringify(pocketDesign(next)));
  }) || before.fingerHoles.some(old => {
    const next = after.fingerHoles.find(item => item.id === old.id);
    return old.designLink && next && (JSON.stringify(old.designLink) !== JSON.stringify(next.designLink)
      || JSON.stringify(fingerDesign(old)) !== JSON.stringify(fingerDesign(next)));
  });
}

export function binReducer(state: BinState, action: BinAction): BinState {
  if (action.type === "SET_PENDING_DEPTH_DRAFT") {
    if (!state.cutouts.some(cutout => cutout.id === action.id && cutout.depthPending)) return state;
    return { ...state, pendingDepthDrafts: { ...state.pendingDepthDrafts, [action.id]: action.draft } };
  }
  if (action.type === "DISMISS_POCKET_CLEARANCE" || action.type === "APPLY_POCKET_CLEARANCE") {
    if (state.pendingPocketClearance?.checkpoint !== action.checkpoint || state.history !== action.checkpoint) return state;
    if (action.type === "DISMISS_POCKET_CLEARANCE") return { ...state, pendingPocketClearance: null };
    // A response belongs only to this committed rotation, never to a live field
    // preview or a document changed while the dialog was open.
    if (state.fieldEdit || state.pendingHistoryLabel) return state;
    const next = binReducer(state, { type: "UPDATE_OBJECTS", edits: action.edits, historyLabel: "Confirm pocket depth and clearance" });
    return next.editError ? next : { ...next, pendingPocketClearance: null };
  }
  if (action.fieldEditToken && (state.fieldEdit?.token !== action.fieldEditToken || state.fieldEdit.checkpoint !== state.history)) return state;
  if (action.type === "BEGIN_FIELD_EDIT") {
    state = finishFieldEdit(state);
    return { ...state, fieldEdit: { owner: action.owner, token: action.token, checkpoint: state.history, valid: true } };
  }
  if (action.type === "FIELD_VALIDITY") return state.fieldEdit ? { ...state, fieldEdit: { ...state.fieldEdit, valid: action.valid } } : state;
  if (action.type === "FINISH_FIELD_EDIT") return finishFieldEdit(state, action.cancel);
  if (action.type === "SET_EDITING_CAPABILITY") {
    state = finishFieldEdit(state, true);
    return { ...state, ...(!action.enabled ? getCommittedBinDoc(state) : {}), experimentalEditing: action.enabled,
      editingEpoch: state.editingEpoch + (state.experimentalEditing === action.enabled ? 0 : 1),
      pendingHistoryLabel: null, editError: null, ...(!action.enabled ? { editorMode: "placement" as const } : {}) };
  }
  const restoring = ["HYDRATE", "UNDO", "REDO", "JUMP_TO_HISTORY"].includes(action.type);
  if (restoring && state.pendingPocketClearance) state = { ...state, pendingPocketClearance: null };
  if (!action.fieldEditToken) state = finishFieldEdit(state, restoring);
  else state = { ...state, ...getCommittedBinDoc(state) };
  if (!state.experimentalEditing && ["LINK_DESIGNS", "UNLINK_DESIGNS", "SET_LINKED_TILT", "DUPLICATE_LINKED"].includes(action.type)) {
    return { ...state, editError: "Enable experimental tools to edit this shared design. Your change was not applied." };
  }
  if (!state.experimentalEditing && ["GROUP_SELECTION", "UNGROUP_SELECTION"].includes(action.type)) {
    return { ...state, editError: "Enable experimental tools to group or ungroup objects. Your change was not applied." };
  }
  let next = reduceBin(state, action);
  if (!state.experimentalEditing && !restoring && !(action.type === "UPDATE_OBJECTS" && action.edits.placementOnly) && changesLinkedDesign(state, next)) {
    return { ...state, editError: "Enable experimental tools to change a linked design. This change affects linked copies and was not applied." };
  }
  if (next.selectedSurfaceTextId && (next.selection.length > 0 || !next.spec.surfaceTexts.some(label => label.id === next.selectedSurfaceTextId))) {
    next = { ...next, selectedSurfaceTextId: null };
  }
  // Resolved/deleted pockets must not recover stale input after undo or reuse.
  if (next.cutouts !== state.cutouts && Object.keys(next.pendingDepthDrafts).length) {
    const pendingIds = new Set(next.cutouts.filter(cutout => cutout.depthPending).map(cutout => cutout.id));
    next = { ...next, pendingDepthDrafts: Object.fromEntries(Object.entries(next.pendingDepthDrafts).filter(([id]) => pendingIds.has(id))) };
  }
  const origins = action.type === "HYDRATE" ? action.transformOrigins ?? { pockets: [], fingerHoles: [] } : state.transformOrigins;
  const docs = action.type === "HYDRATE" ? [...next.history.stack.map(e => e.doc), next] : [getCommittedBinDoc(next)];
  const transformOrigins = recordTransformOrigins(origins, docs);
  return next.transformOrigins === transformOrigins ? next : { ...next, transformOrigins };
}

export interface ProjectEditBatchOptions {
  /** Resolve an `add_svg_pocket` edit into a calibrated `TracedShape`. */
  resolveSvgPocket?: (edit: Extract<ProjectEdit, { type: "add_svg_pocket" }>) => Promise<TracedShape>;
}

function formatFingerLimitMm(value: number): number {
  return Math.round(value * 1000) / 1000;
}

/** Reject automated finger-access edits whose edge radii the exporter would silently clamp or ignore. */
function assertFingerHoleEdgeRadii(
  hole: FingerHole,
  { checkTop, checkBottom, explicitBottom }: { checkTop: boolean; checkBottom: boolean; explicitBottom: boolean },
): void {
  const problems: string[] = [];
  if (checkTop) {
    const effectiveTop = effectiveFingerHoleTopFilletMm(hole);
    if (hole.topFilletMm > effectiveTop) {
      problems.push(`topFilletMm (${hole.topFilletMm} mm) cannot exceed ${formatFingerLimitMm(effectiveTop)} mm for this depth`);
    }
  }
  if (!hasFlatFingerHoleBottom(hole)) {
    if (explicitBottom && hole.bottomFilletMm > 0) {
      problems.push("bottomFilletMm applies only to flat-bottom kinds (straight, oblong-straight, flat-ended-straight)");
    }
  } else if (checkBottom) {
    const effectiveBottom = effectiveFingerHoleBottomFilletMm(hole);
    if (hole.bottomFilletMm > effectiveBottom) {
      problems.push(
        `bottomFilletMm (${hole.bottomFilletMm} mm) cannot exceed ${formatFingerLimitMm(maximumFingerHoleBottomFilletMm(hole))} mm for this depth and opening size`,
      );
    }
  }
  if (problems.length > 0) {
    throw new Error(`Finger access ${problems.join("; ")}.`);
  }
}

/** Reject automated pocket edits whose edge radii the exporter would silently clamp or ignore. */
function assertPocketEdgeRadii(
  spec: BinSpec,
  cutout: CutoutPlacement,
  shape: Pick<TracedShape, "outlineMm"> | undefined,
  { checkTop, checkBottom, explicitBottom, explicitEdge }: {
    checkTop: boolean;
    checkBottom: boolean;
    explicitBottom: boolean;
    explicitEdge: boolean;
  },
): void {
  if (cutout.role === "hole") return;
  if (cutout.profileBottom) {
    if (explicitEdge && (cutout.cornerRoundMm > 0 || cutout.topFilletMm > 0 || cutout.bottomFilletMm > 0)) {
      throw new Error("Profile-bottom pockets do not support cornerRoundMm, topFilletMm, or bottomFilletMm.");
    }
    return;
  }
  const problems: string[] = [];
  if (checkTop) {
    const effectiveTop = effectivePocketTopFilletMm(spec, cutout, shape);
    if (cutout.topFilletMm > effectiveTop + 1e-6) {
      problems.push(`topFilletMm (${cutout.topFilletMm} mm) cannot exceed ${formatFingerLimitMm(effectiveTop)} mm for this depth`);
    }
  }
  if (!hasPocketFloor(cutout)) {
    if (explicitBottom && cutout.bottomFilletMm > 0) {
      problems.push("bottomFilletMm applies only to pockets with a floor, not through cuts");
    }
  } else if (checkBottom) {
    const effectiveBottom = effectivePocketBottomFilletMm(spec, cutout, shape);
    if (cutout.bottomFilletMm > effectiveBottom + 1e-6) {
      problems.push(`bottomFilletMm (${cutout.bottomFilletMm} mm) cannot exceed ${formatFingerLimitMm(effectiveBottom)} mm for this depth`);
    }
  }
  if (problems.length > 0) {
    throw new Error(`Pocket ${problems.join("; ")}.`);
  }
}

/** Reject clearance/cornerRoundMm edits that collapse the pocket opening to empty during export. */
function assertPocketOpeningSurvives(
  cutout: CutoutPlacement,
  shape: Pick<TracedShape, "outlineMm"> | undefined,
): void {
  if (cutout.role === "hole" || cutout.profileBottom || !shape) return;
  if (cutout.cornerRoundMm <= 0 && cutout.clearanceMm >= 0) return;
  const availableRadius = maximumPocketOpeningRadiusMm(shape, cutout);
  if (availableRadius <= 1e-4) {
    throw new Error(`Pocket clearanceMm (${cutout.clearanceMm} mm) collapses the opening for this outline.`);
  }
  if (cutout.cornerRoundMm > 0 && cutout.cornerRoundMm >= availableRadius - 1e-4) {
    throw new Error(
      `Pocket cornerRoundMm (${cutout.cornerRoundMm} mm) collapses the opening (must be smaller than ${formatFingerLimitMm(availableRadius)} mm for this outline and clearance).`,
    );
  }
}

/** Apply the supported semantic edits through the same operations used by the
 * designer. An invalid command returns no edited document or history. */
export async function applyProjectEditBatch(
  project: ProjectDoc,
  edits: readonly ProjectEdit[],
  options?: ProjectEditBatchOptions,
) {
  const baseline = binReducer(INITIAL, { type: "HYDRATE", ...project });
  let state = baseline;
  const shapes = [...project.shapes];
  const originalShapeIds = new Set(project.shapes.map(shape => shape.id));
  const shapesById = new Map(shapes.map(shape => [shape.id, shape]));
  const usedShapeIds = new Set<string>(shapes.map(shape => shape.id));
  const usedPocketIds = new Set<string>([
    ...baseline.cutouts.map(cutout => cutout.id),
    ...baseline.history.stack.flatMap(entry => entry.doc.cutouts.map(cutout => cutout.id)),
  ]);
  const usedFingerIds = new Set<string>([
    ...baseline.fingerHoles.map(hole => hole.id),
    ...baseline.history.stack.flatMap(entry => entry.doc.fingerHoles.map(hole => hole.id)),
  ]);
  const usedLabelIds = new Set<string>([
    ...baseline.spec.surfaceTexts.map(label => label.id),
    ...baseline.history.stack.flatMap(entry => entry.doc.spec.surfaceTexts.map(label => label.id)),
  ]);
  const fillHeightAdjustedIds = new Set<string>();
  const baselineOrExplicitDepth = new Map<string, readonly DepthSpec[]>(
    baseline.cutouts.map(cutout => [cutout.id, pocketDepths(cutout)]),
  );
  const assertNoAlteredFingerHoles = (beforeState: BinState, afterState: BinState) => {
    const altered = beforeState.fingerHoles.flatMap(before => {
      const after = afterState.fingerHoles.find(hole => hole.id === before.id);
      if (!after) return [];
      return (
        after.kind !== before.kind
        || after.diameterMm !== before.diameterMm
        || after.depthMm !== before.depthMm
        || after.lengthMm !== before.lengthMm
      ) ? [before.id] : [];
    });
    if (altered.length > 0) {
      throw new Error(
        `Updating bin settings would alter existing finger access (${altered.join(", ")}). Update or remove them first.`,
      );
    }
  };
  const assertNoClampedPocketFillets = (beforeState: BinState, afterState: BinState) => {
    const clamped = beforeState.cutouts.flatMap(before => {
      const after = afterState.cutouts.find(pocket => pocket.id === before.id);
      if (!after || after.role === "hole" || after.profileBottom) return [];
      const shape = shapesById.get(after.shapeId);
      const topBefore = effectivePocketTopFilletMm(beforeState.spec, before, shape);
      const topAfter = effectivePocketTopFilletMm(afterState.spec, after, shape);
      const topClamped = after.topFilletMm > topAfter + 1e-6 && topAfter < topBefore - 1e-6;
      const beforeDepths = pocketDepths(before);
      const afterDepths = pocketDepths(after);
      const bottomClamped = afterDepths.some((depth, sectionIndex) => {
        if (!hasRigidPocket(after) && depth.mode === "through") return false;
        const beforeDepth = beforeDepths[sectionIndex] ?? beforeDepths[0];
        const bottomBefore = effectivePocketSectionBottomFilletMm(beforeState.spec, before, beforeDepth, shape, sectionIndex);
        const bottomAfter = effectivePocketSectionBottomFilletMm(afterState.spec, after, depth, shape, sectionIndex);
        return after.bottomFilletMm > bottomAfter + 1e-6 && bottomAfter < bottomBefore - 1e-6;
      });
      return topClamped || bottomClamped ? [before.id] : [];
    });
    if (clamped.length > 0) {
      throw new Error(
        `Updating bin settings would clamp edge fillets on existing pockets (${clamped.join(", ")}). Lower topFilletMm/bottomFilletMm or adjust pocket depth first.`,
      );
    }
  };
  for (const [index, edit] of edits.entries()) {
    try {
      switch (edit.type) {
        case "set_bin_spec": {
          const settings = edit.settings;
          const changesGrid = settings.gridX !== undefined || settings.gridY !== undefined;
          if (changesGrid && state.spec.footprint.kind === "custom") {
            throw new Error("Cannot change gridX or gridY on a custom-footprint bin; edit the footprint in Pocketry.");
          }
          if (state.spec.pegBottom !== null && settings.flatBottom !== undefined) {
            throw new Error("Cannot change bottom type on an ULTIM8 peg-bottom fixture; edit it in Pocketry.");
          }
          const nextFill = settings.fill ?? state.spec.fill;
          if (settings.fill === "none" && hasSolidFillCutouts(state.cutouts, state.fingerHoles)) {
            throw new Error("Remove existing pockets and finger access before switching to a hollow bin.");
          }
          if (settings.fillHeightPercent !== undefined && nextFill !== "solid") {
            throw new Error("fillHeightPercent requires a solid-fill bin.");
          }
          if (settings.adjustFixedPocketDepths !== undefined && nextFill !== "solid") {
            throw new Error("adjustFixedPocketDepths requires a solid-fill bin.");
          }
          if (settings.wallThicknessMm !== undefined && nextFill !== "none") {
            throw new Error("wallThicknessMm applies to hollow bins.");
          }

          const { adjustFixedPocketDepths: requestedAdjustFixed, ...specSettings } = settings;
          const patch: Partial<BinSpecInput> = { ...specSettings };

          if (settings.arbitrarySizeMm !== undefined && settings.arbitrarySizeMm !== null) {
            if (state.spec.footprint.kind !== "rectangle") {
              throw new Error("Arbitrary sizes require a rectangular footprint.");
            }
            if (changesGrid || settings.gridPitch !== undefined) {
              throw new Error("Do not mix gridX, gridY, or gridPitch with arbitrarySizeMm.");
            }
            if (settings.flatBottom === false && state.spec.pegBottom === null) {
              throw new Error("Arbitrary sizes require flatBottom: true.");
            }
            if (settings.magnetHoles || settings.screwHoles || settings.magnetCrushRibs) {
              throw new Error("Magnet and screw holes apply only to Gridfinity feet, not arbitrary-size bins.");
            }
            if (state.spec.arbitrarySizeMm === null && state.spec.pegBottom === null) {
              const autoPatch = arbitrarySizePatch(state.spec);
              if (!autoPatch) throw new Error("Arbitrary sizes require a rectangular footprint.");
              Object.assign(patch, autoPatch, {
                arbitrarySizeMm: settings.arbitrarySizeMm,
                ...(settings.flatBottom !== undefined
                  ? { flatBottom: settings.flatBottom, autoFlatBottom: false }
                  : {}),
              });
            }
          } else if (settings.arbitrarySizeMm === null) {
            if (state.spec.arbitrarySizeMm !== null) {
              const targetPitch = settings.gridPitch ?? state.spec.gridPitch;
              const widthMm = binWidthMm(state.spec);
              const lengthMm = binLengthMm(state.spec);
              const resolvedGridX = settings.gridX ?? gridCellsForMm(widthMm, targetPitch);
              const resolvedGridY = settings.gridY ?? gridCellsForMm(lengthMm, targetPitch);
              if (resolvedGridX === null && resolvedGridY === null) {
                throw new Error(`Current exact-millimeter dimensions (${widthMm} × ${lengthMm} mm) do not match an exact ${targetPitch}-pitch Gridfinity grid; provide gridX and gridY explicitly.`);
              }
              if (resolvedGridX === null) {
                throw new Error(`Current width (${widthMm} mm) does not match an exact ${targetPitch}-pitch Gridfinity grid; provide gridX explicitly.`);
              }
              if (resolvedGridY === null) {
                throw new Error(`Current length (${lengthMm} mm) does not match an exact ${targetPitch}-pitch Gridfinity grid; provide gridY explicitly.`);
              }
              const nextHeightUnits = settings.heightUnits ?? state.spec.heightUnits;
              if (nextHeightUnits < 1 || Math.abs(nextHeightUnits * 2 - Math.round(nextHeightUnits * 2)) > 1e-7) {
                throw new Error("Current heightUnits does not match a Gridfinity 0.5u height of at least 1u; provide heightUnits explicitly.");
              }
              Object.assign(patch, {
                gridX: resolvedGridX,
                gridY: resolvedGridY,
                gridPitch: targetPitch,
                arbitrarySizeMm: null,
                flatBottom: settings.flatBottom ?? (state.spec.autoFlatBottom ? false : state.spec.flatBottom),
                autoFlatBottom: false,
              });
            }
          } else if (state.spec.arbitrarySizeMm !== null) {
            if (changesGrid || settings.gridPitch !== undefined) {
              throw new Error("Cannot change gridX, gridY, or gridPitch on an exact-millimeter bin; pass arbitrarySizeMm: null to return to a grid, or update arbitrarySizeMm.");
            }
            if (settings.flatBottom === false && state.spec.pegBottom === null) {
              throw new Error("Arbitrary sizes require flatBottom: true; pass arbitrarySizeMm: null to return to Gridfinity feet.");
            }
          }

          const nextArbitrary = patch.arbitrarySizeMm !== undefined ? patch.arbitrarySizeMm : state.spec.arbitrarySizeMm;
          if (
            nextArbitrary === null
            && state.spec.arbitrarySizeMm === null
            && settings.gridPitch !== undefined
            && settings.gridPitch !== state.spec.gridPitch
            && !changesGrid
          ) {
            const pitchPatch = changeBinGridPitchPreservingSize(state.spec, settings.gridPitch);
            if (!pitchPatch) {
              throw new Error(`Cannot change gridPitch to "${settings.gridPitch}" while preserving current bin size; pass gridX and gridY explicitly.`);
            }
            Object.assign(patch, pitchPatch);
          }

          const nextPitch = patch.gridPitch ?? state.spec.gridPitch;
          const nextFlatBottom = patch.flatBottom !== undefined ? patch.flatBottom : state.spec.flatBottom;
          const nextSmoothBase = hasSmoothBase({ flatBottom: nextFlatBottom, pegBottom: state.spec.pegBottom });

          if (settings.magnetHoles === true || settings.screwHoles === true || settings.magnetCrushRibs === true) {
            if (nextSmoothBase) {
              throw new Error("Magnet and screw holes apply only to Gridfinity feet, not flat-bottom or peg-bottom bins.");
            }
            if (nextPitch !== "full") {
              throw new Error("Magnet and screw holes require the full 42 mm grid pitch.");
            }
          }
          if (nextSmoothBase || nextPitch !== "full") {
            if (settings.magnetHoles === undefined) patch.magnetHoles = false;
            if (settings.magnetCrushRibs === undefined) patch.magnetCrushRibs = false;
            if (settings.screwHoles === undefined) patch.screwHoles = false;
          }
          const nextMagnetHoles = patch.magnetHoles !== undefined ? patch.magnetHoles : state.spec.magnetHoles;
          if (!nextMagnetHoles && settings.magnetCrushRibs === undefined && state.spec.magnetCrushRibs) {
            patch.magnetCrushRibs = false;
          }
          if (settings.magnetCrushRibs === true && !nextMagnetHoles) {
            throw new Error("magnetCrushRibs requires magnetHoles: true.");
          }

          const beforeState = state;
          let nextState = state;
          if (requestedAdjustFixed !== undefined && requestedAdjustFixed !== nextState.spec.adjustFixedPocketDepths) {
            if (nextState.spec.fill === "solid") {
              nextState = binReducer(nextState, { type: "SET_ADJUST_FIXED_POCKET_DEPTHS", enabled: requestedAdjustFixed });
              if (nextState.editError) throw new Error(nextState.editError);
            } else {
              patch.adjustFixedPocketDepths = requestedAdjustFixed;
            }
          }
          if (Object.keys(patch).length > 0) {
            nextState = binReducer(nextState, { type: "PATCH_SPEC", patch });
            if (nextState.editError) throw new Error(nextState.editError);
          }
          assertNoAlteredFingerHoles(beforeState, nextState);
          assertNoClampedPocketFillets(beforeState, nextState);
          if (settings.fillHeightPercent !== undefined || requestedAdjustFixed !== undefined) {
            for (const after of nextState.cutouts) {
              const before = beforeState.cutouts.find(pocket => pocket.id === after.id);
              if (before && !sameJsonData(pocketDepths(before), pocketDepths(after))) {
                fillHeightAdjustedIds.add(after.id);
              }
            }
          }
          state = nextState;
          break;
        }
        case "set_compartments":
          if (state.spec.fill !== "none") throw new Error("Compartment edits require a hollow bin.");
          state = binReducer(state, { type: "PATCH_SPEC", patch: {
            compartments: updateCompartmentSettings(state.spec.compartments, edit.settings),
          } });
          break;
        case "add_svg_pocket": {
          if (state.spec.fill !== "solid") throw new Error("Adding a pocket requires a solid-fill bin.");
          if (!options?.resolveSvgPocket) throw new Error("SVG pocket imports require a connected library workspace.");
          const shape = await options.resolveSvgPocket(edit);
          if (!shapesById.has(shape.id)) {
            shapes.push(shape);
            shapesById.set(shape.id, shape);
            usedShapeIds.add(shape.id);
          }
          const stem = shape.id.replace(/^svg-/, "").slice(0, 12) || "svg";
          let pocketId = `pocket-${stem}`;
          for (let suffix = 2; usedPocketIds.has(pocketId); suffix++) {
            pocketId = `pocket-${stem}-${suffix}`;
          }
          usedPocketIds.add(pocketId);
          const cutout = parseCutoutPlacement({
            id: pocketId,
            shapeId: shape.id,
            name: edit.name ?? edit.svgRef.replace(/\.[sS][vV][gG]$/, ""),
            position: edit.positionMm ?? { x: 0, y: 0 },
            rotationDeg: edit.rotationDeg ?? 0,
            clearanceMm: edit.clearanceMm ?? 0.3,
            depth: edit.depth,
            // Preserve calibrated SVG profile all the way to the pocket floor; rounding remains an explicit edit.
            cornerRoundMm: edit.cornerRoundMm ?? 0,
            topFilletMm: edit.topFilletMm ?? 0,
            bottomFilletMm: edit.bottomFilletMm ?? 0,
          });
          assertPocketEdgeRadii(state.spec, cutout, shape, {
            checkTop: true,
            checkBottom: true,
            explicitBottom: edit.bottomFilletMm !== undefined,
            explicitEdge: edit.cornerRoundMm !== undefined || edit.topFilletMm !== undefined || edit.bottomFilletMm !== undefined,
          });
          assertPocketOpeningSurvives(cutout, shape);
          state = binReducer(state, {
            type: "ADD_PLACED",
            gridX: state.spec.gridX,
            gridY: state.spec.gridY,
            ...(state.spec.footprint.kind === "custom" ? { footprint: state.spec.footprint } : {}),
            cutouts: [cutout],
            preserveDepth: true,
          });
          baselineOrExplicitDepth.set(pocketId, pocketDepths(cutout));
          break;
        }
        case "add_basic_pocket": {
          if (state.spec.fill !== "solid") throw new Error("Adding a pocket requires a solid-fill bin.");
          let shapeSpec: ParametricBasicPocketSpec;
          if (edit.shape === "circle") {
            if (edit.diameterMm === undefined) throw new Error('Circle basic pocket requires diameterMm.');
            if (edit.widthMm !== undefined || edit.lengthMm !== undefined || edit.cornerRadiusMm !== undefined) {
              throw new Error('Circle basic pocket accepts diameterMm, not widthMm, lengthMm, or cornerRadiusMm.');
            }
            shapeSpec = { shape: "circle", diameterMm: edit.diameterMm };
          } else if (edit.shape === "rectangle") {
            if (edit.widthMm === undefined || edit.lengthMm === undefined) {
              throw new Error('Rectangle basic pocket requires widthMm and lengthMm.');
            }
            if (edit.diameterMm !== undefined || edit.cornerRadiusMm !== undefined) {
              throw new Error('Rectangle basic pocket accepts widthMm and lengthMm, not diameterMm or cornerRadiusMm.');
            }
            shapeSpec = { shape: "rectangle", widthMm: edit.widthMm, lengthMm: edit.lengthMm };
          } else {
            if (edit.widthMm === undefined || edit.lengthMm === undefined || edit.cornerRadiusMm === undefined) {
              throw new Error('Rounded-rectangle basic pocket requires widthMm, lengthMm, and cornerRadiusMm.');
            }
            if (edit.diameterMm !== undefined) {
              throw new Error('Rounded-rectangle basic pocket accepts widthMm, lengthMm, and cornerRadiusMm, not diameterMm.');
            }
            shapeSpec = {
              shape: "rounded-rectangle",
              widthMm: edit.widthMm,
              lengthMm: edit.lengthMm,
              cornerRadiusMm: edit.cornerRadiusMm,
            };
          }
          const slug = edit.shape === "rounded-rectangle" ? "rrect" : edit.shape === "rectangle" ? "rect" : "circle";
          let shapeN = 1;
          while (usedShapeIds.has(`basic-${slug}-${shapeN}`)) shapeN++;
          const shapeId = `basic-${slug}-${shapeN}`;
          const shape = createParametricBasicShape(shapeSpec, shapeId, edit.name);
          let pocketN = 1;
          while (usedPocketIds.has(`pocket-basic-${slug}-${pocketN}`)) pocketN++;
          const pocketId = `pocket-basic-${slug}-${pocketN}`;
          const cutout = parseCutoutPlacement({
            id: pocketId,
            shapeId,
            ...(edit.name !== undefined ? { name: edit.name } : {}),
            position: edit.positionMm ?? { x: 0, y: 0 },
            rotationDeg: edit.rotationDeg ?? 0,
            aspectRatioLocked: edit.shape === "circle",
            // Preserve authored mm dimensions unless clearance or edge rounding is explicitly requested.
            clearanceMm: edit.clearanceMm ?? 0,
            cornerRoundMm: edit.cornerRoundMm ?? 0,
            topFilletMm: edit.topFilletMm ?? 0,
            bottomFilletMm: edit.bottomFilletMm ?? 0,
            depth: edit.depth,
          });
          assertPocketEdgeRadii(state.spec, cutout, shape, {
            checkTop: true,
            checkBottom: true,
            explicitBottom: edit.bottomFilletMm !== undefined,
            explicitEdge: edit.cornerRoundMm !== undefined || edit.topFilletMm !== undefined || edit.bottomFilletMm !== undefined,
          });
          assertPocketOpeningSurvives(cutout, shape);
          usedShapeIds.add(shapeId);
          usedPocketIds.add(pocketId);
          shapes.push(shape);
          shapesById.set(shape.id, shape);
          state = binReducer(state, {
            type: "ADD_PLACED",
            gridX: state.spec.gridX,
            gridY: state.spec.gridY,
            ...(state.spec.footprint.kind === "custom" ? { footprint: state.spec.footprint } : {}),
            cutouts: [cutout],
            preserveDepth: true,
          });
          baselineOrExplicitDepth.set(pocketId, pocketDepths(cutout));
          break;
        }
        case "arrange_layout": {
          if (state.spec.fill !== "solid") throw new Error("Arranging pockets requires a solid-fill bin.");
          if (state.cutouts.length === 0) throw new Error("Add at least one pocket before arranging the layout.");
          if ([...state.cutouts, ...state.fingerHoles].some(object => object.placementGroup)) {
            throw new Error("Ungroup objects before auto-arranging the layout.");
          }
          if (state.spec.footprint.kind === "custom" && edit.keepBinSize !== true) {
            throw new Error("Custom footprints require keepBinSize: true when arranging pockets, or edit the footprint in Pocketry.");
          }
          if (state.spec.arbitrarySizeMm !== null && edit.keepBinSize === false) {
            throw new Error("Exact-millimeter bins cannot auto-resize via arrange_layout; set keepBinSize: true or update arbitrarySizeMm.");
          }
          const fixed = edit.keepBinSize === true || state.spec.arbitrarySizeMm !== null || state.spec.footprint.kind === "custom";
          const arranged = autoArrangeLayout(
            state.cutouts,
            shapesById,
            state.spec.lip,
            state.spec.gridPitch,
            state.fingerHoles,
            state.spec,
            fixed ? state.spec : undefined,
          );
          if (!arranged) throw new Error("Could not arrange pockets because a pocket outline is missing.");
          if (arranged.overflow) {
            throw new Error(
              fixed
                ? "Pockets do not fit inside the current bin size; pass keepBinSize: false or enlarge the bin."
                : "Pockets do not fit within the maximum Gridfinity bin size.",
            );
          }
          const nextState = binReducer(state, {
            type: "REPLACE_LAYOUT",
            operation: "auto-arrange",
            cutouts: arranged.cutouts,
            gridX: arranged.gridX,
            gridY: arranged.gridY,
            footprint: fixed ? state.spec.footprint : { kind: "rectangle" },
            historyLabel: "Auto-arrange tool pockets",
          });
          if (nextState.editError) throw new Error(nextState.editError);
          assertNoAlteredFingerHoles(state, nextState);
          assertNoClampedPocketFillets(state, nextState);
          state = nextState;
          break;
        }
        case "update_pocket": {
          const existing = state.cutouts.find(pocket => pocket.id === edit.pocketId);
          if (!existing) throw new Error("No pocket has the supplied ID.");
          if (edit.settings.depth !== undefined && existing.split) {
            throw new Error("Use Pocketry to edit individual sections of a split pocket.");
          }
          const shape = shapesById.get(existing.shapeId);
          const depthPatch = edit.settings.depth !== undefined
            ? (shape
                ? { ...pocketDepthChangePatch(state.spec, shape, existing, edit.settings.depth), depthPending: undefined }
                : { depth: edit.settings.depth, depthPending: undefined })
            : {};
          const patch: Partial<CutoutPlacement> = {
            ...(edit.settings.positionMm !== undefined ? { position: edit.settings.positionMm } : {}),
            ...(edit.settings.rotationDeg !== undefined ? { rotationDeg: edit.settings.rotationDeg } : {}),
            ...(edit.settings.clearanceMm !== undefined ? { clearanceMm: edit.settings.clearanceMm } : {}),
            ...(edit.settings.cornerRoundMm !== undefined ? { cornerRoundMm: edit.settings.cornerRoundMm } : {}),
            ...(edit.settings.topFilletMm !== undefined ? { topFilletMm: edit.settings.topFilletMm } : {}),
            ...(edit.settings.bottomFilletMm !== undefined ? { bottomFilletMm: edit.settings.bottomFilletMm } : {}),
            ...depthPatch,
          };
          const checkTop = edit.settings.topFilletMm !== undefined || edit.settings.depth !== undefined;
          const checkBottom = edit.settings.bottomFilletMm !== undefined || edit.settings.depth !== undefined;
          const explicitBottom = edit.settings.bottomFilletMm !== undefined;
          const explicitEdge = edit.settings.cornerRoundMm !== undefined || edit.settings.topFilletMm !== undefined || edit.settings.bottomFilletMm !== undefined;
          const checksOpening = edit.settings.cornerRoundMm !== undefined || edit.settings.clearanceMm !== undefined;
          const candidate: CutoutPlacement = { ...existing, ...patch, id: existing.id };
          assertPocketEdgeRadii(state.spec, candidate, shape, { checkTop, checkBottom, explicitBottom, explicitEdge });
          if (checksOpening) assertPocketOpeningSurvives(candidate, shape);
          const nextState = binReducer(state, { type: "UPDATE_CUTOUT", id: edit.pocketId, patch });
          if (nextState.editError) throw new Error(nextState.editError);
          if (existing.designLink && (checkTop || checkBottom || explicitEdge || checksOpening)) {
            for (const updated of nextState.cutouts) {
              if (updated.id === existing.id || updated.designLink?.id !== existing.designLink.id) continue;
              const linkedShape = shapesById.get(updated.shapeId);
              if (checkTop || checkBottom || explicitEdge) {
                assertPocketEdgeRadii(nextState.spec, updated, linkedShape, {
                  checkTop, checkBottom, explicitBottom, explicitEdge,
                });
              }
              if (checksOpening) assertPocketOpeningSurvives(updated, linkedShape);
            }
          }
          if (edit.settings.depth !== undefined) {
            for (const updated of nextState.cutouts) {
              if (updated.id === existing.id || (existing.designLink && updated.designLink?.id === existing.designLink.id)) {
                fillHeightAdjustedIds.delete(updated.id);
                baselineOrExplicitDepth.set(updated.id, pocketDepths(updated));
              }
            }
          }
          state = nextState;
          break;
        }
        case "remove_pocket": {
          if (!state.cutouts.some(pocket => pocket.id === edit.pocketId)) throw new Error("No pocket has the supplied ID.");
          state = binReducer(state, { type: "REMOVE_CUTOUT", id: edit.pocketId });
          fillHeightAdjustedIds.delete(edit.pocketId);
          baselineOrExplicitDepth.delete(edit.pocketId);
          break;
        }
        case "add_finger_access": {
          if (state.spec.fill !== "solid") throw new Error("Adding finger access requires a solid-fill bin.");
          let n = 1;
          while (usedFingerIds.has(`finger-${n}`)) n++;
          const fingerId = `finger-${n}`;
          usedFingerIds.add(fingerId);
          const kind = edit.kind ?? "straight";
          const diameterMm = edit.diameterMm ?? 18;
          const depthMm = edit.depthMm ?? (kind === "scoop" ? Math.min(12, diameterMm / 2) : 12);
          const hole = fingerHoleSchema.parse({
            id: fingerId,
            ...(edit.name !== undefined ? { name: edit.name } : {}),
            center: edit.centerMm,
            kind,
            diameterMm,
            depthMm,
            ...(edit.lengthMm !== undefined ? { lengthMm: edit.lengthMm } : {}),
            rotationDeg: edit.rotationDeg ?? 0,
            topFilletMm: edit.topFilletMm ?? 0,
            bottomFilletMm: edit.bottomFilletMm ?? 0,
          });
          if (hole.kind === "scoop" && hole.depthMm > hole.diameterMm / 2) {
            throw new Error(`Round scoop depthMm cannot exceed its radius (${hole.diameterMm / 2} mm). Use kind "deep-scoop" for deeper cuts.`);
          }
          if (isElongatedFingerHole(hole) && hole.lengthMm !== undefined && hole.lengthMm < minimumFingerHoleLengthMm(hole)) {
            throw new Error(`Elongated finger access lengthMm must be at least ${minimumFingerHoleLengthMm(hole)} mm for this kind and diameter.`);
          }
          const clamped = clampFingerHoleToBin(hole, state.spec);
          if (clamped !== hole) {
            throw new Error("Finger access dimensions exceed the current bin limits.");
          }
          assertFingerHoleEdgeRadii(hole, { checkTop: true, checkBottom: true, explicitBottom: true });
          state = binReducer(state, { type: "ADD_FINGER_HOLE", hole });
          break;
        }
        case "update_finger_access": {
          const existing = state.fingerHoles.find(hole => hole.id === edit.fingerId);
          if (!existing) throw new Error("No finger access has the supplied ID.");
          const patch: Partial<FingerHole> = {
            ...(edit.settings.name !== undefined ? { name: edit.settings.name } : {}),
            ...(edit.settings.centerMm !== undefined ? { center: edit.settings.centerMm } : {}),
            ...(edit.settings.kind !== undefined ? { kind: edit.settings.kind } : {}),
            ...(edit.settings.diameterMm !== undefined ? { diameterMm: edit.settings.diameterMm } : {}),
            ...(edit.settings.depthMm !== undefined ? { depthMm: edit.settings.depthMm } : {}),
            ...(edit.settings.lengthMm !== undefined ? { lengthMm: edit.settings.lengthMm } : {}),
            ...(edit.settings.rotationDeg !== undefined ? { rotationDeg: edit.settings.rotationDeg } : {}),
            ...(edit.settings.topFilletMm !== undefined ? { topFilletMm: edit.settings.topFilletMm } : {}),
            ...(edit.settings.bottomFilletMm !== undefined ? { bottomFilletMm: edit.settings.bottomFilletMm } : {}),
          };
          const candidate = fingerHoleSchema.parse({ ...existing, ...patch, id: existing.id });
          const checksBounds = edit.settings.diameterMm !== undefined
            || edit.settings.depthMm !== undefined
            || edit.settings.lengthMm !== undefined
            || edit.settings.kind !== undefined
            || edit.settings.rotationDeg !== undefined;
          if (checksBounds && candidate.kind === "scoop" && candidate.depthMm > candidate.diameterMm / 2) {
            throw new Error(`Round scoop depthMm cannot exceed its radius (${candidate.diameterMm / 2} mm). Use kind "deep-scoop" for deeper cuts.`);
          }
          if (checksBounds && isElongatedFingerHole(candidate) && candidate.lengthMm !== undefined
              && candidate.lengthMm < minimumFingerHoleLengthMm(candidate)) {
            throw new Error(`Elongated finger access lengthMm must be at least ${minimumFingerHoleLengthMm(candidate)} mm for this kind and diameter.`);
          }
          if (checksBounds && clampFingerHoleToBin(candidate, state.spec) !== candidate) {
            throw new Error("Finger access dimensions exceed the current bin limits.");
          }
          const checkTop = edit.settings.topFilletMm !== undefined
            || edit.settings.depthMm !== undefined
            || edit.settings.diameterMm !== undefined
            || edit.settings.kind !== undefined;
          const checkBottom = edit.settings.bottomFilletMm !== undefined
            || edit.settings.depthMm !== undefined
            || edit.settings.diameterMm !== undefined
            || edit.settings.lengthMm !== undefined
            || edit.settings.kind !== undefined;
          assertFingerHoleEdgeRadii(candidate, {
            checkTop,
            checkBottom,
            explicitBottom: edit.settings.bottomFilletMm !== undefined,
          });
          const nextState = binReducer(state, { type: "UPDATE_FINGER_HOLE", id: edit.fingerId, patch });
          if (nextState.editError) throw new Error(nextState.editError);
          if (checksBounds) {
            const updated = nextState.fingerHoles.find(hole => hole.id === edit.fingerId);
            if (updated && (
              updated.kind !== candidate.kind
              || updated.diameterMm !== candidate.diameterMm
              || updated.depthMm !== candidate.depthMm
              || updated.lengthMm !== candidate.lengthMm
            )) {
              throw new Error("Finger access dimensions exceed the current bin limits (including linked finger access).");
            }
          }
          state = nextState;
          break;
        }
        case "remove_finger_access": {
          if (!state.fingerHoles.some(hole => hole.id === edit.fingerId)) throw new Error("No finger access has the supplied ID.");
          state = binReducer(state, { type: "REMOVE_FINGER_HOLE", id: edit.fingerId });
          break;
        }
        case "set_pocket_clearance": {
          const existing = state.cutouts.find(pocket => pocket.id === edit.pocketId);
          if (!existing) throw new Error("No pocket has the supplied ID.");
          const candidate: CutoutPlacement = { ...existing, clearanceMm: edit.clearanceMm };
          assertPocketOpeningSurvives(candidate, shapesById.get(existing.shapeId));
          const nextState = binReducer(state, { type: "UPDATE_CUTOUT", id: edit.pocketId, patch: { clearanceMm: edit.clearanceMm } });
          if (nextState.editError) throw new Error(nextState.editError);
          if (existing.designLink) {
            for (const updated of nextState.cutouts) {
              if (updated.id === existing.id || updated.designLink?.id !== existing.designLink.id) continue;
              assertPocketOpeningSurvives(updated, shapesById.get(updated.shapeId));
            }
          }
          state = nextState;
          break;
        }
        case "set_label_tab": {
          if (state.spec.pegBottom !== null) {
            throw new Error("Label tabs are not supported on ULTIM8 peg-bottom fixtures.");
          }
          const settings = edit.settings;
          if (settings.enabled === false) {
            if (Object.keys(settings).some(key => key !== "enabled")) {
              throw new Error("Do not pass other label-tab settings when disabling the label tab.");
            }
            state = binReducer(state, { type: "PATCH_SPEC", patch: { labelTab: null } });
            break;
          }
          if (settings.scope === "compartments" && state.spec.fill !== "none") {
            throw new Error('Sub-bin label tabs (scope: "compartments") require a hollow bin.');
          }
          const autoWall = defaultLabelTabWall(state.spec);
          const restoredSnapTab = !state.spec.labelTab ? state.spec.disabledSnapLabelTab : undefined;
          const base = state.spec.labelTab ?? restoredSnapTab ?? {
            wall: autoWall,
            autoWall: true,
            scope: state.spec.fill === "none" ? "compartments" as const : "outer" as const,
            width: "full" as const,
            recessMm: DEFAULT_LABEL_TAB_RECESS_MM,
            frontRim: true,
          };
          const wallPatch = settings.wall === undefined
            ? (restoredSnapTab && restoredSnapTab.autoWall && !restoredSnapTab.edge ? { wall: autoWall } : {})
            : settings.wall === "auto"
              ? { wall: autoWall, autoWall: true, edge: null }
              : { wall: settings.wall, autoWall: false, edge: null };
          const nextTab = {
            ...base,
            ...wallPatch,
            ...(settings.width !== undefined ? { width: settings.width } : {}),
            ...(settings.widthMm !== undefined ? { widthMm: settings.widthMm } : {}),
            ...(settings.depthMm !== undefined ? { depthMm: settings.depthMm } : {}),
            ...(settings.recessMm !== undefined ? { recessMm: settings.recessMm } : {}),
            ...(settings.frontRim !== undefined ? { frontRim: settings.frontRim } : {}),
            ...(settings.scope !== undefined ? { scope: settings.scope } : {}),
          };
          state = binReducer(state, {
            type: "PATCH_SPEC",
            patch: {
              labelTab: nextTab,
              ...(restoredSnapTab ? { disabledSnapLabelTab: undefined } : {}),
            },
          });
          break;
        }
        case "add_label": {
          if (state.spec.surfaceTexts.length >= 32) {
            throw new Error("A bin can have at most 32 surface labels.");
          }
          if (edit.surface === "bin" && state.spec.fill === "none") {
            throw new Error("Hollow bins place labels on label tabs, not the bin surface.");
          }
          const snapActive = activeSnapLabelSettings(state.spec) !== undefined;
          const wantsTab = edit.surface === "label-tab" || (edit.surface === undefined && state.spec.fill === "none");
          if (wantsTab && snapActive) {
            throw new Error("This bin uses snap-in label sockets on its label tabs; fixed surface labels cannot be placed on snap-in label tabs.");
          }
          const tabs = labelTabSurfaces(state.spec);
          if (wantsTab && tabs.length === 0) {
            throw new Error("Enable a usable label tab (set_label_tab) before adding a label-tab label.");
          }
          let labelN = 1;
          while (usedLabelIds.has(`label-${labelN}`)) labelN++;
          const labelId = `label-${labelN}`;
          const fresh = surfaceTextSchema.parse({
            id: labelId,
            ...(edit.name !== undefined ? { name: edit.name } : {}),
            text: edit.text ?? "",
            ...(edit.symbol !== undefined ? { symbol: edit.symbol } : {}),
            ...(edit.symbolRotationDeg !== undefined ? { symbolRotationDeg: edit.symbolRotationDeg } : {}),
            ...(edit.symbolSizeMm !== undefined ? { symbolSizeMm: edit.symbolSizeMm } : {}),
            ...(edit.symbolGapMm !== undefined ? { symbolGapMm: edit.symbolGapMm } : {}),
            ...(edit.surface !== undefined ? { surface: edit.surface } : {}),
            ...(edit.style !== undefined ? { style: edit.style } : {}),
            position: edit.positionMm ?? { x: 0, y: 0 },
            font: edit.font ?? "helvetiker",
            sizeMm: edit.sizeMm ?? 6,
            heightMm: edit.heightMm ?? 0.5,
            rotationDeg: edit.rotationDeg ?? 0,
          });
          // Validate glyphs and visible outline before auto-placing.
          surfaceTextOutline(fresh);
          let placed = fresh;
          if (edit.positionMm === undefined) {
            const preserveRotation = edit.rotationDeg !== undefined;
            if (wantsTab) {
              const onTab = tryPlaceSurfaceTextOnTab(state.spec, fresh, { preserveRotation });
              if (!onTab) {
                throw new Error("Could not auto-place label on a free label tab. Pass positionMm, reduce sizeMm, or free a tab.");
              }
              placed = onTab;
            } else if (edit.surface === "bin" || snapActive) {
              const onSurface = tryPlaceSurfaceTextOnSurface(state.spec, fresh, surfaceTextObstacles(state.spec, state.cutouts, shapes, state.fingerHoles));
              if (!onSurface) {
                throw new Error("Could not auto-place label on a clear area of the bin surface. Pass positionMm, reduce sizeMm, or make room.");
              }
              placed = onSurface;
            } else {
              const onTab = tryPlaceSurfaceTextOnTab(state.spec, fresh, { preserveRotation });
              const candidate = onTab ?? tryPlaceSurfaceTextOnSurface(state.spec, fresh, surfaceTextObstacles(state.spec, state.cutouts, shapes, state.fingerHoles));
              if (!candidate) {
                throw new Error("Could not auto-place label on a free label tab or clear area of the bin surface. Pass positionMm, reduce sizeMm, or make room.");
              }
              placed = candidate;
            }
          }
          const parsed = surfaceTextSchema.parse(placed);
          surfaceTextOutline(parsed);
          usedLabelIds.add(labelId);
          state = binReducer(state, {
            type: "PATCH_SPEC",
            patch: { surfaceTexts: [...state.spec.surfaceTexts, parsed] },
            historyLabel: "Add surface text",
          });
          break;
        }
        case "update_label": {
          const existing = state.spec.surfaceTexts.find(item => item.id === edit.labelId);
          if (!existing) throw new Error("No surface label has the supplied ID.");
          const settings = edit.settings;
          if (settings.surface === "bin" && state.spec.fill === "none") {
            throw new Error("Hollow bins place labels on label tabs, not the bin surface.");
          }
          if (settings.surface === "label-tab" && surfaceTextSurface(state.spec, existing) !== "label-tab" && activeSnapLabelSettings(state.spec) !== undefined) {
            throw new Error("This bin uses snap-in label sockets on its label tabs; fixed surface labels cannot be placed on snap-in label tabs.");
          }
          if (settings.surface === "label-tab" && labelTabSurfaces(state.spec).length === 0) {
            throw new Error("Enable a usable label tab (set_label_tab) before moving a label onto a label tab.");
          }
          const nextText = settings.text ?? existing.text;
          const nextFont = settings.font
            ?? (typeof existing.font === "string"
              ? existing.font
              : settings.text !== undefined
                ? await extendLocalFont(existing.font, nextText)
                : existing.font);
          const candidate = {
            ...existing,
            text: nextText,
            font: nextFont,
            ...(settings.name !== undefined ? { name: settings.name ?? undefined } : {}),
            ...(settings.symbol !== undefined ? { symbol: settings.symbol ?? undefined } : {}),
            ...(settings.symbolRotationDeg !== undefined ? { symbolRotationDeg: settings.symbolRotationDeg ?? undefined } : {}),
            ...(settings.symbolSizeMm !== undefined ? { symbolSizeMm: settings.symbolSizeMm ?? undefined } : {}),
            ...(settings.symbolGapMm !== undefined ? { symbolGapMm: settings.symbolGapMm ?? undefined } : {}),
            ...(settings.surface !== undefined ? { surface: settings.surface } : {}),
            ...(settings.style !== undefined ? { style: settings.style } : {}),
            ...(settings.positionMm !== undefined ? { position: settings.positionMm } : {}),
            ...(settings.sizeMm !== undefined ? { sizeMm: settings.sizeMm } : {}),
            ...(settings.heightMm !== undefined ? { heightMm: settings.heightMm } : {}),
            ...(settings.rotationDeg !== undefined ? { rotationDeg: settings.rotationDeg } : {}),
          };
          let parsed = surfaceTextSchema.parse(candidate);
          surfaceTextOutline(parsed);
          if (settings.surface !== undefined && settings.surface !== surfaceTextSurface(state.spec, existing) && settings.positionMm === undefined) {
            const specWithoutCurrent = {
              ...state.spec,
              surfaceTexts: state.spec.surfaceTexts.filter(item => item.id !== existing.id),
            };
            const moved = settings.surface === "label-tab"
              ? tryPlaceSurfaceTextOnTab(specWithoutCurrent, parsed, { preserveRotation: settings.rotationDeg !== undefined })
              : tryPlaceSurfaceTextOnSurface(specWithoutCurrent, parsed, surfaceTextObstacles(specWithoutCurrent, state.cutouts, shapes, state.fingerHoles));
            if (!moved) {
              throw new Error(
                settings.surface === "label-tab"
                  ? "Could not auto-place label on a free label tab. Pass positionMm, reduce sizeMm, or free a tab."
                  : "Could not auto-place label on a clear area of the bin surface. Pass positionMm, reduce sizeMm, or make room.",
              );
            }
            parsed = surfaceTextSchema.parse(moved);
            surfaceTextOutline(parsed);
          }
          state = binReducer(state, {
            type: "PATCH_SPEC",
            patch: {
              surfaceTexts: state.spec.surfaceTexts.map(item => item.id === existing.id ? parsed : item),
            },
            historyLabel: "Edit surface text",
          });
          break;
        }
        case "remove_label": {
          if (!state.spec.surfaceTexts.some(item => item.id === edit.labelId)) {
            throw new Error("No surface label has the supplied ID.");
          }
          state = binReducer(state, {
            type: "PATCH_SPEC",
            patch: {
              surfaceTexts: state.spec.surfaceTexts.filter(item => item.id !== edit.labelId),
            },
            historyLabel: "Remove surface text",
          });
          break;
        }
        case "set_label_text": {
          const label = state.spec.surfaceTexts.find(item => item.id === edit.labelId);
          if (!label) throw new Error("No surface label has the supplied ID.");
          if (label.text === edit.text) break;
          const font = typeof label.font === "string" ? label.font : await extendLocalFont(label.font, edit.text);
          const next = surfaceTextSchema.parse({ ...label, text: edit.text, font });
          surfaceTextOutline(next);
          state = binReducer(state, {
            type: "COMMIT_SURFACE_TEXT_WORDING", id: label.id, expectedText: label.text,
            expectedHistory: state.history, text: next.text, font: next.font,
          });
          break;
        }
        case "set_materials": {
          const { textColor, ...materialPatch } = edit.settings;
          if ("textColor" in edit.settings) {
            state = binReducer(state, { type: "PATCH_SPEC", patch: { textColor } });
          }
          if (Object.keys(materialPatch).length > 0) {
            state = binReducer(state, { type: "PATCH_MATERIALS", patch: materialPatch });
          }
          break;
        }
      }
      if (state.editError) throw new Error(state.editError);
    } catch (cause) {
      return {
        error: {
          index,
          message: cause instanceof Error ? cause.message : "The edit could not be applied.",
          cause,
        },
      } as const;
    }
  }
  const doc = getCommittedBinDoc(state);
  const adjustedPocketIds = doc.cutouts
    .filter(cutout => fillHeightAdjustedIds.has(cutout.id) && !sameJsonData(baselineOrExplicitDepth.get(cutout.id), pocketDepths(cutout)))
    .map(cutout => cutout.id);
  const referencedShapeIds = new Set(doc.cutouts.map(cutout => cutout.shapeId));
  const retainedShapes = shapes.filter(shape => originalShapeIds.has(shape.id) || referencedShapeIds.has(shape.id));
  const materialsChanged = !sameJsonData(baseline.materials, state.materials);
  const shapesChanged = retainedShapes.length !== project.shapes.length;
  if (sameJsonData(doc, getCommittedBinDoc(baseline)) && !materialsChanged && !shapesChanged) {
    return { project, adjustedPocketIds } as const;
  }

  // Start with the pre-batch stack so partial changes never add undo steps or
  // trim older history. Use the normal commit path for retention and undo.
  const applied = commit(baseline, doc, "Apply local automation edits", {}, materialsChanged ? state.materials : undefined);
  const result: ProjectDoc = {
    ...project,
    shapes: retainedShapes,
    ...getCommittedBinDoc(applied),
    materials: project.materials || materialsChanged ? state.materials : undefined,
    history: applied.history,
    transformOrigins: retainTransformOrigins(state.transformOrigins, applied.history.stack.map(entry => entry.doc)),
  };
  return { project: result, adjustedPocketIds } as const;
}

function reduceBin(state: BinState, action: BinAction): BinState {
  switch (action.type) {
    case "GROUP_SELECTION": {
      const group = objectGroupSchema.safeParse(action.group);
      const selection = expandGroupSelection(state, state.selection);
      if (!group.success || selection.length < 2) return state;
      const member = (kind: ObjectRef["kind"], id: string) => selection.some(ref => ref.kind === kind && ref.id === id);
      return commit(state, { spec: state.spec,
        cutouts: state.cutouts.map(c => member("pocket", c.id) ? { ...c, placementGroup: group.data } : c),
        fingerHoles: state.fingerHoles.map(h => member("finger", h.id) ? { ...h, placementGroup: group.data } : h),
      }, "Group objects", { selection });
    }
    case "UNGROUP_SELECTION": {
      const ids = new Set(state.selection.flatMap(ref => { const g = groupForRef(state, ref); return g ? [g.id] : []; }));
      if (!ids.size) return state;
      return commit(state, { spec: state.spec,
        cutouts: state.cutouts.map(c => c.placementGroup && ids.has(c.placementGroup.id) ? { ...c, placementGroup: undefined } : c),
        fingerHoles: state.fingerHoles.map(h => h.placementGroup && ids.has(h.placementGroup.id) ? { ...h, placementGroup: undefined } : h),
      }, "Ungroup objects");
    }
    case "CANCEL_PREVIEW": return state.history === action.expectedHistory
      ? { ...state, ...getCommittedBinDoc(state), pendingHistoryLabel: null } : state;
    case "SET_TEXT_TOOL": return { ...state, textTool: action.tool };
    case "SET_TEXT_SNAP": return { ...state, textSnap: action.snap };
    case "BEGIN_FIELD_EDIT": case "FIELD_VALIDITY": case "FINISH_FIELD_EDIT": case "SET_EDITING_CAPABILITY":
    case "SET_PENDING_DEPTH_DRAFT":
    case "DISMISS_POCKET_CLEARANCE": case "APPLY_POCKET_CLEARANCE": return state;
    case "PATCH_MATERIALS": return { ...state, materials: binMaterialsSchema.parse({ ...state.materials, ...action.patch }) };
    case "HYDRATE": {
      // Replace the outgoing project's entire history. Legacy projects start
      // at one baseline; saved histories retain their undo and redo branches.
      const doc = {
        spec: action.spec,
        cutouts: action.cutouts,
        fingerHoles: action.fingerHoles ?? [],
      };
      return {
        ...state,
        materials: action.materials ?? DEFAULT_BIN_MATERIALS,
        spec: doc.spec,
        cutouts: doc.cutouts,
        fingerHoles: doc.fingerHoles,
        selection: [],
        editError: null,
        selectedCutoutId: null,
        selectedPocketSection: 0,
        selectedFingerHoleId: null,
        selectedSurfaceTextId: null,
        pendingRemovalId: null,
        pendingPocketClearance: null,
        pendingDepthDrafts: {},
        clearancePromptedIds: [...new Set([
          ...doc.cutouts, ...(action.history?.stack.flatMap(entry => entry.doc.cutouts) ?? []),
          ...(action.transformOrigins?.pockets.map(origin => origin.cutout) ?? []),
        ].filter(isInclinedPocket).map(c => c.id))],
        editorMode: "placement",
        drawDepthMm: undefined,
        hydrated: true,
        pendingHistoryLabel: null,
        history: action.history ?? {
          stack: [{ doc, label: "Project opened" }],
          index: 0,
        },
      };
    }
    case "MARK_HYDRATED":
      return state.hydrated ? state : { ...state, hydrated: true };
    case "SET_ADJUST_FIXED_POCKET_DEPTHS": {
      if (action.enabled === state.spec.adjustFixedPocketDepths) return state;
      const previous = getCommittedBinDoc(state);
      const adjusted = adjustPocketsForFillHeight(previous.cutouts, previous.spec, previous.spec, action.enabled);
      if (adjusted.error !== undefined) return { ...state, editError: adjusted.error };
      return commit(state, { ...previous, spec: { ...previous.spec, adjustFixedPocketDepths: action.enabled },
        cutouts: adjusted.cutouts }, action.enabled ? "Keep pocket floors in place" : "Keep fixed pocket depths");
    }
    case "PATCH_SPEC": {
      const changesGrid = "gridX" in action.patch || "gridY" in action.patch;
      const doc = {
        spec: parseBinSpec({
          ...state.spec,
          ...action.patch,
          // Bottom edits express a user choice unless a sizing transition
          // explicitly supplies the automatic-bottom provenance.
          ...(("flatBottom" in action.patch || "pegBottom" in action.patch) && action.patch.autoFlatBottom === undefined
            ? { autoFlatBottom: false } : {}),
          ...(changesGrid && state.spec.footprint.kind === "custom" && !("footprint" in action.patch)
            ? { footprint: { kind: "rectangle" as const } }
            : {}),
        }),
        cutouts: state.cutouts,
        // Resizing back during the same gesture must recover the pre-drag dimensions.
        fingerHoles: BIN_SIZE_KEYS.some(key => key in action.patch)
          ? getCommittedBinDoc(state).fingerHoles : state.fingerHoles,
      };
      if (doc.spec.labelTab?.autoWall && !doc.spec.labelTab.edge) {
        doc.spec.labelTab = { ...doc.spec.labelTab, wall: defaultLabelTabWall(doc.spec) };
      }
      if (action.patch.surfaceTexts) {
        preserveSnapLabelLocations(state.spec, doc.spec);
        doc.spec.surfaceTexts = doc.spec.surfaceTexts.map(label =>
          afterSurfaceTextPlacementEdit(state.spec.surfaceTexts.find(previous => previous.id === label.id), label));
      } else {
        withLabelsOnTabs(state, doc.spec);
      }
      if ("fillHeightPercent" in action.patch) {
        const previous = getCommittedBinDoc(state);
        const adjusted = adjustPocketsForFillHeight(previous.cutouts, previous.spec, doc.spec, doc.spec.adjustFixedPocketDepths);
        if (adjusted.error !== undefined) return { ...state, ...(!action.transient ? previous : {}), editError: adjusted.error };
        doc.cutouts = adjusted.cutouts;
      }
      if (defaultPocketFloorThicknessMm(doc.spec) !== defaultPocketFloorThicknessMm(state.spec)) {
        const previousFloor = defaultPocketFloorThicknessMm(state.spec);
        const nextFloor = defaultPocketFloorThicknessMm(doc.spec);
        doc.cutouts = doc.cutouts.map((cutout) =>
          changeDefaultFloor(cutout, previousFloor, nextFloor),
        );
      }
      return action.transient
        ? preview(state, doc, action.historyLabel ?? specPatchLabel(action.patch))
        : commit(state, doc, action.historyLabel ?? specPatchLabel(action.patch), {}, action.materialPatch);
    }
    case "ADD_PLACED":
      return commit(
        state,
        {
          spec: withLabelsOnTabs(state, parseBinSpec({
            ...state.spec,
            gridX: action.gridX,
            gridY: action.gridY,
            ...(action.footprint ? { footprint: action.footprint } : {}),
          })),
          cutouts: [...state.cutouts, ...action.cutouts.map((cutout): CutoutPlacement => {
            const colored: CutoutPlacement = { ...cutout, colorFloorAxis: cutout.colorFloorAxis ?? "insertion" };
            return !action.preserveDepth && defaultPocketFloorThicknessMm(state.spec) !== defaultPocketFloorThicknessMm({ flatBottom: false })
              ? changeDefaultFloor(colored, defaultPocketFloorThicknessMm({ flatBottom: false }), defaultPocketFloorThicknessMm(state.spec))
              : colored;
          })],
          fingerHoles: state.fingerHoles,
        },
        action.historyLabel ??
          (action.cutouts.some(c => c.role === "hole") ? `Add ${action.cutouts.length} traced object${action.cutouts.length === 1 ? "" : "s"}` : `Add ${action.cutouts.length === 1 ? "tool pocket" : `${action.cutouts.length} tool pockets`}`),
        {
          selection: action.cutouts.at(-1) ? [{ kind: "pocket", id: action.cutouts.at(-1)!.id }] : state.selection,
          selectedCutoutId: action.cutouts.at(-1)?.id ?? state.selectedCutoutId,
          selectedFingerHoleId: null,
        },
      );
    case "UPDATE_CUTOUT": {
      const original = state.cutouts.find(c => c.id === action.id);
      // Depth-mode changes may materialize the existing floor or clear a
      // legacy anchor. Those are geometry edits, not independent group moves.
      const depthEdit = action.patch.depth !== undefined || action.patch.split !== undefined;
      const poseKeys: (keyof CutoutPlacement)[] = ["position", "rotationDeg", "tilt", "profileRotation", "placementGroup",
        ...(!depthEdit ? ["elevationMm", "zOffsetMm"] as const : [])];
      if (original?.placementGroup && poseKeys.some(key => key in action.patch && !sameJsonData(original[key], action.patch[key]))) {
        return { ...state, editError: "Use the group Move and Rotate tools, or ungroup to move this object independently." };
      }
      const edits = applyLinkedEdits(state, { cutouts: patchCutouts(state.cutouts, action.id, action.patch), fingerHoles: [] });
      if (!edits) return linkedEditError(state);
      const doc = { spec: state.spec, ...edits };
      return action.transient
        ? preview(state, doc, action.historyLabel ?? cutoutPatchLabel(action.patch))
        : commit(state, doc, action.historyLabel ?? cutoutPatchLabel(action.patch));
    }
    case "ADD_FINGER_HOLE":
      return commit(
        state,
        {
          spec: state.spec,
          cutouts: state.cutouts,
          fingerHoles: [...state.fingerHoles, clampFingerHoleToBin(action.hole, state.spec)],
        },
        "Add finger access",
        { ...selectionState([{ kind: "finger", id: action.hole.id }]) },
      );
    case "UPDATE_FINGER_HOLE": {
      const original = state.fingerHoles.find(h => h.id === action.id);
      if (original?.placementGroup && (["center", "rotationDeg", "placementGroup"] as const).some(key => key in action.patch && !sameJsonData(original[key], action.patch[key]))) {
        return { ...state, editError: "Use the group Move and Rotate tools, or ungroup to move this object independently." };
      }
      const source = state.fingerHoles.find(h => h.id === action.id);
      if (!source) return state;
      const edits = applyLinkedEdits(state, { cutouts: [], fingerHoles: [{ ...source, ...action.patch, id: source.id }] });
      if (!edits) return linkedEditError(state);
      if (["diameterMm", "lengthMm", "depthMm", "kind", "rotationDeg"].some(key => key in action.patch)) {
        edits.fingerHoles = clampLinkedFingerHoles(edits.fingerHoles, state.spec, new Set([source.id]));
      }
      const doc = { spec: state.spec, ...edits };
      return action.transient ? preview(state, doc, action.historyLabel ?? "Edit finger access") : commit(state, doc, action.historyLabel ?? "Edit finger access");
    }
    case "REMOVE_FINGER_HOLE":
      if (!state.fingerHoles.some((hole) => hole.id === action.id)) return state;
      return commit(
        state,
        {
          spec: state.spec,
          cutouts: state.cutouts,
          fingerHoles: state.fingerHoles.filter((hole) => hole.id !== action.id),
        },
        "Remove finger access",
        {
          selectedFingerHoleId:
            state.selectedFingerHoleId === action.id
              ? null
              : state.selectedFingerHoleId,
        },
      );
    case "REQUEST_REMOVE_CUTOUT":
      return state.cutouts.some((cutout) => cutout.id === action.id)
        ? { ...state, pendingRemovalId: action.id }
        : state;
    case "CANCEL_REMOVE_CUTOUT":
      return state.pendingRemovalId === null
        ? state
        : { ...state, pendingRemovalId: null };
    case "REMOVE_CUTOUT":
      if (!state.cutouts.some((cutout) => cutout.id === action.id)) return state;
      return commit(
        state,
        {
          spec: state.spec,
          cutouts: state.cutouts.filter((cutout) => cutout.id !== action.id),
          fingerHoles: state.fingerHoles,
        },
        state.cutouts.find(c => c.id === action.id)?.role === "hole" ? "Remove hole" : "Remove tool pocket",
        {
          selectedCutoutId:
            state.selectedCutoutId === action.id ? null : state.selectedCutoutId,
          pendingRemovalId: null,
        },
      );
    case "DUPLICATE_CUTOUT": {
      const source = state.cutouts.find((cutout) => cutout.id === action.id);
      if (!source) return state;
      const copy: CutoutPlacement = {
        ...source,
        name: copyNameAllocator(state, action.labels)(source.id),
        designLink: undefined,
        placementGroup: undefined,
        id: action.newId,
        // Offset so the twin is visibly a twin, not a mystery no-op.
        position: { x: source.position.x + 10, y: source.position.y - 10 },
      };
      return commit(
        state,
        {
          spec: state.spec,
          cutouts: [...state.cutouts, copy],
          fingerHoles: state.fingerHoles,
        },
        "Duplicate tool pocket",
        { ...selectionState([{ kind: "pocket", id: copy.id }]) },
      );
    }
    case "LINK_DESIGNS": {
      const ids = new Set(action.ids);
      const source = action.kind === "pocket" ? state.cutouts.find(c => c.id === action.sourceId) : state.fingerHoles.find(h => h.id === action.sourceId);
      if (!source || ids.size < 2 || !ids.has(source.id)) return state;
      const designLink = { id: action.linkId, tilt: false };
      let cutouts = state.cutouts;
      if (action.kind === "pocket" && (source as CutoutPlacement).insertionMode) {
        const legacy = cutouts.filter(c => ids.has(c.id) && !hasRigidPocket(c));
        const shapes = new Map(action.shapes?.map(shape => [shape.id, shape]));
        if (legacy.some(c => !shapes.has(c.shapeId))) {
          return { ...state, editError: "Cannot link this insertion path because a pocket outline is unavailable. Your change was not applied." };
        }
        // Insertion clearance requires a rigid pose. Resolve each old floor in
        // its original outline and orientation before adopting the shared design.
        cutouts = cutouts.map(c => legacy.includes(c) ? rigidPocket(c, shapes.get(c.shapeId)!, state.spec) : c);
      }
      const doc = action.kind === "pocket"
        ? { spec: state.spec, fingerHoles: state.fingerHoles, cutouts: cutouts.map(c => ids.has(c.id)
          ? { ...c, ...pocketDesign({ ...source as CutoutPlacement, designLink }), designLink,
            // The visible fallback belongs to this placement, not its new outline.
            ...(action.shapes?.some(shape => shape.id === c.shapeId) ? { name: pocketName(c, action.shapes.find(shape => shape.id === c.shapeId)) } : {}),
            ...((source as CutoutPlacement).profileBottom && c.profileBottom ? { profileBottom: { ...(source as CutoutPlacement).profileBottom!, elevationMm: c.profileBottom.elevationMm } } : {}) } : c) }
        : { spec: state.spec, cutouts: state.cutouts, fingerHoles: clampLinkedFingerHoles(state.fingerHoles.map(h => ids.has(h.id)
          ? { ...h, ...fingerDesign(source as FingerHole), designLink } : h), state.spec, ids) };
      return commit(state, doc, `Link ${action.kind === "pocket" ? "pocket" : "thumb-access"} designs`);
    }
    case "UNLINK_DESIGNS": {
      const ids = new Set(action.ids);
      const clear = <T extends { id: string; designLink?: { id: string; tilt: boolean } }>(items: T[]) =>
        items.map(item => ids.has(item.id) ? { ...item, designLink: undefined } : item);
      return commit(state, { spec: state.spec,
        cutouts: action.kind !== "finger" ? clear(state.cutouts) : state.cutouts,
        fingerHoles: action.kind !== "pocket" ? clear(state.fingerHoles) : state.fingerHoles }, "Make designs independent");
    }
    case "SET_LINKED_TILT": {
      // Legacy command: geometry links no longer share any orientation.
      return state;
    }
    case "DUPLICATE_LINKED": {
      const source = action.kind === "pocket" ? state.cutouts.find(c => c.id === action.id) : state.fingerHoles.find(h => h.id === action.id);
      if (!source) return state;
      const designLink = source.designLink ?? { id: action.linkId, tilt: false };
      const name = copyNameAllocator(state, action.labels)(source.id);
      let doc: BinDoc;
      let placementMessage: string | null = null;
      if (action.kind === "pocket") {
        const pocket = source as CutoutPlacement;
        const position = linkedPocketCopyPosition(state.spec, pocket, state.cutouts,
          new Map(action.shapes?.map(shape => [shape.id, shape])), state.fingerHoles);
        if (!position) placementMessage = "No clear space was found. The linked copy is on top of its source; move it or enlarge the bin.";
        doc = { spec: state.spec, fingerHoles: state.fingerHoles, cutouts: [
          ...state.cutouts.map(c => c.id === source.id ? { ...c, designLink } : c),
          { ...pocket, name, id: action.newId, designLink, placementGroup: undefined, position: position ?? { ...pocket.position } },
        ] };
      } else {
        const hole = source as FingerHole;
        doc = { spec: state.spec, cutouts: state.cutouts, fingerHoles: [
          ...state.fingerHoles.map(h => h.id === source.id ? { ...h, designLink } : h),
          { ...hole, name, id: action.newId, designLink, placementGroup: undefined, center: { x: hole.center.x + 10, y: hole.center.y - 10 } },
        ] };
      }
      return { ...commit(state, doc, "Duplicate linked design", selectionState([{ kind: action.kind, id: action.newId }])), editError: placementMessage };
    }
    case "REPLACE_LAYOUT": {
      if (action.operation === "auto-arrange" && [...state.cutouts, ...state.fingerHoles].some(object => object.placementGroup)) {
        return { ...state, editError: "Ungroup objects before auto-arranging the layout." };
      }
      const objects = rebaseLayoutGroups(state, { cutouts: action.cutouts, fingerHoles: action.fingerHoles ?? state.fingerHoles });
      if (!objects) return { ...state, editError: "Move grouped objects together when changing the layout." };
      return commit(
        state,
        {
          spec: withLabelsOnTabs(state, parseBinSpec({
            ...state.spec,
            ...action.specPatch,
            gridX: action.gridX,
            gridY: action.gridY,
            ...(action.footprint ? { footprint: action.footprint } : {}),
          })),
          ...objects,
        },
        action.historyLabel ?? "Arrange tool pockets",
        {
          selectedCutoutId: action.cutouts.some(
            (cutout) => cutout.id === state.selectedCutoutId,
          )
            ? state.selectedCutoutId
            : null,
          selectedFingerHoleId: (action.fingerHoles ?? state.fingerHoles).some(
            (hole) => hole.id === state.selectedFingerHoleId,
          )
            ? state.selectedFingerHoleId
            : null,
          pendingRemovalId: null,
        },
      );
    }
    case "UPDATE_OBJECTS": {
      const edits = applyLinkedEdits(state, action.edits, { placementOnly: action.edits.placementOnly });
      if (!edits) return linkedEditError(state);
      const doc = { spec: state.spec, ...edits };
      if (sameJsonData(doc, getCommittedBinDoc(state))) return preview(state, doc);
      return action.transient ? preview(state, doc, action.historyLabel) : commit(state, doc, action.historyLabel);
    }
    case "REMOVE_SELECTION": {
      if (!state.selection.length) return state;
      return commit(state, { spec: state.spec,
        cutouts: state.cutouts.filter(c => !state.selection.some(ref => ref.kind === "pocket" && ref.id === c.id)),
        fingerHoles: state.fingerHoles.filter(h => !state.selection.some(ref => ref.kind === "finger" && ref.id === h.id)),
      }, `Remove ${state.selection.length} objects`, { selection: [], pendingRemovalId: null });
    }
    case "DUPLICATE_SELECTION": {
      const cutouts: CutoutPlacement[] = [], fingerHoles: FingerHole[] = [];
      const selection: ObjectRef[] = [];
      const used = new Set([...state.cutouts, ...state.fingerHoles].map(o => o.id));
      const copyName = copyNameAllocator(state, action.labels);
      const frames = new Map<string, ObjectGroup>();
      const copiedGroup = (group: ObjectGroup | undefined) => {
        if (!group) return undefined;
        if (!frames.has(group.id)) frames.set(group.id, { ...group, id: crypto.randomUUID(),
          pivot: { ...group.pivot, x: group.pivot.x + 10, y: group.pivot.y - 10 },
          origin: { ...group.origin, x: group.origin.x + 10, y: group.origin.y - 10 } });
        return frames.get(group.id);
      };
      for (const { source, id } of action.ids) {
        if (used.has(id) || !state.selection.some(ref => sameObject(ref, source))) continue;
        if (source.kind === "pocket") {
          const original = state.cutouts.find(c => c.id === source.id);
          if (!original) continue;
          cutouts.push({ ...original, name: copyName(original.id), id, designLink: undefined, placementGroup: copiedGroup(original.placementGroup), position: { x: original.position.x + 10, y: original.position.y - 10 } });
        } else {
          const original = state.fingerHoles.find(h => h.id === source.id);
          if (!original) continue;
          fingerHoles.push({ ...original, name: copyName(original.id), id, designLink: undefined, placementGroup: copiedGroup(original.placementGroup), center: { x: original.center.x + 10, y: original.center.y - 10 } });
        }
        used.add(id); selection.push({ kind: source.kind, id });
      }
      if (!selection.length) return state;
      return commit(state, { spec: state.spec, cutouts: [...state.cutouts, ...cutouts], fingerHoles: [...state.fingerHoles, ...fingerHoles] },
        `Duplicate ${selection.length} objects`, { selection });
    }
    case "COMMIT_SURFACE_TEXT_WORDING": {
      const current = state.spec.surfaceTexts.find(label => label.id === action.id);
      // Selection is UI-only. Any intervening document commit, undo, redo, or
      // project replacement changes this checkpoint and supersedes the edit.
      if (state.history !== action.expectedHistory || (action.expectedEditingEpoch !== undefined && state.editingEpoch !== action.expectedEditingEpoch) || state.pendingHistoryLabel || !current || current.text !== action.expectedText) return state;
      const parsed = surfaceTextSchema.safeParse({ ...current, text: action.text, font: action.font,
        ...("symbol" in action ? { symbol: action.symbol } : {}) });
      if (!parsed.success || (parsed.data.text === current.text && parsed.data.symbol === current.symbol)) return state;
      return commit(state, {
        spec: { ...state.spec, surfaceTexts: state.spec.surfaceTexts.map(label => label.id === action.id ? parsed.data : label) },
        cutouts: state.cutouts, fingerHoles: state.fingerHoles,
      }, "Edit surface text");
    }
    case "SELECT_SURFACE_TEXT":
      return { ...changeSelection(state, [], 0, action.id), editorMode: action.id ? "placement" : state.editorMode };
    case "SET_SELECTION":
      return changeSelection(state, action.selection, 0);
    case "SELECT_CUTOUT":
    case "SELECT_FINGER_HOLE": {
      const kind = action.type === "SELECT_CUTOUT" ? "pocket" : "finger";
      const ref: ObjectRef | null = action.id ? { kind, id: action.id } : null;
      if (ref && action.additive && state.selection.some(r => sameObject(r, ref))) {
        const group = groupForRef(state, ref);
        return changeSelection(state, state.selection.filter(r => !sameObject(r, ref) && (!group || groupForRef(state, r)?.id !== group.id)), 0);
      }
      const selection = ref ? action.additive
        ? state.selection.some(r => sameObject(r, ref)) ? state.selection.filter(r => !sameObject(r, ref)) : [...state.selection, ref]
        : [ref] : state.selection.filter(r => r.kind !== kind);
      return changeSelection(state, selection,
        action.type === "SELECT_CUTOUT" ? action.section ?? (action.id === state.selectedCutoutId ? state.selectedPocketSection : 0) : 0);
    }
    case "SET_VIEW_MODE":
      return {
        ...state,
        viewMode: action.viewMode,
        editorMode: action.viewMode === "3d" ? "placement" : state.editorMode,
        drawDepthMm: action.viewMode === "3d" ? undefined : state.drawDepthMm,
      };
    case "SET_EDITOR_MODE":
      return { ...state, editorMode: action.editorMode,
        drawDepthMm: action.editorMode.startsWith("draw-") ? action.drawDepthMm : undefined };
    case "SET_GRID": {
      const spec = parseBinSpec({
        ...state.spec,
        gridX: action.gridX,
        gridY: action.gridY,
        footprint: { kind: "rectangle" },
      });
      return commit(
        state,
        { spec: withLabelsOnTabs(state, spec), cutouts: state.cutouts, fingerHoles: state.fingerHoles },
        action.historyLabel ?? "Resize bin",
      );
    }
    case "UNDO": {
      if (state.history.index <= 0) return state;
      const index = state.history.index - 1;
      return restore(state, state.history.stack[index], index);
    }
    case "REDO": {
      if (state.history.index >= state.history.stack.length - 1) return state;
      const index = state.history.index + 1;
      return restore(state, state.history.stack[index], index);
    }
    case "JUMP_TO_HISTORY":
      if (
        !Number.isInteger(action.index) ||
        action.index < 0 ||
        action.index >= state.history.stack.length ||
        action.index === state.history.index
      ) {
        return state;
      }
      return restore(state, state.history.stack[action.index], action.index);
  }
}

function restore(state: BinState, entry: BinHistoryEntry, index: number): BinState {
  const { doc } = entry;
  let materials = state.materials;
  const backwards = index < state.history.index;
  for (let step = state.history.index; step !== index; step += backwards ? -1 : 1) {
    const change = state.history.stack[backwards ? step : step + 1].materialChange;
    if (!change) continue;
    // Only restore fields changed by the command. Later independent color edits
    // to other regions must survive unrelated geometry undo/redo.
    const patch = Object.fromEntries((Object.keys(change.before) as (keyof BinMaterials)[])
      .filter(key => change.before[key] !== change.after[key])
      .map(key => [key, (backwards ? change.before : change.after)[key]]));
    materials = binMaterialsSchema.parse({ ...materials, ...patch });
  }
  return {
    ...state,
    materials,
    editError: null,
    pendingHistoryLabel: null,
    spec: doc.spec,
    cutouts: doc.cutouts,
    fingerHoles: doc.fingerHoles,
    history: { ...state.history, index },
    ...selectionState(expandGroupSelection(doc, existingSelection(state.selection, doc))),
    pendingRemovalId: null,
  };
}

export interface BinStore extends BinState {
  adjustFixedPocketDepths: boolean;
  dispatch: Dispatch<BinAction>;
  canUndo: boolean;
  canRedo: boolean;
}

const BinContext = createContext<BinStore | null>(null);

export function BinProvider({ children }: { children: ReactNode }): JSX.Element {
  const { enabled } = useExperimentalFeatures();
  const [state, rawDispatch] = useReducer(binReducer, INITIAL, (initial): BinState => {
    try { return { ...initial, experimentalEditing: enabled, viewMode: sessionStorage.getItem("pocketry:bin-view") === "2d" ? "2d" : "3d" }; }
    catch { return { ...initial, experimentalEditing: enabled }; }
  });
  const owner = useRef<string | null>(null);
  const scope = useRef<string | null>(null);
  const counter = useRef(0);
  const dispatch = useCallback<Dispatch<BinAction>>(action => {
    if (scope.current) rawDispatch({ ...action, fieldEditToken: scope.current,
      ...(["PATCH_SPEC", "UPDATE_CUTOUT", "UPDATE_FINGER_HOLE", "UPDATE_OBJECTS"].includes(action.type) ? { transient: true } : {}) } as BinAction);
    else { owner.current = null; rawDispatch(action); }
  }, []);
  useEffect(() => {
    owner.current = null;
    rawDispatch({ type: "SET_EDITING_CAPABILITY", enabled });
  }, [enabled]);
  const numericEdits = useMemo(() => ({ begin: (fieldOwner: string): NumericEditSession => {
    const token = `${fieldOwner}:${++counter.current}`;
    owner.current = token;
    rawDispatch({ type: "BEGIN_FIELD_EDIT", owner: fieldOwner, token });
    const run = (update?: () => void) => {
      scope.current = token;
      try { update?.(); } finally { scope.current = null; }
    };
    return {
      isCurrent: () => owner.current === token,
      preview: (valid, update) => {
        if (owner.current !== token) return;
        rawDispatch({ type: "FIELD_VALIDITY", valid, fieldEditToken: token });
        run(update);
      },
      commit: update => {
        if (owner.current !== token) return;
        run(update);
        rawDispatch({ type: "FINISH_FIELD_EDIT", fieldEditToken: token });
        owner.current = null;
      },
      cancel: restore => {
        if (owner.current !== token) return;
        run(restore);
        rawDispatch({ type: "FINISH_FIELD_EDIT", cancel: true, fieldEditToken: token });
        owner.current = null;
      },
    };
  } }), []);
  useEffect(() => { try { sessionStorage.setItem("pocketry:bin-view", state.viewMode); } catch { /* View preference is optional. */ } }, [state.viewMode]);
  const value = useMemo<BinStore>(
    () => ({
      ...state,
      adjustFixedPocketDepths: state.spec.adjustFixedPocketDepths,
      dispatch,
      canUndo: state.history.index > 0,
      canRedo: state.history.index < state.history.stack.length - 1,
    }),
    [state, dispatch],
  );
  return <BinContext.Provider value={value}><NumericEditContext.Provider value={numericEdits}>{children}</NumericEditContext.Provider></BinContext.Provider>;
}

export function useBin(): BinStore {
  const store = useContext(BinContext);
  if (!store) throw new Error("useBin must be used inside BinProvider");
  return store;
}
