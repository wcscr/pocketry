import { mmPerPixel } from "@shared/geometry/scale";
import { doubleSignedArea } from "@shared/geometry/rings";
import type { Outline } from "@shared/geometry/types";
import { curvesFromOutline, editCurves, sampleCurves } from "@shared/geometry/curves";
import { traceObjects } from "@/lib/gridfinity/trace-objects";
import { describe, expect, it } from "vitest";

import {
  hasPendingManualCalibration,
  initialTraceState,
  traceReducer,
  type TraceAction,
  type TraceState,
} from "./trace-store";

const ringA: Outline = [
  { outer: [{ x: 0, y: 0 }, { x: 10, y: 0 }, { x: 10, y: 10 }], holes: [] },
];
const ringB: Outline = [
  { outer: [{ x: 0, y: 0 }, { x: 20, y: 0 }, { x: 20, y: 20 }], holes: [] },
];
const ringC: Outline = [
  { outer: [{ x: 0, y: 0 }, { x: 30, y: 0 }, { x: 30, y: 30 }], holes: [] },
];

const run = (state: TraceState, ...actions: TraceAction[]): TraceState =>
  actions.reduce(traceReducer, state);

const detected = (
  outline: Outline,
): Extract<TraceAction, { type: "DETECTED" }> => ({
  type: "DETECTED",
  imageUrl: null,
  outline,
  rawOutline: outline,
  svg: "<svg/>",
  region: null,
});

it("binds a selection boundary to its detected outline and removes it for replacement imports", () => {
  const region = { x: 0, y: 0, width: 20, height: 20 };
  const before = run(initialTraceState,
    { type: "SOURCE_LOADED", imageUrl: "photo", fileName: "Tool" },
    { type: "SOURCE_READY", imageSize: { width: 100, height: 100 } },
    { type: "SET_REGION", region },
    { ...detected(ringA), imageUrl: "photo", region });
  const imported = run(before, { type: "OUTLINE_IMPORTED", outline: ringB, replace: true });
  const current = (state: TraceState) => state.history.stack[state.history.index]?.detectedRegion;
  expect(current(before)).toEqual(region);
  expect(current(imported)).toBeUndefined();
  expect(current(run(imported, { type: "UNDO" }))).toEqual(region);
  expect(current(run(before, { type: "SET_REGION", region: null }))).toBeUndefined();
});

it.each([false, true])("keeps detection evidence and settings with rotated history (aligned=%s)", aligned => {
  const firstSettings = { sensitivity: 97, boundaryMethod: "teed" as const, includeInteriorHoles: false, tolerancePx: 3, smoothing: 2 };
  const settings = { sensitivity: 128, boundaryMethod: "color" as const, includeInteriorHoles: true, tolerancePx: 1.2, smoothing: 1 };
  const detectedFirst = run(initialTraceState,
    { type: "SOURCE_LOADED", imageUrl: "photo", fileName: "Tool" },
    { type: "SOURCE_READY", imageSize: { width: 100, height: 100 } },
    { ...detected(ringA), imageUrl: "photo", settings: firstSettings });
  const first = aligned ? run(detectedFirst, { type: "ALIGN_UPRIGHT", outline: detectedFirst.outline, expectedOutline: detectedFirst.outline, radians: .1 }) : detectedFirst;
  const second = run(first, { ...detected(ringB), imageUrl: "photo", settings });
  const rotated = run(second, { type: "ROTATE_SOURCE", direction: "clockwise", naturalSize: { width: 100, height: 100 }, maxSize: { width: 100, height: 100 } });
  expect(rotated.rawOutline).not.toEqual(second.rawOutline);
  const undoneRotation = run(rotated, { type: "UNDO" });
  if (aligned) {
    expect(undoneRotation.rawOutline).toEqual(second.rawOutline); expect(undoneRotation.outline).toEqual(second.outline);
    expect(undoneRotation).toMatchObject(settings);
  } else {
    // Quarter-turn rotation transforms every legacy history frame in place.
    expect(undoneRotation.rawOutline).toEqual(undoneRotation.outline);
    expect(undoneRotation.rawOutline).not.toEqual(first.rawOutline);
    expect(undoneRotation).toMatchObject(firstSettings);
  }
  const original = run(rotated, { type: "JUMP_TO_HISTORY", index: first.history.index });
  expect(original.rawOutline).toEqual(original.outline);
  if (aligned) expect(original.rawOutline).toEqual(first.rawOutline);
  expect(original).toMatchObject(firstSettings);
  expect(run(undoneRotation, { type: "REDO" }).rawOutline).toEqual(rotated.rawOutline);
});

describe("manually added contours", () => {
  const photo = () => run(initialTraceState,
    { type: "SOURCE_LOADED", imageUrl: "photo", fileName: "tool" },
    { type: "SOURCE_READY", imageSize: { width: 800, height: 600 } },
    { type: "SET_CALIBRATION", calibration: { startX: 0, startY: 0, endX: 100, endY: 0, lengthMm: 50 } },
    { type: "SET_REGION", region: { x: 100, y: 200, width: 400, height: 200 } });

  it("appends a selected square without changing existing contours, holes, or calibration", () => {
    const outline = [{ ...ringA[0], holes: [ringB[0].outer] }, ...ringC];
    const before = run(photo(), { type: "OUTLINE_COMMITTED", outline },
      { type: "SELECT_RING", selection: { shapeIndex: 0, ringIndex: 0 } });
    const added = run(before, { type: "ADD_CONTOUR" });
    const square = added.outline[2];
    expect(square).toEqual({ outer: [
      { x: 275, y: 275 }, { x: 325, y: 275 }, { x: 325, y: 325 }, { x: 275, y: 325 },
    ], holes: [] });
    expect(doubleSignedArea(square.outer)).toBeGreaterThan(0);
    expect(added.outline.slice(0, 2)).toEqual(outline);
    expect(added.outline[0]).toBe(before.outline[0]);
    expect(added.calibration).toBe(before.calibration);
    expect(added.region).toBe(before.region);
    expect(added.imageUrl).toBe(before.imageUrl);
    expect(added.rawOutline).toBe(before.rawOutline);
    expect(added.margin).toBe(before.margin);
    expect(added.mode).toBe("edit");
    expect(added.selection).toEqual({ shapeIndex: 2, ringIndex: -1 });
    expect(added.history.index).toBe(before.history.index + 1);
    expect(added.history.stack.at(-1)).toMatchObject({
      label: "Add contour", hasManualEdits: true, refinementBase: added.outline,
    });
    expect(run(added, { type: "UNDO" }).outline).toEqual(before.outline);
    expect(run(added, { type: "UNDO" }, { type: "REDO" }).outline).toEqual(added.outline);
    const another = run(added, { type: "ADD_CONTOUR" });
    expect(another.outline).toHaveLength(4);
    expect(another.selection).toEqual({ shapeIndex: 3, ringIndex: -1 });
    expect(run(added, { type: "UNDO" }, { type: "ADD_CONTOUR" }).history.stack).toHaveLength(added.history.stack.length);
  });

  it("starts after empty detection and keeps manual work undoable after redetection", () => {
    const before = run(photo(), { ...detected([]), imageUrl: "photo" });
    const added = run(before, { type: "ADD_CONTOUR" });
    expect(added.outline[0].outer).toHaveLength(4);
    expect(run(added, { type: "UNDO" }).outline).toEqual([]);
    const redetected = run(added, { ...detected(ringA), imageUrl: "photo" });
    expect(run(redetected, { type: "UNDO" }).outline).toEqual(added.outline);
    expect(run(added, { ...detected(ringA), imageUrl: "photo", expectedOutline: before.outline })).toBe(added);
  });

  it("places the square within the visible corrected photo when the region lies outside it", () => {
    const before: TraceState = { ...photo(), region: { x: 0, y: 0, width: 20, height: 20 },
      perspectiveCorrection: { source: "template", paper: "a4",
        paperBounds: { x: 300, y: 200, width: 200, height: 300 }, showFullPhoto: false } };
    expect(run(before, { type: "ADD_CONTOUR" }).outline[0].outer).toEqual([
      { x: 375, y: 325 }, { x: 425, y: 325 }, { x: 425, y: 375 }, { x: 375, y: 375 },
    ]);
  });

  it("does not create geometry while the source or scale is unavailable or processing", () => {
    for (const state of [initialTraceState, { ...photo(), imageSize: { width: 0, height: 0 } },
      { ...photo(), processing: true }, { ...photo(), pendingAutoCalibration: photo().calibration },
      { ...photo(), mode: "calibrate" as const }, { ...photo(), mode: "perspective" as const },
      { ...photo(), draftCalibration: { startX: 1, startY: 2 } }]) {
      expect(run(state, { type: "ADD_CONTOUR" })).toBe(state);
    }
  });
});

