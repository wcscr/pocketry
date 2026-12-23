import * as React from "react";
import { ExperimentalFeaturesProvider } from "@/state/experimental-features";
import { setExperimentalTools } from "./trace-experimental.test-support";
import { createRoot } from "react-dom/client";
import { afterEach, expect, it, vi } from "vitest";
import { initialTraceState, TraceProvider, useTrace, type TraceStore } from "@/state/trace-store";
import { applySensitivity } from "@/lib/detect/otsu";
import { TraceCurveSettings, TraceDetectionControls } from "./trace-detection-controls";
import { asymmetricHandle } from "@/lib/geometry/curve-symmetry.test-support";

class NoopResizeObserver implements ResizeObserver {
  observe() {}
  unobserve() {}
  disconnect() {}
}

afterEach(() => {
  setExperimentalTools(false);
  vi.unstubAllGlobals();
  document.body.replaceChildren();
});

it("makes editable curves discoverable and opt-in, with undoable conversion and recovery", async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true); vi.stubGlobal("ResizeObserver", NoopResizeObserver);
  let trace!: TraceStore; function Harness() { trace = useTrace(); return <TraceCurveSettings onReprocess={() => {}} />; }
  const host = document.createElement("div"); document.body.appendChild(host); const root = createRoot(host);
  try {
    await React.act(async () => root.render(<TraceProvider><Harness /></TraceProvider>));
    const toggle = () => host.querySelector<HTMLButtonElement>('#editable-curves')!;
    expect(toggle().getAttribute("aria-checked")).toBe("false");
    React.act(() => toggle().click()); expect(trace.editableCurves).toBe(true); expect(trace.curves).toBeUndefined();
    React.act(() => trace.dispatch({ type: "CURVES_COMMITTED", curves: asymmetricHandle, label: "Curves" }));
    const curves = trace.curves, index = trace.history.index;
    React.act(() => toggle().click()); expect(trace.curves).toBeUndefined(); expect(trace.editableCurves).toBe(false); expect(trace.history.index).toBe(index + 1);
    React.act(() => trace.undo()); expect(trace.curves).toEqual(curves); expect(toggle().getAttribute("aria-checked")).toBe("true");
  } finally { React.act(() => root.unmount()); }
});

it.each(["Cancel", "Keep current outline", "Re-detect photo"])("asks before enabling curves on an existing trace: %s", async choice => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true); vi.stubGlobal("ResizeObserver", NoopResizeObserver);
  let trace!: TraceStore; const reprocess = vi.fn();
  function Harness() { trace = useTrace(); return <TraceCurveSettings onReprocess={reprocess} />; }
  const host = document.createElement("div"); document.body.appendChild(host); const root = createRoot(host);
  try {
    await React.act(async () => root.render(<TraceProvider><Harness /></TraceProvider>));
    React.act(() => {
      trace.dispatch({ type: "SOURCE_LOADED", imageUrl: "photo", fileName: "Tool" });
      trace.dispatch({ type: "SET_REGION", region: { x: 0, y: 0, width: 100, height: 100 } });
      trace.dispatch({ type: "OUTLINE_COMMITTED", outline: [{ outer: [{ x: 10, y: 10 }, { x: 90, y: 10 }, { x: 50, y: 90 }], holes: [] }], label: "Manual edit" });
    });
    const outline = trace.outline, history = trace.history;
    React.act(() => host.querySelector<HTMLButtonElement>("#editable-curves")!.click());
    expect(document.querySelector('[role="dialog"]')?.textContent).toContain("Undo restores them");
    expect(trace.editableCurves).toBe(false); expect(reprocess).not.toHaveBeenCalled();
    React.act(() => [...document.querySelectorAll<HTMLButtonElement>('[role="dialog"] button')].find(b => b.textContent === choice)!.click());
    expect(trace.editableCurves).toBe(choice !== "Cancel");
    expect(trace.outline).toBe(outline); expect(trace.history).toBe(history);
    if (choice === "Re-detect photo") expect(reprocess).toHaveBeenCalledExactlyOnceWith({ sensitivity: 128, includeInteriorHoles: false, boundary: "teed", editableCurves: true });
    else expect(reprocess).not.toHaveBeenCalled();
  } finally { React.act(() => root.unmount()); }
});

