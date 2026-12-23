import { beforeEach, describe, expect, it, vi } from "vitest";
import { initialTraceState, traceReducer } from "@/state/trace-store";
import { traceDraftSchema } from "@shared/trace-draft";
import { curvesFromOutline, editCurves, sampleCurves, CURVE_TOLERANCE_MM } from "@shared/geometry/curves";
import { mmPerPixel } from "@shared/geometry/scale";

const storage = vi.hoisted(() => new Map<string, unknown>());
vi.mock("idb-keyval", () => ({
  get: vi.fn(async (key: string) => storage.get(key)),
  set: vi.fn(async (key: string, value: unknown) => { storage.set(key, value); }),
  del: vi.fn(async (key: string) => { storage.delete(key); }),
}));
import { set } from "idb-keyval";
import { loadTraceDraft, saveTraceDraft, traceDraftSnapshot, TRACE_DRAFT_KEY } from "./trace-draft";

const image = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jRZkAAAAASUVORK5CYII=";
const outline = [{ outer: [{ x: 0, y: 0 }, { x: 20, y: 0 }, { x: 0, y: 30 }], holes: [] }];
const calibrated = () => {
  let state = traceReducer(initialTraceState, { type: "SOURCE_LOADED", imageUrl: image, fileName: "Driver" });
  state = traceReducer(state, { type: "SOURCE_READY", imageSize: { width: 600, height: 800 } });
  state = traceReducer(state, { type: "SET_CALIBRATION", calibration: { startX: 1, startY: 2, endX: 150, endY: 200, lengthMm: 182 } });
  state = traceReducer(state, { type: "OUTLINE_COMMITTED", outline, label: "Move point" });
  return { ...state, mode: "edit" as const, processing: true, rawOutline: outline,
    perspectiveOriginalImageUrl: image, perspectiveOriginalImageRotation: 1 as const,
    detectedImageUrl: image, autoCalibrationAttemptedImageUrl: image };
};

beforeEach(() => { storage.clear(); vi.clearAllMocks(); });