describe("aid calibration requiring perspective correction", () => {
  const aid = { startX: 10, startY: 10, endX: 100, endY: 60, lengthMm: 85 };
  const paper = { ...aid, lengthMm: 100 };
  const pending = () => run(initialTraceState,
    { type: "SOURCE_LOADED", imageUrl: "photo", fileName: "tool" },
    { type: "AUTO_CALIBRATION_DETECTED", sourceImageUrl: "photo", source: "strip", calibration: aid,
      paperCalibration: paper, requiresPerspectiveCorrection: true,
      perspective: { source: "template", paper: "letter", points: [{ x: 0, y: 0 }, { x: 200, y: 0 }, { x: 200, y: 250 }, { x: 0, y: 250 }] } });

  it("blocks uncorrected aid acceptance while preserving an explicit paper fallback", () => {
    const state = pending();
    expect(traceReducer(state, { type: "ACCEPT_AUTO_CALIBRATION" })).toBe(state);
    expect(traceReducer(state, { type: "ACCEPT_AUTO_CALIBRATION", source: "strip" })).toBe(state);
    const accepted = traceReducer(state, { type: "ACCEPT_AUTO_CALIBRATION", source: "sheet" });
    expect(accepted.calibration).toEqual(paper);
    expect(accepted.calibrationSource).toBe("sheet");
    expect(accepted.pendingAidRequiresPerspective).toBe(false);
  });

  it("clears the restriction after correction or when the candidate is replaced", () => {
    const state = pending();
    const corrected = traceReducer(state, { type: "PERSPECTIVE_APPLIED", sourceImageUrl: "photo", imageUrl: "corrected",
      imageSize: { width: 200, height: 250 }, source: "template", paper: "letter", calibration: aid, calibrationSource: "strip" });
    expect(corrected.calibration).toEqual(aid);
    expect(corrected.pendingAidRequiresPerspective).toBe(false);
    for (const action of [{ type: "SET_MODE", mode: "calibrate" }, { type: "SET_CALIBRATION", calibration: null },
      { type: "SOURCE_LOADED", imageUrl: "replacement", fileName: "new" }] satisfies TraceAction[]) {
      expect(traceReducer(state, action).pendingAidRequiresPerspective).toBe(false);
    }
  });
});

describe("reviewing a replacement reference scale", () => {
  const manual = { startX: 13, startY: 24, endX: 410, endY: 215, lengthMm: 137 };
  const aid = { startX: 30, startY: 40, endX: 280, endY: 40, lengthMm: 85 };
  const paper = { ...aid, lengthMm: 100 };
  const existingTrace = () => run(initialTraceState,
    { type: "SOURCE_LOADED", imageUrl: "photo", fileName: "tool" },
    { type: "SOURCE_READY", imageSize: { width: 800, height: 600 } },
    { type: "SET_RULER_LENGTH", rulerLengthMm: 137 },
    { type: "SET_CALIBRATION", calibration: manual },
    { type: "SET_REGION", region: { x: 10, y: 10, width: 400, height: 300 } },
    { type: "OUTLINE_COMMITTED", outline: ringB, label: "Move contour node" });
  const propose = (state: TraceState, requiresPerspectiveCorrection = false) => traceReducer(state,
    { type: "AUTO_CALIBRATION_DETECTED", sourceImageUrl: "photo", source: "strip", calibration: aid,
      paperCalibration: paper, requiresPerspectiveCorrection,
      perspective: { source: "template", paper: "letter", points: [{ x: 0, y: 0 }, { x: 400, y: 0 }, { x: 400, y: 500 }, { x: 0, y: 500 }] } });

  it("keeps the manual ruler, physical scale, and edited contour through retry and dismissal", () => {
    const original = existingTrace();
    const pending = propose(original, true);
    for (const state of [pending, traceReducer(pending, { type: "DISMISS_AUTO_CALIBRATION" })]) {
      expect(state.calibration).toBe(original.calibration);
      expect(state.calibrationSource).toBe("manual");
      expect(state.rulerLengthMm).toBe(137);
      expect(state.outline).toBe(original.outline);
      expect(state.region).toBe(original.region);
      expect(state.history).toBe(original.history);
    }
    const dismissed = traceReducer(pending, { type: "DISMISS_AUTO_CALIBRATION" });
    expect(dismissed.pendingAutoCalibration).toBeNull();
    expect(dismissed.pendingPaperCalibration).toBeNull();
    expect(dismissed.pendingPerspective).toBeNull();
    expect(dismissed.pendingCalibrationSource).toBeNull();
    expect(dismissed.pendingAidRequiresPerspective).toBe(false);
  });

  it.each(["strip", "sheet"] as const)("replaces scale only on explicit %s acceptance without resetting edited work", (source) => {
    const original = existingTrace();
    const accepted = traceReducer(propose(original), { type: "ACCEPT_AUTO_CALIBRATION", source });
    expect(accepted.calibration).toBe(source === "strip" ? aid : paper);
    expect(accepted.calibrationSource).toBe(source);
    expect(accepted.pendingAutoCalibration).toBeNull();
    expect(accepted.outline).toBe(original.outline);
    expect(accepted.region).toBe(original.region);
    expect(accepted.history).toBe(original.history);
    expect(accepted.mode).toBe("pan");
  });

  it("keeps a completed manual draft when a proposal is dismissed", () => {
    const draft = { startX: 10, startY: 20, endX: 150, endY: 200 };
    const original = run(existingTrace(), { type: "SET_MODE", mode: "calibrate" },
      { type: "SET_DRAFT_CALIBRATION", draftCalibration: draft });
    const dismissed = traceReducer(propose(original), { type: "DISMISS_AUTO_CALIBRATION" });
    expect(dismissed.calibration).toBe(original.calibration);
    expect(dismissed.draftCalibration).toBe(draft);
    expect(dismissed.rulerLengthMm).toBe(137);
  });

  it("rotates both rulers and restores the rotated accepted ruler when the proposal is dismissed", () => {
    const original = existingTrace();
    const rotation: TraceAction = { type: "ROTATE_SOURCE", direction: "clockwise", naturalSize: { width: 800, height: 600 }, maxSize: { width: 800, height: 600 } };
    const expected = traceReducer(original, rotation);
    const dismissed = run(propose(original), rotation, { type: "DISMISS_AUTO_CALIBRATION" });
    expect(dismissed.calibration).toEqual(expected.calibration);
    expect(dismissed.outline).toEqual(expected.outline);
    expect(dismissed.history).toEqual(expected.history);
    expect(dismissed.pendingAutoCalibration).toBeNull();
  });
});

describe("contour edit selection", () => {
  it("selects the largest outer contour on entering edit mode and retains the chosen ring when toggling removal", () => {
    const outline = [ringA[0], { ...ringC[0], holes: [ringB[0].outer] }];
    let state = run(initialTraceState, detected(outline), { type: "SELECT_RING", selection: { shapeIndex: 0, ringIndex: -1 } }, { type: "SET_MODE", mode: "edit" });
    expect(state.selection).toEqual({ shapeIndex: 1, ringIndex: -1 });
    state = run(state, { type: "SELECT_RING", selection: { shapeIndex: 1, ringIndex: 0 } }, { type: "SET_MODE", mode: "remove" });
    expect(state.selection).toEqual({ shapeIndex: 1, ringIndex: 0 });
    state = run(state, { type: "SET_MODE", mode: "region" }, { type: "SET_MODE", mode: "edit" });
    expect(state.selection).toEqual({ shapeIndex: 1, ringIndex: -1 });
    expect(run(initialTraceState, { type: "SET_MODE", mode: "edit" }).selection).toBeNull();
  });

  it("keeps a valid edit selection through undo and redo, but drops a ring absent from the restored outline", () => {
    const editing = run(initialTraceState, detected(ringA), { type: "SET_MODE", mode: "edit" }, { type: "OUTLINE_COMMITTED", outline: ringB });
    expect(run(editing, { type: "UNDO" }, { type: "REDO" }).selection).toEqual({ shapeIndex: 0, ringIndex: -1 });
    const extraShape = run(editing, { type: "OUTLINE_COMMITTED", outline: [...ringB, ...ringC] }, { type: "SELECT_RING", selection: { shapeIndex: 1, ringIndex: -1 } });
    expect(run(extraShape, { type: "UNDO" }).selection).toBeNull();
  });
});