it("explains hole detection for each method and keeps the switch available unless processing", async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.stubGlobal("ResizeObserver", NoopResizeObserver);
  let trace!: TraceStore;
  const reprocess = vi.fn();
  function Harness() { trace = useTrace(); return <TraceDetectionControls onReprocess={reprocess} />; }
  const host = document.createElement("div"); document.body.appendChild(host);
  const root = createRoot(host);
  try {
    await React.act(async () => root.render(<TraceProvider><Harness /></TraceProvider>));
    expect(trace.boundaryMethod).toBe("teed");
    expect(host.querySelector<HTMLSelectElement>("#outline-detection-method")!.value).toBe("teed");
    expect(host.querySelector<HTMLButtonElement>("#include-interior-holes")!.disabled).toBe(false);
    const holesHelpId = host.querySelector("#include-interior-holes")!.getAttribute("aria-describedby")!;
    expect(document.getElementById(holesHelpId)?.textContent).toBe("Tool edges traces only the outer boundary. Enabling holes asks to switch to Color contrast.");
    expect(reprocess).not.toHaveBeenCalled();
    await React.act(async () => { const method = host.querySelector<HTMLSelectElement>("#outline-detection-method")!;
      method.value = "color"; method.dispatchEvent(new Event("change", { bubbles: true })); });
    expect(trace.boundaryMethod).toBe("color");
    expect(host.querySelector<HTMLButtonElement>("#include-interior-holes")!.disabled).toBe(false);
    expect(document.getElementById(holesHelpId)).toBeNull();
    expect(host.querySelector("#include-interior-holes")!.hasAttribute("aria-describedby")).toBe(false);
    await React.act(async () => { const method = host.querySelector<HTMLSelectElement>("#outline-detection-method")!;
      method.value = "auto"; method.dispatchEvent(new Event("change", { bubbles: true })); });
    expect(document.getElementById(holesHelpId)?.textContent).toBe("With holes enabled, Automatic uses Color contrast.");
    React.act(() => host.querySelector<HTMLButtonElement>("#include-interior-holes")!.click());
    expect(reprocess).toHaveBeenLastCalledWith({ sensitivity: 128, includeInteriorHoles: true });
    React.act(() => trace.dispatch({ type: "SET_PROCESSING", processing: true }));
    expect(host.querySelector<HTMLButtonElement>("#include-interior-holes")!.disabled).toBe(true);
    React.act(() => trace.dispatch({ type: "SET_PROCESSING", processing: false }));
    await React.act(async () => { const method = host.querySelector<HTMLSelectElement>("#outline-detection-method")!;
      method.value = "color"; method.dispatchEvent(new Event("change", { bubbles: true })); });
    React.act(() => trace.dispatch({ type: "SOURCE_LOADED", imageUrl: "data:color", fileName: "other background" }));
    expect(trace.boundaryMethod).toBe("color");
    React.act(() => trace.dispatch({ type: "SET_INCLUDE_INTERIOR_HOLES", include: true }));
    await React.act(async () => { const method = host.querySelector<HTMLSelectElement>("#outline-detection-method")!;
      method.value = "teed"; method.dispatchEvent(new Event("change", { bubbles: true })); });
    expect(trace.boundaryMethod).toBe("teed");
    expect(trace.includeInteriorHoles).toBe(false);
    expect(host.querySelector<HTMLButtonElement>("#include-interior-holes")!.disabled).toBe(false);
    expect(reprocess).toHaveBeenLastCalledWith({ sensitivity: 128, includeInteriorHoles: false, boundary: "teed", restart: true });
    React.act(() => trace.dispatch({ type: "SOURCE_LOADED", imageUrl: "data:new", fileName: "next tool" }));
    expect(trace.boundaryMethod).toBe("teed");
    expect(trace.includeInteriorHoles).toBe(false);
  } finally { React.act(() => root.unmount()); }
});

