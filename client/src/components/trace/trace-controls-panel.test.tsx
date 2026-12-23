// @vitest-environment jsdom
import * as React from "react";
import { ExperimentalFeaturesProvider } from "@/state/experimental-features";
import { setExperimentalTools } from "./trace-experimental.test-support";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { Calibration } from "@shared/geometry/scale";

import { TooltipProvider } from "@/components/ui/tooltip";
import { downloadBlob } from "@/lib/download";
import { ShapeLibraryProvider } from "@/state/shape-library";
import { TraceProvider, useTrace, initialTraceState, traceReducer, type TraceStore } from "@/state/trace-store";

import { TraceControlsPanel, outlineSummary } from "./trace-controls-panel";
import { useTraceHandoff } from "./trace-handoff";

vi.mock("@/lib/download", () => ({ downloadBlob: vi.fn() }));

const CALIBRATION: Calibration = {
  startX: 0,
  startY: 0,
  endX: 100,
  endY: 0,
  lengthMm: 50,
};

const applyPerspective = vi.fn();
const rotateImage = vi.fn();
const reprocess = vi.fn();
const simplifyOutline = vi.fn();
const detectMarkers = vi.fn();
let trace: TraceStore;

class NoopResizeObserver implements ResizeObserver {
  observe() {}
  unobserve() {}
  disconnect() {}
}

function Harness(): JSX.Element {
  const [active, setActive] = React.useState(true);
  const handoff = useTraceHandoff();
  trace = useTrace();
  const { dispatch } = trace;
  return (
    <>
      <button data-testid="toggle-controls" onClick={() => setActive((value) => !value)}>{active ? "Hide controls" : "Show controls"}</button>
      <button
        data-testid="load-source"
        onClick={() => {
          dispatch({
            type: "SOURCE_LOADED",
            imageUrl: "data:image/png;base64,new-source",
            fileName: "new-source",
          });
          dispatch({
            type: "SOURCE_READY",
            imageSize: { width: 800, height: 600 },
          });
        }}
      >
        Load source
      </button>
      <button
        data-testid="detect-auto-scale"
        onClick={() =>
          dispatch({
            type: "AUTO_CALIBRATION_DETECTED",
            sourceImageUrl: "data:image/png;base64,new-source",
            calibration: CALIBRATION,
          })
        }
      >
        Detect auto scale
      </button>
      <button
        data-testid="detect-auto-perspective"
        onClick={() =>
          dispatch({
            type: "AUTO_CALIBRATION_DETECTED",
            sourceImageUrl: "data:image/png;base64,new-source",
            calibration: CALIBRATION,
            perspective: {
              source: "template",
              paper: "letter",
              points: [
                { x: 10, y: 10 },
                { x: 110, y: 12 },
                { x: 108, y: 140 },
                { x: 12, y: 138 },
              ],
            },
          })
        }
      >
        Detect auto perspective
      </button>
      <button
        data-testid="detect-auto-experimental-perspective"
        onClick={() =>
          dispatch({
            type: "AUTO_CALIBRATION_DETECTED",
            sourceImageUrl: "data:image/png;base64,new-source",
            calibration: CALIBRATION,
            perspective: {
              source: "template",
              paper: "a4",
              template: "a4-experimental",
              points: [
                { x: 10, y: 10 },
                { x: 110, y: 12 },
                { x: 108, y: 140 },
                { x: 12, y: 138 },
              ],
            },
          })
        }
      >
        Detect experimental perspective
      </button>
      <button
        data-testid="complete-perspective-points"
        onClick={() => {
          for (const point of [
            { x: 10, y: 10 },
            { x: 790, y: 12 },
            { x: 788, y: 590 },
            { x: 12, y: 588 },
          ]) {
            dispatch({ type: "ADD_PERSPECTIVE_POINT", point });
          }
        }}
      >
        Complete perspective points
      </button>
      <button
        data-testid="complete-manual-scale"
        onClick={() => {
          dispatch({ type: "SET_MODE", mode: "calibrate" });
          dispatch({
            type: "SET_DRAFT_CALIBRATION",
            draftCalibration: {
              startX: CALIBRATION.startX,
              startY: CALIBRATION.startY,
              endX: CALIBRATION.endX,
              endY: CALIBRATION.endY,
            },
          });
          dispatch({ type: "SET_MODE", mode: "pan" });
        }}
      >
        Place manual ruler
      </button>
      <button
        data-testid="commit-region"
        onClick={() => {
          dispatch({
            type: "SET_REGION",
            region: { x: 10, y: 20, width: 300, height: 200 },
          });
          dispatch({ type: "REGION_COMMITTED" });
        }}
      >
        Commit region
      </button>
      <TraceControlsPanel
        handoff={handoff}
        active={active}
        onReplaceImage={() => {}}
        onStartOver={() => dispatch({ type: "SOURCE_CLEARED" })}
        onRotateImage={rotateImage}
        onExport={() => {}}
        onReprocess={reprocess}
        onSmoothOutline={simplifyOutline}
        onDetectMarkers={detectMarkers}
        onDetectPaperCorners={() => {}}
        onApplyPerspective={applyPerspective}
      />
    </>
  );
}

let host: HTMLDivElement;
let root: Root;

beforeEach(() => {
  applyPerspective.mockReset();
  rotateImage.mockReset();
  reprocess.mockReset();
  vi.mocked(downloadBlob).mockReset();
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.stubGlobal("ResizeObserver", NoopResizeObserver);
  vi.spyOn(window, "requestAnimationFrame").mockImplementation(
    (callback: FrameRequestCallback) =>
      window.setTimeout(() => callback(performance.now()), 0),
  );
  vi.spyOn(window, "cancelAnimationFrame").mockImplementation(
    (handle: number) => window.clearTimeout(handle),
  );
  host = document.createElement("div");
  document.body.appendChild(host);
  root = createRoot(host);
  React.act(() => {
    root.render(
      <TooltipProvider>
        <ShapeLibraryProvider>
          <TraceProvider>
            <ExperimentalFeaturesProvider><Harness /></ExperimentalFeaturesProvider>
          </TraceProvider>
        </ShapeLibraryProvider>
      </TooltipProvider>,
    );
  });
});