describe("undo / redo", () => {
  it("tracks manual edits independently of detection and refinement history", () => {
    const hasEdits = (state: TraceState) => state.history.stack[state.history.index].hasManualEdits === true;
    const automatic = run(initialTraceState, detected(ringA), detected(ringB),
      { type: "OUTLINE_REFINED", outline: ringC },
      { type: "MARGIN_COMMITTED", outline: ringB, margin: 1 });
    expect(hasEdits(automatic)).toBe(false);

    const edited = run(automatic, { type: "OUTLINE_COMMITTED", outline: ringA, label: "Move contour node" });
    expect(hasEdits(edited)).toBe(true);
    expect(hasEdits(traceReducer(edited, { type: "UNDO" }))).toBe(false);
    expect(hasEdits(run(edited, { type: "UNDO" }, { type: "REDO" }))).toBe(true);

    const refined = run(edited, { type: "OUTLINE_REFINED", outline: ringB },
      { type: "MARGIN_COMMITTED", outline: ringC, margin: 2 });
    expect(hasEdits(refined)).toBe(true);
    const redetected = traceReducer(refined, detected(ringB));
    expect(hasEdits(redetected)).toBe(false);
    expect(hasEdits(traceReducer(redetected, { type: "UNDO" }))).toBe(true);
  });

  it("does not replace vertices edited while a detection result was pending", () => {
    const edited = run(initialTraceState, detected(ringA),
      { type: "OUTLINE_COMMITTED", outline: ringB });
    expect(traceReducer(edited, { ...detected(ringC), expectedOutline: ringA })).toBe(edited);
  });

  it("starts with nothing to undo or redo", () => {
    expect(initialTraceState.history.index).toBe(0);
    expect(initialTraceState.history.stack).toHaveLength(1);
  });

  it("undoes a committed edit", () => {
    const state = run(
      initialTraceState,
      detected(ringA),
      { type: "OUTLINE_COMMITTED", outline: ringB },
      { type: "UNDO" },
    );
    expect(state.outline).toBe(ringA);
  });

  it("redoes after an undo", () => {
    const state = run(
      initialTraceState,
      detected(ringA),
      { type: "OUTLINE_COMMITTED", outline: ringB },
      { type: "UNDO" },
      { type: "REDO" },
    );
    expect(state.outline).toBe(ringB);
  });

  it("survives repeated edits — the bug that made undo permanently dead", () => {
    // Previously every edit reset the history to a single entry, because the
    // preview mirrored the outline and reset on prop-identity change.
    const state = run(
      initialTraceState,
      detected(ringA),
      { type: "OUTLINE_COMMITTED", outline: ringB },
      { type: "OUTLINE_COMMITTED", outline: ringC },
    );
    expect(state.history.stack).toHaveLength(3);

    const undoneOnce = traceReducer(state, { type: "UNDO" });
    expect(undoneOnce.outline).toBe(ringB);
    expect(traceReducer(undoneOnce, { type: "UNDO" }).outline).toBe(ringA);
  });

  it("treats one drag as one undo step", () => {
    // Dragging a vertex fires on every pointermove; without the distinct
    // action each frame would become its own undo entry.
    const state = run(
      initialTraceState,
      detected(ringA),
      { type: "OUTLINE_DRAGGING", outline: ringB },
      { type: "OUTLINE_DRAGGING", outline: ringC },
    );
    expect(state.history.stack).toHaveLength(1);
    expect(state.outline).toBe(ringC);
  });

  it("restores the pre-drag contour when a moved node is undone", () => {
    const committed = run(
      initialTraceState,
      detected(ringA),
      { type: "OUTLINE_DRAGGING", outline: ringB },
      { type: "OUTLINE_DRAGGING", outline: ringC },
      {
        type: "OUTLINE_COMMITTED",
        outline: ringC,
        label: "Move contour node",
      },
    );

    expect(committed.history.stack.map((entry) => entry.label)).toEqual([
      "Detected outline",
      "Move contour node",
    ]);
    expect(traceReducer(committed, { type: "UNDO" }).outline).toBe(ringA);
  });

  it("jumps directly to any named history step", () => {
    const state = run(
      initialTraceState,
      detected(ringA),
      { type: "OUTLINE_COMMITTED", outline: ringB, label: "Add contour node" },
      { type: "OUTLINE_COMMITTED", outline: ringC, label: "Remove contour node" },
      { type: "JUMP_TO_HISTORY", index: 0 },
    );
    expect(state.outline).toBe(ringA);
    expect(state.history.index).toBe(0);
    expect(traceReducer(state, { type: "REDO" }).outline).toBe(ringB);
  });

  it("discards the redo branch after a new edit", () => {
    const state = run(
      initialTraceState,
      detected(ringA),
      { type: "OUTLINE_COMMITTED", outline: ringB },
      { type: "UNDO" },
      { type: "OUTLINE_COMMITTED", outline: ringC },
    );
    expect(state.history.stack).toHaveLength(2);
    expect(traceReducer(state, { type: "REDO" }).outline).toBe(ringC);
  });

  it("is a no-op at either end", () => {
    const state = run(initialTraceState, detected(ringA));
    expect(traceReducer(state, { type: "UNDO" })).toBe(state);
    expect(traceReducer(state, { type: "REDO" })).toBe(state);
  });

  it("caps the history", () => {
    let state = run(initialTraceState, detected(ringA));
    for (let i = 0; i < 80; i++) {
      state = traceReducer(state, {
        type: "OUTLINE_COMMITTED",
        outline: [{ outer: [{ x: i, y: 0 }, { x: 1, y: 1 }, { x: 2, y: 2 }], holes: [] }],
      });
    }
    expect(state.history.stack.length).toBeLessThanOrEqual(50);
    expect(state.history.index).toBe(state.history.stack.length - 1);
  });

  it("refinement is undoable and retains the detection baseline", () => {
    const state = run(
      initialTraceState,
      detected(ringA),
      { type: "OUTLINE_REFINED", outline: ringB },
    );
    expect(state.history.stack).toHaveLength(2);
    expect(state.outline).toBe(ringB);
    expect(state.history.stack[0].outline).toBe(ringA);
    expect(traceReducer(state, { type: "UNDO" }).outline).toBe(ringA);
  });

  it("keeps margin changes in history with the edited contour", () => {
    const changed = run(
      initialTraceState,
      detected(ringA),
      { type: "OUTLINE_COMMITTED", outline: ringB, label: "Move contour node" },
      { type: "MARGIN_COMMITTED", outline: ringC, margin: 2.5 },
    );

    expect(changed.outline).toBe(ringC);
    expect(changed.margin).toBe(2.5);
    expect(changed.history.stack.map((entry) => entry.label)).toEqual([
      "Detected outline",
      "Move contour node",
      "Set contour margin to 2.5 mm",
    ]);

    const undone = traceReducer(changed, { type: "UNDO" });
    expect(undone.outline).toBe(ringB);
    expect(undone.margin).toBe(0);

    const redone = traceReducer(undone, { type: "REDO" });
    expect(redone.outline).toBe(ringC);
    expect(redone.margin).toBe(2.5);
  });
});