it.each([false, true])("offers a one-shot retry after detection and protects edited outlines (compact=%s)", async compact => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.stubGlobal("ResizeObserver", NoopResizeObserver);
  let trace!: TraceStore;
  const reprocess = vi.fn();
  function Harness() { trace = useTrace(); return <TraceDetectionControls compact={compact} onReprocess={reprocess} />; }
  const host = document.createElement("div");
  document.body.append(host);
  const root = createRoot(host);
  const button = (label: string) => [...document.querySelectorAll("button")].find(item => item.textContent === label);
  const retry = () => button("Retry at higher resolution");
  try {
    await React.act(async () => root.render(<TraceProvider><Harness /></TraceProvider>));
    const region = { x: 0, y: 0, width: 80, height: 80 };
    const outline = [{ outer: [{ x: 2, y: 2 }, { x: 70, y: 2 }, { x: 35, y: 70 }], holes: [] }];
    React.act(() => {
      trace.dispatch({ type: "SOURCE_LOADED", imageUrl: "photo", fileName: "Tool" });
      trace.dispatch({ type: "SET_REGION", region });
    });
    expect(retry()).toBeUndefined();
    React.act(() => trace.dispatch({ type: "DETECTED", imageUrl: "photo", region, outline, rawOutline: outline, svg: "" }));
    React.act(() => retry()!.click());
    expect(reprocess).toHaveBeenCalledExactlyOnceWith({ sensitivity: 128, includeInteriorHoles: false, highDetail: true });
    reprocess.mockClear();
    React.act(() => {
      trace.dispatch({ type: "SET_SENSITIVITY", sensitivity: 96 });
      trace.dispatch({ type: "OUTLINE_COMMITTED", outline: [{ ...outline[0], outer: outline[0].outer.map(point => ({ ...point, x: point.x + 1 })) }], label: "Edit contour" });
    });
    React.act(() => retry()!.click());
    expect(reprocess).not.toHaveBeenCalled();
    React.act(() => button("Keep my edits")!.click());
    expect(reprocess).not.toHaveBeenCalled();
    React.act(() => retry()!.click());
    React.act(() => button("Replace manual edits")!.click());
    expect(reprocess).toHaveBeenCalledExactlyOnceWith({ sensitivity: 96, includeInteriorHoles: false, highDetail: true });
    React.act(() => trace.dispatch({ type: "SET_BOUNDARY_METHOD", method: "color" }));
    expect(retry()).toBeUndefined();
  } finally { React.act(() => root.unmount()); }
});