describe("browser-local Trace recovery", () => {
  it("rejects an oversized invalid history before accumulating per-entry errors", async () => {
    const snapshot = traceDraftSnapshot(calibrated())!;
    const stored = { ...snapshot, state: { ...snapshot.state,
      history: { stack: Array(10_000).fill(null), index: 0 },
    } };
    storage.set(TRACE_DRAFT_KEY, stored);
    const result = traceDraftSchema.safeParse(stored);
    expect(result.success).toBe(false);
    if (result.success) throw new Error("Oversized history was accepted");
    expect(result.error.issues).toMatchObject([{ code: "too_big", path: ["state", "history", "stack"] }]);
    expect(result.error.issues).toHaveLength(1);
    await expect(loadTraceDraft()).rejects.toThrow("could not be recovered");
    expect(storage.get(TRACE_DRAFT_KEY)).toBe(stored);
    storage.set(TRACE_DRAFT_KEY, snapshot);
    await expect(loadTraceDraft()).resolves.toMatchObject({ state: { outline } });
  });

  it("preserves color detection for legacy drafts that predate tool edges", () => {
    const snapshot = traceDraftSnapshot(calibrated())!;
    const { boundaryMethod: _method, ...legacyState } = snapshot.state;
    const recovered = traceDraftSchema.parse({ ...snapshot, state: legacyState });
    const restored = traceReducer(initialTraceState, { type: "TRACE_DRAFT_RESTORED", draft: recovered });
    expect(restored.boundaryMethod).toBe("color");
    expect(restored.outline).toEqual(outline);
    expect(traceReducer(restored, { type: "SOURCE_LOADED", imageUrl: image, fileName: "Next photo" }).boundaryMethod).toBe("color");
  });
  it("recovers detection settings and raw evidence with each history step, including an empty detection", async () => {
    const before = traceReducer({ ...calibrated(), processing: false }, { type: "DETECTED", imageUrl: image, region: null, outline, rawOutline: outline, svg: "",
      settings: { sensitivity: 97, tolerancePx: 3, smoothing: 2, boundaryMethod: "teed", includeInteriorHoles: false } });
    const settings = { sensitivity: 128, tolerancePx: 1.2, smoothing: 1, boundaryMethod: "color" as const, includeInteriorHoles: true };
    const empty = traceReducer(before, { type: "DETECTED", imageUrl: image, region: null, outline: [], rawOutline: [], settings, svg: "" });
    const again = traceReducer(empty, { type: "DETECTED", imageUrl: image, region: null, outline, rawOutline: outline, settings: { ...settings, sensitivity: 100 }, svg: "" });
    await saveTraceDraft(traceDraftSnapshot(again));
    const restored = traceReducer(initialTraceState, { type: "TRACE_DRAFT_RESTORED", draft: (await loadTraceDraft())! });
    const undone = traceReducer(restored, { type: "UNDO" });
    expect(undone.outline).toEqual([]); expect(undone.rawOutline).toEqual([]); expect(undone.sensitivity).toBe(128);
    const original = traceReducer(undone, { type: "UNDO" });
    expect(original.outline).toEqual(before.outline); expect(original.rawOutline).toEqual(before.rawOutline);
    expect(original.sensitivity).toBe(97); expect(original.boundaryMethod).toBe("teed"); expect(original.includeInteriorHoles).toBe(false);
    expect(original.tolerancePx).toBe(3); expect(original.smoothing).toBe(2);
    const redone = traceReducer(original, { type: "REDO" });
    expect(redone.boundaryMethod).toBe("color"); expect(redone.includeInteriorHoles).toBe(true); expect(redone.rawOutline).toEqual([]);
  });
  it("recovers an explicitly uncalibrated curve history frame at its own precision", async () => {
    const before = { ...calibrated(), processing: false, margin: 0, calibration: null };
    const curves = editCurves(curvesFromOutline(before.outline), { shapeIndex: 0, ringIndex: -1 },
      { kind: "bend", index: 0, t: .5, delta: { x: 0, y: -4 } });
    const edited = traceReducer(before, { type: "CURVES_COMMITTED", curves, label: "Bend curve" });
    const rotated = traceReducer(edited, { type: "ROTATE_SOURCE", direction: "clockwise", naturalSize: before.imageSize, maxSize: { width: 1600, height: 1600 } });
    const calibratedLater = traceReducer(rotated, { type: "SET_CALIBRATION", calibration: { startX: 0, startY: 0, endX: 100, endY: 0, lengthMm: .1 } });
    await saveTraceDraft(traceDraftSnapshot(calibratedLater));
    const restored = traceReducer(initialTraceState, { type: "TRACE_DRAFT_RESTORED", draft: (await loadTraceDraft())! });
    const undone = traceReducer(restored, { type: "UNDO" });
    expect(undone.calibration).toBeNull();
    expect(undone.curves).toEqual(edited.curves);
    expect(undone.outline).toEqual(sampleCurves(undone.curves!, CURVE_TOLERANCE_MM / .1));
  });
  it("recovers an added contour, its selected corners, and creation history", async () => {
    const before = { ...calibrated(), processing: false };
    const added = traceReducer(before, { type: "ADD_CONTOUR" });
    await saveTraceDraft(traceDraftSnapshot(added));
    const restored = traceReducer(initialTraceState, { type: "TRACE_DRAFT_RESTORED", draft: (await loadTraceDraft())! });
    expect(restored.outline).toEqual(added.outline);
    expect(restored.selection).toEqual({ shapeIndex: 1, ringIndex: -1 });
    expect(restored.mode).toBe("edit");
    expect(restored.calibration).toEqual(before.calibration);
    expect(traceReducer(restored, { type: "UNDO" }).outline).toEqual(before.outline);
    expect(traceReducer(traceReducer(restored, { type: "UNDO" }), { type: "REDO" }).outline).toEqual(added.outline);
  });

  it("preserves authored handles through reload and undo/redo, rebuilding stale samples", async () => {
    const before = { ...calibrated(), margin: 0, processing: false };
    const curves = editCurves(curvesFromOutline(before.outline), { shapeIndex: 0, ringIndex: -1 }, { kind: "bend", index: 0, t: 0.5, delta: { x: 0, y: -4 } });
    const edited = traceReducer(before, { type: "CURVES_COMMITTED", curves, label: "Bend contour curve" });
    expect(edited.curves).toEqual(curves);
    const snapshot = traceDraftSnapshot(edited)!;
    snapshot.state.outline = outline; // Simulate an obsolete polygon cache.
    await saveTraceDraft(snapshot);
    const restored = traceReducer(initialTraceState, { type: "TRACE_DRAFT_RESTORED", draft: (await loadTraceDraft())! });
    expect(restored.curves).toEqual(curves);
    expect(restored.outline).toEqual(sampleCurves(curves, CURVE_TOLERANCE_MM / mmPerPixel(before.calibration)!));
    const undo = traceReducer(restored, { type: "UNDO" });
    expect(undo.curves).toBeUndefined();
    expect(undo.outline).toEqual(before.outline);
    const redo = traceReducer(undo, { type: "REDO" });
    expect(redo.curves).toEqual(curves);
    expect(redo.outline).toEqual(restored.outline);
    expect(traceReducer(redo, { type: "OUTLINE_REFINED", outline })).toBe(redo);
    expect(traceReducer(redo, { type: "MARGIN_COMMITTED", outline, margin: 1 })).toBe(redo);
    expect(traceReducer(redo, { type: "CURVES_COMMITTED", curves, label: "No change" })).toBe(redo);
  });

  it("migrates version-one drafts without creating curve data or changing vertices", () => {
    const snapshot = traceDraftSnapshot(calibrated())!;
    const recovered = traceDraftSchema.parse({ ...snapshot, schemaVersion: 1 });
    expect(recovered.schemaVersion).toBe(2);
    expect(recovered.state.curves).toBeUndefined();
    expect(recovered.state.outline).toEqual(outline);
  });

  it("keeps curves and matching history through photo rotation and contour removal", async () => {
    const before = { ...calibrated(), margin: 0, processing: false };
    const sources = curvesFromOutline([before.outline[0], { ...before.outline[0], outer: before.outline[0].outer.map(p => ({ x: p.x + 100, y: p.y })) }]);
    const curves = editCurves(sources, { shapeIndex: 0, ringIndex: -1 }, { kind: "bend", index: 0, t: 0.5, delta: { x: 0, y: -4 } });
    const edited = traceReducer(before, { type: "CURVES_COMMITTED", curves, label: "Bend curve" });
    const removed = traceReducer(edited, { type: "OUTLINE_COMMITTED", outline: [edited.outline[0]], label: "Delete shape" });
    expect(removed.curves).toEqual([curves[0]]);
    expect(traceReducer(removed, { type: "UNDO" }).curves).toEqual(curves);
    const rotated = traceReducer(edited, { type: "ROTATE_SOURCE", direction: "clockwise", naturalSize: before.imageSize, maxSize: { width: 1600, height: 1600 } });
    expect(rotated.curves![0].outer[0].out).not.toEqual(curves[0].outer[0].out);
    await saveTraceDraft(traceDraftSnapshot(rotated));
    const restored = traceReducer(initialTraceState, { type: "TRACE_DRAFT_RESTORED", draft: (await loadTraceDraft())! });
    expect(restored.curves).toEqual(rotated.curves);
    expect(traceReducer(restored, { type: "UNDO" }).curves).toEqual(curves);
    expect(traceReducer(traceReducer(restored, { type: "UNDO" }), { type: "REDO" }).curves).toEqual(rotated.curves);
  });
  it("restores a failed scan with a blank manual distance and clears it for the next photo", async () => {
    const photo = traceReducer(initialTraceState, { type: "SOURCE_LOADED", imageUrl: image, fileName: "Tool" });
    const ready = traceReducer(photo, { type: "SOURCE_READY", imageSize: { width: 200, height: 100 } });
    const pending = traceReducer(ready, { type: "AUTO_CALIBRATION_FAILED", sourceImageUrl: image });
    await saveTraceDraft(traceDraftSnapshot(pending));
    const restored = traceReducer(initialTraceState, { type: "TRACE_DRAFT_RESTORED", draft: (await loadTraceDraft())! });
    expect(restored.autoScaleMissed).toBe(true);
    expect(restored.rulerLengthInput).toBe("");
    const next = traceReducer(restored, { type: "SOURCE_LOADED", imageUrl: image, fileName: "New tool" });
    expect(next.autoScaleMissed).toBeFalsy();
  });

  it.each([false, true])("recovers a replacement ruler without losing accepted scale (complete: %s)", async complete => {
    const before = calibrated();
    let pending = traceReducer(before, { type: "SET_MODE", mode: "calibrate" });
    pending = traceReducer(pending, { type: "SET_DRAFT_CALIBRATION", draftCalibration: complete
      ? { startX: 20, startY: 30, endX: 120, endY: 30 } : { startX: 20, startY: 30 } });
    if (complete) pending = traceReducer(pending, { type: "SET_MODE", mode: "pan" });
    pending = traceReducer(pending, { type: "SET_RULER_LENGTH_INPUT", value: "75" });
    await saveTraceDraft(traceDraftSnapshot(pending));
    const restored = traceReducer(initialTraceState, { type: "TRACE_DRAFT_RESTORED", draft: (await loadTraceDraft())! });
    expect(restored.calibration).toEqual(before.calibration);
    expect(restored.draftCalibration).toEqual(pending.draftCalibration);
    expect(restored.rulerLengthInput).toBe("75");
    const cancelled = traceReducer(restored, { type: "CANCEL_MANUAL_CALIBRATION" });
    expect(cancelled.calibration).toEqual(before.calibration);
    expect(cancelled.draftCalibration).toBeNull();
    expect(cancelled.rulerLengthInput).toBe("182");
    expect(cancelled.outline).toEqual(before.outline);
    expect(cancelled.history).toEqual(before.history);
  });

  it("persists aligned photos and restores their matching contours, crop, and scale with Undo", async () => {
    const before = { ...calibrated(), processing: false, region: { x: 10, y: 20, width: 40, height: 60 } };
    const aligned = traceReducer(before, { type: "ALIGN_UPRIGHT", outline: before.outline, expectedOutline: before.outline, radians: .5 });
    await saveTraceDraft(traceDraftSnapshot(aligned));
    const restored = traceReducer(initialTraceState, { type: "TRACE_DRAFT_RESTORED", draft: (await loadTraceDraft())! });
    expect(restored.imageAlignment).toEqual(aligned.imageAlignment);
    expect(restored.imageUrl).toBe(before.imageUrl);
    const undone = traceReducer(restored, { type: "UNDO" });
    expect(undone.imageAlignment).toBeNull(); expect(undone.region).toEqual(before.region);
    expect(undone.outline).toEqual(before.outline); expect(undone.calibration).toEqual(before.calibration);
    expect(traceReducer(undone, { type: "REDO" }).imageAlignment).toEqual(aligned.imageAlignment);
  });

  it("accepts older drafts without photo alignment", () => {
    const snapshot = traceDraftSnapshot(calibrated())!;
    const { imageAlignment: _alignment, ...legacy } = snapshot.state;
    expect(traceDraftSchema.parse({ ...snapshot, state: legacy }).state.imageAlignment).toBeNull();
  });

  it("recovers the photo, physical scale, edits, original source and undo history without a running job", async () => {
    const state = calibrated();
    const snapshot = traceDraftSnapshot(state)!;
    expect(traceDraftSchema.safeParse(snapshot).success).toBe(true);
    await saveTraceDraft(snapshot);
    const restored = traceReducer(initialTraceState, { type: "TRACE_DRAFT_RESTORED", draft: (await loadTraceDraft())! });
    expect(restored).toEqual({ ...state, sourceRevision: 1, processing: false });
    expect(traceReducer(restored, { type: "UNDO" }).outline).toEqual([]);
    expect(traceReducer(traceReducer(restored, { type: "UNDO" }), { type: "REDO" }).outline).toEqual(outline);
  });

  it.each([
    ["svg", "svg"], ["dxf", "dxf"], ["dwg", "dxf"], ["stl", "stl"],
  ] as const)("recovers saved %s exports as %s without changing the trace", async (savedFormat, restoredFormat) => {
    const state = calibrated();
    const snapshot = traceDraftSnapshot(state)!;
    storage.set(TRACE_DRAFT_KEY, { ...snapshot, state: { ...snapshot.state, exportFormat: savedFormat } });
    const restored = traceReducer(initialTraceState, { type: "TRACE_DRAFT_RESTORED", draft: (await loadTraceDraft())! });
    expect(restored).toEqual({ ...state, exportFormat: restoredFormat, sourceRevision: 1, processing: false });
    await saveTraceDraft(traceDraftSnapshot(restored));
    expect((await loadTraceDraft())!.state.exportFormat).toBe(restoredFormat);
  });

  it.each([false, true])("recovers the paper crop and full-photo choice (%s) with edits intact", async showFullPhoto => {
    const state = { ...calibrated(), perspectiveCorrection: { source: "template" as const, paper: "a4" as const,
      paperBounds: { x: 100, y: 50, width: 300, height: 500 }, showFullPhoto } };
    await saveTraceDraft(traceDraftSnapshot(state));
    const restored = traceReducer(initialTraceState, { type: "TRACE_DRAFT_RESTORED", draft: (await loadTraceDraft())! });
    expect(restored.perspectiveCorrection).toEqual(state.perspectiveCorrection);
    expect(restored.calibration).toEqual(state.calibration);
    expect(restored.outline).toEqual(state.outline);
    expect(traceReducer(restored, { type: "UNDO" }).outline).toEqual([]);
  });

  it("restores manual paper selection and accepts older drafts without it", async () => {
    const state = traceReducer(calibrated(), { type: "SET_PERSPECTIVE_PAPER", paper: "letter" });
    await saveTraceDraft(traceDraftSnapshot(state));
    expect((await loadTraceDraft())!.state.manualPerspectivePaper).toBe("letter");
    const snapshot = traceDraftSnapshot(state)!;
    const { manualPerspectivePaper: _paper, ...legacy } = snapshot.state;
    const restored = traceReducer(initialTraceState, { type: "TRACE_DRAFT_RESTORED", draft: traceDraftSchema.parse({ ...snapshot, state: legacy }) });
    expect(restored.manualPerspectivePaper).toBeNull();
    expect(restored.outline).toEqual(state.outline);
  });

  it("retains invalid unconfirmed ruler text without replacing the accepted calibration", async () => {
    const state = traceReducer(calibrated(), { type: "SET_RULER_LENGTH_INPUT", value: "" });
    await saveTraceDraft(traceDraftSnapshot(state));
    const restored = (await loadTraceDraft())!.state;
    expect(restored.rulerLengthInput).toBe("");
    expect(restored.calibration?.lengthMm).toBe(182);
    expect(restored.rulerLengthMm).toBe(182);
  });

  it.each(["future version", "invalid geometry", "invalid scale"])("rejects %s without deleting stored work", async (kind) => {
    const snapshot = structuredClone(traceDraftSnapshot(calibrated())!);
    const invalid = kind === "future version" ? { ...snapshot, schemaVersion: 999 }
      : kind === "invalid geometry" ? { ...snapshot, state: { ...snapshot.state, outline: [{ outer: [{ x: 1, y: 2 }], holes: [] }] } }
      : { ...snapshot, state: { ...snapshot.state, calibration: { ...snapshot.state.calibration!, lengthMm: 0 } } };
    storage.set(TRACE_DRAFT_KEY, invalid);
    await expect(loadTraceDraft()).rejects.toThrow("could not be recovered");
    expect(storage.get(TRACE_DRAFT_KEY)).toBe(invalid);
  });

  it("serializes clear after an in-flight save so Start over cannot revive an old photo", async () => {
    let finish!: () => void;
    vi.mocked(set).mockImplementationOnce((key, value) => new Promise<void>((resolve) => {
      finish = () => { storage.set(String(key), value); resolve(); };
    }));
    const first = saveTraceDraft(traceDraftSnapshot(calibrated()));
    await Promise.resolve();
    const clear = saveTraceDraft(null);
    finish();
    await Promise.all([first, clear]);
    expect(await loadTraceDraft()).toBeNull();
  });

  it("permits a later save after a storage error", async () => {
    vi.mocked(set).mockRejectedValueOnce(new Error("Quota exceeded"));
    await expect(saveTraceDraft(traceDraftSnapshot(calibrated()))).rejects.toThrow("Quota exceeded");
    await saveTraceDraft(traceDraftSnapshot(calibrated()));
    expect((await loadTraceDraft())?.state.fileName).toBe("Driver");
  });
});