describe("loading a new image", () => {
  const calibration = { startX: 0, startY: 0, endX: 100, endY: 0, lengthMm: 50 };

  const dirty = run(
    initialTraceState,
    { type: "SOURCE_LOADED", imageUrl: "a", fileName: "a" },
    detected(ringA),
    { type: "SET_CALIBRATION", calibration },
    { type: "SET_REGION", region: { x: 1, y: 2, width: 3, height: 4 } },
    { type: "OUTLINE_COMMITTED", outline: ringB },
  );

  it("clears the stale ruler", () => {
    // Previously the preview was not keyed on the image URL, so the previous
    // image's ruler silently rescaled every export after the second upload.
    const state = traceReducer(dirty, {
      type: "SOURCE_LOADED",
      imageUrl: "b",
      fileName: "b",
    });
    expect(state.calibration).toBeNull();
    expect(state.region).toBeNull();
    expect(state.outline).toEqual([]);
    expect(state.history.stack).toHaveLength(1);
    expect(state.history.index).toBe(0);
  });

  it("tracks choosing the same source again as a new workflow", () => {
    const first = traceReducer(initialTraceState, {
      type: "SOURCE_LOADED",
      imageUrl: "same-image",
      fileName: "same-image",
    });
    const second = traceReducer(first, {
      type: "SOURCE_LOADED",
      imageUrl: "same-image",
      fileName: "same-image",
    });
    expect(second.sourceRevision).toBe(first.sourceRevision + 1);
  });

  it("keeps reusable settings but resets a new source to the default margin", () => {
    const configured = run(
      dirty,
      { type: "SET_SENSITIVITY", sensitivity: 90 },
      { type: "SET_MARGIN", margin: 3.5 },
      { type: "SET_EXTRUSION_HEIGHT", extrusionHeight: 22 },
    );
    const state = traceReducer(configured, {
      type: "SOURCE_LOADED",
      imageUrl: "c",
      fileName: "c",
    });
    expect(state.sensitivity).toBe(128);
    expect(state.margin).toBe(0);
    expect(state.extrusionHeight).toBe(22);
  });

  it("ignores a detection result from an image that has already been replaced", () => {
    const state = run(initialTraceState, {
      type: "SOURCE_LOADED",
      imageUrl: "new-image",
      fileName: "new",
    });
    const result = traceReducer(state, {
      type: "DETECTED",
      imageUrl: "old-image",
      outline: ringA,
      rawOutline: ringA,
      svg: "<svg/>",
      region: null,
    });
    expect(result).toBe(state);
  });

  it("tracks completed tracing and automatic calibration per source", () => {
    const loaded = run(initialTraceState, {
      type: "SOURCE_LOADED",
      imageUrl: "image-a",
      fileName: "a",
    });
    const processed = run(
      loaded,
      {
        type: "DETECTED",
        imageUrl: "image-a",
        outline: [],
        rawOutline: [],
        svg: "<svg/>",
        region: null,
      },
      { type: "AUTO_CALIBRATION_ATTEMPTED", imageUrl: "image-a" },
    );
    expect(processed.detectedImageUrl).toBe("image-a");
    expect(processed.autoCalibrationAttemptedImageUrl).toBe("image-a");

    const replaced = traceReducer(processed, {
      type: "SOURCE_LOADED",
      imageUrl: "image-b",
      fileName: "b",
    });
    expect(replaced.detectedImageUrl).toBeNull();
    expect(replaced.autoCalibrationAttemptedImageUrl).toBeNull();
  });

  it("rotates the working image, trace geometry, ruler, region, and history", () => {
    const calibration = {
      startX: 10,
      startY: 20,
      endX: 110,
      endY: 20,
      lengthMm: 50,
    };
    const ready = run(
      initialTraceState,
      { type: "SOURCE_LOADED", imageUrl: "image-a", fileName: "a" },
      { type: "SOURCE_READY", imageSize: { width: 200, height: 100 } },
      {
        type: "DETECTED",
        imageUrl: "image-a",
        outline: ringA,
        rawOutline: ringA,
        svg: "<svg/>",
        region: null,
      },
      { type: "OUTLINE_COMMITTED", outline: ringB },
      { type: "SET_CALIBRATION", calibration },
      { type: "SET_REGION", region: { x: 10, y: 20, width: 40, height: 30 } },
    );

    const clockwise = traceReducer(ready, {
      type: "ROTATE_SOURCE",
      direction: "clockwise",
      naturalSize: { width: 200, height: 100 },
      maxSize: { width: 800, height: 600 },
    });

    expect(clockwise.imageRotation).toBe(1);
    expect(clockwise.imageSize).toEqual({ width: 100, height: 200 });
    expect(clockwise.outline[0].outer).toEqual([
      { x: 100, y: 0 },
      { x: 100, y: 20 },
      { x: 80, y: 20 },
    ]);
    expect(clockwise.rawOutline[0].outer).toEqual([
      { x: 100, y: 0 },
      { x: 100, y: 10 },
      { x: 90, y: 10 },
    ]);
    expect(clockwise.calibration).toEqual({
      startX: 80,
      startY: 10,
      endX: 80,
      endY: 110,
      lengthMm: 50,
    });
    expect(clockwise.region).toEqual({ x: 50, y: 10, width: 30, height: 40 });
    expect(clockwise.history.stack[0].outline).toEqual(clockwise.rawOutline);
    expect(clockwise.history.stack[1].outline).toEqual(clockwise.outline);
    expect(clockwise.svg).toBeNull();

    const restored = traceReducer(clockwise, {
      type: "ROTATE_SOURCE",
      direction: "counterclockwise",
      naturalSize: { width: 200, height: 100 },
      maxSize: { width: 800, height: 600 },
    });
    expect(restored.imageRotation).toBe(0);
    expect(restored.imageSize).toEqual({ width: 200, height: 100 });
    expect(restored.outline).toEqual(ready.outline);
    expect(restored.rawOutline).toEqual(ready.rawOutline);
    expect(restored.calibration).toEqual(ready.calibration);
    expect(restored.region).toEqual(ready.region);
    expect(restored.history).toEqual(ready.history);
  });
});