afterEach(() => {
  setExperimentalTools(false);
  React.act(() => root.unmount());
  host.remove();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

async function click(testId: string): Promise<void> {
  await React.act(async () => {
    const target = host.querySelector<HTMLButtonElement>(`[data-testid="${testId}"]`);
    const advanced = target?.closest("details");
    if (advanced && !advanced.open) advanced.querySelector("summary")?.click();
    target?.click();
    await new Promise((resolve) => window.setTimeout(resolve, 10));
  });
}

it("adds a square from the Outline controls after empty detection and guards processing", async () => {
  await click("load-source");
  await click("detect-auto-scale");
  React.act(() => trace.dispatch({ type: "ACCEPT_AUTO_CALIBRATION" }));
  await click("commit-region");
  const add = () => host.querySelector<HTMLButtonElement>('[data-testid="button-add-contour"]')!;
  expect(add().disabled).toBe(false);
  await click("button-add-contour");
  expect(trace.outline).toHaveLength(1);
  expect(trace.outline[0].outer).toHaveLength(4);
  expect(trace.selection).toEqual({ shapeIndex: 0, ringIndex: -1 });
  expect(trace.mode).toBe("edit");
  expect(reprocess).not.toHaveBeenCalled();
  const original = trace.outline[0];
  await click("button-add-contour");
  expect(trace.outline).toHaveLength(2);
  expect(trace.outline[0]).toBe(original);
  expect(trace.selection).toEqual({ shapeIndex: 1, ringIndex: -1 });
  React.act(() => trace.dispatch({ type: "SET_PROCESSING", processing: true }));
  expect(add().disabled).toBe(true);
  await click("button-add-contour");
  expect(trace.outline).toHaveLength(2);
});

it("keeps Editable curves and Symmetry & straighten available while advanced outline tools follow the app preference", async () => {
  await prepareOutline();
  const advanced = ["button-position-contour", "button-smooth-outline"];
  const tools = () => advanced.map(id => host.querySelector(`[data-testid="${id}"]`));
  const symmetry = () => [...host.querySelectorAll<HTMLButtonElement>("#trace-settings-detect button")]
    .find(button => button.textContent === "Symmetry & straighten");
  expect(host.querySelector("#editable-curves")).not.toBeNull();
  expect(symmetry()?.disabled).toBe(false);
  expect(symmetry()?.closest("[hidden]")).toBeNull();
  const resize = host.querySelector<HTMLButtonElement>('#trace-settings-detect [data-testid="button-resize-outline"]')!;
  expect(resize.disabled).toBe(false);
  expect(resize.closest("[hidden]")).toBeNull();
  expect(tools()).toEqual([null, null]);
  const history = trace.history;
  setExperimentalTools(true);
  expect(tools().every(Boolean)).toBe(true);
  expect(symmetry()?.disabled).toBe(false);
  setExperimentalTools(false);
  expect(tools()).toEqual([null, null]);
  expect(host.querySelector("#editable-curves")).not.toBeNull();
  expect(symmetry()?.disabled).toBe(false);
  expect(trace.history).toBe(history);
});

it("keeps optional smoothing inside Manual detection settings", async () => {
  setExperimentalTools(true);
  await prepareOutline();
  const ring = [{ x: 10, y: 10 }, { x: 90, y: 10 }, { x: 90, y: 90 }, { x: 10, y: 90 }];
  React.act(() => trace.dispatch({ type: "DETECTED", imageUrl: trace.imageUrl, outline: [{ outer: ring, holes: [] }], rawOutline: [{ outer: ring, holes: [] }], svg: "", region: trace.region }));
  const action = () => host.querySelector<HTMLButtonElement>('[data-testid="button-smooth-outline"]')!;
  expect(action().textContent).toContain("Smooth outline"); expect(action().disabled).toBe(false);
  const manual = [...host.querySelectorAll<HTMLButtonElement>("button")].find(button => button.textContent === "Manual detection settings")!;
  expect(manual).toBeDefined();
  const restart = [...host.querySelectorAll<HTMLButtonElement>("button")].find(button => button.textContent === "Restart outline detection")!;
  expect(host.textContent).not.toContain("Report tracing problem");
  const contours = host.querySelector('[data-testid="detection-contours"]')!;
  expect(contours.compareDocumentPosition(manual) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  expect(manual.compareDocumentPosition(restart) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  expect(manual.compareDocumentPosition(action()) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  expect(manual.getAttribute("aria-expanded")).toBe("false");
  const tuning = document.getElementById(manual.getAttribute("aria-controls")!)!;
  expect(tuning.hidden).toBe(true);
  expect(tuning.contains(action())).toBe(true);
  React.act(() => manual.click());
  expect(manual.getAttribute("aria-expanded")).toBe("true");
  expect(tuning.hidden).toBe(false);
  const history = trace.history;
  await click("button-smooth-outline"); expect(simplifyOutline).toHaveBeenCalled(); expect(trace.history).toBe(history); expect(trace.curves).toBeUndefined();
  React.act(() => trace.dispatch({ type: "OUTLINE_COMMITTED", outline: [{ outer: [...ring, { x: 5, y: 50 }], holes: [] }] }));
  expect(action().disabled).toBe(false); // Auto always previews the currently edited outline.
});

it("offers focused action hints without opening tools or changing the outline", async () => {
  setExperimentalTools(true);
  await prepareOutline();
  expect(host.querySelector('[data-testid="button-import-outline"]')?.textContent).toBe("Import outline from file");
  expect(host.querySelector('[data-testid="button-position-contour"]')?.textContent).toBe("Move & rotate outline");
  const { outline, history, mode } = trace;
  const hints = [
    ["resizing the outline", "ruler or calipers"],
    ["symmetry and straightening", "straighten the photo and outline together"],
    ["adding a manual contour", "different pocket depth in Bin"],
    ["importing an outline from file", "Load a closed SVG outline"],
    ["moving and rotating the outline", "The photo stays fixed"],
    ["editing the outline", "Click an edge to add a point"],
    ["manual detection settings", "Adjust sensitivity"],
    ["restarting outline detection", "keeping the photo, scale, and region"],
  ];
  for (const [label, description] of hints) {
    const hint = host.querySelector<HTMLButtonElement>(`[aria-label="About ${label}"]`)!;
    expect(hint.closest('button:not([aria-label])')).toBeNull();
    await React.act(async () => hint.focus());
    expect(document.querySelector('[role="tooltip"]')?.textContent).toContain(description);
    React.act(() => document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true })));
    expect(document.querySelector('[role="tooltip"]')).toBeNull();
    await React.act(async () => hint.click());
    expect(document.querySelector('[role="tooltip"]')?.textContent).toContain(description);
    React.act(() => hint.click());
    expect(document.querySelector('[role="dialog"]')).toBeNull();
  }
  expect(trace.outline).toBe(outline);
  expect(trace.history).toBe(history);
  expect(trace.mode).toBe(mode);
  expect(reprocess).not.toHaveBeenCalled();
  expect(host.querySelector('button[aria-controls][aria-expanded="false"]')).not.toBeNull();
});

async function changeNumber(id: string, value: string): Promise<void> {
  await React.act(async () => {
    const input = host.querySelector<HTMLInputElement>(`#${id}`);
    expect(input).not.toBeNull();
    input!.focus();
    const setter = Object.getOwnPropertyDescriptor(
      HTMLInputElement.prototype,
      "value",
    )!.set!;
    setter.call(input, value);
    input!.dispatchEvent(new Event("input", { bubbles: true }));
    await new Promise((resolve) => window.setTimeout(resolve, 10));
  });
}

async function confirmNumber(id: string): Promise<void> {
  await React.act(async () => {
    host.querySelector<HTMLInputElement>(`#${id}`)?.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true }));
    await new Promise((resolve) => window.setTimeout(resolve, 10));
  });
}