it.each([false, true])("confirms a method switch when enabling holes, preserving edits on cancel and through Undo (manual edits=%s)", async edited => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true); vi.stubGlobal("ResizeObserver", NoopResizeObserver);
  let trace!: TraceStore; const reprocess = vi.fn();
  function Harness() { trace = useTrace(); return <TraceDetectionControls onReprocess={reprocess} />; }
  const host = document.createElement("div"); document.body.append(host); const root = createRoot(host);
  try {
    await React.act(async () => root.render(<TraceProvider><Harness /></TraceProvider>));
    const outline = [{ outer: [{ x: 10, y: 10 }, { x: 90, y: 10 }, { x: 50, y: 90 }], holes: [] }];
    const region = { x: 0, y: 0, width: 100, height: 100 };
    React.act(() => {
      trace.dispatch({ type: "SOURCE_LOADED", imageUrl: "photo", fileName: "Tool" });
      trace.dispatch({ type: "SET_REGION", region });
      trace.dispatch({ type: "DETECTED", imageUrl: "photo", region, outline, rawOutline: outline, svg: "" });
      if (edited) {
        trace.dispatch({ type: "SET_SENSITIVITY", sensitivity: 97 });
        trace.dispatch({ type: "OUTLINE_COMMITTED", outline: [{ ...outline[0], outer: [...outline[0].outer, { x: 5, y: 50 }] }], label: "Edit contour" });
      }
    });
    const before = trace;
    const toggle = () => React.act(() => host.querySelector<HTMLButtonElement>("#include-interior-holes")!.click());
    const choose = (label: string) => React.act(() => [...document.querySelectorAll<HTMLButtonElement>('[role="dialog"] button')].find(button => button.textContent === label)!.click());
    toggle();
    expect(document.querySelector('[role="dialog"]')?.textContent).toContain("Switch detection to include holes?");
    expect(document.querySelector('[role="dialog"]')?.textContent).toContain("replaces your outline and edits");
    expect(reprocess).not.toHaveBeenCalled();
    expect(trace.boundaryMethod).toBe("teed"); expect(trace.includeInteriorHoles).toBe(false);
    choose("Keep current outline");
    expect(document.querySelector('[role="dialog"]')).toBeNull();
    expect(trace.outline).toBe(before.outline); expect(trace.history).toBe(before.history);
    expect(trace.sensitivity).toBe(before.sensitivity);
    expect(trace.boundaryMethod).toBe("teed"); expect(trace.includeInteriorHoles).toBe(false);
    toggle(); choose("Switch and include holes");
    expect(reprocess).toHaveBeenCalledExactlyOnceWith({ boundary: "color", restart: true, sensitivity: 128, includeInteriorHoles: true });
    // Accepted settings are published only with successful detection.
    expect(trace.outline).toBe(before.outline); expect(trace.history).toBe(before.history);
    expect(trace.boundaryMethod).toBe("teed"); expect(trace.includeInteriorHoles).toBe(false);
    React.act(() => trace.dispatch({ type: "DETECTED", imageUrl: "photo", region, outline, rawOutline: outline, svg: "",
      settings: { boundaryMethod: "color", includeInteriorHoles: true, sensitivity: 128,
        tolerancePx: initialTraceState.tolerancePx, smoothing: initialTraceState.smoothing } }));
    expect(trace.boundaryMethod).toBe("color"); expect(trace.includeInteriorHoles).toBe(true);
    React.act(() => trace.undo());
    expect(trace.outline).toEqual(before.outline); expect(trace.sensitivity).toBe(before.sensitivity);
    expect(trace.boundaryMethod).toBe("teed"); expect(trace.includeInteriorHoles).toBe(false);
  } finally { React.act(() => root.unmount()); }
});

it.each([false, true])("higher sensitivity includes more while preserving stored settings (compact=%s)", async compact => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.stubGlobal("ResizeObserver", NoopResizeObserver);
  let trace!: TraceStore;
  const reprocess = vi.fn();
  function Harness() {
    trace = useTrace();
    return <TraceDetectionControls compact={compact} onReprocess={reprocess} />;
  }
  const host = document.createElement("div"); document.body.appendChild(host);
  const root = createRoot(host);
  try {
    await React.act(async () => root.render(<TraceProvider><Harness /></TraceProvider>));
    const slider = host.querySelector('[role="slider"][aria-label="Sensitivity"]')!;
    expect(slider.getAttribute("aria-valuenow")).toBe("0");
    expect(host.textContent).toContain("auto");
    React.act(() => trace.dispatch({ type: "SET_SENSITIVITY", sensitivity: 64 }));
    expect(slider.getAttribute("aria-valuenow")).toBe("64");
    expect(host.textContent).toContain("+64");
    expect(reprocess).not.toHaveBeenCalled();
    const key = (key: string) => React.act(async () => {
      slider.dispatchEvent(new KeyboardEvent("keydown", { key, bubbles: true }));
    });
    await key("ArrowRight");
    expect(slider.getAttribute("aria-valuenow")).toBe("65");
    expect(host.textContent).toContain("+65");
    expect(reprocess).toHaveBeenLastCalledWith({ sensitivity: 63, includeInteriorHoles: false });
    expect(applySensitivity(128, trace.sensitivity)).toBeLessThan(applySensitivity(128, 64));
    await key("ArrowLeft"); expect(trace.sensitivity).toBe(64);
    await key("Home"); expect(trace.sensitivity).toBe(255); expect(host.textContent).toContain("-127");
    await key("End"); expect(trace.sensitivity).toBe(0); expect(host.textContent).toContain("+128");
    if (!compact) {
      await React.act(async () => host.querySelector<HTMLButtonElement>('[aria-label="About sensitivity"]')!.focus());
      expect(document.querySelector('[role="tooltip"]')?.textContent).toContain("Higher includes more of the image");
    }
  } finally { React.act(() => root.unmount()); }
});