describe("modes and calibration", () => {
  it.each(["manual", "sheet", "strip"] as const)("keeps an accepted %s scale until replacement is confirmed", calibrationSource => {
    const calibration = { startX: 0, startY: 0, endX: 100, endY: 0, lengthMm: 50 };
    const before = { ...run(initialTraceState, detected(ringA),
      { type: "SET_CALIBRATION", calibration },
      { type: "OUTLINE_COMMITTED", outline: ringB }), calibrationSource };
    const started = traceReducer(before, { type: "SET_MODE", mode: "calibrate" });
    const partial = traceReducer(started, { type: "SET_DRAFT_CALIBRATION", draftCalibration: { startX: 20, startY: 10 } });
    const draftCalibration = { startX: 20, startY: 10, endX: 80, endY: 10 };
    const completed = run(partial, { type: "SET_DRAFT_CALIBRATION", draftCalibration }, { type: "SET_MODE", mode: "pan" });
    for (const pending of [started, partial, completed]) {
      expect(hasPendingManualCalibration(pending)).toBe(true);
      expect(pending.calibration).toBe(before.calibration);
      expect(pending.calibrationSource).toBe(calibrationSource);
      expect(traceReducer(pending, { type: "SET_RULER_LENGTH", rulerLengthMm: 75 }).calibration).toBe(before.calibration);
      const cancelled = run(pending, { type: "SET_RULER_LENGTH_INPUT", value: "75" }, { type: "CANCEL_MANUAL_CALIBRATION" });
      expect(hasPendingManualCalibration(cancelled)).toBe(false);
      expect(cancelled.calibration).toBe(before.calibration);
      expect(cancelled.calibrationSource).toBe(calibrationSource);
      expect(cancelled.rulerLengthInput).toBe(String(before.rulerLengthMm));
      expect(cancelled.outline).toBe(before.outline);
      expect(cancelled.history).toBe(before.history);
    }
    const confirmed = run(completed, { type: "SET_RULER_LENGTH", rulerLengthMm: 75 },
      { type: "SET_CALIBRATION", calibration: { ...draftCalibration, lengthMm: 75 } });
    expect(confirmed.calibration).toEqual({ ...draftCalibration, lengthMm: 75 });
    expect(confirmed.calibrationSource).toBe("manual");
    expect(hasPendingManualCalibration(confirmed)).toBe(false);
  });

  it("opens manual ruler placement after upload-time calibration fails", () => {
    const loaded = run(
      initialTraceState,
      { type: "SOURCE_LOADED", imageUrl: "image-a", fileName: "a" },
      { type: "SOURCE_READY", imageSize: { width: 800, height: 600 } },
    );

    const failed = traceReducer(loaded, {
      type: "AUTO_CALIBRATION_FAILED",
      sourceImageUrl: "image-a",
    });
    expect(failed.mode).toBe("calibrate");

    const stale = traceReducer(loaded, {
      type: "AUTO_CALIBRATION_FAILED",
      sourceImageUrl: "old-image",
    });
    expect(stale.mode).toBe("pan");
  });

  it("has exactly one active mode", () => {
    // The four independent booleans this replaces could all be on at once.
    const state = run(
      initialTraceState,
      { type: "SET_MODE", mode: "edit" },
      { type: "SET_MODE", mode: "region" },
    );
    expect(state.mode).toBe("region");
  });

  it("returns to the pointer after a crop is committed", () => {
    const state = run(
      initialTraceState,
      { type: "SET_MODE", mode: "region" },
      { type: "SET_REGION", region: { x: 5, y: 6, width: 40, height: 30 } },
      { type: "REGION_COMMITTED" },
    );
    expect(state.mode).toBe("pan");
    expect(state.region).toEqual({ x: 5, y: 6, width: 40, height: 30 });
  });

  it("clears the detected contour when the detection region is cleared", () => {
    const state = run(
      initialTraceState,
      { type: "SET_REGION", region: { x: 5, y: 6, width: 40, height: 30 } },
      detected(ringA),
      { type: "OUTLINE_COMMITTED", outline: ringB },
      { type: "SET_REGION", region: null },
    );

    expect(state.region).toBeNull();
    expect(state.outline).toEqual([]);
    expect(state.rawOutline).toEqual([]);
    expect(state.svg).toBeNull();
    expect(state.detectedImageUrl).toBeNull();
    expect(state.history.stack).toEqual([
      { outline: [], label: "Start", margin: 0 },
    ]);
  });

  it("ignores a detection result from a region that was replaced", () => {
    const oldRegion = { x: 5, y: 6, width: 40, height: 30 };
    const state = run(
      initialTraceState,
      { type: "SET_REGION", region: oldRegion },
      { type: "SET_REGION", region: { x: 50, y: 60, width: 100, height: 80 } },
      {
        ...detected(ringA),
        region: oldRegion,
      },
    );

    expect(state.outline).toEqual([]);
  });

  it("abandons a half-placed ruler when leaving calibrate mode", () => {
    const state = run(
      initialTraceState,
      { type: "SET_MODE", mode: "calibrate" },
      { type: "SET_DRAFT_CALIBRATION", draftCalibration: { startX: 1, startY: 2 } },
      { type: "SET_MODE", mode: "pan" },
    );
    expect(state.draftCalibration).toBeNull();
  });

  it("keeps a draft while still in calibrate mode", () => {
    const state = run(
      initialTraceState,
      { type: "SET_MODE", mode: "calibrate" },
      { type: "SET_DRAFT_CALIBRATION", draftCalibration: { startX: 1, startY: 2 } },
    );
    expect(state.draftCalibration).toEqual({ startX: 1, startY: 2 });
  });

  it("keeps placed ruler endpoints while waiting for reference length", () => {
    const draftCalibration = {
      startX: 1,
      startY: 2,
      endX: 9,
      endY: 2,
    };
    const state = run(
      initialTraceState,
      { type: "SET_MODE", mode: "calibrate" },
      { type: "SET_DRAFT_CALIBRATION", draftCalibration },
      { type: "SET_MODE", mode: "pan" },
    );
    expect(state.mode).toBe("pan");
    expect(state.draftCalibration).toEqual(draftCalibration);
    expect(state.calibration).toBeNull();
  });

  it("clears the draft once the calibration completes", () => {
    const state = run(
      initialTraceState,
      { type: "SET_MODE", mode: "calibrate" },
      { type: "SET_DRAFT_CALIBRATION", draftCalibration: { startX: 1, startY: 2 } },
      {
        type: "SET_CALIBRATION",
        calibration: { startX: 1, startY: 2, endX: 9, endY: 2, lengthMm: 10 },
      },
    );
    expect(state.draftCalibration).toBeNull();
    expect(state.calibration?.endX).toBe(9);
    expect(hasPendingManualCalibration(state)).toBe(false);
    expect(state.calibrationSource).toBe("manual");
    expect(state.margin).toBe(0);
  });

  it("starts a fresh ruler when replacing a completed manual calibration", () => {
    const state = run(
      initialTraceState,
      {
        type: "SET_CALIBRATION",
        calibration: {
          startX: 1,
          startY: 2,
          endX: 9,
          endY: 2,
          lengthMm: 10,
        },
      },
      { type: "SET_MODE", mode: "calibrate" },
    );

    expect(state.mode).toBe("calibrate");
    expect(state.calibration?.lengthMm).toBe(10);
    expect(state.calibrationSource).toBe("manual");
    expect(state.draftCalibration).toBeNull();
  });

  it("discards completed draft endpoints when the ruler is redrawn", () => {
    const state = run(
      initialTraceState,
      { type: "SET_MODE", mode: "calibrate" },
      {
        type: "SET_DRAFT_CALIBRATION",
        draftCalibration: { startX: 1, startY: 2, endX: 9, endY: 2 },
      },
      { type: "SET_MODE", mode: "pan" },
      { type: "SET_MODE", mode: "calibrate" },
    );

    expect(state.mode).toBe("calibrate");
    expect(state.draftCalibration).toBeNull();
  });

  it("holds a sheet-detected scale for explicit acceptance", () => {
    const sourceImageUrl = "data:image/png;base64,source";
    const calibration = {
      startX: 0,
      startY: 0,
      endX: 100,
      endY: 0,
      lengthMm: 50,
    };
    const pending = run(
      initialTraceState,
      { type: "SOURCE_LOADED", imageUrl: sourceImageUrl, fileName: "source" },
      { type: "AUTO_CALIBRATION_DETECTED", sourceImageUrl, calibration },
    );
    expect(pending.calibration).toBeNull();
    expect(pending.pendingAutoCalibration).toBe(calibration);
    expect(pending.calibrationSource).toBeNull();

    const accepted = traceReducer(pending, { type: "ACCEPT_AUTO_CALIBRATION" });
    expect(accepted.calibration).toBe(calibration);
    expect(accepted.pendingAutoCalibration).toBeNull();
    expect(accepted.calibrationSource).toBe("sheet");
    expect(accepted.margin).toBe(0);
  });

  it("rejects a late automatic calibration from a replaced image", () => {
    const imageA = "data:image/png;base64,image-a";
    const imageB = "data:image/png;base64,image-b";
    const replaced = run(
      initialTraceState,
      { type: "SOURCE_LOADED", imageUrl: imageA, fileName: "image-a" },
      { type: "SOURCE_LOADED", imageUrl: imageB, fileName: "image-b" },
    );
    const stale = traceReducer(replaced, {
      type: "AUTO_CALIBRATION_DETECTED",
      sourceImageUrl: imageA,
      calibration: {
        startX: 10,
        startY: 10,
        endX: 90,
        endY: 90,
        lengthMm: 250,
      },
    });

    expect(stale).toBe(replaced);
    expect(stale.imageUrl).toBe(imageB);
    expect(stale.pendingAutoCalibration).toBeNull();
    expect(stale.pendingPerspective).toBeNull();
  });

  it("manual calibration replaces a pending sheet candidate", () => {
    const sourceImageUrl = "data:image/png;base64,source";
    const detected = {
      startX: 0,
      startY: 0,
      endX: 100,
      endY: 0,
      lengthMm: 50,
    };
    const manual = { ...detected, lengthMm: 75 };
    const state = run(
      initialTraceState,
      { type: "SOURCE_LOADED", imageUrl: sourceImageUrl, fileName: "source" },
      { type: "AUTO_CALIBRATION_DETECTED", sourceImageUrl, calibration: detected },
      { type: "SET_CALIBRATION", calibration: manual },
    );
    expect(state.calibration).toBe(manual);
    expect(state.pendingAutoCalibration).toBeNull();
    expect(state.calibrationSource).toBe("manual");
    expect(state.margin).toBe(0);
  });

  it("removes a pending automatic ruler when manual placement begins", () => {
    const sourceImageUrl = "data:image/png;base64,source";
    const detected = {
      startX: 0,
      startY: 0,
      endX: 100,
      endY: 0,
      lengthMm: 50,
    };
    const state = run(
      initialTraceState,
      { type: "SOURCE_LOADED", imageUrl: sourceImageUrl, fileName: "source" },
      { type: "AUTO_CALIBRATION_DETECTED", sourceImageUrl, calibration: detected },
      { type: "SET_MODE", mode: "calibrate" },
    );

    expect(state.mode).toBe("calibrate");
    expect(state.pendingAutoCalibration).toBeNull();
    expect(state.calibration).toBeNull();
  });

  it("collects four manual perspective corners and keeps them editable", () => {
    const points = [
      { x: 10, y: 10 },
      { x: 90, y: 12 },
      { x: 88, y: 90 },
      { x: 12, y: 88 },
    ];
    const selected = run(
      initialTraceState,
      { type: "START_PERSPECTIVE_SELECTION" },
      ...points.map((point) => ({
        type: "ADD_PERSPECTIVE_POINT" as const,
        point,
      })),
    );

    expect(selected.manualPerspectivePoints).toEqual(points);
    expect(selected.mode).toBe("pan");

    const adjusted = traceReducer(selected, {
      type: "SET_PERSPECTIVE_POINTS",
      points: [{ x: 8, y: 8 }, ...points.slice(1)],
    });
    expect(adjusted.manualPerspectivePoints[0]).toEqual({ x: 8, y: 8 });
  });

  it("applies a reversible metric perspective correction", () => {
    const loaded = run(
      initialTraceState,
      {
        type: "SOURCE_LOADED",
        imageUrl: "data:image/png;base64,original",
        fileName: "tool",
      },
      { type: "SOURCE_READY", imageSize: { width: 800, height: 600 } },
    );
    const calibration = {
      startX: 0,
      startY: 0,
      endX: 420,
      endY: 594,
      lengthMm: Math.hypot(210, 297),
    };
    const corrected = traceReducer(loaded, {
      type: "PERSPECTIVE_APPLIED",
      sourceImageUrl: "data:image/png;base64,original",
      imageUrl: "data:image/png;base64,corrected",
      imageSize: { width: 421, height: 595 },
      calibration,
      source: "manual",
      paper: "a4",
    });

    expect(corrected.imageUrl).toContain("corrected");
    expect(corrected.perspectiveOriginalImageUrl).toContain("original");
    expect(corrected.perspectiveCorrection).toEqual({
      source: "manual",
      paper: "a4",
    });
    expect(corrected.calibration).toBe(calibration);
    expect(corrected.calibrationSource).toBe("sheet");
    expect(corrected.mode).toBe("region");

    const rotatedCorrected = traceReducer(corrected, {
      type: "ROTATE_SOURCE",
      direction: "clockwise",
      naturalSize: { width: 421, height: 595 },
      maxSize: { width: 1600, height: 1600 },
    });
    const restored = traceReducer(rotatedCorrected, {
      type: "RESTORE_PERSPECTIVE_SOURCE",
    });
    expect(restored.imageUrl).toContain("original");
    expect(restored.perspectiveOriginalImageUrl).toBeNull();
    expect(restored.perspectiveCorrection).toBeNull();
    expect(restored.calibration).toBeNull();
    expect(restored.imageRotation).toBe(1);
    expect(restored.autoCalibrationAttemptedImageUrl).toBe(restored.imageUrl);
  });

  it("corrects perspective without accepting paper scale or keeping old geometry", () => {
    const calibration = { startX: 0, startY: 0, endX: 100, endY: 0, lengthMm: 50 };
    const loaded = run(
      initialTraceState,
      { type: "SOURCE_LOADED", imageUrl: "original", fileName: "tool" },
      { type: "SOURCE_READY", imageSize: { width: 800, height: 600 } },
      { type: "SET_CALIBRATION", calibration },
      { type: "SET_REGION", region: { x: 10, y: 10, width: 100, height: 100 } },
    );
    const corrected = traceReducer(loaded, {
      type: "PERSPECTIVE_APPLIED",
      sourceImageUrl: "original",
      imageUrl: "corrected",
      imageSize: { width: 865, height: 1119 },
      calibration: null,
      source: "template",
      paper: "letter",
      template: "letter-experimental",
    });

    expect(corrected.mode).toBe("calibrate");
    expect(corrected.calibration).toBeNull();
    expect(corrected.calibrationSource).toBeNull();
    expect(corrected.pendingAutoCalibration).toBeNull();
    expect(corrected.pendingPerspective).toBeNull();
    expect(corrected.draftCalibration).toBeNull();
    expect(corrected.region).toBeNull();
    expect(corrected.outline).toEqual([]);
    expect(corrected.autoCalibrationAttemptedImageUrl).toBe("corrected");
    expect(corrected.perspectiveOriginalImageUrl).toBe("original");
    expect(corrected.perspectiveCorrection?.template).toBe("letter-experimental");

    const scaled = traceReducer(corrected, { type: "SET_CALIBRATION", calibration });
    expect(scaled.calibration).toBe(calibration);
    expect(scaled.calibrationSource).toBe("manual");
    expect(scaled.perspectiveCorrection).toEqual(corrected.perspectiveCorrection);
    const restored = traceReducer(scaled, { type: "RESTORE_PERSPECTIVE_SOURCE" });
    expect(restored.imageUrl).toBe("original");
    expect(restored.calibration).toBeNull();
  });

  it.each([true, false])("rejects a late perspective correction from a replaced image (paper scale: %s)", (usePaperScale) => {
    const imageA = "data:image/png;base64,image-a";
    const imageB = "data:image/png;base64,image-b";
    const replaced = run(
      initialTraceState,
      { type: "SOURCE_LOADED", imageUrl: imageA, fileName: "image-a" },
      { type: "SOURCE_LOADED", imageUrl: imageB, fileName: "image-b" },
    );
    const stale = traceReducer(replaced, {
      type: "PERSPECTIVE_APPLIED",
      sourceImageUrl: imageA,
      imageUrl: "data:image/png;base64,corrected-a",
      imageSize: { width: 421, height: 595 },
      calibration: usePaperScale ? { startX: 0, startY: 0, endX: 420, endY: 594, lengthMm: 250 } : null,
      source: "template",
      paper: "a4",
    });

    expect(stale).toBe(replaced);
    expect(stale.imageUrl).toBe(imageB);
    expect(stale.calibration).toBeNull();
  });

  it("preserves a chosen margin when the scale is replaced", () => {
    const calibration = {
      startX: 0,
      startY: 0,
      endX: 100,
      endY: 0,
      lengthMm: 50,
    };
    const state = run(
      initialTraceState,
      { type: "SET_CALIBRATION", calibration },
      { type: "SET_MARGIN", margin: 2.5 },
      { type: "SET_CALIBRATION", calibration: { ...calibration, lengthMm: 75 } },
    );
    expect(state.margin).toBe(2.5);
  });

  it("preserves an explicit zero margin when the scale is replaced", () => {
    const calibration = {
      startX: 0,
      startY: 0,
      endX: 100,
      endY: 0,
      lengthMm: 50,
    };
    const state = run(
      initialTraceState,
      { type: "SET_CALIBRATION", calibration },
      { type: "SET_MARGIN", margin: 0 },
      { type: "SET_CALIBRATION", calibration: { ...calibration, lengthMm: 75 } },
    );
    expect(state.margin).toBe(0);
  });

  it("updates mm/px when a completed manual ruler length changes", () => {
    const calibration = {
      startX: 0,
      startY: 0,
      endX: 100,
      endY: 0,
      lengthMm: 50,
    };
    const state = run(
      initialTraceState,
      { type: "SET_CALIBRATION", calibration },
      { type: "SET_RULER_LENGTH", rulerLengthMm: 75 },
    );

    expect(state.rulerLengthMm).toBe(75);
    expect(state.calibration?.lengthMm).toBe(75);
    expect(mmPerPixel(state.calibration)).toBe(0.75);
  });

  it("does not overwrite an accepted calibration-sheet scale", () => {
    const sourceImageUrl = "data:image/png;base64,source";
    const calibration = {
      startX: 0,
      startY: 0,
      endX: 100,
      endY: 0,
      lengthMm: 50,
    };
    const state = run(
      initialTraceState,
      { type: "SOURCE_LOADED", imageUrl: sourceImageUrl, fileName: "source" },
      { type: "AUTO_CALIBRATION_DETECTED", sourceImageUrl, calibration },
      { type: "ACCEPT_AUTO_CALIBRATION" },
      { type: "SET_RULER_LENGTH", rulerLengthMm: 75 },
    );

    expect(state.rulerLengthMm).toBe(75);
    expect(state.calibration?.lengthMm).toBe(50);
    expect(mmPerPixel(state.calibration)).toBe(0.5);
  });

  it("retains the margin preference when scale is cleared", () => {
    const calibration = {
      startX: 0,
      startY: 0,
      endX: 100,
      endY: 0,
      lengthMm: 50,
    };
    const state = run(
      initialTraceState,
      { type: "SET_CALIBRATION", calibration },
      { type: "SET_MARGIN", margin: 2.5 },
      { type: "SET_CALIBRATION", calibration: null },
    );
    expect(state.calibration).toBeNull();
    expect(state.margin).toBe(2.5);
  });
});