function section(id: string): HTMLElement | null {
  return host.querySelector<HTMLElement>(`#trace-settings-${id}`);
}

function sectionTrigger(id: string): HTMLButtonElement | null {
  return (
    section(id)?.querySelector<HTMLButtonElement>("[data-panel-section-trigger]") ??
    null
  );
}

async function clickSection(id: string): Promise<void> {
  await React.act(async () => {
    sectionTrigger(id)?.click();
    await new Promise((resolve) => window.setTimeout(resolve, 10));
  });
}

describe("TraceControlsPanel guided workflow", () => {
  it("requires confirmation to clear scale and preserves contours and history", async () => {
    await prepareOutline();
    await clickSection("scale");
    const before = trace;
    const clear = () => [...host.querySelectorAll<HTMLButtonElement>("button")].find(button => button.textContent === "Clear scale")!;
    const confirm = (label: string) => [...document.querySelectorAll<HTMLButtonElement>('[role="alertdialog"] button')].find(button => button.textContent === label)!;
    await React.act(async () => clear().click());
    expect(trace.calibration).toBe(before.calibration);
    await React.act(async () => confirm("Keep working").click());
    expect(trace.calibration).toBe(before.calibration);
    await React.act(async () => clear().click());
    await React.act(async () => confirm("Clear scale").click());
    expect(trace.calibration).toBeNull();
    expect(trace.outline).toBe(before.outline);
    expect(trace.region).toBe(before.region);
    expect(trace.history).toBe(before.history);
  });

  it("dismisses a pending clear when a different photo replaces the source", async () => {
    await prepareOutline();
    await clickSection("crop");
    await click("button-clear-region");
    expect(document.querySelector('[role="alertdialog"]')).not.toBeNull();
    await React.act(async () => {
      trace.dispatch({ type: "SOURCE_LOADED", imageUrl: "new-photo", fileName: "new" });
      trace.dispatch({ type: "SOURCE_READY", imageSize: { width: 800, height: 600 } });
      trace.dispatch({ type: "SET_CALIBRATION", calibration: CALIBRATION });
    });
    expect(document.querySelector('[role="alertdialog"]')).toBeNull();
    expect(trace.calibration).toEqual(CALIBRATION);
  });

  it("blocks export and handoff during a replacement ruler until cancellation or confirmation", async () => {
    await prepareOutline();
    const before = trace.calibration;
    await clickSection("scale");
    await click("button-set-scale");
    const button = (text: string) => [...host.querySelectorAll<HTMLButtonElement>("button")].find(button => button.textContent?.trim() === text)!;
    expect(trace.calibration).toBe(before);
    expect(button("Add to Bin").disabled).toBe(true);
    expect(button("Export Tool Outline").disabled).toBe(true);
    expect(host.textContent).toContain("Your current scale is kept until you confirm the new ruler.");
    await React.act(async () => button("Cancel ruler").click());
    expect(trace.calibration).toBe(before);
    expect(button("Add to Bin").disabled).toBe(false);
    expect(button("Export Tool Outline").disabled).toBe(false);
  });

  it("opens measurement-aid downloads from the hint and keeps them open after hover ends", async () => {
    await click("load-source");
    await click("detect-auto-scale");
    const hint = [...host.querySelectorAll("button")].find(
      (button) => button.textContent === "Accuracy with thick objects",
    )!;
    await React.act(async () => hint.click());
    const link = [...document.querySelectorAll("button")].find(
      (button) => button.textContent === "Download measurement aids",
    )!;
    expect(link).toBeDefined();
    await React.act(async () => link.click());
    const dialog = document.querySelector('[role="dialog"]');
    expect(dialog?.textContent).toContain("3D printable aids");
    expect(dialog?.textContent).toContain("Two-color 3MF");
    expect(dialog?.textContent).not.toContain("STL");
    await React.act(async () => {
      hint.dispatchEvent(new MouseEvent("pointerleave", { bubbles: true }));
      await new Promise((resolve) => window.setTimeout(resolve, 300));
    });
    expect(document.querySelector('[role="dialog"]')).toBe(dialog);
  });

  it("shares one explicitly accessible thickness hint below all automatic options", async () => {
    await click("load-source");
    expect(host.textContent).not.toContain("Accuracy with thick objects");
    await click("detect-auto-perspective");
    const primary = host.querySelector('[data-testid="button-apply-auto-perspective"]');
    expect(document.activeElement).toBe(primary);
    expect(document.querySelector('[role="dialog"]')).toBeNull();

    const hints = [...host.querySelectorAll("button")].filter(
      (button) => button.textContent === "Accuracy with thick objects",
    );
    expect(hints).toHaveLength(1);
    const hint = hints[0];
    const options = host.querySelector('[data-testid="auto-calibration-options"]')!;
    expect(options.contains(hint)).toBe(true);
    expect(options.querySelectorAll("button").item(options.querySelectorAll("button").length - 1)).toBe(hint);
    expect(options.contains(host.querySelector('[data-testid="button-set-scale"]'))).toBe(true);
    expect(hint.querySelector("svg")?.classList.contains("lucide-circle-alert")).toBe(true);
    expect(hint.className).toContain("text-amber-");

    await React.act(async () => hint.focus());
    expect(document.querySelector('[role="dialog"]')).toBeNull();
    await React.act(async () => hint.click());
    const tooltip = document.querySelector('[role="dialog"]');
    expect(tooltip?.textContent).toContain("closer to the camera");
    expect(tooltip?.textContent).toContain("set scale manually");
    expect(tooltip?.textContent).toContain("measurement aid at the feature’s height");
    expect(host.contains(tooltip)).toBe(false);

    await React.act(async () => {
      document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
    });
    expect(document.querySelector('[role="dialog"]')).toBeNull();
    await click("button-accept-auto-scale");
    expect(trace.calibration).toEqual(CALIBRATION);
    expect(document.activeElement).toBe(sectionTrigger("crop"));
  });

  it("keeps detection retry in Scale after choosing manual placement", async () => {
    await click("load-source");
    await click("detect-auto-scale");
    await click("button-set-scale");
    expect(host.textContent).toContain("Set scale manually");
    expect(host.textContent).not.toContain("Auto Calibration Unsuccessful");
    const retry = host.querySelector<HTMLButtonElement>('[data-testid="button-detect-markers"]')!;
    const advanced = retry.closest("details")!;
    expect(advanced.dataset.testid).toBe("manual-calibration-advanced");
    const summary = advanced.querySelector("summary")!;
    const before = { calibration: trace.calibration, history: trace.history, mode: trace.mode };
    expect(advanced.open).toBe(false);
    await React.act(async () => summary.click());
    expect(advanced.open).toBe(true);
    await React.act(async () => summary.click());
    expect(advanced.open).toBe(false);
    expect(advanced.querySelector('[data-testid="button-detect-markers"]')).toBe(retry);
    expect({ calibration: trace.calibration, history: trace.history, mode: trace.mode }).toEqual(before);
    await React.act(async () => summary.click());
    await React.act(async () => retry.click());
    expect(detectMarkers).toHaveBeenCalledOnce();
    expect(document.querySelector('[role="dialog"]')).toBeNull();
  });

  it("opens Scale with its guided action and keeps the output actions available after source load", async () => {
    expect(host.textContent).toContain("Choose or drop an image");
    expect(host.querySelector('[data-testid="button-source-image"]')).toBeNull();
    expect(sectionTrigger("scale")?.disabled).toBe(true);
    expect(
      host.querySelector<HTMLButtonElement>(
        '[data-testid="trace-settings-jump-scale"]',
      )?.disabled,
    ).toBe(true);
    await click("load-source");

    expect(
      Array.from(
        host.querySelectorAll<HTMLElement>('[id^="trace-settings-"]'),
        (element) => element.id,
      ),
    ).toEqual([
      "trace-settings-source",
      "trace-settings-scale",
      "trace-settings-crop",
      "trace-settings-detect",
      "trace-settings-margin",
      "trace-settings-output",
    ]);

    for (const id of ["source", "detect", "crop", "margin"]) {
      expect(section(id)?.dataset.state).toBe("closed");
    }
    expect(section("output")?.dataset.state).toBe("open");
    expect(section("scale")?.dataset.state).toBe("open");
    expect(section("source")?.textContent).toContain("new-source");
    expect(sectionTrigger("scale")?.disabled).toBe(false);
    for (const id of ["crop", "detect", "margin"]) {
      expect(sectionTrigger(id)?.disabled).toBe(true);
    }
    expect(document.activeElement).toBe(sectionTrigger("scale"));
    expect(
      host.querySelector<HTMLButtonElement>('[data-testid="button-set-scale"]')
        ?.className,
    ).toContain("animate-pulse");

    await click("button-set-scale");
    expect(
      host.querySelector('[data-testid="button-set-scale"]')?.textContent,
    ).toBe("Cancel ruler");
    expect(
      host.querySelector('[data-testid="manual-scale-guidance"]')?.textContent,
    ).toContain("Set scale manually");
    expect(
      host.querySelector('[data-testid="manual-scale-guidance"]')?.textContent,
    ).toContain("Use a length you can measure, like the width of the tool");
    expect(
      host.querySelector('[data-testid="manual-scale-guidance"]')?.textContent,
    ).toContain("Zoom in for more precise placement");

    expect(host.textContent).toContain("Download optional calibration aids");
    expect(host.textContent).not.toContain("Paper sheets and");
    expect(host.querySelector('[aria-label="Download a measurement aid as 3MF"]')).toBeNull();

  });

  it("offers clockwise and counterclockwise rotation for a loaded source", async () => {
    await click("load-source");
    await clickSection("source");

    expect(section("source")?.textContent).toContain("Rotate left 90°");
    expect(section("source")?.textContent).toContain("Rotate right 90°");
    await click("button-rotate-image-counterclockwise");
    await click("button-rotate-image-clockwise");
    expect(rotateImage).toHaveBeenNthCalledWith(1, "counterclockwise");
    expect(rotateImage).toHaveBeenNthCalledWith(2, "clockwise");
  });

  it("makes an auto-detected sheet scale explicit and waits for acceptance", async () => {
    await click("load-source");
    await click("detect-auto-scale");

    expect(section("scale")?.dataset.state).toBe("open");
    expect(host.textContent).toContain("Scale detected from the sheet");
    expect(host.textContent).toContain("put a measurement aid on the tool at the height you need to fit");
    expect(host.textContent).not.toContain("0.500 mm/px");
    expect([...host.querySelectorAll("button")].filter((button) => button.textContent === "Accuracy with thick objects")).toHaveLength(1);
    const accept = host.querySelector<HTMLButtonElement>(
      '[data-testid="button-accept-auto-scale"]',
    );
    expect(document.activeElement).toBe(accept);

    await click("button-accept-auto-scale");

    expect(section("scale")?.dataset.state).toBe("closed");
    expect(section("crop")?.dataset.state).toBe("open");
    expect(
      host
        .querySelector<HTMLButtonElement>('[data-testid="button-set-region"]')
        ?.getAttribute("aria-pressed"),
    ).toBe("true");
    const regionTrigger = sectionTrigger("crop");
    expect(document.activeElement).toBe(regionTrigger);
    expect(regionTrigger?.className).toContain(
      "animate-[pulse_1s_ease-in-out_3]",
    );
  });

  it("reviews and accepts object-height scale without offering paper correction", async () => {
    await click("load-source");
    await React.act(async () => {
      trace.dispatch({ type: "AUTO_CALIBRATION_DETECTED", sourceImageUrl: "data:image/png;base64,new-source", calibration: { ...CALIBRATION, lengthMm: 80 }, source: "strip" });
    });
    expect(host.textContent).toContain("Scale detected from the reference strip");
    expect(host.textContent).not.toContain("80 mm apart on the 100 mm strip");
    expect(host.querySelector('[data-testid="reference-length-setting"]')).toBeNull();
    expect(host.querySelector('[data-testid="button-select-perspective-points"]')).toBeNull();
    expect(host.querySelector('[data-testid="button-apply-auto-perspective"]')).toBeNull();
    await click("button-accept-auto-scale");
    expect(trace.calibrationSource).toBe("strip");
    await clickSection("scale");
    expect(host.textContent).toContain("Reference-strip scale accepted");

  });

  it.each(["strip", "sheet", "combined"] as const)("lets the user choose %s when paper and an aid are both usable", async (choice) => {
    await click("load-source");
    const aid = { ...CALIBRATION, lengthMm: 85 };
    const paper = { ...CALIBRATION, endX: 500, lengthMm: 250 };
    const perspective = { source: "template" as const, paper: "letter" as const,
      points: [{ x: 10, y: 10 }, { x: 790, y: 10 }, { x: 790, y: 590 }, { x: 10, y: 590 }] as [{ x: number; y: number }, { x: number; y: number }, { x: number; y: number }, { x: number; y: number }] };
    await React.act(async () => trace.dispatch({ type: "AUTO_CALIBRATION_DETECTED", sourceImageUrl: "data:image/png;base64,new-source",
      source: "strip", calibration: aid, paperCalibration: paper, perspective }));
    expect(host.textContent).toContain("Paper and measurement aid detected");
    expect(host.textContent).toContain("Use paper scale only");
    expect(document.activeElement?.getAttribute("data-testid")).toBe("button-correct-perspective-aid-scale");
    expect(trace.calibration).toBeNull();
    const advanced = host.querySelector<HTMLDetailsElement>('[data-testid="advanced-calibration-options"]')!;
    expect(advanced.open).toBe(false);
    const recommended = host.querySelector('[data-testid="button-correct-perspective-aid-scale"]')!;
    expect(recommended.nextElementSibling?.getAttribute("data-testid")).toBe("button-set-scale");
    expect(recommended.nextElementSibling?.textContent).toBe("Set manually instead");
    expect(host.querySelector('[data-testid="button-use-aid-scale"]')?.closest("details")).toBe(advanced);
    expect(host.querySelector('[data-testid="button-apply-auto-perspective"]')?.closest("details")).toBe(advanced);
    expect(host.textContent).not.toContain("The ruler joins the marker centers");
    if (choice === "combined") {
      await click("button-correct-perspective-aid-scale");
      expect(applyPerspective).toHaveBeenLastCalledWith(perspective, "letter", aid);
      await React.act(async () => trace.dispatch({ type: "PERSPECTIVE_APPLIED", sourceImageUrl: "data:image/png;base64,new-source",
        imageUrl: "corrected", imageSize: { width: 865, height: 1119 }, calibration: aid,
        calibrationSource: "strip", source: "template", paper: "letter" }));
      await clickSection("scale");
      expect(host.querySelector('[data-testid="button-restore-perspective-source"]')).not.toBeNull();
    } else {
      await click(choice === "strip" ? "button-use-aid-scale" : "button-accept-auto-scale");
      expect(trace.calibrationSource).toBe(choice);
      expect(trace.calibration).toEqual(choice === "strip" ? aid : paper);
      expect(trace.pendingPaperCalibration).toBeNull();
    }
  });

  it("defers guided focus until collapsed controls are opened", async () => {
    const toggle = host.querySelector<HTMLButtonElement>('[data-testid="toggle-controls"]')!;
    toggle.focus();
    await click("toggle-controls");
    await click("load-source");
    await click("detect-auto-perspective");
    expect(document.activeElement).toBe(toggle);
    await click("toggle-controls");
    expect(document.activeElement).toBe(host.querySelector('[data-testid="button-apply-auto-perspective"]'));
  });

  it("requires confirmation before restoring a photo clears the edited trace", async () => {
    await click("load-source");
    await React.act(async () => {
      trace.dispatch({ type: "PERSPECTIVE_APPLIED", sourceImageUrl: trace.imageUrl!, imageUrl: "corrected",
        imageSize: { width: 865, height: 1119 }, calibration: CALIBRATION, source: "template", paper: "letter" });
      trace.dispatch({ type: "SET_REGION", region: { x: 10, y: 20, width: 300, height: 200 } });
      trace.dispatch({ type: "OUTLINE_COMMITTED", label: "Move contour node", outline: [{ outer: [
        { x: 10, y: 10 }, { x: 100, y: 10 }, { x: 100, y: 100 }, { x: 10, y: 100 },
      ], holes: [] }] });
    });
    await clickSection("scale");
    const before = { imageUrl: trace.imageUrl, outline: trace.outline, region: trace.region, calibration: trace.calibration, history: trace.history };
    await click("button-restore-perspective-source");
    expect(document.querySelector('[role="alertdialog"]')?.textContent).toContain("You cannot undo this reset");
    const dialogButton = (label: string) => [...document.querySelectorAll<HTMLButtonElement>('[role="alertdialog"] button')].find((button) => button.textContent === label)!;
    await React.act(async () => dialogButton("Keep working").click());
    expect({ imageUrl: trace.imageUrl, outline: trace.outline, region: trace.region, calibration: trace.calibration, history: trace.history }).toEqual(before);
    expect(document.querySelector('[role="alertdialog"]')).toBeNull();
    await click("button-restore-perspective-source");
    await React.act(async () => dialogButton("Restore and clear trace").click());
    expect(trace.imageUrl).toBe("data:image/png;base64,new-source");
    expect(trace.outline).toEqual([]);
    expect(trace.region).toBeNull();
    expect(trace.calibration).toBeNull();
    expect(trace.history.index).toBe(0);
  });

  it("offers automatic and manual perspective correction paths", async () => {
    await click("load-source");
    await click("detect-auto-perspective");

    const automaticCorrection = host.querySelector<HTMLButtonElement>(
      '[data-testid="button-apply-auto-perspective"]',
    );
    expect(automaticCorrection).not.toBeNull();
    expect(automaticCorrection?.disabled).toBe(false);
    expect(automaticCorrection?.className).toContain("whitespace-normal");
    expect(automaticCorrection?.className).toContain("min-h-11");

    expect(
      host.querySelector('[data-testid="trace-settings-index"]')?.parentElement
        ?.className,
    ).toContain("[container-type:inline-size]");
    expect(section("scale")?.textContent).not.toContain(
      "US Letter template detected automatically",
    );
    await click("button-apply-auto-perspective");
    expect(applyPerspective).toHaveBeenLastCalledWith(
      expect.objectContaining({ source: "template" }),
      "letter",
      true,
    );

    await click("button-set-scale");
    await React.act(async () => {
      [...host.querySelectorAll("button")].find((button) => button.textContent === "Download optional calibration aids")!.click();
    });
    await React.act(async () => {
      document.querySelector<HTMLButtonElement>('[data-testid="button-template-letter-experimental"]')!.click();
    });
    expect(downloadBlob).toHaveBeenLastCalledWith(expect.any(Blob), "pocketry-calibration-v3-letter-experimental.pdf");
    await React.act(async () => {
      document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
    });
    await click("button-select-perspective-points");
    expect(host.textContent).toContain("corner 1 of 4");
    await click("complete-perspective-points");
    expect(host.textContent).toContain("Four corners selected");
    await click("button-apply-manual-perspective");
    expect(applyPerspective).toHaveBeenLastCalledWith(
      expect.objectContaining({ source: "manual" }),
      "letter",
    );
    await click("button-correct-manual-perspective-only");
    expect(applyPerspective).toHaveBeenLastCalledWith(
      expect.objectContaining({ source: "manual" }),
      "letter",
      false,
    );
  });

  it("continues perspective-only correction into manual scaling before enabling Region", async () => {
    await click("load-source");
    await click("detect-auto-experimental-perspective");
    applyPerspective.mockImplementation((proposal, template, usePaperScale) => {
      trace.dispatch({
        type: "PERSPECTIVE_APPLIED",
        sourceImageUrl: trace.imageUrl!,
        imageUrl: "data:image/png;base64,corrected",
        imageSize: { width: 841, height: 1189 },
        calibration: usePaperScale === false ? null : CALIBRATION,
        source: proposal.source,
        paper: "a4",
        template,
      });
    });
    await click("button-correct-auto-perspective-only");

    expect(applyPerspective).toHaveBeenLastCalledWith(
      expect.objectContaining({ source: "template", template: "a4-experimental" }),
      "a4-experimental",
      false,
    );
    expect(trace.mode).toBe("calibrate");
    expect(trace.calibration).toBeNull();
    expect(trace.pendingAutoCalibration).toBeNull();
    expect(section("scale")?.dataset.state).toBe("open");
    expect(sectionTrigger("crop")?.disabled).toBe(true);
    expect(host.querySelector('[data-testid="manual-scale-guidance"]')?.textContent).toContain("Set scale manually");
    expect(host.querySelector('[data-testid="button-set-scale"]')?.textContent).toBe("Cancel ruler");
    expect(document.activeElement).toBe(host.querySelector('[data-testid="button-set-scale"]'));
    expect(document.querySelector('[role="dialog"]')).toBeNull();

    await click("complete-manual-scale");
    expect(document.activeElement).toBe(host.querySelector("#ruler-length"));
    expect(sectionTrigger("crop")?.disabled).toBe(true);
    await changeNumber("ruler-length", "182");
    await confirmNumber("ruler-length");

    expect(trace.calibrationSource).toBe("manual");
    expect(trace.calibration?.lengthMm).toBe(182);
    expect(section("crop")?.dataset.state).toBe("open");
    expect(trace.perspectiveCorrection?.template).toBe("a4-experimental");
  });

  it("keeps an experimental sheet variant through perspective correction", async () => {
    await click("load-source");
    await click("detect-auto-experimental-perspective");

    expect(section("scale")?.textContent).not.toContain(
      "A4 experimental template detected automatically",
    );
    await click("button-apply-auto-perspective");
    expect(applyPerspective).toHaveBeenLastCalledWith(
      expect.objectContaining({
        source: "template",
        template: "a4-experimental",
      }),
      "a4-experimental",
      true,
    );
  });

  it("guides manual scale through region selection into Tool Detection", async () => {
    await click("load-source");
    await click("complete-manual-scale");

    expect(section("scale")?.dataset.state).toBe("open");
    expect(section("crop")?.dataset.state).toBe("closed");
    expect(sectionTrigger("crop")?.disabled).toBe(true);
    expect(document.activeElement).toBe(
      host.querySelector<HTMLInputElement>("#ruler-length"),
    );
    expect(
      host.querySelector('[data-testid="reference-length-setting"]')?.className,
    ).toContain("ring-2");
    expect(section("scale")?.textContent).toContain(
      "You can also press Enter to confirm.",
    );

    await changeNumber("ruler-length", "50");
    expect(section("scale")?.dataset.state).toBe("open");
    expect(sectionTrigger("crop")?.disabled).toBe(true);

    await confirmNumber("ruler-length");
    expect(section("scale")?.dataset.state).toBe("closed");
    expect(section("crop")?.dataset.state).toBe("open");
    expect(section("detect")?.dataset.state).toBe("closed");
    expect(sectionTrigger("crop")?.disabled).toBe(false);
    expect(sectionTrigger("detect")?.disabled).toBe(true);
    expect(document.activeElement).toBe(sectionTrigger("crop"));

    const setRegion = host.querySelector<HTMLButtonElement>(
      '[data-testid="button-set-region"]',
    );
    const emptyClearRegion = host.querySelector<HTMLButtonElement>(
      '[data-testid="button-clear-region"]',
    );
    expect(setRegion?.textContent).toContain("Set region");
    expect(setRegion?.getAttribute("aria-pressed")).toBe("true");
    expect(
      host.querySelector('[data-testid="detection-region-guidance"]')
        ?.textContent,
    ).toContain("Click and drag around the tool.");
    expect(emptyClearRegion?.textContent).toContain("Clear region");
    expect(emptyClearRegion?.disabled).toBe(true);
    expect(emptyClearRegion?.parentElement?.className).toContain("grid-cols-2");
    await click("button-set-region");
    expect(setRegion?.getAttribute("aria-pressed")).toBe("true");
    await click("commit-region");

    expect(section("crop")?.dataset.state).toBe("closed");
    expect(section("detect")?.dataset.state).toBe("open");
    expect(document.activeElement).toBe(sectionTrigger("detect"));
    expect(sectionTrigger("detect")?.className).toContain(
      "animate-[pulse_1s_ease-in-out_3]",
    );
    expect(host.textContent).not.toContain("Reflections are usually not holes");
    expect(host.querySelector('[aria-label="About interior holes"]')).not.toBeNull();
    await React.act(async () => host.querySelector<HTMLButtonElement>('[aria-label="About contour editing"]')!.click());
    expect(document.querySelector('[role="tooltip"]')?.textContent).toContain("Set each pocket's depth in Bin");
    React.act(() => document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true })));
    expect(section("detect")?.querySelector("#smoothing")).toBeNull();
    expect(section("detect")?.textContent).not.toContain("Smoothing");
    expect(host.querySelector('#include-interior-holes')?.getAttribute("aria-checked")).toBe("false");
    expect(host.textContent).toContain("No outline found. Choose Add manual contour to trace manually, increase Sensitivity, or redraw the region around the whole tool.");
    expect(
      section("detect")?.querySelector("[data-testid='detection-contours']"),
    ).not.toBeNull();
    expect(section("contours")).toBeNull();
    expect(section("detect")?.querySelector("#margin")).toBeNull();
    expect(sectionTrigger("margin")?.disabled).toBe(true);
    expect(section("detect")?.textContent).not.toContain(
      "Bin clearance is added on top",
    );

    await React.act(async () => {
      sectionTrigger("crop")?.click();
      await new Promise((resolve) => window.setTimeout(resolve, 10));
    });
    const clearRegion = host.querySelector<HTMLButtonElement>(
      '[data-testid="button-clear-region"]',
    );
    expect(clearRegion?.textContent).toContain("Clear region");
    expect(clearRegion?.disabled).toBe(false);
    expect(clearRegion?.parentElement?.className).toContain("grid-cols-2");

    await click("button-clear-region");
    expect(trace.region).not.toBeNull();
    expect(document.querySelector('[role="alertdialog"]')?.textContent).toContain("Clear region and outline?");
    await React.act(async () => [...document.querySelectorAll<HTMLButtonElement>('[role="alertdialog"] button')]
      .find(button => button.textContent === "Keep working")!.click());
    expect(trace.region).not.toBeNull();
    await click("button-clear-region");
    await React.act(async () => [...document.querySelectorAll<HTMLButtonElement>('[role="alertdialog"] button')]
      .find(button => button.textContent === "Clear region and outline")!.click());
    expect(section("crop")?.dataset.state).toBe("open");
    expect(sectionTrigger("detect")?.disabled).toBe(true);
    expect(host.textContent).toContain(
      "Click and drag around the tool.",
    );
  });

  it("keeps Scale active when Redraw ruler is clicked from the length field", async () => {
    await click("load-source");
    await click("complete-manual-scale");
    await changeNumber("ruler-length", "50");

    const input = host.querySelector<HTMLInputElement>("#ruler-length");
    const redraw = host.querySelector<HTMLButtonElement>(
      '[data-testid="button-set-scale"]',
    );
    expect(document.activeElement).toBe(input);
    expect(redraw?.textContent).toBe("Redraw ruler");

    // A real pointer click transfers focus before `click`, so the input's blur
    // fires first. Draft typing must not silently accept scale on blur.
    await React.act(async () => {
      const pointerDown = new MouseEvent("pointerdown", {
        bubbles: true,
        cancelable: true,
      });
      redraw?.dispatchEvent(pointerDown);
      input?.blur();
      await Promise.resolve();
    });
    await React.act(async () => {
      redraw?.dispatchEvent(new MouseEvent("pointerup", { bubbles: true }));
      redraw?.click();
      await new Promise((resolve) => window.setTimeout(resolve, 10));
    });

    expect(section("scale")?.dataset.state).toBe("open");
    expect(section("crop")?.dataset.state).toBe("closed");
    expect(sectionTrigger("crop")?.disabled).toBe(true);
    expect(
      host.querySelector('[data-testid="button-set-scale"]')?.textContent,
    ).toBe("Cancel ruler");
    expect(
      host.querySelector('[data-testid="manual-scale-guidance"]'),
    ).not.toBeNull();
  });

  it("updates the displayed manual scale when the reference length changes", async () => {
    await click("load-source");
    await click("complete-manual-scale");
    await changeNumber("ruler-length", "50");
    await confirmNumber("ruler-length");

    expect(section("scale")?.textContent).toContain("0.500 mm/px");
    await React.act(async () => {
      sectionTrigger("scale")?.click();
      await new Promise((resolve) => window.setTimeout(resolve, 10));
    });
    await changeNumber("ruler-length", "200");
    expect(trace.calibration?.lengthMm).toBe(50);
    await confirmNumber("ruler-length");
    expect(section("scale")?.textContent).toContain("2.000 mm/px");
    expect(section("scale")?.textContent).toContain("2 mm/px (0.5 px/mm)");
  });
});