it.each([false, true])("keeps detection tuning without correction brushes in experimental mode (compact=%s)", async compact => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.stubGlobal("ResizeObserver", NoopResizeObserver);
  let trace!: TraceStore;
  function Harness() {
    trace = useTrace();
    return <TraceDetectionControls compact={compact} onReprocess={() => {}} />;
  }
  const host = document.createElement("div");
  document.body.append(host);
  const root = createRoot(host);
  try {
    await React.act(async () => root.render(<ExperimentalFeaturesProvider><TraceProvider><Harness /></TraceProvider></ExperimentalFeaturesProvider>));
    const region = { x: 0, y: 0, width: 80, height: 80 };
    const outline = [{ outer: [{ x: 2, y: 2 }, { x: 70, y: 2 }, { x: 35, y: 70 }], holes: [] }];
    React.act(() => {
      trace.dispatch({ type: "SOURCE_LOADED", imageUrl: "photo", fileName: "Tool" });
      trace.dispatch({ type: "SET_REGION", region });
      trace.dispatch({ type: "DETECTED", imageUrl: "photo", region, outline, rawOutline: outline, svg: "" });
    });
    setExperimentalTools(true);
    expect(host.querySelector('[aria-label="Sensitivity"]')).not.toBeNull();
    expect(host.querySelector('[aria-label="Simplification"]')).not.toBeNull();
    const actions = [...host.querySelectorAll("button")].map(button => button.textContent?.trim());
    expect(actions).not.toContain("Correct");
    expect(actions).not.toContain("Correct outline");
  } finally { React.act(() => root.unmount()); }
});

it.each([false, true])("names point reduction consistently in drawer and compact controls (compact=%s)", async (compact) => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.stubGlobal("ResizeObserver", NoopResizeObserver);
  const host = document.createElement("div");
  document.body.appendChild(host);
  const root = createRoot(host);
  try {
    await React.act(async () => {
      root.render(<ExperimentalFeaturesProvider><TraceProvider><TraceDetectionControls compact={compact} onReprocess={() => {}} /></TraceProvider></ExperimentalFeaturesProvider>);
    });
    expect(host.querySelector('[aria-label="Simplification"]')).toBeNull();
    setExperimentalTools(true);
    const slider = host.querySelector(`[id="${compact ? "mobile-detail" : "detail"}"]`);
    expect(slider?.getAttribute("aria-label")).toBe("Simplification");
    expect(host.textContent).not.toContain("Higher values use fewer points and may omit small features");
    if (!compact) {
      await React.act(async () => host.querySelector<HTMLButtonElement>('[aria-label="About simplification"]')!.focus());
      expect(document.querySelector('[role="tooltip"]')?.textContent).toContain("Higher values use fewer points and may omit small features");
      React.act(() => document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true })));
      expect(document.querySelector('[role="tooltip"]')).toBeNull();
    }
  } finally { React.act(() => root.unmount()); }
});