describe("selection", () => {
  it("clears when a new detection lands", () => {
    const state = run(
      initialTraceState,
      detected(ringA),
      { type: "SELECT_RING", selection: { shapeIndex: 0, ringIndex: -1 } },
      detected(ringB),
    );
    expect(state.selection).toBeNull();
  });

  it("clears on undo, since the ring may no longer exist", () => {
    const state = run(
      initialTraceState,
      detected(ringA),
      { type: "OUTLINE_COMMITTED", outline: ringB },
      { type: "SELECT_RING", selection: { shapeIndex: 0, ringIndex: -1 } },
      { type: "UNDO" },
    );
    expect(state.selection).toBeNull();
  });
});


describe("reference strip scale", () => {
  it("rotates both candidate rulers and clears the paper alternative on replacement or manual selection", () => {
    const calibration = { startX: 20, startY: 30, endX: 180, endY: 30, lengthMm: 85 };
    const paperCalibration = { startX: 10, startY: 10, endX: 500, endY: 580, lengthMm: 250 };
    const pending = run(initialTraceState,
      { type: "SOURCE_LOADED", imageUrl: "both", fileName: "both" },
      { type: "SOURCE_READY", imageSize: { width: 800, height: 600 } },
      { type: "AUTO_CALIBRATION_DETECTED", sourceImageUrl: "both", source: "strip", calibration, paperCalibration });
    const rotated = traceReducer(pending, { type: "ROTATE_SOURCE", direction: "clockwise",
      naturalSize: { width: 800, height: 600 }, maxSize: { width: 800, height: 600 } });
    expect(rotated.pendingPaperCalibration).not.toEqual(paperCalibration);
    expect(rotated.pendingPaperCalibration?.lengthMm).toBe(250);
    expect(rotated.pendingAutoCalibration?.lengthMm).toBe(85);
    expect(traceReducer(pending, { type: "SET_MODE", mode: "calibrate" }).pendingPaperCalibration).toBeNull();
    expect(traceReducer(pending, { type: "SOURCE_LOADED", imageUrl: "new", fileName: "new" }).pendingPaperCalibration).toBeNull();
    const applied = traceReducer(pending, { type: "PERSPECTIVE_APPLIED", sourceImageUrl: "both", imageUrl: "corrected",
      imageSize: { width: 841, height: 1189 }, source: "template", paper: "a4", calibration, calibrationSource: "strip" });
    expect(applied.calibrationSource).toBe("strip");
    expect(applied.pendingPaperCalibration).toBeNull();
    const restored = traceReducer(applied, { type: "RESTORE_PERSPECTIVE_SOURCE" });
    expect(restored.imageUrl).toBe("both");
    expect(restored.calibration).toBeNull();
    expect(restored.pendingPaperCalibration).toBeNull();
  });
  it("preserves the source through acceptance and rotation; clears it with manual calibration or replacement", () => {
    const imageUrl = "strip-photo";
    const calibration = { startX: 20, startY: 30, endX: 180, endY: 30, lengthMm: 80 };
    const pending = run(initialTraceState,
      { type: "SOURCE_LOADED", imageUrl, fileName: "strip" },
      { type: "SOURCE_READY", imageSize: { width: 800, height: 600 } },
      { type: "AUTO_CALIBRATION_DETECTED", sourceImageUrl: imageUrl, calibration, source: "strip" });
    expect(pending.pendingCalibrationSource).toBe("strip");
    expect(pending.calibration).toBeNull();
    expect(pending.pendingPerspective).toBeNull();
    const accepted = traceReducer(pending, { type: "ACCEPT_AUTO_CALIBRATION" });
    expect(accepted.calibrationSource).toBe("strip");
    expect(accepted.pendingCalibrationSource).toBeNull();
    const rotated = traceReducer(accepted, { type: "ROTATE_SOURCE", direction: "clockwise", naturalSize: { width: 800, height: 600 }, maxSize: { width: 800, height: 600 } });
    expect(rotated.calibrationSource).toBe("strip");
    expect(rotated.calibration?.lengthMm).toBe(80);
    expect(traceReducer(accepted, { type: "SET_RULER_LENGTH", rulerLengthMm: 100 }).calibration?.lengthMm).toBe(80);
    expect(traceReducer(pending, { type: "SET_MODE", mode: "calibrate" }).pendingCalibrationSource).toBeNull();
    const manual = traceReducer(pending, { type: "SET_CALIBRATION", calibration });
    expect(manual.pendingCalibrationSource).toBeNull();
    expect(manual.calibrationSource).toBe("manual");
    const replaced = traceReducer(accepted, { type: "SOURCE_LOADED", imageUrl: "new", fileName: "new" });
    expect(replaced.calibrationSource).toBeNull();
    expect(replaced.pendingCalibrationSource).toBeNull();
    expect(traceReducer(replaced, { type: "AUTO_CALIBRATION_DETECTED", sourceImageUrl: imageUrl, calibration, source: "strip" })).toBe(replaced);
  });
});