const detectedOutline = [{
  outer: [{ x: 30, y: 30 }, { x: 90, y: 30 }, { x: 90, y: 90 }], holes: [],
}];

async function prepareOutline(): Promise<void> {
  await click("load-source");
  await React.act(async () => {
    trace.dispatch({ type: "SET_CALIBRATION", calibration: CALIBRATION });
  });
  await React.act(async () => {
    trace.dispatch({ type: "SET_REGION", region: { x: 10, y: 20, width: 300, height: 200 } });
    trace.dispatch({ type: "REGION_COMMITTED" });
    trace.dispatch({ type: "DETECTED", imageUrl: trace.imageUrl, region: null,
      outline: detectedOutline, rawOutline: detectedOutline, svg: "" });
  });
  if (sectionTrigger("detect")?.getAttribute("aria-expanded") !== "true") {
    await clickSection("detect");
  }
}

async function stepSensitivity(): Promise<void> {
  await React.act(async () => {
    host.querySelector('#sensitivity [role="slider"]')!.dispatchEvent(
      new KeyboardEvent("keydown", { key: "ArrowRight", bubbles: true }),
    );
  });
}

async function chooseConfirmation(label: string): Promise<void> {
  await React.act(async () => {
    [...document.querySelectorAll<HTMLButtonElement>('[role="dialog"] button')]
      .find((button) => button.textContent === label)!.click();
  });
}