it.each(["restart", "switch"])("confirms %s even without point edits, and keeps the accepted state until success", async action => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true); vi.stubGlobal("ResizeObserver", NoopResizeObserver);
  let trace!: TraceStore; const reprocess = vi.fn();
  function Harness() { trace = useTrace(); return <TraceDetectionControls onReprocess={reprocess} />; }
  const host = document.createElement("div"); document.body.append(host); const root = createRoot(host);
  try {
    await React.act(async () => root.render(<TraceProvider><Harness /></TraceProvider>));
    const restart = () => [...host.querySelectorAll<HTMLButtonElement>("button")].find(b => b.textContent === "Restart outline detection")!;
    expect(restart().disabled).toBe(true);
    React.act(() => {
      trace.dispatch({ type: "SOURCE_LOADED", imageUrl: "photo", fileName: "Tool" });
      trace.dispatch({ type: "SET_REGION", region: { x: 10, y: 20, width: 300, height: 200 } });
      trace.dispatch({ type: "SET_SENSITIVITY", sensitivity: 97 });
      trace.dispatch({ type: "SET_TOLERANCE", tolerancePx: 3 });
      const outline = [{ outer: [{ x: 10, y: 10 }, { x: 90, y: 10 }, { x: 50, y: 90 }], holes: [] }];
      trace.dispatch({ type: "DETECTED", imageUrl: "photo", region: { x: 10, y: 20, width: 300, height: 200 }, outline, rawOutline: outline, svg: "" });
    });
    const before = trace;
    const request = () => React.act(() => {
      if (action === "restart") restart().click();
      else { const select = host.querySelector<HTMLSelectElement>("select")!; select.value = "color"; select.dispatchEvent(new Event("change", { bubbles: true })); }
    });
    const choose = (label: string) => React.act(() => [...document.querySelectorAll<HTMLButtonElement>('[role="dialog"] button')].find(b => b.textContent === label)!.click());
    request();
    expect(document.querySelector('[role="dialog"]')?.textContent).toContain("Your photo, calibration, region and margin stay in place");
    expect(reprocess).not.toHaveBeenCalled();
    choose("Keep current outline");
    expect(trace.outline).toBe(before.outline); expect(trace.history).toBe(before.history);
    expect(trace.sensitivity).toBe(97); expect(trace.boundaryMethod).toBe("teed");
    request(); choose(action === "restart" ? "Restart detection" : "Switch and restart");
    expect(reprocess).toHaveBeenCalledExactlyOnceWith({ restart: true, sensitivity: 128, includeInteriorHoles: false, boundary: action === "restart" ? "teed" : "color" });
    expect(trace.outline).toBe(before.outline); expect(trace.history).toBe(before.history);
    expect(trace.sensitivity).toBe(97); expect(trace.tolerancePx).toBe(3); expect(trace.boundaryMethod).toBe("teed");
    React.act(() => trace.dispatch({ type: "SET_PROCESSING", processing: true }));
    expect(restart().disabled).toBe(true);
  } finally { React.act(() => root.unmount()); }
});