it("edits a shared retained contour once across overlapping Trace pockets and undo", () => {
  const hole = [{ x: 2, y: 2 }, { x: 2, y: 4 }, { x: 4, y: 4 }, { x: 4, y: 2 }];
  const outline = [{ ...ringA[0], holes: [hole] }, { ...ringB[0], holes: [hole] }];
  let state = run(initialTraceState, detected(outline), { type: "SELECT_RING", selection: { shapeIndex: 0, ringIndex: 0 } });
  const changed = hole.map(p => ({ x: p.x + 1, y: p.y }));
  state = run(state, { type: "OUTLINE_DRAGGING", outline: [{ ...outline[0], holes: [changed] }, outline[1]] });
  expect(state.outline.map(s => s.holes[0])).toEqual([changed, changed]);
  state = run(state, { type: "OUTLINE_COMMITTED", outline: state.outline });
  expect(run(state, { type: "UNDO" }).outline).toEqual(outline);
});

function overlappingPocketsWithSharedHole(): Outline {
  const hole = [{ x: 3, y: 3 }, { x: 3, y: 5 }, { x: 5, y: 5 }, { x: 5, y: 3 }];
  return [
    { outer: [{ x: 0, y: 0 }, { x: 12, y: 0 }, { x: 12, y: 12 }, { x: 0, y: 12 }], holes: [hole] },
    { outer: [{ x: 1, y: 1 }, { x: 14, y: 1 }, { x: 14, y: 14 }, { x: 1, y: 14 }],
      holes: [[hole[2], hole[1], hole[0], hole[3]]] }, // Same hole, different start and winding.
  ];
}

it("commits automatically fitted curves and their clean baseline as one detection Undo step", () => {
  const region = { x: 0, y: 0, width: 100, height: 100 };
  const before = run(initialTraceState,
    { type: "SOURCE_LOADED", imageUrl: "photo", fileName: "Tool" },
    { type: "SET_REGION", region }, { type: "OUTLINE_COMMITTED", outline: ringA });
  const curves = editCurves(curvesFromOutline(ringA), { shapeIndex: 0, ringIndex: -1 },
    { kind: "bend", index: 0, t: .5, delta: { x: 0, y: -1 } });
  const outline = sampleCurves(curves, .25);
  const autoSimplification = { source: curvesFromOutline(ringA), allowance: .2, unitsPerUnit: .25, unit: "mm" as const };
  const after = run(before, { type: "DETECTED", imageUrl: "photo", expectedOutline: before.outline,
    outline, rawOutline: ringA, curves, autoSimplification, refinementBase: outline, svg: "", region });
  expect(after.curves).toEqual(curves);
  expect(after.history.index).toBe(before.history.index + 1);
  expect(after.history.stack[after.history.index]).toMatchObject({ curves, autoSimplification, refinementBase: outline, hasManualEdits: false });
  expect(after.rawOutline).toEqual(ringA);
  expect(run(after, { type: "UNDO" }).outline).toEqual(before.outline);
  expect(run(after, { type: "UNDO" }, { type: "REDO" }).curves).toEqual(curves);
  const redone = run(after, { type: "UNDO" }, { type: "REDO" });
  expect(redone.history.stack[redone.history.index].autoSimplification).toEqual(autoSimplification);
});

it.each([false, true])("keeps a bent shared hole as one exclusion with Undo (already native: %s)", native => {
  const outline = overlappingPocketsWithSharedHole();
  const detectedState = run(initialTraceState, detected(outline));
  const before = native ? run(detectedState, {
    type: "CURVES_COMMITTED", curves: curvesFromOutline(outline), label: "Enable curves",
  }) : detectedState;
  const bent = editCurves(before.curves ?? curvesFromOutline(before.outline), { shapeIndex: 0, ringIndex: 0 },
    { kind: "bend", index: 0, t: 0.5, delta: { x: -.5, y: 0 } });
  const after = run(before, { type: "CURVES_COMMITTED", curves: bent, label: "Bend shared hole" });
  expect(after.curves![0].holes[0]).toEqual(after.curves![1].holes[0]);
  expect(after.outline[0].holes[0]).toEqual(after.outline[1].holes[0]);
  expect(traceObjects(after.outline, after.curves).filter(s => s.role === "hole")).toHaveLength(1);
  expect(after.history.index).toBe(before.history.index + 1);
  expect(run(after, { type: "UNDO" }).curves).toEqual(before.curves);
  expect(run(after, { type: "UNDO" }, { type: "REDO" }).curves).toEqual(after.curves);
});

it("adds a contour after native-curve editing without losing handles or history", () => {
  const photo = run(initialTraceState,
    { type: "SOURCE_LOADED", imageUrl: "photo", fileName: "tool" },
    { type: "SOURCE_READY", imageSize: { width: 800, height: 600 } }, detected(ringA));
  const curves = editCurves(curvesFromOutline(ringA), { shapeIndex: 0, ringIndex: -1 },
    { kind: "bend", index: 0, t: 0.5, delta: { x: 0, y: -1 } });
  const before = run(photo, { type: "CURVES_COMMITTED", curves, label: "Bend edge" });
  const after = run(before, { type: "ADD_CONTOUR" });
  expect(after.outline).toHaveLength(2);
  expect(after.curves).toHaveLength(2);
  expect(after.curves![0]).toEqual(before.curves![0]);
  expect(after.curves![1].outer).toHaveLength(4);
  expect(after.curves![1].outer.every(a => !a.in && !a.out)).toBe(true);
  expect(after.selection).toEqual({ shapeIndex: 1, ringIndex: -1 });
  expect(after.history.index).toBe(before.history.index + 1);
  expect(run(after, { type: "UNDO" }).curves).toEqual(before.curves);
  expect(run(after, { type: "UNDO" }, { type: "REDO" }).curves).toEqual(after.curves);
});