describe("automatic sensitivity detection", () => {
  it("re-detects with the released value without a button or confirmation for automatic history", async () => {
    await prepareOutline();
    await stepSensitivity();
    expect(reprocess).toHaveBeenLastCalledWith({ sensitivity: 127, includeInteriorHoles: false });
    expect(trace.sensitivity).toBe(128); // Committed only when re-detection succeeds.
    expect(document.querySelector('[role="dialog"]')).toBeNull();
    expect([...host.querySelectorAll("button")].some((button) => button.textContent === "Re-detect outline")).toBe(false);
    await React.act(async () => {
      trace.dispatch({ type: "OUTLINE_REFINED", outline: [...detectedOutline] });
      trace.dispatch({ type: "MARGIN_COMMITTED", outline: [...detectedOutline], margin: 1 });
    });
    await stepSensitivity();
    expect(reprocess).toHaveBeenLastCalledWith({ sensitivity: 126, includeInteriorHoles: false });
    expect(document.querySelector('[role="dialog"]')).toBeNull();
  });

  it("keeps manual vertices and the previous sensitivity on cancel, and applies on confirmation", async () => {
    await prepareOutline();
    const edited = [{ ...detectedOutline[0], outer: [...detectedOutline[0].outer, { x: 20, y: 60 }] }];
    await React.act(async () => {
      trace.dispatch({ type: "OUTLINE_COMMITTED", outline: edited, label: "Add contour node" });
      trace.dispatch({ type: "OUTLINE_REFINED", outline: edited });
    });
    await stepSensitivity();
    expect(document.querySelector('[role="dialog"]')).not.toBeNull();
    expect(reprocess).not.toHaveBeenCalled();
    await chooseConfirmation("Keep my edits");
    expect(trace.outline).toBe(edited);
    expect(trace.sensitivity).toBe(128);
    await stepSensitivity();
    await chooseConfirmation("Replace manual edits");
    expect(reprocess).toHaveBeenCalledExactlyOnceWith({ sensitivity: 127, includeInteriorHoles: false });
    expect(trace.sensitivity).toBe(128); // Committed only when re-detection succeeds.
  });

  it("does not ask after all manual vertex edits have been undone", async () => {
    await prepareOutline();
    await React.act(async () => {
      trace.dispatch({ type: "OUTLINE_COMMITTED", outline: [...detectedOutline], label: "Remove contour node" });
      trace.dispatch({ type: "UNDO" });
    });
    await stepSensitivity();
    expect(reprocess).toHaveBeenCalledOnce();
    expect(document.querySelector('[role="dialog"]')).toBeNull();
  });

  it("requests interior holes through the same atomic detection flow", async () => {
    await prepareOutline();
    React.act(() => trace.dispatch({ type: "SET_BOUNDARY_METHOD", method: "auto" }));
    await React.act(async () => host.querySelector<HTMLButtonElement>('#include-interior-holes')!.click());
    expect(reprocess).toHaveBeenCalledExactlyOnceWith({ sensitivity: 128, includeInteriorHoles: true });
    expect(trace.includeInteriorHoles).toBe(false); // Published with successful detection.
  });
});