it.each(["imageUrl", "perspectiveOriginalImageUrl"] as const)("rejects unsafe recovered %s before publishing either image", async field => {
  const snapshot = traceDraftSnapshot(calibrated())!;
  const bytes = Uint8Array.from(atob(image.split(",")[1]), c => c.charCodeAt(0));
  new DataView(bytes.buffer).setUint32(16, 100_000);
  const unsafe = `data:image/png;base64,${btoa(String.fromCharCode(...bytes))}`;
  const stored = { ...snapshot, state: { ...snapshot.state, [field]: unsafe } };
  storage.set(TRACE_DRAFT_KEY, stored);
  await expect(loadTraceDraft()).rejects.toThrow("too large to decode");
  expect(storage.get(TRACE_DRAFT_KEY)).toBe(stored);
});

it("retains estimated-edge review regions through edits, recovery, rotation and undo", async () => {
  const region = [{ x: 10, y: 15 }, { x: 20, y: 15 }, { x: 20, y: 25 }, { x: 10, y: 25 }];
  const before = { ...calibrated(), processing: false, region: null };
  const detected = traceReducer(before, { type: "DETECTED", imageUrl: image, region: null,
    outline, rawOutline: outline, svg: "", estimatedEdgeRegions: [region] });
  const edited = traceReducer(detected, { type: "OUTLINE_COMMITTED", outline: outline.map(s => ({ ...s, outer: [...s.outer] })) });
  const aligned = traceReducer(edited, { type: "ALIGN_UPRIGHT", outline: edited.outline, expectedOutline: edited.outline, radians: 0.5 });
  expect(aligned.estimatedEdgeRegions).not.toEqual([region]);
  await saveTraceDraft(traceDraftSnapshot(aligned));
  const recovered = traceReducer(initialTraceState, { type: "TRACE_DRAFT_RESTORED", draft: (await loadTraceDraft())! });
  expect(recovered.estimatedEdgeRegions).toEqual(aligned.estimatedEdgeRegions);
  const undone = traceReducer(recovered, { type: "UNDO" });
  expect(undone.estimatedEdgeRegions).toEqual([region]);
  expect(traceReducer(undone, { type: "REDO" }).estimatedEdgeRegions).toEqual(aligned.estimatedEdgeRegions);
  const redetected = traceReducer(undone, { type: "DETECTED", imageUrl: image, region: null, outline, rawOutline: outline, svg: "" });
  expect(redetected.estimatedEdgeRegions).toEqual([]);
  expect(traceReducer(redetected, { type: "UNDO" }).estimatedEdgeRegions).toEqual([region]);
  expect(traceReducer(undone, { type: "SOURCE_LOADED", imageUrl: image, fileName: "New photo" }).estimatedEdgeRegions).toEqual([]);
  const { estimatedEdgeRegions: _areas, ...legacy } = traceDraftSnapshot(detected)!.state;
  expect(traceDraftSchema.parse({ ...traceDraftSnapshot(detected), state: legacy }).state.estimatedEdgeRegions).toEqual([]);
});