it("synchronizes a shared hole moved by point selection without a selected ring", () => {
  const outline = overlappingPocketsWithSharedHole();
  const before = run(initialTraceState, detected(outline), { type: "SELECT_RING", selection: null });
  const moved = before.outline[0].holes[0].map(p => ({ ...p, x: p.x + 1 }));
  const after = run(before, { type: "OUTLINE_COMMITTED", outline: [{ ...before.outline[0], holes: [moved] }, before.outline[1]] });
  expect(after.outline[1].holes[0]).toEqual(moved);
  expect(traceObjects(after.outline).filter(s => s.role === "hole")).toHaveLength(1);
});

it.each(["outline", "raw", "margin", "region", "calibration", "source", "processing"])("rejects a detected-outline replacement after %s changes", change => {
  const before = run(initialTraceState, { ...detected(ringB), rawOutline: ringA });
  const action: TraceAction = { type: "USE_DETECTED_OUTLINE", outline: ringA,
    expected: { outline: before.outline, rawOutline: before.rawOutline, margin: before.margin,
      calibration: before.calibration, region: before.region, sourceRevision: before.sourceRevision } };
  const next = { ...before,
    ...(change === "outline" ? { outline: ringC } : {}),
    ...(change === "raw" ? { rawOutline: ringC } : {}),
    ...(change === "margin" ? { margin: 1 } : {}),
    ...(change === "region" ? { region: { x: 1, y: 1, width: 10, height: 10 } } : {}),
    ...(change === "calibration" ? { calibration: { startX: 0, startY: 0, endX: 10, endY: 0, lengthMm: 5 } } : {}),
    ...(change === "source" ? { sourceRevision: before.sourceRevision + 1 } : {}),
    ...(change === "processing" ? { processing: true } : {}),
  };
  expect(traceReducer(next, action)).toBe(next);
});

describe("OUTLINE_IMPORTED", () => {
  const photo = (): TraceState => run(initialTraceState,
    { type: "SOURCE_LOADED", imageUrl: "photo", fileName: "tool" },
    { type: "SOURCE_READY", imageSize: { width: 800, height: 600 } });
  /** A pocket with a hole and a second part, already normalized and placed in working pixels. */
  const imported: Outline = [
    { outer: [{ x: 100, y: 100 }, { x: 300, y: 100 }, { x: 300, y: 250 }, { x: 100, y: 250 }],
      holes: [[{ x: 150, y: 150 }, { x: 150, y: 200 }, { x: 200, y: 200 }, { x: 200, y: 150 }]] },
    { outer: [{ x: 400, y: 100 }, { x: 450, y: 100 }, { x: 450, y: 150 }], holes: [] },
  ];

  it("adds beside the current outline as one edit and opens it for editing", () => {
    const before = run(photo(), { ...detected(ringA), imageUrl: "photo" });
    const after = run(before, { type: "OUTLINE_IMPORTED", outline: imported, replace: false });
    expect(after.outline).toEqual([...ringA, ...imported]);
    expect(after.outline[0]).toBe(before.outline[0]);
    expect(after.mode).toBe("edit");
    expect(after.selection).toEqual({ shapeIndex: 1, ringIndex: -1 });
    expect(after.history.index).toBe(before.history.index + 1);
    expect(after.history.stack[after.history.index]).toMatchObject({ label: "Import outline", hasManualEdits: true, refinementBase: after.outline });
    expect(run(after, { type: "UNDO" }).outline).toBe(before.outline);
    expect(run(after, { type: "UNDO" }, { type: "REDO" }).outline).toEqual(after.outline);
  });

  it("replaces the outline together with the estimated-edge regions of the detection it replaces", () => {
    const estimated = [[{ x: 1, y: 1 }, { x: 5, y: 1 }, { x: 5, y: 5 }]];
    const before = run(photo(), { ...detected(ringA), imageUrl: "photo", estimatedEdgeRegions: estimated });
    expect(before.estimatedEdgeRegions).toEqual(estimated);
    const after = run(before, { type: "OUTLINE_IMPORTED", outline: imported, replace: true });
    expect(after.outline).toEqual(imported);
    expect(after.estimatedEdgeRegions).toEqual([]);
    expect(after.selection).toEqual({ shapeIndex: 0, ringIndex: -1 });
    expect(after.history.stack[after.history.index].label).toBe("Replace outline with import");
    const undone = run(after, { type: "UNDO" });
    expect(undone.outline).toBe(before.outline);
    expect(undone.estimatedEdgeRegions).toEqual(estimated);
    expect(run(undone, { type: "REDO" })).toMatchObject({ outline: imported, estimatedEdgeRegions: [] });
  });

  it("labels a first import plainly, even when asked to replace", () => {
    const after = run(photo(), { type: "OUTLINE_IMPORTED", outline: imported, replace: true });
    expect(after.history.stack.map(entry => entry.label)).toEqual(["Start", "Import outline"]);
  });

  it("never pairs an imported hole with a shared hole of the outline it replaces", () => {
    // Same structure as the outline being replaced: two pockets with one hole each.
    const before = run(photo(), { ...detected(overlappingPocketsWithSharedHole()), imageUrl: "photo" });
    const replacement: Outline = [
      { outer: imported[0].outer, holes: imported[0].holes },
      { outer: [{ x: 400, y: 100 }, { x: 600, y: 100 }, { x: 600, y: 300 }, { x: 400, y: 300 }],
        holes: [[{ x: 450, y: 150 }, { x: 450, y: 200 }, { x: 500, y: 200 }, { x: 500, y: 150 }]] },
    ];
    const after = run(before, { type: "OUTLINE_IMPORTED", outline: replacement, replace: true });
    expect(after.outline).toEqual(replacement);
    expect(after.outline[1].holes[0]).not.toEqual(after.outline[0].holes[0]);
  });

  it("joins editable curves as straight anchors that sample back to the imported points", () => {
    const curves = editCurves(curvesFromOutline(ringA), { shapeIndex: 0, ringIndex: -1 },
      { kind: "bend", index: 0, t: 0.5, delta: { x: 0, y: -1 } });
    const before = run(photo(), { ...detected(ringA), imageUrl: "photo" }, { type: "CURVES_COMMITTED", curves, label: "Bend edge" });

    const added = run(before, { type: "OUTLINE_IMPORTED", outline: imported, replace: false });
    expect(added.curves).toHaveLength(3);
    expect(added.curves![0]).toEqual(before.curves![0]);
    expect(added.curves!.slice(1).every(shape => [shape.outer, ...shape.holes].every(ring => ring.every(a => !a.in && !a.out)))).toBe(true);
    expect(added.outline.slice(1)).toEqual(imported);
    expect(added.selection).toEqual({ shapeIndex: 1, ringIndex: -1 });
    expect(added.history.index).toBe(before.history.index + 1);
    expect(run(added, { type: "UNDO" }).curves).toEqual(before.curves);

    const replaced = run(before, { type: "OUTLINE_IMPORTED", outline: imported, replace: true });
    expect(replaced.outline).toEqual(imported);
    expect(replaced.curves).toEqual(curvesFromOutline(imported));
    expect(replaced.history.index).toBe(before.history.index + 1);
    expect(run(replaced, { type: "UNDO" })).toMatchObject({ curves: before.curves, outline: before.outline });
  });

  it.each(["no photo", "analysis", "pending scale", "ruler", "perspective", "empty import", "curves with a margin"])("declines during %s", block => {
    const ready = run(photo(), { ...detected(ringA), imageUrl: "photo" });
    const blocked: TraceState = block === "no photo" ? initialTraceState
      : block === "analysis" ? { ...ready, processing: true }
      : block === "pending scale" ? { ...ready, pendingAutoCalibration: { startX: 0, startY: 0, endX: 10, endY: 0, lengthMm: 5 } }
      : block === "ruler" ? { ...ready, mode: "calibrate" }
      : block === "perspective" ? { ...ready, mode: "perspective" }
      : block === "curves with a margin" ? { ...ready, curves: curvesFromOutline(ringA), margin: 1 }
      : ready;
    const outline = block === "empty import" ? [] : imported;
    for (const replace of [false, true]) {
      expect(traceReducer(blocked, { type: "OUTLINE_IMPORTED", outline, replace })).toBe(blocked);
    }
  });
});