it("keeps the export format prompt reachable after clearing scale", async () => {
  await prepareOutline();
  await React.act(async () => {
    trace.dispatch({ type: "SET_EXPORT_FORMAT", exportFormat: "stl" });
    trace.dispatch({ type: "SET_CALIBRATION", calibration: null });
  });
  const exportButton = host.querySelector<HTMLButtonElement>('[data-testid="button-export-outline"]')!;
  expect(exportButton.disabled).toBe(false);
  expect(host.querySelector<HTMLButtonElement>('[data-testid="button-add-to-bin"]')!.disabled).toBe(true);
  expect(host.querySelector('[data-testid="button-save-svg-folder"]')).toBeNull();
  expect(sectionTrigger("output")?.disabled).toBe(false);
});

it("shows and gates Save SVG to local folder when a folder handoff is provided", async () => {
  const saveSvg = vi.fn();
  const folderHost = document.createElement("div");
  document.body.appendChild(folderHost);
  const folderRoot = createRoot(folderHost);
  let localTrace!: ReturnType<typeof useTrace>;
  function FolderHarness() {
    localTrace = useTrace();
    const handoff = useTraceHandoff();
    return (
      <TraceControlsPanel
        handoff={handoff}
        onReplaceImage={() => {}}
        onStartOver={() => {}}
        onRotateImage={() => {}}
        onExport={() => {}}
        onSaveSvgToFolder={saveSvg}
        connectedFolderName="ShopBins"
        onReprocess={() => {}}
        onDetectMarkers={() => {}}
        onDetectPaperCorners={() => {}}
        onApplyPerspective={() => {}}
      />
    );
  }
  try {
    await React.act(async () => {
      folderRoot.render(
        <TooltipProvider delayDuration={0}>
          <ExperimentalFeaturesProvider>
            <ShapeLibraryProvider>
              <TraceProvider><FolderHarness /></TraceProvider>
            </ShapeLibraryProvider>
          </ExperimentalFeaturesProvider>
        </TooltipProvider>,
      );
    });
    const ring = [{ x: 0, y: 0 }, { x: 100, y: 0 }, { x: 100, y: 50 }, { x: 0, y: 50 }];
    await React.act(async () => {
      localTrace.dispatch({ type: "SOURCE_LOADED", imageUrl: "blob:test", fileName: "pliers.jpg" });
      localTrace.dispatch({ type: "SOURCE_READY", imageSize: { width: 800, height: 600 } });
      localTrace.dispatch({
        type: "DETECTED",
        imageUrl: "blob:test",
        outline: [{ outer: ring, holes: [] }],
        rawOutline: [{ outer: ring, holes: [] }],
        svg: "",
        region: null,
      });
    });
    const saveButton = folderHost.querySelector<HTMLButtonElement>('[data-testid="button-save-svg-folder"]')!;
    expect(saveButton).not.toBeNull();
    expect(saveButton.disabled).toBe(true);

    await React.act(async () => {
      localTrace.dispatch({ type: "SET_CALIBRATION", calibration: CALIBRATION });
    });
    expect(saveButton.disabled).toBe(false);
    await React.act(async () => saveButton.click());
    expect(saveSvg).toHaveBeenCalledOnce();
  } finally {
    await React.act(async () => folderRoot.unmount());
    folderHost.remove();
  }
});

