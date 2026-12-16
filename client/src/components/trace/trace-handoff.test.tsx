import * as React from "react";
import { createRoot, type Root } from "react-dom/client";
import { beforeEach, afterEach, expect, it, vi } from "vitest";
import { initialTraceState, traceReducer, type TraceState } from "@/state/trace-store";
import { TraceHandoffOptions, useTraceHandoff } from "./trace-handoff";
import { curvesFromOutline, editCurves, sampleCurves, type CurveOutline } from "@shared/geometry/curves";

const mocks = vi.hoisted(() => ({ addShape: vi.fn(), navigate: vi.fn(), toast: vi.fn(), destination: null as import("@/state/project-activity").ProjectActivity | null }));
vi.mock("@/state/project-activity", () => ({ useProjectActivity: () => mocks.destination }));
vi.mock("@/hooks/use-toast", () => ({ useToast: () => ({ toast: mocks.toast }) }));
let trace: TraceState;
vi.mock("@/state/trace-store", async importOriginal => ({
  ...await importOriginal<typeof import("@/state/trace-store")>(), useTrace: () => trace,
}));
vi.mock("@/state/shape-library", () => ({ useShapeLibrary: () => ({ shapes: [{ name: "Tool 1" }], addShape: mocks.addShape }) }));
vi.mock("wouter", () => ({ useLocation: () => ["/", mocks.navigate] }));
let root: Root, host: HTMLDivElement;
beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.clearAllMocks(); mocks.destination = null;
  trace = { ...initialTraceState, fileName: "20260919_101433", imageSize: { width: 100, height: 100 },
    calibration: { startX: 0, startY: 0, endX: 100, endY: 0, lengthMm: 50 },
    outline: [{ outer: [{ x: 10, y: 10 }, { x: 50, y: 10 }, { x: 50, y: 30 }, { x: 10, y: 30 }], holes: [] }] };
  host = document.createElement("div"); document.body.append(host); root = createRoot(host);
});
afterEach(() => { React.act(() => root.unmount()); host.remove(); vi.unstubAllGlobals(); });
function Handoff() {
  const handoff = useTraceHandoff();
  return <><TraceHandoffOptions handoff={handoff} /><button disabled={!handoff.ready} onClick={handoff.addToBin}>Add to bin</button></>;
}
function render() { React.act(() => root.render(<Handoff />)); }
function add() { React.act(() => host.querySelector("button")!.click()); }

it("adds immediately with a readable unique name and depth to the bin floor", () => {
  render(); add(); add();
  expect(mocks.addShape).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ name: "Tool 2", sourceMmPerPx: 0.5 }), { mode: "to-floor" }, undefined);
  expect(mocks.navigate).toHaveBeenCalledWith("/bin");
  expect(document.querySelector('[role="dialog"]')).toBeNull();
});

it("hands off an added square as a separate pocket with its calibrated position", () => {
  trace = traceReducer({ ...trace, imageUrl: "photo", imageSize: { width: 800, height: 600 } }, { type: "ADD_CONTOUR" });
  render(); add();
  const [original, added] = mocks.addShape.mock.calls;
  expect(mocks.addShape).toHaveBeenCalledTimes(2);
  expect(added[0].outlineMm[0].outer).toHaveLength(4);
  expect(added[0].bboxMm).toEqual({ minX: -37.5, minY: -37.5, maxX: 37.5, maxY: 37.5 });
  expect(added[3].batchId).toBe(original[3].batchId);
  expect(added[3].center.x - original[3].center.x).toBe(185);
  expect(added[3].center.y - original[3].center.y).toBe(-140);
});

it.each(["saved", "loading", "error"] as const)("shows the destination and respects its %s state", status => {
  mocks.destination = { name: "Wrench tray", activeProjectId: "wrenches", status, error: null, hasDocument: true };
  render(); add();
  expect(host.querySelector("button")!.disabled).toBe(status !== "saved");
  if (status === "saved") {
    expect(host.textContent).toContain("Adding to: Wrench tray");
    expect(mocks.addShape.mock.calls[0][2]).toEqual({ key: "project:wrenches", name: "Wrench tray" });
  } else expect(mocks.addShape).not.toHaveBeenCalled();
});

it("keeps nested pockets separate instead of combining the inner contour into a hole", () => {
  const nested = { outer: [{ x: 20, y: 12 }, { x: 30, y: 12 }, { x: 30, y: 18 }, { x: 20, y: 18 }], holes: [] };
  trace = { ...trace, outline: [trace.outline[0], nested] };
  render(); add();
  expect(host.querySelector('input[type="checkbox"]')).toBeNull();
  expect(host.textContent).toContain("Positions from the photo are preserved, including overlaps.");
  const [outer, inner] = mocks.addShape.mock.calls;
  expect(mocks.addShape).toHaveBeenCalledTimes(2);
  expect([outer[0].name, inner[0].name]).toEqual(["Tool 2", "Tool 3"]);
  for (const call of [outer, inner]) {
    expect(call[0].outlineMm).toHaveLength(1);
    expect(call[0].outlineMm[0].holes).toEqual([]);
    expect(call[1]).toEqual({ mode: "to-floor" });
    expect(call[3].role).toBeUndefined();
  }
  expect(inner[3].batchId).toBe(outer[3].batchId);
  expect(inner[3].center.x - outer[3].center.x).toBe(-2.5);
  expect(inner[3].center.y - outer[3].center.y).toBe(2.5);
});

