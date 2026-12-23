// @vitest-environment jsdom
import * as React from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { TooltipProvider } from "@/components/ui/tooltip";
import { ShapeLibraryProvider } from "@/state/shape-library";
import { TraceProvider, useTrace, type TraceStore } from "@/state/trace-store";
import { TraceControlsPanel } from "./trace-controls-panel";
import { TraceReview, selectionContacts } from "./trace-review";
import { useTraceHandoff } from "./trace-handoff";
import { TraceEditingWorkspace } from "./trace-editing-workspace";

vi.mock("@/lib/image-processor", async importOriginal => ({
  ...await importOriginal<typeof import("@/lib/image-processor")>(),
  adjustOutlineMargin: vi.fn(async (current) => current),
}));

const calibration = { startX: 0, startY: 0, endX: 100, endY: 0, lengthMm: 50 };
const outline = [{ outer: [{ x: 0, y: 0 }, { x: 100, y: 0 }, { x: 100, y: 100 }], holes: [] }];
let trace: TraceStore;
let host: HTMLDivElement;
let root: Root;
let canvasMounts: number;
let previousScrollIntoView: PropertyDescriptor | undefined;
const exportTrace = vi.fn();
const reprocess = vi.fn();
class NoopResizeObserver { observe() {} unobserve() {} disconnect() {} }
function Canvas(): JSX.Element {
  React.useEffect(() => { canvasMounts += 1; }, []);
  const state = useTrace();
  return <div data-testid="trace-canvas-sentinel"><TraceReview sides={selectionContacts(state)} onFocus={() => {}} /></div>;
}
function Harness({ enabled = true }: { enabled?: boolean }): JSX.Element {
  trace = useTrace();
  const handoff = useTraceHandoff();
  const [panelOpen, setPanelOpen] = React.useState(true);
  return <TraceEditingWorkspace empty={false} enabled={enabled} autoSaveId="test-trace" panelOpen={panelOpen} onPanelOpenChange={setPanelOpen}
    panel={<TraceControlsPanel handoff={handoff} active onReplaceImage={() => {}} onStartOver={() => trace.dispatch({ type: "SOURCE_CLEARED" })} onRotateImage={() => {}} onExport={exportTrace}
      onReprocess={reprocess} onDetectMarkers={() => {}} onDetectPaperCorners={() => {}} onApplyPerspective={() => {}} />}
    canvas={<Canvas />} />;
}
const button = (id: string) => host.querySelector<HTMLButtonElement>(`[data-testid="${id}"]`)!;
async function act(action: () => void): Promise<void> {
  await React.act(async () => { action(); await new Promise(resolve => setTimeout(resolve, 0)); });
}
async function loadPhoto(): Promise<void> {
  await act(() => {
    trace.dispatch({ type: "SOURCE_LOADED", imageUrl: "data:image/png;base64,test", fileName: "Tool photo" });
    trace.dispatch({ type: "SOURCE_READY", imageSize: { width: 800, height: 600 } });
  });
}
async function finishTrace(): Promise<void> {
  await loadPhoto();
  await act(() => trace.dispatch({ type: "SET_CALIBRATION", calibration }));
  await act(() => {
    trace.dispatch({ type: "SET_REGION", region: { x: 10, y: 10, width: 200, height: 200 } });
    trace.dispatch({ type: "REGION_COMMITTED" });
    trace.dispatch({ type: "OUTLINE_COMMITTED", outline });
  });
}
beforeEach(() => {
  previousScrollIntoView = Object.getOwnPropertyDescriptor(HTMLElement.prototype, "scrollIntoView");
  Object.defineProperty(HTMLElement.prototype, "scrollIntoView", { configurable: true, value: vi.fn() });
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.stubGlobal("ResizeObserver", NoopResizeObserver);
  vi.stubGlobal("matchMedia", (query: string) => ({ matches: false, media: query, addEventListener() {}, removeEventListener() {} }));
  vi.spyOn(window, "requestAnimationFrame").mockImplementation(() => 0);
  Object.defineProperty(window, "innerWidth", { configurable: true, value: 1440 });
  Object.defineProperty(window, "innerHeight", { configurable: true, value: 900 });
  canvasMounts = 0;
  exportTrace.mockReset();
  reprocess.mockReset();
  host = document.createElement("div");
  document.body.appendChild(host);
  root = createRoot(host);
  React.act(() => root.render(<TooltipProvider><ShapeLibraryProvider><TraceProvider><Harness /></TraceProvider></ShapeLibraryProvider></TooltipProvider>));
});
afterEach(() => {
  React.act(() => root.unmount());
  host.remove();
  if (previousScrollIntoView) Object.defineProperty(HTMLElement.prototype, "scrollIntoView", previousScrollIntoView);
  else Reflect.deleteProperty(HTMLElement.prototype, "scrollIntoView");
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe("trace workflow and properties", () => {
  it("uses raw outer contacts before margin, names sides, allows intentional crops and keeps estimates reachable", async () => {
    await loadPhoto();
    const region = { x: 10, y: 20, width: 200, height: 100 };
    const shape = (left: number, bottom: number) => ({ outer: [{ x: left, y: 24 }, { x: 100, y: 24 },
      { x: 100, y: bottom }, { x: left, y: bottom }], holes: [] });
    const tight = [shape(11.1, 118.9)];
    const contact = [shape(11, 105), shape(50, 119)];
    const detect = (rawOutline: typeof contact) => trace.dispatch({ type: "DETECTED", region, rawOutline, outline: [shape(8, 122)],
      imageUrl: trace.imageUrl, estimatedEdgeRegions: [shape(20, 50).outer], svg: "" });
    await act(() => {
      trace.dispatch({ type: "SET_CALIBRATION", calibration });
      trace.dispatch({ type: "SET_REGION", region });
      detect(tight);
    });
    expect(selectionContacts(trace)).toEqual([]);
    await act(() => detect(contact));
    expect(selectionContacts(trace)).toEqual(["left", "bottom"]);
    const byName = (text: string) => [...document.querySelectorAll("button")].find(b => b.textContent === text);
    expect(byName("Review edge")).toBeDefined();
    await act(() => byName("Review region")!.click());
    expect(document.querySelector('[role="dialog"]')?.textContent).toContain("left, bottom");
    const history = trace.history;
    await act(() => byName("Continue with this outline")!.click());
    expect(trace.history).toBe(history);
    expect(byName("Review edge")).toBeDefined();
    expect(byName("Review region")).toBeUndefined();
    await act(() => trace.dispatch({ type: "OUTLINE_COMMITTED", outline: [shape(30, 96)] }));
    expect(selectionContacts(trace)).toEqual([]);
    await act(() => trace.dispatch({ type: "UNDO" }));
    expect(selectionContacts(trace)).toEqual(["left", "bottom"]);
    await act(() => trace.dispatch({ type: "SET_REGION", region: { ...region, width: 260 } }));
    expect(selectionContacts(trace)).toEqual([]);
    await act(() => trace.dispatch({ type: "SET_REGION", region: null }));
    expect(byName("Review edge")).toBeUndefined();
  });

  it.each([true, false])("offers a guarded New photo as the final workflow action (workflow=%s)", async enabled => {
    await act(() => root.render(<TooltipProvider><ShapeLibraryProvider><TraceProvider><Harness enabled={enabled} /></TraceProvider></ShapeLibraryProvider></TooltipProvider>));
    expect(button("button-start-over").disabled).toBe(true);
    await finishTrace();
    expect(button("button-start-over").closest('[data-testid="desktop-workspace-controls"]')).not.toBeNull();
    expect(button("button-start-over").closest('#trace-settings-source, #objects-panel')).toBeNull();
    expect(button("button-start-over").disabled).toBe(false);
    expect(button("button-start-over").textContent).toBe("New photo");
    expect(button("button-start-over").getAttribute("data-property-tone")).toBe("rose");
    expect(button("button-start-over").closest('[class*="shrink-0 border-t"]')).toBeNull();
    if (enabled) {
      const workflow = host.querySelector('[aria-label="Photo tracing workflow"]')!;
      expect(workflow.children).toHaveLength(7);
      expect(workflow.lastElementChild).toBe(button("button-start-over"));
    }
    const before = { imageUrl: trace.imageUrl, outline: trace.outline, calibration: trace.calibration, region: trace.region, history: trace.history };
    const dialogButton = (text: string) => [...document.querySelectorAll<HTMLButtonElement>('[role="alertdialog"] button')].find(button => button.textContent === text)!;
    await act(() => button("button-start-over").click());
    expect(document.activeElement).toBe(dialogButton("Keep working"));
    expect(document.querySelector('[role="alertdialog"]')?.textContent).toContain("Pockets already added to Bin stay there");
    await act(() => dialogButton("Keep working").click());
    expect(trace).toMatchObject(before);
    await act(() => button("button-start-over").click());
    await act(() => dialogButton("Clear trace for new photo").click());
    expect(trace.imageUrl).toBeNull();
    expect(trace.calibration).toBeNull();
    expect(trace.region).toBeNull();
    expect(trace.outline).toEqual([]);
    expect(trace.history.stack).toHaveLength(1);
    expect(button("button-start-over").disabled).toBe(true);
    expect(document.querySelector('[role="alertdialog"]')).toBeNull();
  });

  it("keeps output actions in step 6 and guards them while replacing the scale", async () => {
    expect(button("button-add-to-bin").disabled).toBe(true);
    expect(button("button-export-outline").disabled).toBe(true);
    await finishTrace();
    const actions = host.querySelector('[aria-label="6. Add or Export"]')!;
    expect(actions.contains(button("button-add-to-bin"))).toBe(true);
    expect(actions.contains(button("button-export-outline"))).toBe(true);
    expect(host.querySelector("#trace-settings-output")).toBe(actions);
    expect(button("button-add-to-bin").disabled).toBe(false);
    expect(button("button-export-outline").disabled).toBe(false);
    await act(() => trace.dispatch({ type: "SET_MODE", mode: "calibrate" }));
    expect(button("button-add-to-bin").disabled).toBe(true);
    expect(button("button-export-outline").disabled).toBe(true);
    await act(() => trace.dispatch({ type: "CANCEL_MANUAL_CALIBRATION" }));
    expect(button("button-export-outline").disabled).toBe(false);
  });

  it("keeps simple steps left and one copy of the selected form right", async () => {
    expect(host.querySelector('[aria-label="Photo tracing workflow"]')).not.toBeNull();
    expect(button("trace-workflow-scale").disabled).toBe(true);
    expect(host.querySelector('[data-testid="trace-settings-index"]')).toBeNull();
    await loadPhoto();
    const left = host.querySelector("#workflow-panel")!;
    const right = host.querySelector("#objects-panel")!;
    expect(left.querySelector("#ruler-length")).toBeNull();
    expect(left.textContent).not.toContain("Choose a clear photo of the whole tool.");
    expect(right.querySelector('[data-testid="button-set-scale"]')).not.toBeNull();
    expect(host.querySelectorAll('[data-testid="button-set-scale"]')).toHaveLength(1);
    expect(right.querySelector("#ruler-length")).toBeNull();
    expect(button("trace-workflow-region").disabled).toBe(true);
    await act(() => button("trace-workflow-photo").click());
    expect(right.textContent).toContain("Tool photo");
    await act(() => host.querySelector<HTMLButtonElement>('[aria-label="About photo step"]')!.click());
    expect(document.querySelector('[role="tooltip"]')?.textContent).toContain("Choose a clear photo of the whole tool.");
    await act(() => document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true })));
    expect(right.querySelector('[data-testid="button-set-scale"]')).toBeNull();
    expect(canvasMounts).toBe(1);
  });

  it("keeps the guided Scale step while a new photo finishes decoding", async () => {
    await act(() => trace.dispatch({ type: "SOURCE_LOADED", imageUrl: "photo", fileName: "Manual photo" }));
    await act(() => trace.dispatch({ type: "SOURCE_READY", imageSize: { width: 800, height: 600 } }));
    expect(button("trace-workflow-scale").getAttribute("aria-current")).toBe("step");
    expect(host.querySelector('#objects-panel [data-testid="button-set-scale"]')).not.toBeNull();
  });

  it("requires explicit auto-scale acceptance before advancing to region and outline", async () => {
    await loadPhoto();
    await act(() => trace.dispatch({ type: "AUTO_CALIBRATION_DETECTED", sourceImageUrl: trace.imageUrl!, calibration }));
    expect(button("trace-workflow-scale").getAttribute("aria-current")).toBe("step");
    expect(button("trace-workflow-region").disabled).toBe(true);
    expect(trace.calibration).toBeNull();
    await act(() => button("button-accept-auto-scale").click());
    expect(trace.calibration).toEqual(calibration);
    expect(button("trace-workflow-region").getAttribute("aria-current")).toBe("step");
    expect(host.querySelector("#objects-panel #trace-settings-crop")).not.toBeNull();
    await act(() => {
      trace.dispatch({ type: "SET_REGION", region: { x: 10, y: 10, width: 200, height: 200 } });
      trace.dispatch({ type: "REGION_COMMITTED" });
    });
    expect(button("trace-workflow-outline").getAttribute("aria-current")).toBe("step");
    expect(host.querySelector("#objects-panel #include-interior-holes")).not.toBeNull();
    expect(button("trace-workflow-margin").disabled).toBe(true);
    expect(button("trace-workflow-margin").getAttribute("aria-label")).toBe("5. Margin");
  });

  it("opens and focuses manual ruler confirmation even with the left panel collapsed", async () => {
    await loadPhoto();
    await act(() => host.querySelector<HTMLButtonElement>('[aria-label="Collapse workflow panel"]')!.click());
    await act(() => {
      trace.dispatch({ type: "SET_MODE", mode: "calibrate" });
      trace.dispatch({ type: "SET_DRAFT_CALIBRATION", draftCalibration: { startX: 0, startY: 0, endX: 100, endY: 0 } });
      trace.dispatch({ type: "SET_MODE", mode: "pan" });
    });
    expect(document.activeElement?.id).toBe("ruler-length");
    expect(host.querySelector("#objects-panel")!.hasAttribute("hidden")).toBe(false);
    expect(trace.calibration).toBeNull();
    const confirm = [...host.querySelectorAll<HTMLButtonElement>("button")].find(item => item.textContent === "Confirm scale")!;
    expect(confirm.disabled).toBe(true);
    expect(host.querySelector<HTMLInputElement>("#ruler-length")!.value).toBe("");
    await act(() => trace.dispatch({ type: "SET_RULER_LENGTH_INPUT", value: "82" }));
    expect(confirm.disabled).toBe(false);
    await act(() => confirm.click());
    expect(trace.calibration).not.toBeNull();
    expect(host.querySelector("#objects-panel #trace-settings-crop")).not.toBeNull();
  });

  it("preserves geometry and canvas when revisiting steps, resizing, and exporting", async () => {
    await finishTrace();
    const before = trace.outline;
    await act(() => button("trace-workflow-photo").click());
    await act(() => button("trace-workflow-outline").click());
    expect(trace.outline).toBe(before);
    await act(() => {
      Object.defineProperty(window, "innerWidth", { configurable: true, value: 900 });
      window.dispatchEvent(new Event("resize"));
    });
    await act(() => button("button-export-outline").click());
    const actions = host.querySelector('[aria-label="6. Add or Export"]')!;
    expect(actions.querySelector('[data-testid="button-add-to-bin"]')?.textContent).toBe("Add to Bin");
    expect(actions.querySelector('[data-testid="button-export-outline"]')?.textContent).toBe("Export Tool Outline");
    expect(host.querySelectorAll('[data-testid="button-export-outline"]')).toHaveLength(1);
    expect(host.querySelector("#objects-panel #format")).toBeNull();
    expect(exportTrace).toHaveBeenCalledOnce();
    expect(trace.outline).toBe(before);
    expect(canvasMounts).toBe(1);
  });

  it.each([1440, 900])("starts contour editing from Outline properties without changing the trace (width=%s)", async width => {
    await finishTrace();
    await act(() => {
      Object.defineProperty(window, "innerWidth", { configurable: true, value: width });
      window.dispatchEvent(new Event("resize"));
    });
    await act(() => button("trace-workflow-outline").click());
    const before = { outline: trace.outline, calibration: trace.calibration, history: trace.history };
    expect(button("button-edit-contour").closest("#objects-panel")).not.toBeNull();
    await act(() => button("button-edit-contour").click());
    expect(trace.mode).toBe("edit");
    expect(trace.selection).not.toBeNull();
    expect(trace).toMatchObject(before);
    expect(reprocess).not.toHaveBeenCalled();
    expect(canvasMounts).toBe(1);
    // On compact screens the properties sheet must yield to the editing canvas.
    expect(host.querySelector("#objects-panel")!.hasAttribute("hidden")).toBe(width < 1100);
    expect(button("button-edit-contour").getAttribute("aria-pressed")).toBe("true");
  });

  it("keeps a compact canvas accessible during ruler placement, then shows confirmation", async () => {
    await loadPhoto();
    await act(() => {
      Object.defineProperty(window, "innerWidth", { configurable: true, value: 900 });
      window.dispatchEvent(new Event("resize"));
    });
    await act(() => button("trace-workflow-scale").click());
    expect(host.querySelector("#objects-panel")!.hasAttribute("hidden")).toBe(false);
    await act(() => button("button-set-scale").click());
    expect(trace.mode).toBe("calibrate");
    expect(host.querySelector("#objects-panel")!.hasAttribute("hidden")).toBe(true);
    await act(() => {
      trace.dispatch({ type: "SET_DRAFT_CALIBRATION", draftCalibration: { startX: 0, startY: 0, endX: 100, endY: 0 } });
      trace.dispatch({ type: "SET_MODE", mode: "pan" });
    });
    expect(host.querySelector("#objects-panel")!.hasAttribute("hidden")).toBe(false);
    expect(document.activeElement?.id).toBe("ruler-length");
  });

  it("returns to correction settings after four page corners on a compact canvas", async () => {
    await loadPhoto();
    await act(() => {
      Object.defineProperty(window, "innerWidth", { configurable: true, value: 900 });
      window.dispatchEvent(new Event("resize"));
    });
    await act(() => button("button-select-perspective-points").click());
    expect(host.querySelector("#objects-panel")!.hasAttribute("hidden")).toBe(true);
    for (const point of [{ x: 10, y: 10 }, { x: 500, y: 10 }, { x: 500, y: 400 }, { x: 10, y: 400 }]) {
      await act(() => trace.dispatch({ type: "ADD_PERSPECTIVE_POINT", point }));
    }
    expect(trace.mode).toBe("pan");
    expect(host.querySelector("#objects-panel")!.hasAttribute("hidden")).toBe(false);
    expect(document.activeElement?.id).toBe("manual-perspective-paper");
    expect(button("button-apply-manual-perspective").disabled).toBe(true);
  });

  it("returns to an available step when clearing prerequisites", async () => {
    await finishTrace();
    await act(() => button("trace-workflow-margin").click());
    await act(() => trace.dispatch({ type: "SET_REGION", region: null }));
    expect(button("trace-workflow-margin").getAttribute("aria-label")).toBe("5. Margin");
    expect(button("trace-workflow-region").getAttribute("aria-current")).toBe("step");
    expect(host.querySelector("#objects-panel #margin")).toBeNull();
    await act(() => trace.dispatch({ type: "SET_MODE", mode: "calibrate" }));
    expect(button("trace-workflow-scale").getAttribute("aria-current")).toBe("step");
  });

  it("keeps paper selection when changing layouts and hides unavailable controls", async () => {
    await loadPhoto();
    await act(() => trace.dispatch({ type: "SET_PERSPECTIVE_PAPER", paper: "letter" }));
    await act(() => root.render(<TooltipProvider><ShapeLibraryProvider><TraceProvider><Harness enabled={false} /></TraceProvider></ShapeLibraryProvider></TooltipProvider>));
    expect(host.querySelector("#manual-perspective-paper")?.textContent).toContain("US Letter");
    expect(host.querySelector("#include-interior-holes")).toBeNull();
    expect(host.querySelector('[role="slider"][aria-label="Sensitivity"]')).toBeNull();
    await act(() => trace.dispatch({ type: "SET_CALIBRATION", calibration }));
    await act(() => {
      trace.dispatch({ type: "SET_REGION", region: { x: 0, y: 0, width: 100, height: 100 } });
      trace.dispatch({ type: "REGION_COMMITTED" });
    });
    expect(host.querySelector("#include-interior-holes")).not.toBeNull();
  });

  it("gives margin its own optional properties and resets it without re-detection", async () => {
    await finishTrace();
    expect(host.querySelector("#objects-panel #margin")).toBeNull();
    expect(button("trace-workflow-margin").getAttribute("aria-label")).toBe("5. Margin");
    expect(button("trace-workflow-margin").querySelector("svg.lucide-check")).toBeNull();
    await act(() => button("trace-workflow-margin").click());
    expect(host.querySelector("#objects-panel #margin")?.textContent).toContain("0 mm — no margin");
    expect(button("button-reset-margin").disabled).toBe(true);
    expect(button("trace-workflow-margin").getAttribute("aria-label")).toBe("5. Margin (complete)");
    // Choose a margin through the same dropdown used in the properties panel.
    await act(() => host.querySelector<HTMLButtonElement>("#margin")!.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true })));
    await act(() => [...document.querySelectorAll<HTMLElement>('[role="option"]')].find(option => option.textContent === "1.0 mm")!.click());
    expect(trace.margin).toBe(1);
    expect(button("trace-workflow-margin").getAttribute("aria-label")).toBe("5. Margin (complete)");
    expect(button("trace-workflow-margin").textContent).toContain("1.0 mm");
    expect(button("trace-workflow-margin").querySelector("svg.lucide-check")).not.toBeNull();
    await act(() => button("button-reset-margin").click());
    expect(trace.margin).toBe(0);
    expect(button("trace-workflow-margin").getAttribute("aria-label")).toBe("5. Margin (complete)");
    expect(reprocess).not.toHaveBeenCalled();
    expect(host.querySelector("#objects-panel")?.textContent).not.toContain("Bin clearance is added on top");
    await act(() => host.querySelector<HTMLButtonElement>('[aria-label="About trace margin"]')!.click());
    expect(document.querySelector('[role="tooltip"]')?.textContent).toContain("Bin clearance is added on top");
    expect(trace.margin).toBe(0);
    await act(() => document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true })));
    await act(() => trace.dispatch({ type: "UNDO" }));
    expect(trace.margin).toBe(1);
    expect(button("trace-workflow-margin").getAttribute("aria-label")).toBe("5. Margin (complete)");
    expect(button("trace-workflow-margin").textContent).toContain("1.0 mm");
    await act(() => trace.dispatch({ type: "REDO" }));
    expect(trace.margin).toBe(0);
    expect(button("trace-workflow-margin").getAttribute("aria-label")).toBe("5. Margin (complete)");
    await act(() => trace.dispatch({ type: "SET_MARGIN", margin: null }));
    expect(button("trace-workflow-margin").getAttribute("aria-label")).toBe("5. Margin");
  });

  it.each([0, 1])("requires a Margin visit even with an existing %s mm value, and resets review for a new photo", async margin => {
    await finishTrace();
    await act(() => trace.dispatch({ type: "SET_MARGIN", margin }));
    const completion = () => button("trace-workflow-margin").getAttribute("aria-label");
    expect(completion()).toBe("5. Margin");
    await act(() => button("button-export-outline").click());
    expect(completion()).toBe("5. Margin");
    await act(() => button("trace-workflow-margin").click());
    expect(completion()).toBe("5. Margin (complete)");
    await act(() => button("trace-workflow-outline").click());
    expect(completion()).toBe("5. Margin (complete)");
    // Guided controls can remount their section bodies without losing the visit.
    await act(() => trace.dispatch({ type: "SET_MODE", mode: "calibrate" }));
    expect(completion()).toBe("5. Margin");
    await act(() => trace.dispatch({ type: "SET_CALIBRATION", calibration }));
    expect(completion()).toBe("5. Margin (complete)");
    await finishTrace();
    expect(completion()).toBe("5. Margin");
    await act(() => button("trace-workflow-margin").click());
    expect(completion()).toBe("5. Margin (complete)");
  });

  it("restores a collapsed inspector when another workflow step is chosen", async () => {
    await finishTrace();
    await act(() => host.querySelector<HTMLButtonElement>('[aria-label="Collapse properties panel"]')!.click());
    expect(host.querySelector("#objects-panel")!.hasAttribute("hidden")).toBe(true);
    await act(() => button("trace-workflow-margin").click());
    expect(host.querySelector("#objects-panel")!.hasAttribute("hidden")).toBe(false);
    expect(host.querySelector("#objects-panel #margin")).not.toBeNull();
  });
});