it("summarizes outline evidence across import, edits and Undo, independently of sensitivity", () => {
  const outline = [{ outer: [{ x: 0, y: 0 }, { x: 20, y: 0 }, { x: 0, y: 20 }], holes: [] }];
  const image = { ...initialTraceState, imageUrl: "photo", imageSize: { width: 200, height: 200 } };
  expect(outlineSummary(image, false, false)).toBe("Set scale");
  expect(outlineSummary(image, true, false)).toBe("Select region");
  expect(outlineSummary({ ...image, sensitivity: 127 }, true, true)).toBe("No outline");
  expect(outlineSummary({ ...image, processing: true, processingTask: "detecting-outline" }, true, true)).toBe("Detecting…");
  expect(outlineSummary({ ...image, outline }, true, true)).toBe("Outline ready");
  const detected = traceReducer(image, { type: "DETECTED", imageUrl: "photo", outline, rawOutline: outline, svg: "", region: null });
  expect(outlineSummary(detected, true, true)).toBe("Detected");
  const imported = traceReducer(detected, { type: "OUTLINE_IMPORTED", outline, replace: true });
  expect(outlineSummary(imported, true, true)).toBe("Imported");
  const edited = traceReducer(imported, { type: "ADD_CONTOUR" });
  expect(outlineSummary(edited, true, true)).toBe("Edited");
  expect(outlineSummary(traceReducer(edited, { type: "UNDO" }), true, true)).toBe("Imported");
});