it("queues photo-relative centres in millimetres with one Y flip for separate pockets", () => {
  const first = trace.outline[0];
  trace = { ...trace, outline: [first, { outer: first.outer.map(p => ({ x: p.x + 24, y: p.y + 12 })), holes: [] }] };
  render(); add();
  const [a, b] = mocks.addShape.mock.calls;
  expect(a[3].batchId).toBe(b[3].batchId);
  expect(b[3].center.x - a[3].center.x).toBe(12);
  expect(b[3].center.y - a[3].center.y).toBe(-6);
  expect(a[0].bboxMm).toEqual(b[0].bboxMm);
});

it("preserves editable curves and photo placement in the actual separate-pocket handoff", () => {
  const curves = editCurves(curvesFromOutline([trace.outline[0], trace.outline[0]]), { shapeIndex: 1, ringIndex: -1 },
    { kind: "bend", index: 0, t: 0.5, delta: { x: 0, y: -5 } });
  trace = { ...trace, curves, outline: sampleCurves(curves), margin: 0 };
  render();
  expect(host.querySelector('input[type="checkbox"]')).toBeNull();
  add();
  const sources = mocks.addShape.mock.calls.flatMap(call => call[0].curvesMm as CurveOutline);
  expect(sources).toHaveLength(2);
  expect(sources.map(s => s.outer.length)).toEqual([4, 4]);
  expect(sources[0].outer.some(a => a.in || a.out)).toBe(false);
  expect(sources[1].outer.some(a => a.in || a.out)).toBe(true);
  expect(mocks.addShape.mock.calls[0][3].batchId).toBe(mocks.addShape.mock.calls[1][3].batchId);
});

it.each(["scale", "processing", "empty", "uncalibrated"])("retains the %s handoff guard", guard => {
  trace = { ...trace, ...(guard === "scale" ? { mode: "calibrate" as const }
    : guard === "processing" ? { processing: true } : guard === "empty" ? { outline: [] } : { calibration: null }) };
  render(); add();
  expect(mocks.addShape).not.toHaveBeenCalled();
});

it("keeps shared holes as independent objects with their photo position", () => {
  const hole = [{ x: 25, y: 15 }, { x: 35, y: 15 }, { x: 35, y: 25 }, { x: 25, y: 25 }];
  trace = { ...trace, outline: [{ ...trace.outline[0], holes: [hole] }, { ...trace.outline[0], holes: [...[hole.map(p => ({ ...p }))].map(r => r.reverse())] }] };
  render();
  add();
  const calls = mocks.addShape.mock.calls;
  expect(calls).toHaveLength(3);
  expect(calls.every(call => call[0].outlineMm.length === 1)).toBe(true);
  const retained = calls.filter(call => call[3]?.role === "hole");
  expect(retained).toHaveLength(1);
  expect(retained[0][0].name).toBe("Hole 1");
  expect(retained[0][3]).toMatchObject({ batchId: calls[0][3].batchId, center: { x: 15, y: 40 }, role: "hole" });
  expect(calls.every(call => call[0].outlineMm.every((part: { holes: unknown[] }) => part.holes.length === 0))).toBe(true);
});

it("shows an actionable error toast when a contour fails normalization instead of failing silently", () => {
  // Degenerate zero-area contour cannot normalize into a valid pocket.
  trace = { ...trace, outline: [{ outer: [{ x: 10, y: 10 }, { x: 10, y: 10 }, { x: 10, y: 10 }], holes: [] }] };
  render();
  add();
  expect(mocks.addShape).not.toHaveBeenCalled();
  expect(mocks.navigate).not.toHaveBeenCalled();
  expect(mocks.toast).toHaveBeenCalledWith(expect.objectContaining({
    title: "Could not add outline to bin",
    variant: "destructive",
  }));
});

it("shows the margin already included in the contour without applying another offset", () => {
  trace = { ...trace, margin: 0.5 };
  render();
  expect(host.textContent).toContain("Trace +0.50 mm · Extra 0.00 mm per edge");
  add();
  expect(mocks.addShape.mock.calls[0][0]).toMatchObject({
    traceMarginMm: 0.5, bboxMm: { minX: -10, maxX: 10, minY: -5, maxY: 5 },
  });
});