it.each(["none", "sensitivity", "simplification", "smoothing", "edits", "undone edits", "restored defaults", "compatible holes", "incompatible holes", "curves preference"])(
  "warns on a method switch only when adjustments would be discarded: %s", async adjustment => {
    vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true); vi.stubGlobal("ResizeObserver", NoopResizeObserver);
    let trace!: TraceStore;
    const reprocess = vi.fn((settings: Parameters<React.ComponentProps<typeof TraceDetectionControls>["onReprocess"]>[0]) => {
      trace.dispatch({ type: "DETECTED", imageUrl: trace.imageUrl, region: trace.region,
        outline: trace.outline.map(shape => ({ ...shape })), rawOutline: trace.rawOutline, svg: "",
        settings: { boundaryMethod: settings.boundary!, sensitivity: settings.sensitivity,
          includeInteriorHoles: settings.includeInteriorHoles, tolerancePx: initialTraceState.tolerancePx, smoothing: initialTraceState.smoothing } });
    });
    function Harness() { trace = useTrace(); return <TraceDetectionControls onReprocess={reprocess} />; }
    const host = document.createElement("div"); document.body.append(host); const root = createRoot(host);
    try {
      await React.act(async () => root.render(<TraceProvider><Harness /></TraceProvider>));
      const outline = [{ outer: [{ x: 10, y: 10 }, { x: 90, y: 10 }, { x: 50, y: 90 }], holes: [] }];
      React.act(() => {
        trace.dispatch({ type: "SOURCE_LOADED", imageUrl: "photo", fileName: "Tool" });
        trace.dispatch({ type: "SET_REGION", region: { x: 0, y: 0, width: 100, height: 100 } });
        if (adjustment === "sensitivity") trace.dispatch({ type: "SET_SENSITIVITY", sensitivity: 97 });
        if (adjustment === "simplification") trace.dispatch({ type: "SET_TOLERANCE", tolerancePx: 3 });
        if (adjustment === "smoothing") trace.dispatch({ type: "SET_SMOOTHING", smoothing: 2 });
        if (adjustment.includes("holes")) {
          trace.dispatch({ type: "SET_BOUNDARY_METHOD", method: "color" });
          trace.dispatch({ type: "SET_INCLUDE_INTERIOR_HOLES", include: true });
        }
        if (adjustment === "curves preference") trace.dispatch({ type: "SET_EDITABLE_CURVES", enabled: true });
        trace.dispatch({ type: "DETECTED", imageUrl: "photo", region: { x: 0, y: 0, width: 100, height: 100 }, outline, rawOutline: outline, svg: "" });
        if (adjustment === "edits" || adjustment === "undone edits") {
          trace.dispatch({ type: "OUTLINE_COMMITTED", outline: [{ ...outline[0], outer: [...outline[0].outer, { x: 5, y: 50 }] }], label: "Edit contour" });
          if (adjustment === "undone edits") trace.dispatch({ type: "UNDO" });
        }
        if (adjustment === "restored defaults") {
          trace.dispatch({ type: "SET_SENSITIVITY", sensitivity: 97 });
          trace.dispatch({ type: "SET_SENSITIVITY", sensitivity: initialTraceState.sensitivity });
        }
      });
      const before = trace;
      const nextMethod = adjustment === "incompatible holes" ? "teed" : adjustment === "compatible holes" ? "auto" : "color";
      const change = (method: string) => React.act(() => {
        const select = host.querySelector<HTMLSelectElement>("#outline-detection-method")!;
        select.value = method; select.dispatchEvent(new Event("change", { bubbles: true }));
      });
      change(nextMethod);
      const needsWarning = ["sensitivity", "simplification", "smoothing", "edits", "incompatible holes"].includes(adjustment);
      if (needsWarning) {
        expect(document.querySelector('[role="dialog"]')?.textContent).toContain("Switch detection method?");
        expect(reprocess).not.toHaveBeenCalled(); expect(trace.outline).toBe(before.outline); expect(trace.history).toBe(before.history);
      } else {
        expect(document.querySelector('[role="dialog"]')).toBeNull();
        expect(reprocess).toHaveBeenCalledOnce(); expect(trace.boundaryMethod).toBe(nextMethod);
        expect(trace.history.index).toBe(before.history.index + 1);
        expect(trace.includeInteriorHoles).toBe(before.includeInteriorHoles); expect(trace.editableCurves).toBe(before.editableCurves);
        React.act(() => trace.undo()); expect(trace.boundaryMethod).toBe(before.boundaryMethod); expect(trace.outline).toBe(before.outline);
        React.act(() => trace.redo());
        // A previous method-only switch is not itself an adjustment to protect.
        change(before.boundaryMethod);
        expect(document.querySelector('[role="dialog"]')).toBeNull(); expect(reprocess).toHaveBeenCalledTimes(2);
      }
    } finally { React.act(() => root.unmount()); }
  });