it("rotates estimated areas together with a quarter-turned photo and history", () => {
  const state = { ...calibrated(), processing: false, estimatedEdgeRegions: [outline[0].outer],
    history: { stack: [{ outline, margin: 0, label: "Detected", estimatedEdgeRegions: [outline[0].outer] }], index: 0 } };
  const rotated = traceReducer(state, { type: "ROTATE_SOURCE", direction: "clockwise", naturalSize: state.imageSize, maxSize: { width: 800, height: 800 } });
  expect(rotated.estimatedEdgeRegions).toEqual([rotated.outline[0].outer]);
  expect(rotated.history.stack[0].estimatedEdgeRegions).toEqual(rotated.estimatedEdgeRegions);
});

it.each(["current", "history", "both"])("keeps legacy corrected outlines and undo without replaying marks (%s)", source => {
  const state = calibrated();
  const draft = traceDraftSnapshot(state)!;
  const marks = [{ kind: "paper", points: [{ x: 30, y: 40 }, { x: 35, y: 45 }], radius: 1 }];
  const entry = { outline, margin: 0, label: "Correct outline", hasManualEdits: false };
  const legacy = { ...draft, state: { ...draft.state,
    perspectiveCorrection: { source: "template", paper: "letter", toOriginal: [.001, 0, 0, 0, .001, 0, 0, 0, 1] },
    detectionHints: source === "history" ? [] : marks,
    history: { index: 1, stack: [
      { ...entry, outline: [], label: "Before", detectionHints: [] },
      { ...entry, detectionHints: source === "current" ? [] : marks },
      { ...entry, detectionHints: marks },
    ] },
  } };
  const restored = traceReducer(initialTraceState, { type: "TRACE_DRAFT_RESTORED", draft: traceDraftSchema.parse(legacy) });
  expect(restored.outline).toEqual(outline);
  expect(restored.perspectiveCorrection).toEqual(legacy.state.perspectiveCorrection);
  expect(restored.history.stack.map(frame => frame.hasManualEdits)).toEqual([false, true, true]);
  const undone = traceReducer(restored, { type: "UNDO" });
  expect(undone.outline).toEqual([]);
  expect(traceReducer(undone, { type: "REDO" }).outline).toEqual(outline);
  expect(JSON.stringify(traceDraftSnapshot(restored))).not.toContain("detectionHints");
});
