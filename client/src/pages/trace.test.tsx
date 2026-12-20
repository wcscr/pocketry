// @vitest-environment jsdom
import * as React from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { Route, Router, useLocation } from "wouter";
import { memoryLocation } from "wouter/memory-location";

import { PanelProvider, usePanelState } from "@/components/layout/panel-context";
import type { TraceControlsPanelProps } from "@/components/trace/trace-controls-panel";
import { TraceHandoffOptions } from "@/components/trace/trace-handoff";
import { ExperimentalFeaturesProvider } from "@/state/experimental-features";
import { setExperimentalTools } from "@/components/trace/trace-experimental.test-support";
import type { TraceCanvasProps } from "@/components/trace/trace-canvas";
import { initialTraceState, TraceProvider, useTrace } from "@/state/trace-store";
import { BinProvider, useBin } from "@/state/bin-store";
import { PendingPocketDepthPrompt } from "@/components/gridfinity/pocket-depth-question";
import { parseCutoutPlacement } from "@shared/gridfinity/cutout";
import { normalizeTracedShape } from "@/lib/gridfinity/traced-shape";
import { downloadBlob } from "@/lib/download";
import { loadTraceDraft, saveTraceDraft, traceDraftSnapshot } from "@/lib/trace-draft";
import type { TraceDraft } from "@shared/trace-draft";
import { generateSTL } from "@/lib/export/stl";
import { version } from "../../../package.json";
import { parseProjectDoc } from "@shared/gridfinity/project";
import type { Outline } from "@shared/geometry/types";
import { autoCalibrate, type AutoCalibrationResult } from "@/lib/calibrate/auto-calibrate";
import { detectPaperCorners } from "@/lib/calibrate/paper-corners";
import type { PerspectiveQuad } from "@/lib/calibrate/perspective";
import type { DetectionFrame } from "@/components/trace/use-image-source";
import { TRACE_PHOTO_MAX_BYTES } from "@/lib/trace-photo";
import { useProjectLibrary } from "@/state/project-library";
import { LIBRARY_STORAGE_KEY } from "@/hooks/use-folder-library";
import { BrowserLibraryFolder } from "@/lib/project/browser-folder";
import { ConnectedLibrary } from "@shared/project-library/library";
import { Toaster } from "@/components/ui/toaster";

import TraceWorkspacePage from "./trace";
import { ShapeLibraryProvider, useShapeLibrary } from "@/state/shape-library";

function TracePage() { return <ShapeLibraryProvider><TraceWorkspacePage /></ShapeLibraryProvider>; }

const {
  decodeImageFileMock,
  downloadCalibrationTemplateMock,
  getImageDataMock,
  processImageMock,
  getDetectionFrameMock,
  getToolDetectionFrameMock,
  correctPerspectiveMock,
} = vi.hoisted(() => ({
    decodeImageFileMock: vi.fn(),
    downloadCalibrationTemplateMock: vi.fn(),
    getImageDataMock: vi.fn(),
    processImageMock: vi.fn(),
    getDetectionFrameMock: vi.fn(),
    getToolDetectionFrameMock: vi.fn(),
    correctPerspectiveMock: vi.fn(),
  }));

vi.mock("@/components/layout/mobile-canvas-overlay", async (importOriginal) => ({
  ...await importOriginal<typeof import("@/components/layout/mobile-canvas-overlay")>(),
  MobileCanvasOverlay: ({ children }: { children: React.ReactNode }) => <>{children}</>,
}));

vi.mock("@/components/layout/workspace-layout", () => ({
  WorkspaceLayout: ({
    panel,
    canvas,
    mobileActions,
    panelOpen,
  }: {
    panel: React.ReactNode;
    canvas: React.ReactNode;
    mobileActions?: React.ReactNode;
    panelOpen: boolean;
  }) => (
    <>
      {(!window.matchMedia("(max-width: 767px)").matches || panelOpen) && panel}
      {canvas}
      {window.matchMedia("(max-width: 767px)").matches && mobileActions}
    </>
  ),
}));

vi.mock("@/components/trace/trace-controls-panel", () => ({
  TraceControlsPanel: ({ handoff, onExport, onApplyPerspective, onStartOver, onReprocess, onDetectPaperCorners, onSaveSvgToFolder }: TraceControlsPanelProps) => <>
    <div data-testid="controls-handoff"><TraceHandoffOptions handoff={handoff} /></div>
    <button data-testid="controls-add-to-bin" onClick={handoff.addToBin}>Add to bin</button>
    <button data-testid="controls-start-over" onClick={onStartOver}>Reset confirmed trace</button>
    <button data-testid="restart-detection" onClick={() => onReprocess({ sensitivity: 128, includeInteriorHoles: false, boundary: "teed", restart: true })}>Restart detection</button>
    <button data-testid="switch-detection" onClick={() => onReprocess({ sensitivity: 128, includeInteriorHoles: false, boundary: "color", restart: true })}>Switch detection</button>
    <button data-testid="re-detect-native" onClick={() => onReprocess({ sensitivity: 128, includeInteriorHoles: false, editableCurves: true })}>Re-detect with curves</button>
    <button onClick={onExport} data-testid="export-trace">Export trace</button>
    {onSaveSvgToFolder && <button onClick={onSaveSvgToFolder} data-testid="save-svg-folder">Save SVG to local folder</button>}
    <button data-testid="detect-paper-corners" onClick={onDetectPaperCorners}>Detect paper corners</button>
    <button data-testid="perspective-only" onClick={() => onApplyPerspective({ source: "manual", paper: "letter",
      points: [{ x: 0, y: 0 }, { x: 100, y: 0 }, { x: 100, y: 100 }, { x: 0, y: 100 }],
    }, "letter", false)}>Correct perspective only</button>
  </>,
}));

vi.mock("@/lib/calibrate/perspective", async (importOriginal) => ({
  ...await importOriginal<typeof import("@/lib/calibrate/perspective")>(),
  correctPerspective: correctPerspectiveMock,
}));

vi.mock("@/lib/trace-draft", async (original) => ({
  ...await original<typeof import("@/lib/trace-draft")>(),
  loadTraceDraft: vi.fn(), saveTraceDraft: vi.fn(),
}));

vi.mock("@/lib/download", () => ({ downloadBlob: vi.fn() }));
vi.mock("@/lib/export/stl", () => ({ generateSTL: vi.fn() }));
vi.mock("@/lib/calibrate/auto-calibrate", () => ({ autoCalibrate: vi.fn() }));
vi.mock("@/lib/calibrate/paper-corners", () => ({ detectPaperCorners: vi.fn() }));

const exportOutline: Outline = [{ outer: [{ x: 10, y: 20 }, { x: 70, y: 20 }, { x: 70, y: 60 }, { x: 10, y: 60 }], holes: [] }];

function SeedExportOutline({ format, calibrated = true }: { format: "svg" | "dxf" | "stl"; calibrated?: boolean }): null {
  const { dispatch } = useTrace();
  React.useEffect(() => {
    dispatch({ type: "SOURCE_LOADED", imageUrl: "data:image/png;base64,source", fileName: "Test tool" });
    dispatch({ type: "SOURCE_READY", imageSize: { width: 800, height: 600 } });
    dispatch({ type: "OUTLINE_COMMITTED", outline: exportOutline });
    if (calibrated) dispatch({ type: "SET_CALIBRATION", calibration: { startX: 0, startY: 0, endX: 100, endY: 0, lengthMm: 50 } });
    dispatch({ type: "SET_EXPORT_FORMAT", exportFormat: format });
  }, [dispatch, format, calibrated]);
  return null;
}

async function chooseExportFormat(format: "dxf" | "stl" | "json"): Promise<void> {
  await React.act(async () => document.querySelector<HTMLButtonElement>("#trace-export-format")!.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true })));
  await React.act(async () => [...document.querySelectorAll<HTMLElement>('[role="option"]')].find(option => option.textContent?.startsWith(format.toUpperCase()))!.click());
}

vi.mock("@/components/trace/trace-canvas", () => ({
  TraceCanvas: ({
    emptyState,
    onCorrection,
    onReprocess,
    estimatedEdgeFocusRequest,
  }: TraceCanvasProps) => {
    const { dispatch, imageUrl } = useTrace();
    return (
    <>
      {!imageUrl && emptyState}
      <output data-testid="estimated-focus-request">{estimatedEdgeFocusRequest?.mode}</output>
      {onCorrection && <button data-testid="submit-brush" onClick={() => onCorrection([{ kind: "paper", points: [{ x: 25, y: 25 }], radius: 4 }])}>Submit brush</button>}
      <button data-testid="run-detection" onClick={() => onReprocess()}>
        Run detection
      </button>
      <button data-testid="commit-new-region" onClick={() => {
        const region = { x: 80, y: 90, width: 200, height: 100 };
        dispatch({ type: "SET_REGION", region });
        onReprocess(region);
      }}>Commit new region</button>
    </>
    );
  },
}));

vi.mock("@/components/trace/use-image-source", () => {
  const empty = {
    source: { status: "empty" as const },
    getImageData: getImageDataMock,
    getDetectionFrame: getDetectionFrameMock,
    getToolDetectionFrame: getToolDetectionFrameMock,
  };
  const ready = {
    source: {
      status: "ready" as const,
      url: "data:image/png;base64,source",
      fileName: "source",
      size: { width: 800, height: 600 },
      naturalSize: { width: 800, height: 600 },
    },
    getImageData: getImageDataMock,
    getDetectionFrame: getDetectionFrameMock,
    getToolDetectionFrame: getToolDetectionFrameMock,
  };
  const readySources = new Map<string, typeof ready>();

  return {
    decodeImageFile: decodeImageFileMock,
    fitWithin: () => ({ width: 800, height: 600 }),
    IMAGE_CANVAS_MAX: { width: 800, height: 600 },
    AID_RETRY_CANVAS_MAX: { width: 2400, height: 2400 },
    useImageSource: (url: string | null) => {
      if (!url) return empty;
      if (!readySources.has(url)) readySources.set(url, { ...ready, source: { ...ready.source, url } });
      return readySources.get(url)!;
    },
  };
});

vi.mock("@/lib/image-processor", async (importOriginal) => {
  const original = await importOriginal<typeof import("@/lib/image-processor")>();
  return { ...original, processImage: processImageMock };
});

vi.mock("@/lib/calibrate/download-template", () => ({
  downloadCalibrationTemplate: downloadCalibrationTemplateMock,
}));

function WorkflowController(): JSX.Element {
  const { dispatch } = useTrace();

  React.useEffect(() => {
    dispatch({
      type: "SOURCE_LOADED",
      imageUrl: "data:image/png;base64,source",
      fileName: "source",
    });
  }, [dispatch]);

  return (
    <button
      data-testid="set-region"
      onClick={() =>
        dispatch({
          type: "SET_REGION",
          region: { x: 10, y: 20, width: 300, height: 200 },
        })
      }
    >
      Set region
    </button>
  );
}

function SeedReadySource(): null {
  const { dispatch } = useTrace();

  React.useEffect(() => {
    dispatch({
      type: "SOURCE_LOADED",
      imageUrl: "data:image/png;base64,original",
      fileName: "original",
    });
    dispatch({ type: "SOURCE_READY", imageSize: { width: 400, height: 300 } });
  }, [dispatch]);
  return null;
}

function SourceStateProbe(): JSX.Element {
  const { imageSize, imageUrl } = useTrace();
  return (
    <output data-testid="source-state">
      {imageUrl ?? "none"}|{imageSize.width}x{imageSize.height}
    </output>
  );
}

describe("Trace detection workflow", () => {
  let host: HTMLDivElement;
  let root: Root;
  let previousScrollIntoView: PropertyDescriptor | undefined;

  beforeEach(() => {
    previousScrollIntoView = Object.getOwnPropertyDescriptor(HTMLElement.prototype, "scrollIntoView");
    Object.defineProperty(HTMLElement.prototype, "scrollIntoView", { configurable: true, value: vi.fn() });
    vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
    vi.stubGlobal("ResizeObserver", class { observe() {} unobserve() {} disconnect() {} });
    vi.stubGlobal("matchMedia", () => ({ matches: false, addEventListener: () => {}, removeEventListener: () => {} }));
    vi.mocked(generateSTL).mockResolvedValue(new ArrayBuffer(100));
    vi.mocked(loadTraceDraft).mockResolvedValue(null);
    vi.mocked(saveTraceDraft).mockResolvedValue();
    getDetectionFrameMock.mockReturnValue(null);
    getToolDetectionFrameMock.mockReturnValue(null);
    vi.mocked(autoCalibrate).mockReset().mockResolvedValue({ kind: "no-markers" });
    vi.mocked(detectPaperCorners).mockReset().mockResolvedValue(null);
    getImageDataMock.mockReturnValue({
      width: 300,
      height: 200,
      data: new Uint8ClampedArray(300 * 200 * 4),
      colorSpace: "srgb",
    } as ImageData);
    processImageMock.mockResolvedValue({
      outline: [],
      rawOutline: [],
      svg: "<svg />",
    });

    host = document.createElement("div");
    document.body.appendChild(host);
    root = createRoot(host);
  });

  it.each([false, true])("offers photo reporting on the Trace page before successful detection (mobile=%s)", async mobile => {
    vi.stubGlobal("matchMedia", () => ({ matches: mobile, addEventListener: () => {}, removeEventListener: () => {} }));
    await React.act(async () => root.render(<PanelProvider><TraceProvider><SeedReadySource /><TracePage /></TraceProvider></PanelProvider>));
    const reportButton = [...host.querySelectorAll<HTMLButtonElement>("button")].find(button => button.textContent === "Report tracing problem")!;
    expect(reportButton).toBeDefined();
    await React.act(async () => reportButton.click());
    expect(document.querySelector('[role="dialog"]')?.textContent).toContain("Sending shares your original photo with the project maintainer");
  });

  it.each([false, true])("keeps estimated-edge guidance visible after editing and recovery (mobile=%s)", async mobile => {
    vi.stubGlobal("matchMedia", () => ({ matches: mobile, addEventListener: () => {}, removeEventListener: () => {} }));
    Object.defineProperty(window, "innerWidth", { value: mobile ? 390 : 1440, configurable: true, writable: true });
    const areas = [[{ x: 10, y: 20 }, { x: 30, y: 20 }, { x: 30, y: 50 }]];
    let current!: ReturnType<typeof useTrace>;
    function Probe(): null { current = useTrace(); return null; }
    const recovered = traceDraftSnapshot({ ...initialTraceState, imageUrl: "data:image/png;base64,source", fileName: "Tool",
      imageSize: { width: 800, height: 600 }, outline: exportOutline, estimatedEdgeRegions: areas })!;
    await React.act(async () => root.render(<PanelProvider><TraceProvider><Probe /><TracePage /></TraceProvider></PanelProvider>));
    await React.act(async () => current.dispatch({ type: "TRACE_DRAFT_RESTORED", draft: recovered }));
    const notice = () => host.querySelector('[data-testid="estimated-edge-notice"]')!;
    expect(notice().textContent).toBe("Estimated edgeReview edge");
    await React.act(async () => notice().querySelector('button')!.click());
    const dialog = document.querySelector('[role="dialog"]')!;
    expect(dialog.textContent).toContain("An edge hidden by the measurement aid is estimated");
    expect(host.querySelector('[data-testid="estimated-focus-request"]')?.textContent).toBe("");
    await React.act(async () => [...dialog.querySelectorAll('button')].find(button => button.textContent === "Show estimated area")!.click());
    await vi.waitFor(() => expect(host.querySelector('[data-testid="estimated-focus-request"]')?.textContent).toBe("pan"));
    React.act(() => current.dispatch({ type: "OUTLINE_COMMITTED", outline: [...exportOutline] }));
    expect(notice()).not.toBeNull();
    React.act(() => current.dispatch({ type: "SET_REGION", region: null }));
    expect(host.querySelector('[data-testid="estimated-edge-notice"]')).toBeNull();
    await React.act(async () => current.dispatch({ type: "TRACE_DRAFT_RESTORED", draft: recovered }));
    expect(notice()).not.toBeNull();
    React.act(() => current.dispatch({ type: "SOURCE_LOADED", imageUrl: "data:image/png;base64,new", fileName: "New" }));
    expect(host.querySelector('[data-testid="estimated-edge-notice"]')).toBeNull();
  });

  it.each([
    ["Choose a photo", false, "/"],
    ["Design a Bin", false, "/bin"],
    ["Open Sample Projects", true, "/bin"],
  ])("uses %s from the initial screen (browse samples=%s)", async (label, browseSamples, destination) => {
    const route = memoryLocation({ path: "/" });
    let requested = false;
    let location = "/";
    function SampleRequestProbe() {
      requested = usePanelState().sampleLibraryRequested;
      [location] = useLocation();
      return null;
    }
    await React.act(async () => root.render(<Router hook={route.hook}><PanelProvider><TraceProvider><SampleRequestProbe /><TracePage /></TraceProvider></PanelProvider></Router>));
    expect(document.querySelectorAll('[role="button"][aria-label="Choose a photo"]')).toHaveLength(1);
    expect(document.querySelector('[data-testid="mobile-trace-actions"]')).toBeNull();
    const target = document.querySelector<HTMLElement>('[role="button"][aria-label="Choose a photo"]')!;
    const fileInput = target.querySelector<HTMLInputElement>('input')!;
    const clickSpy = vi.spyOn(fileInput, "click").mockImplementation(() => {});
    const button = label === "Choose a photo" ? target : [...document.querySelectorAll("button")].find(button => button.textContent === label)!;
    expect(button).toBeDefined();
    await React.act(async () => button.click());
    expect(clickSpy).toHaveBeenCalledTimes(label === "Choose a photo" ? 1 : 0);
    expect(requested).toBe(browseSamples);
    expect(location).toBe(destination);
  });

  const detectionFrame = (retry = false): DetectionFrame => ({
    // Detection is mocked here; the photographic fixture covers the pixel data.
    imageData: { width: retry ? 1800 : 1200, height: retry ? 2400 : 1600, data: new Uint8ClampedArray(0), colorSpace: "srgb" } as ImageData,
    sourceImageUrl: "data:image/png;base64,source",
    toWorking: { x: retry ? 0.25 : 0.375, y: retry ? 0.25 : 0.375 },
  });

  it.each([false, true])("guides manual scale after a failed scan through confirmation (mobile=%s)", async mobile => {
    vi.stubGlobal("matchMedia", () => ({ matches: mobile, addEventListener() {}, removeEventListener() {} }));
    Object.defineProperty(window, "innerWidth", { value: mobile ? 390 : 1440, configurable: true, writable: true });
    getDetectionFrameMock.mockReturnValue(detectionFrame());
    let current!: ReturnType<typeof useTrace>;
    function Probe(): null { current = useTrace(); return null; }
    await React.act(async () => root.render(<PanelProvider><TraceProvider><WorkflowController /><Probe /><TracePage /></TraceProvider></PanelProvider>));
    const tip = () => host.querySelector('[data-testid="manual-scale-prompt"]');
    const prompt = () => tip()?.textContent;
    const action = mobile ? "Tap" : "Click";
    expect(prompt()).toContain("Scale couldn’t be detected automatically");
    expect(prompt()).toContain(`${action} the first point`);
    expect(tip()?.classList.contains("manual-scale-waiting")).toBe(true);
    expect(current.rulerLengthInput).toBe("");
    const start = { startX: 0, startY: 0 };
    const points = { ...start, endX: 100, endY: 0 };
    await React.act(async () => current.dispatch({ type: "SET_DRAFT_CALIBRATION", draftCalibration: start }));
    expect(prompt()).toContain(`${action} the second point`);
    expect(tip()?.classList.contains("manual-scale-waiting")).toBe(false);
    await React.act(async () => {
      current.dispatch({ type: "SET_DRAFT_CALIBRATION", draftCalibration: points });
      current.dispatch({ type: "SET_MODE", mode: "pan" });
    });
    expect(prompt()).toContain("Enter the distance in mm and choose Confirm scale");
    expect(current.calibration).toBeNull();
    await React.act(async () => current.dispatch({ type: "SET_CALIBRATION", calibration: { ...points, lengthMm: 85 } }));
    expect(prompt()).toBeUndefined();
    expect(current.mode).toBe("region");
    await React.act(async () => current.dispatch({ type: "SET_MODE", mode: "calibrate" }));
    expect(prompt()).toContain("Set scale manually");
    expect(current.rulerLengthInput).toBe("");
    await React.act(async () => current.dispatch({ type: "CANCEL_MANUAL_CALIBRATION" }));
    expect(current.rulerLengthInput).toBe("85");
    expect(prompt()).toBeUndefined();
  });

  it("automatically offers detected corners in working coordinates when there are no markers", async () => {
    const frame = { ...detectionFrame(), toWorking: { x: 0.4, y: 0.375 } };
    getDetectionFrameMock.mockReturnValue(frame);
    const points: PerspectiveQuad = [{ x: 100, y: 200 }, { x: 900, y: 200 }, { x: 900, y: 1400 }, { x: 100, y: 1400 }];
    vi.mocked(detectPaperCorners).mockResolvedValue(points);
    let current!: ReturnType<typeof useTrace>;
    function Probe(): null { current = useTrace(); return null; }
    await React.act(async () => root.render(<PanelProvider><TraceProvider><WorkflowController /><Probe /><TracePage /></TraceProvider></PanelProvider>));
    expect(host.querySelector('[data-testid="manual-scale-prompt"]')).toBeNull();
    expect(autoCalibrate).toHaveBeenCalledWith(frame.imageData);
    expect(detectPaperCorners).toHaveBeenCalledWith(frame.imageData);
    expect(current.manualPerspectivePoints).toEqual(points.map(({ x, y }) => ({ x: x * 0.4, y: y * 0.375 })));
    expect(current.mode).toBe("pan");
    expect(current.processing).toBe(false);
    expect(current.manualPerspectivePaper).toBeNull();
    expect(current.calibration).toBeNull();
    expect(correctPerspectiveMock).not.toHaveBeenCalled();
  });

  it("ignores paper corners that arrive after the photo is cleared", async () => {
    getDetectionFrameMock.mockReturnValue(detectionFrame());
    let finish!: (points: PerspectiveQuad) => void;
    vi.mocked(detectPaperCorners).mockReturnValue(new Promise(resolve => { finish = resolve; }));
    let current!: ReturnType<typeof useTrace>;
    function Probe(): null { current = useTrace(); return null; }
    await React.act(async () => root.render(<PanelProvider><TraceProvider><WorkflowController /><Probe /><TracePage /></TraceProvider></PanelProvider>));
    expect(detectPaperCorners).toHaveBeenCalledOnce();
    expect(current.processing).toBe(true);
    await React.act(async () => host.querySelector<HTMLButtonElement>('[data-testid="controls-start-over"]')!.click());
    await React.act(async () => finish([{ x: 100, y: 200 }, { x: 900, y: 200 }, { x: 900, y: 1400 }, { x: 100, y: 1400 }]));
    expect(current.imageUrl).toBeNull();
    expect(current.manualPerspectivePoints).toEqual([]);
    expect(current.processing).toBe(false);
  });

  const detectedSheet = (factor = 1): Extract<AutoCalibrationResult, { kind: "calibrated" }> => ({
    kind: "calibrated", paper: "letter", template: "letter-experimental", stripFallbackReason: "invalid-geometry",
    calibration: { startX: 100 * factor, startY: 200 * factor, endX: 1100 * factor, endY: 200 * factor, lengthMm: 167.9 },
    solution: { mmPerPx: 0.1679 / factor, markerIds: [12, 13, 14, 15], pairCount: 6, maxDeviation: 0.01,
      ruler: { a: { x: 100 * factor, y: 200 * factor }, b: { x: 1100 * factor, y: 200 * factor }, lengthMm: 167.9 } },
    perspectiveProposal: { source: "template", paper: "letter", template: "letter-experimental",
      points: [{ x: 100 * factor, y: 200 * factor }, { x: 1100 * factor, y: 200 * factor }, { x: 1100 * factor, y: 1400 * factor }, { x: 100 * factor, y: 1400 * factor }] },
    templateReprojectionErrorMm: 0.2,
  });
  const detectedAid = (): Extract<AutoCalibrationResult, { kind: "calibrated-strip" }> => ({
    kind: "calibrated-strip",
    calibration: { startX: 300, startY: 600, endX: 510, endY: 600, lengthMm: 35 },
    solution: { mmPerPx: 1 / 6, markerIds: [22, 23], pairCount: 1, maxDeviation: 0.04,
      ruler: { a: { x: 300, y: 600 }, b: { x: 510, y: 600 }, lengthMm: 35 } },
  });

  it("offers paper corners alongside a valid aid when there is no signed sheet", async () => {
    getDetectionFrameMock.mockReturnValue(detectionFrame());
    vi.mocked(autoCalibrate).mockResolvedValueOnce(detectedAid());
    vi.mocked(detectPaperCorners).mockResolvedValueOnce([
      { x: 100, y: 200 }, { x: 900, y: 200 }, { x: 900, y: 1400 }, { x: 100, y: 1400 },
    ]);
    let current!: ReturnType<typeof useTrace>;
    function Probe(): null { current = useTrace(); return null; }
    await React.act(async () => root.render(<PanelProvider><TraceProvider><WorkflowController /><Probe /><TracePage /></TraceProvider></PanelProvider>));
    expect(current.manualPerspectivePoints).toHaveLength(4);
    expect(current.pendingCalibrationSource).toBe("strip");
    expect(current.manualPerspectivePaper).toBeNull();
    expect(current.calibration).toBeNull();
  });

  it.each([true, false])("retries a rejected aid and maps both references from their detection frames (retry finds paper=%s)", async (withPaper) => {
    const first = detectionFrame(), retry = detectionFrame(true);
    getDetectionFrameMock.mockImplementation((cap) => cap ? retry : first);
    vi.mocked(autoCalibrate).mockResolvedValueOnce(detectedSheet()).mockResolvedValueOnce({
      ...detectedAid(), ...(withPaper ? { sheet: detectedSheet(1.5) } : {}),
    });
    let current!: ReturnType<typeof useTrace>;
    function Probe(): null { current = useTrace(); return null; }
    await React.act(async () => root.render(<PanelProvider><TraceProvider><WorkflowController /><Probe /><TracePage /></TraceProvider></PanelProvider>));
    expect(autoCalibrate).toHaveBeenCalledTimes(2);
    expect(autoCalibrate).toHaveBeenNthCalledWith(2, retry.imageData);
    expect(getDetectionFrameMock).toHaveBeenCalledWith({ width: 2400, height: 2400 });
    expect(current.pendingCalibrationSource).toBe("strip");
    expect(current.pendingAutoCalibration).toEqual({ startX: 75, startY: 150, endX: 127.5, endY: 150, lengthMm: 35 });
    expect(current.pendingPaperCalibration).toEqual({ startX: 37.5, startY: 75, endX: 412.5, endY: 75, lengthMm: 167.9 });
    expect(current.pendingPerspective?.points[0]).toEqual({ x: 37.5, y: 75 });
    expect(current.calibration).toBeNull();
  });

  it.each(["rejected", "error"])("keeps the initial paper fallback when the higher-resolution aid fails (%s)", async (failure) => {
    const first = detectionFrame(), retry = detectionFrame(true);
    getDetectionFrameMock.mockImplementation((cap) => cap ? retry : first);
    vi.mocked(autoCalibrate).mockResolvedValueOnce(detectedSheet());
    if (failure === "error") vi.mocked(autoCalibrate).mockRejectedValueOnce(new Error("Could not allocate detection image"));
    else vi.mocked(autoCalibrate).mockResolvedValueOnce({ kind: "invalid-strip", reason: "invalid-geometry" });
    let current!: ReturnType<typeof useTrace>;
    function Probe(): null { current = useTrace(); return null; }
    await React.act(async () => root.render(<PanelProvider><TraceProvider><WorkflowController /><Probe /><TracePage /></TraceProvider></PanelProvider>));
    expect(autoCalibrate).toHaveBeenCalledTimes(2);
    expect(current.pendingCalibrationSource).toBe("sheet");
    expect(current.pendingAutoCalibration).toEqual({ startX: 37.5, startY: 75, endX: 412.5, endY: 75, lengthMm: 167.9 });
  });

  it.each(["valid-aid", "paper-only", "no-markers", "native-size"])("avoids a second detector pass for %s", async (scenario) => {
    const first = detectionFrame();
    getDetectionFrameMock.mockReturnValue(first);
    const paper = detectedSheet(); delete paper.stripFallbackReason;
    vi.mocked(autoCalibrate).mockResolvedValueOnce(scenario === "valid-aid" ? detectedAid()
      : scenario === "paper-only" ? paper : scenario === "native-size" ? detectedSheet() : { kind: "no-markers" });
    await React.act(async () => root.render(<PanelProvider><TraceProvider><WorkflowController /><TracePage /></TraceProvider></PanelProvider>));
    expect(autoCalibrate).toHaveBeenCalledTimes(1);
    expect(detectPaperCorners).toHaveBeenCalledTimes(scenario === "valid-aid" || scenario === "no-markers" ? 1 : 0);
    expect(getDetectionFrameMock).toHaveBeenCalledTimes(scenario === "native-size" ? 2 : 1);
  });

  it("discards a retry that finishes after the photo is replaced", async () => {
    const first = detectionFrame(), retry = detectionFrame(true);
    getDetectionFrameMock.mockImplementation((cap) => cap ? retry : first);
    let finish!: (result: AutoCalibrationResult) => void;
    vi.mocked(autoCalibrate).mockResolvedValueOnce(detectedSheet()).mockReturnValueOnce(new Promise(resolve => { finish = resolve; }));
    let current!: ReturnType<typeof useTrace>;
    function Probe(): null { current = useTrace(); return null; }
    await React.act(async () => root.render(<PanelProvider><TraceProvider><WorkflowController /><Probe /><TracePage /></TraceProvider></PanelProvider>));
    expect(autoCalibrate).toHaveBeenCalledTimes(2);
    getDetectionFrameMock.mockReturnValue(null);
    getToolDetectionFrameMock.mockReturnValue(null);
    await React.act(async () => current.dispatch({ type: "SOURCE_LOADED", imageUrl: "data:image/png;base64,replacement", fileName: "replacement" }));
    await React.act(async () => finish(detectedAid()));
    expect(current.imageUrl).toBe("data:image/png;base64,replacement");
    expect(current.pendingAutoCalibration).toBeNull();
    expect(current.pendingCalibrationSource).toBeNull();
  });

  it("advances an accepted mobile scale to region drawing while the controls are unmounted", async () => {
    vi.stubGlobal("matchMedia", () => ({ matches: true, addEventListener: () => {}, removeEventListener: () => {} }));
    Object.defineProperty(window, "innerWidth", { value: 390, configurable: true, writable: true });
    let current: ReturnType<typeof useTrace>;
    function MobileSeed(): null {
      current = useTrace();
      React.useEffect(() => {
        current.dispatch({ type: "SOURCE_LOADED", imageUrl: "photo", fileName: "tool" });
        current.dispatch({ type: "AUTO_CALIBRATION_DETECTED", sourceImageUrl: "photo", calibration: { startX: 0, startY: 0, endX: 100, endY: 0, lengthMm: 50 } });
      }, []);
      return null;
    }
    await React.act(async () => root.render(<PanelProvider><TraceProvider><MobileSeed /><TracePage /></TraceProvider></PanelProvider>));
    expect(host.querySelector('[data-testid="export-trace"]')).toBeNull();
    await React.act(async () => Array.from(host.querySelectorAll("button")).find(button => button.textContent === "Accept detected scale")!.click());
    expect(current!.mode).toBe("region");
    expect(current!.calibration?.lengthMm).toBe(50);
    expect(host.querySelector('[data-testid="export-trace"]')).toBeNull();
    Object.defineProperty(window, "innerWidth", { value: 1024, configurable: true, writable: true });
  });

  it.each([true, false])("keeps full-photo access beside the canvas with controls closed and preserves edits (mobile=%s)", async mobile => {
    vi.stubGlobal("matchMedia", () => ({ matches: mobile, addEventListener() {}, removeEventListener() {} }));
    Object.defineProperty(window, "innerWidth", { value: mobile ? 390 : 1440, configurable: true, writable: true });
    let current!: ReturnType<typeof useTrace>;
    let panel!: ReturnType<typeof usePanelState>;
    function Probe(): null { current = useTrace(); panel = usePanelState(); return null; }
    await React.act(async () => root.render(<PanelProvider><TraceProvider><Probe /><TracePage /></TraceProvider></PanelProvider>));
    const boundsControl = () => host.querySelector('[data-testid="trace-photo-bounds-control"]');
    expect(boundsControl()).toBeNull();
    await React.act(async () => {
      current.dispatch({ type: "SOURCE_LOADED", imageUrl: "photo", fileName: "Large tool" });
      current.dispatch({ type: "SOURCE_READY", imageSize: { width: 800, height: 600 } });
      current.dispatch({ type: "PERSPECTIVE_APPLIED", sourceImageUrl: "photo", imageUrl: "corrected",
        imageSize: { width: 800, height: 600 }, source: "template", paper: "a4",
        calibration: { startX: 200, startY: 50, endX: 500, endY: 50, lengthMm: 210 },
        paperBounds: { x: 200, y: 50, width: 300, height: 450 } });
      panel.setPanelOpen(false);
    });
    expect(host.querySelectorAll('[data-testid="trace-photo-bounds-control"]')).toHaveLength(1);
    expect(boundsControl()!.textContent).toContain("Show full photo");
    const toggle = boundsControl()!.querySelector<HTMLButtonElement>('[role="switch"]')!;
    expect(toggle.getAttribute("aria-checked")).toBe("false");
    await React.act(async () => toggle.click());
    expect(current.perspectiveCorrection?.showFullPhoto).toBe(true);
    await React.act(async () => {
      current.dispatch({ type: "SET_REGION", region: { x: 100, y: 10, width: 500, height: 580 } });
      current.dispatch({ type: "REGION_COMMITTED" });
      current.dispatch({ type: "OUTLINE_COMMITTED", outline: exportOutline });
    });
    const before = current;
    await React.act(async () => toggle.click());
    expect(current.perspectiveCorrection?.showFullPhoto).toBe(false);
    await React.act(async () => toggle.click());
    expect(current.perspectiveCorrection?.showFullPhoto).toBe(true);
    expect(current.imageUrl).toBe(before.imageUrl);
    expect(current.calibration).toBe(before.calibration);
    expect(current.region).toBe(before.region);
    expect(current.outline).toBe(before.outline);
    expect(current.history).toBe(before.history);
    await React.act(async () => current.dispatch({ type: "SOURCE_CLEARED" }));
    expect(boundsControl()).toBeNull();
  });

  it.each([true, false])("closes the mobile drawer only after successful perspective-only correction (success=%s)", async (success) => {
    vi.stubGlobal("matchMedia", () => ({ matches: true, addEventListener: () => {}, removeEventListener: () => {} }));
    Object.defineProperty(window, "innerWidth", { value: 390, configurable: true, writable: true });
    let current!: ReturnType<typeof useTrace>;
    let panel!: ReturnType<typeof usePanelState>;
    function Probe(): null { current = useTrace(); panel = usePanelState(); return null; }
    await React.act(async () => root.render(<PanelProvider><TraceProvider><Probe /><SeedExportOutline format="svg" calibrated={false} /><TracePage /></TraceProvider></PanelProvider>));
    getDetectionFrameMock.mockReturnValue({ imageData: getImageDataMock(), sourceImageUrl: "data:image/png;base64,source", toWorking: { x: 1, y: 1 } });
    vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue({ putImageData: vi.fn() } as unknown as CanvasRenderingContext2D);
    vi.spyOn(HTMLCanvasElement.prototype, "toDataURL").mockReturnValue("data:image/png;base64,corrected");
    if (success) correctPerspectiveMock.mockResolvedValueOnce({ imageData: getImageDataMock(), width: 300, height: 200, calibration: null, pxPerMm: 1, reprojectionErrorPx: 0 });
    else correctPerspectiveMock.mockRejectedValueOnce(new Error("Invalid corners"));
    await React.act(async () => panel.setPanelOpen(true));
    await React.act(async () => host.querySelector<HTMLButtonElement>('[data-testid="perspective-only"]')!.click());
    expect(correctPerspectiveMock).not.toHaveBeenCalled();
    await React.act(async () => [...document.querySelectorAll<HTMLButtonElement>('[role="alertdialog"] button')].find(button => button.textContent === "Correct and clear trace")!.click());
    expect(panel.panelOpen).toBe(!success);
    expect(getDetectionFrameMock).toHaveBeenLastCalledWith({ width: 4096, height: 4096, maxPixels: 6_000_000 });
    expect(current.calibration).toBeNull();
    if (success) {
      expect(current.mode).toBe("calibrate");
      expect(current.imageUrl).toBe("data:image/png;base64,corrected");
      expect(host.querySelector('[aria-label="Show current hint"]')).not.toBeNull();
      expect(host.querySelector('[data-testid="perspective-only"]')).toBeNull();
    } else {
      expect(current.imageUrl).toBe("data:image/png;base64,source");
      expect(host.querySelector('[data-testid="perspective-only"]')).not.toBeNull();
    }
  });

  it("keeps Start over empty when pending detection and photo decoding finish later", async () => {
    vi.stubGlobal("matchMedia", () => ({ matches: true, addEventListener: () => {}, removeEventListener: () => {} }));
    let finishDetection!: (result: { outline: Outline; rawOutline: Outline; svg: string }) => void;
    let finishPhoto!: (result: { imageUrl: string; naturalSize: { width: number; height: number } }) => void;
    processImageMock.mockReturnValue(new Promise(resolve => { finishDetection = resolve; }));
    decodeImageFileMock.mockReturnValue(new Promise(resolve => { finishPhoto = resolve; }));
    let current: ReturnType<typeof useTrace>;
    function Probe() { current = useTrace(); const { traceRestart } = usePanelState(); return <button onClick={() => traceRestart?.()}>Start over</button>; }
    await React.act(async () => root.render(<PanelProvider><TraceProvider><WorkflowController /><Probe /><TracePage /></TraceProvider></PanelProvider>));
    await React.act(async () => host.querySelector<HTMLButtonElement>('[data-testid="set-region"]')!.click());
    await React.act(async () => host.querySelector<HTMLButtonElement>('[data-testid="run-detection"]')!.click());
    const input = host.querySelector<HTMLInputElement>('input[type="file"]')!;
    Object.defineProperty(input, "files", { configurable: true, value: [new File(["replacement"], "replacement.png", { type: "image/png" })] });
    await React.act(async () => input.dispatchEvent(new Event("change", { bubbles: true })));
    expect(current!.processing).toBe(true);
    await React.act(async () => [...host.querySelectorAll('button')].find(button => button.textContent === "Start over")!.click());
    await React.act(async () => [...document.querySelectorAll<HTMLButtonElement>('[role="alertdialog"] button')].find(button => button.textContent === "Clear trace for new photo")!.click());
    expect(current!.imageUrl).toBeNull();
    await React.act(async () => {
      finishDetection({ outline: exportOutline, rawOutline: exportOutline, svg: "<svg/>" });
      finishPhoto({ imageUrl: "data:image/png;base64,replacement", naturalSize: { width: 800, height: 600 } });
    });
    expect(current!.imageUrl).toBeNull();
    expect(current!.outline).toEqual([]);
    expect(current!.processing).toBe(false);
  });

  it.each([true, false])("keeps the outline toolbar reachable when Trace properties are open (mobile=%s)", async mobile => {
    vi.stubGlobal("matchMedia", () => ({ matches: mobile, addEventListener() {}, removeEventListener() {} }));
    let panel!: ReturnType<typeof usePanelState>, trace!: ReturnType<typeof useTrace>;
    function Probe() { panel = usePanelState(); trace = useTrace(); return null; }
    await React.act(async () => root.render(<PanelProvider><TraceProvider>
      <Probe /><SeedExportOutline format="svg" /><TracePage />
    </TraceProvider></PanelProvider>));
    React.act(() => panel.setPanelOpen(true));
    React.act(() => trace.dispatch({ type: "SET_MODE", mode: "edit" }));
    expect(panel.panelOpen).toBe(!mobile);
  });

  it.each([false, true].flatMap(mobile => ["controls-start-over", "controls-add-to-bin"].map(action => ({ mobile, action }))))(
    "keeps the desktop workflow open after $action and the mobile canvas clear (mobile=$mobile)", async ({ mobile, action }) => {
      vi.stubGlobal("matchMedia", () => ({ matches: mobile, addEventListener: () => {}, removeEventListener: () => {} }));
      Object.defineProperty(window, "innerWidth", { value: mobile ? 390 : 1440, configurable: true, writable: true });
      let panel!: ReturnType<typeof usePanelState>;
      function Probe() { panel = usePanelState(); return null; }
      await React.act(async () => root.render(<Router hook={memoryLocation({ path: "/" }).hook}><PanelProvider><TraceProvider>
        <Probe /><SeedExportOutline format="svg" /><TracePage />
      </TraceProvider></PanelProvider></Router>));
      React.act(() => panel.setPanelOpen(true));
      await React.act(async () => host.querySelector<HTMLButtonElement>(`[data-testid="${action}"]`)!.click());
      expect(panel.panelOpen).toBe(!mobile);
    },
  );

  it.each([false, true].flatMap(mobile => ["Done", "Set later"].map(action => ({ mobile, action }))))(
    "starts another photo at the empty drop zone after $action (mobile=$mobile)", async ({ mobile, action }) => {
      vi.stubGlobal("matchMedia", () => ({ matches: mobile, addEventListener: () => {}, removeEventListener: () => {} }));
      Object.defineProperty(window, "innerWidth", { value: mobile ? 390 : 1440, configurable: true, writable: true });
      const route = memoryLocation({ path: "/bin" });
      let trace!: ReturnType<typeof useTrace>, bin!: ReturnType<typeof useBin>;
      let library!: ReturnType<typeof useShapeLibrary>, panel!: ReturnType<typeof usePanelState>;
      let location = "/bin";
      function Probe() { trace = useTrace(); bin = useBin(); library = useShapeLibrary(); panel = usePanelState(); [location] = useLocation(); return null; }
      await React.act(async () => root.render(<Router hook={route.hook}><PanelProvider><ShapeLibraryProvider><TraceProvider persist><BinProvider>
        <Probe /><SeedExportOutline format="svg" />
        <Route path="/bin"><PendingPocketDepthPrompt request={0} /></Route>
        <Route path="/"><TraceWorkspacePage /></Route>
      </BinProvider></TraceProvider></ShapeLibraryProvider></PanelProvider></Router>));
      const shape = normalizeTracedShape(exportOutline, { mmPerPx: 0.5, imageHeight: 600 }, "Tool 1")!;
      React.act(() => {
        library.storeShape(shape);
        bin.dispatch({ type: "ADD_PLACED", gridX: 2, gridY: 2,
          cutouts: [parseCutoutPlacement({ id: "pocket", shapeId: shape.id, position: { x: 0, y: 0 }, depthPending: true })] });
        bin.dispatch({ type: "SELECT_CUTOUT", id: "pocket" });
      });
      // Ordinary workspace navigation still resumes the existing photo.
      await React.act(async () => route.navigate("/"));
      expect(trace.imageUrl).toBe("data:image/png;base64,source");
      expect(host.querySelector('[role="button"][aria-label="Choose a photo"]')).toBeNull();
      await React.act(async () => route.navigate("/bin"));
      const button = (label: string) => [...host.querySelectorAll<HTMLButtonElement>("button")].find(button => button.textContent === label)!;
      if (action === "Done") React.act(() => button("Keep floor thickness").click());
      React.act(() => button(action).click());
      const placed = bin.cutouts, history = bin.history, shapes = library.shapes;
      React.act(() => panel.setPanelOpen(true));
      vi.mocked(saveTraceDraft).mockClear();
      await React.act(async () => button("Trace another photo").click());
      expect(location).toBe("/");
      expect(panel.panelOpen).toBe(!mobile);
      expect(trace.imageUrl).toBeNull();
      expect(trace.outline).toEqual([]);
      expect(trace.calibration).toBeNull();
      expect(trace.region).toBeNull();
      expect(trace.canUndo).toBe(false);
      expect(saveTraceDraft).toHaveBeenLastCalledWith(null);
      expect(host.querySelector('[role="button"][aria-label="Choose a photo"]')?.textContent).toContain("drop a photo here");
      expect(bin.cutouts).toBe(placed);
      expect(bin.history).toBe(history);
      expect(library.shapes).toBe(shapes);
      // Choosing the next photo starts immediately, without replacing old work.
      decodeImageFileMock.mockResolvedValueOnce({ imageUrl: "data:image/png;base64,next", naturalSize: { width: 800, height: 600 } });
      const input = host.querySelector<HTMLInputElement>('[role="button"][aria-label="Choose a photo"] input')!;
      Object.defineProperty(input, "files", { configurable: true, value: [new File(["next"], "next.png", { type: "image/png" })] });
      await React.act(async () => input.dispatchEvent(new Event("change", { bubbles: true })));
      expect(trace.imageUrl).toBe("data:image/png;base64,next");
      expect(document.querySelector('[role="alertdialog"]')).toBeNull();
      expect(bin.cutouts).toBe(placed);
    },
  );

  it("preserves separate photo-relative pockets when adding from the mobile action bar", async () => {
    vi.stubGlobal("matchMedia", () => ({ matches: true, addEventListener: () => {}, removeEventListener: () => {} }));
    Object.defineProperty(window, "innerWidth", { value: 390, configurable: true, writable: true });
    let trace!: ReturnType<typeof useTrace>, panel!: ReturnType<typeof usePanelState>, library!: ReturnType<typeof useShapeLibrary>;
    function Probe() { trace = useTrace(); panel = usePanelState(); library = useShapeLibrary(); return null; }
    await React.act(async () => root.render(<Router hook={memoryLocation({ path: "/" }).hook}><PanelProvider><ShapeLibraryProvider><TraceProvider>
      <Probe /><SeedExportOutline format="svg" /><TraceWorkspacePage />
    </TraceProvider></ShapeLibraryProvider></PanelProvider></Router>));
    React.act(() => {
      trace.dispatch({ type: "OUTLINE_COMMITTED", outline: [...exportOutline, {
        outer: exportOutline[0].outer.map(p => ({ x: p.x + 24, y: p.y + 12 })), holes: [],
      }] });
      panel.setPanelOpen(true);
    });
    expect(host.querySelector('[data-testid="controls-handoff"] input[type="checkbox"]')).toBeNull();
    React.act(() => panel.setPanelOpen(false));
    expect(host.textContent).not.toContain("Keep these outlines together");
    React.act(() => [...host.querySelectorAll<HTMLButtonElement>("button")].find(button => button.textContent === "Add to bin")!.click());
    expect(library.shapes).toHaveLength(2);
    expect(library.shapes.every(shape => shape.outlineMm.length === 1)).toBe(true);
    const [first, second] = library.shapes.map(shape => library.pendingPlacements[shape.id]);
    expect(second.batchId).toBe(first.batchId);
    expect(second.center.x - first.center.x).toBe(12);
    expect(second.center.y - first.center.y).toBe(-6);
  });

  afterEach(() => {
    React.act(() => root.unmount());
    host.remove();
    if (previousScrollIntoView) Object.defineProperty(HTMLElement.prototype, "scrollIntoView", previousScrollIntoView);
    else Reflect.deleteProperty(HTMLElement.prototype, "scrollIntoView");
    sessionStorage.clear();
    vi.clearAllMocks();
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
    Object.defineProperty(window, "innerWidth", { value: 1024, configurable: true, writable: true });
  });

  it("uses the folder selected in Library without remounting Trace", async () => {
    const previous = localStorage.getItem(LIBRARY_STORAGE_KEY);
    const makeFolder = (name: string) => {
      const folder = new BrowserLibraryFolder({ name } as ConstructorParameters<typeof BrowserLibraryFolder>[0], undefined, name);
      vi.spyOn(folder, "canWrite").mockResolvedValue(true);
      vi.spyOn(folder, "pending").mockResolvedValue([]);
      vi.spyOn(folder, "saveSvgImport").mockResolvedValue({ filename: "outline.svg" });
      return folder;
    };
    const first = makeFolder("Old workshop");
    const second = makeFolder("New workshop");
    vi.spyOn(BrowserLibraryFolder, "supported").mockReturnValue(true);
    let selected = first;
    vi.spyOn(BrowserLibraryFolder, "saved").mockImplementation(async () => selected);
    vi.spyOn(BrowserLibraryFolder, "choose").mockImplementation(async () => selected = second);
    vi.spyOn(ConnectedLibrary.prototype, "browse").mockResolvedValue({ projects: [], hasPublishedRevisions: false, canRecoverLegacy: false });
    let library!: ReturnType<typeof useProjectLibrary>;
    function LibraryProbe() { library = useProjectLibrary(); return null; }
    const saveButton = () => host.querySelector<HTMLButtonElement>('[data-testid="save-svg-folder"]');
    try {
      localStorage.setItem(LIBRARY_STORAGE_KEY, "browser");
      await React.act(async () => root.render(<PanelProvider><TraceProvider>
        <SeedExportOutline format="svg" /><TracePage /><LibraryProbe />
      </TraceProvider></PanelProvider>));
      expect(saveButton()).toBeNull();
      await React.act(async () => library.storage[1]("folder"));
      expect(library.folderLibrary.folder).toBe(first);
      expect(saveButton()).not.toBeNull();
      await React.act(async () => { await library.folderLibrary.connect(); });
      await React.act(async () => saveButton()!.click());
      expect(second.saveSvgImport).toHaveBeenCalledOnce();
      expect(first.saveSvgImport).not.toHaveBeenCalled();
      await React.act(async () => library.storage[1]("browser"));
      expect(saveButton()).toBeNull();
    } finally {
      if (previous === null) localStorage.removeItem(LIBRARY_STORAGE_KEY);
      else localStorage.setItem(LIBRARY_STORAGE_KEY, previous);
    }
  });

  it.each(["available", "denied", "unavailable"] as const)("handles Copy filename after a successful folder save when clipboard access is %s", async access => {
    const previous = Object.getOwnPropertyDescriptor(navigator, "clipboard");
    const previousStorage = localStorage.getItem(LIBRARY_STORAGE_KEY);
    const folder = new BrowserLibraryFolder({ name: "Workshop" } as ConstructorParameters<typeof BrowserLibraryFolder>[0], undefined, "test-folder");
    const filename = "test-tool-123.svg";
    const writeText = vi.fn().mockImplementation(async () => {
      if (access === "denied") throw new DOMException("Clipboard access denied", "NotAllowedError");
    });
    Object.defineProperty(navigator, "clipboard", { configurable: true, value: access === "unavailable" ? undefined : { writeText } });
    setExperimentalTools(false);
    localStorage.setItem(LIBRARY_STORAGE_KEY, "folder");
    vi.spyOn(BrowserLibraryFolder, "supported").mockReturnValue(true);
    vi.spyOn(BrowserLibraryFolder, "saved").mockResolvedValue(folder);
    vi.spyOn(folder, "canWrite").mockResolvedValue(true);
    vi.spyOn(folder, "pending").mockResolvedValue([]);
    vi.spyOn(ConnectedLibrary.prototype, "browse").mockResolvedValue({ projects: [], hasPublishedRevisions: false, canRecoverLegacy: false });
    const save = vi.spyOn(folder, "saveSvgImport").mockResolvedValue({ filename });
    try {
      await React.act(async () => root.render(<ExperimentalFeaturesProvider><PanelProvider><TraceProvider>
        <SeedExportOutline format="svg" /><TracePage /><Toaster />
      </TraceProvider></PanelProvider></ExperimentalFeaturesProvider>));
      const saveButton = () => host.querySelector<HTMLButtonElement>('[data-testid="save-svg-folder"]')!;
      await vi.waitFor(() => expect(saveButton()).not.toBeNull());
      await React.act(async () => saveButton().click());
      expect(save).toHaveBeenCalledOnce();
      expect(document.body.textContent).toContain(filename);
      const copy = [...document.querySelectorAll<HTMLButtonElement>("button")].find(button => button.textContent === "Copy filename");
      if (access === "unavailable") expect(copy).toBeUndefined();
      else {
        await React.act(async () => copy!.click());
        expect(writeText).toHaveBeenCalledExactlyOnceWith(filename);
        if (access === "denied") expect(document.body.textContent).toContain(`Copy this filename manually: ${filename}`);
      }
    } finally {
      if (previous) Object.defineProperty(navigator, "clipboard", previous);
      else Reflect.deleteProperty(navigator, "clipboard");
      if (previousStorage === null) localStorage.removeItem(LIBRARY_STORAGE_KEY);
      else localStorage.setItem(LIBRARY_STORAGE_KEY, previousStorage);
    }
  });

  it.each(["svg", "dxf", "stl"] as const)(
    "downloads only the selected Trace %s file",
    async (format) => {
      await React.act(async () => root.render(<PanelProvider><TraceProvider><SeedExportOutline format={format} /><TracePage /></TraceProvider></PanelProvider>));
      React.act(() => host.querySelector<HTMLButtonElement>('[data-testid="export-trace"]')!.click());
      expect(document.querySelector("#trace-export-format")?.textContent).toBe("SVG — vector outline");
      if (format !== "svg") await chooseExportFormat(format);
      expect(document.querySelector('[role="dialog"] [role="checkbox"]')).toBeNull();
      expect(downloadBlob).not.toHaveBeenCalled();
      expect(document.body.textContent).toContain("Outline size: 30 × 20 mm (width × height)");
      expect(document.body.textContent).toContain("Scale: Manual ruler");
      if (format === "stl") expect(document.body.textContent).toContain("extrusion");
      await React.act(async () => document.querySelector<HTMLButtonElement>('[data-testid="button-confirm-export"]')!.click());
      expect(downloadBlob).toHaveBeenCalledTimes(1);
      const [model, filename] = vi.mocked(downloadBlob).mock.calls.at(-1)!;
      expect(model.size).toBeGreaterThan(0);
      expect(filename).toBe(`${format === "stl" ? "model" : "outline"}_Test-tool.${format}`);
    },
  );

  it("downloads a calibrated Trace project on its own without generating geometry", async () => {
    await React.act(async () => root.render(<PanelProvider><TraceProvider><SeedExportOutline format="svg" /><TracePage /></TraceProvider></PanelProvider>));
    React.act(() => host.querySelector<HTMLButtonElement>('[data-testid="export-trace"]')!.click());
    await chooseExportFormat("json");
    const confirm = document.querySelector<HTMLButtonElement>('[data-testid="button-confirm-export"]')!;
    expect(confirm.textContent).toBe("Download JSON");
    await React.act(async () => confirm.click());
    expect(generateSTL).not.toHaveBeenCalled();
    expect(downloadBlob).toHaveBeenCalledTimes(1);
    const [backup, backupName] = vi.mocked(downloadBlob).mock.calls[0];
    expect(backupName).toBe("outline_Test-tool.pocketry.json");
    const json = await new Promise<string>((resolve) => { const reader = new FileReader(); reader.onload = () => resolve(String(reader.result)); reader.readAsText(backup); });
    expect(JSON.parse(json).designedWith).toEqual({ name: "Pocketry", version });
    const project = parseProjectDoc(JSON.parse(json));
    expect(project?.shapes[0].bboxMm).toEqual({ minX: -15, maxX: 15, minY: -10, maxY: 10 });
    expect(project?.shapes[0].sourceMmPerPx).toBe(0.5);
    expect(project?.cutouts[0].shapeId).toBe(project?.shapes[0].id);
  });

  it("keeps uncalibrated outlines exportable as pixel SVGs", async () => {
    await React.act(async () => root.render(<PanelProvider><TraceProvider><SeedExportOutline format="svg" calibrated={false} /><TracePage /></TraceProvider></PanelProvider>));
    React.act(() => host.querySelector<HTMLButtonElement>('[data-testid="export-trace"]')!.click());
    expect(document.body.textContent).toContain("Unscaled SVG outline: 60 × 40 image pixels. No physical size is defined.");
    expect(document.querySelector('[data-testid="button-confirm-export"]')?.textContent).toBe("Download SVG (pixels)");
    await React.act(async () => document.querySelector<HTMLButtonElement>('[data-testid="button-confirm-export"]')!.click());
    expect(downloadBlob).toHaveBeenCalledTimes(1);
    expect(vi.mocked(downloadBlob).mock.calls[0][1]).toMatch(/\.svg$/);
  });

  it.each(["stl", "dxf"] as const)("opens with SVG for an uncalibrated draft last exported as %s", async (format) => {
    await React.act(async () => root.render(<PanelProvider><TraceProvider><SeedExportOutline format={format} calibrated={false} /><TracePage /></TraceProvider></PanelProvider>));
    React.act(() => host.querySelector<HTMLButtonElement>('[data-testid="export-trace"]')!.click());
    expect(document.querySelector("#trace-export-format")?.textContent).toBe("SVG — image pixels (unscaled)");
    await React.act(async () => document.querySelector<HTMLButtonElement>("#trace-export-format")!.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true })));
    const physicalOptions = [...document.querySelectorAll('[role="option"]')].filter(option => /^(STL|DXF|JSON)/.test(option.textContent ?? ""));
    expect(physicalOptions).toHaveLength(3);
    expect(physicalOptions.every(option => option.getAttribute("aria-disabled") === "true")).toBe(true);
    await React.act(async () => document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true })));
    expect(generateSTL).not.toHaveBeenCalled();
    expect(downloadBlob).not.toHaveBeenCalled();
  });

  it("cancels without downloading and starts each export with SVG", async () => {
    let current!: ReturnType<typeof useTrace>;
    function Probe(): null { current = useTrace(); return null; }
    await React.act(async () => root.render(<PanelProvider><TraceProvider><Probe /><SeedExportOutline format="stl" /><TracePage /></TraceProvider></PanelProvider>));
    const before = { outline: current.outline, calibration: current.calibration, history: current.history };
    React.act(() => host.querySelector<HTMLButtonElement>('[data-testid="export-trace"]')!.click());
    await chooseExportFormat("stl");
    expect(document.querySelector('[role="slider"][aria-label="Extrusion height"]')).not.toBeNull();
    await React.act(async () => [...document.querySelectorAll<HTMLButtonElement>('[role="dialog"] button')].find(button => button.textContent === "Cancel")!.click());
    expect(document.querySelector('[role="dialog"]')).toBeNull();
    expect(downloadBlob).not.toHaveBeenCalled();
    expect(current).toMatchObject(before);
    React.act(() => host.querySelector<HTMLButtonElement>('[data-testid="export-trace"]')!.click());
    expect(document.querySelector("#trace-export-format")?.textContent).toBe("SVG — vector outline");
  });

  it("rechecks physical scale when confirming an already-open export", async () => {
    let current!: ReturnType<typeof useTrace>;
    function Probe(): null { current = useTrace(); return null; }
    await React.act(async () => root.render(<PanelProvider><TraceProvider><Probe /><SeedExportOutline format="stl" /><TracePage /></TraceProvider></PanelProvider>));
    React.act(() => host.querySelector<HTMLButtonElement>('[data-testid="export-trace"]')!.click());
    await chooseExportFormat("stl");
    React.act(() => current.dispatch({ type: "SET_CALIBRATION", calibration: null }));
    await React.act(async () => document.querySelector<HTMLButtonElement>('[data-testid="button-confirm-export"]')!.click());
    expect(generateSTL).not.toHaveBeenCalled();
    expect(downloadBlob).not.toHaveBeenCalled();
  });

  it.each([false, true])("blocks a pending replacement ruler when export is already open: %s", async alreadyOpen => {
    let current!: ReturnType<typeof useTrace>;
    function Probe(): null { current = useTrace(); return null; }
    await React.act(async () => root.render(<PanelProvider><TraceProvider><Probe /><SeedExportOutline format="stl" /><TracePage /></TraceProvider></PanelProvider>));
    if (alreadyOpen) React.act(() => host.querySelector<HTMLButtonElement>('[data-testid="export-trace"]')!.click());
    React.act(() => current.dispatch({ type: "SET_MODE", mode: "calibrate" }));
    expect(current.calibration).not.toBeNull();
    if (alreadyOpen) await React.act(async () => document.querySelector<HTMLButtonElement>('[data-testid="button-confirm-export"]')!.click());
    else {
      React.act(() => host.querySelector<HTMLButtonElement>('[data-testid="export-trace"]')!.click());
      expect(document.querySelector('[data-testid="button-confirm-export"]')).toBeNull();
    }
    expect(generateSTL).not.toHaveBeenCalled();
    expect(downloadBlob).not.toHaveBeenCalled();
  });

  it("keeps the edited trace and mode when scale first appears with existing geometry", async () => {
    let current!: ReturnType<typeof useTrace>;
    function Probe(): null { current = useTrace(); return null; }
    await React.act(async () => root.render(<PanelProvider><TraceProvider><Probe /><SeedExportOutline format="svg" calibrated={false} /><TracePage /></TraceProvider></PanelProvider>));
    const outline = current.outline;
    await React.act(async () => {
      current.dispatch({ type: "SET_MODE", mode: "edit" });
      current.dispatch({ type: "SET_CALIBRATION", calibration: { startX: 0, startY: 0, endX: 100, endY: 0, lengthMm: 50 } });
    });
    expect(current.mode).toBe("edit");
    expect(current.outline).toBe(outline);
  });

  it("can cancel perspective reapplication without losing contours or history", async () => {
    let current!: ReturnType<typeof useTrace>;
    function Probe(): null { current = useTrace(); return null; }
    await React.act(async () => root.render(<PanelProvider><TraceProvider><Probe /><SeedExportOutline format="svg" /><TracePage /></TraceProvider></PanelProvider>));
    const before = { outline: current.outline, history: current.history, calibration: current.calibration };
    await React.act(async () => host.querySelector<HTMLButtonElement>('[data-testid="perspective-only"]')!.click());
    expect(document.querySelector('[role="alertdialog"]')?.textContent).toContain("Your region, contours and edit history will be cleared");
    expect(correctPerspectiveMock).not.toHaveBeenCalled();
    React.act(() => [...document.querySelectorAll<HTMLButtonElement>('[role="alertdialog"] button')].find(button => button.textContent === "Keep working")!.click());
    expect(current.outline).toBe(before.outline);
    expect(current.history).toBe(before.history);
    expect(current.calibration).toBe(before.calibration);
    expect(correctPerspectiveMock).not.toHaveBeenCalled();
  });

  it("requires confirmation for work added while a replacement photo is decoding", async () => {
    let current!: ReturnType<typeof useTrace>;
    let finish!: (result: { imageUrl: string; naturalSize: { width: number; height: number } }) => void;
    decodeImageFileMock.mockReturnValueOnce(new Promise(resolve => { finish = resolve; }));
    function Probe(): null { current = useTrace(); return null; }
    await React.act(async () => root.render(<PanelProvider><TraceProvider><Probe /><SeedReadySource /><TracePage /></TraceProvider></PanelProvider>));
    const input = host.querySelector<HTMLInputElement>('input[type="file"]')!;
    Object.defineProperty(input, "files", { configurable: true, value: [new File(["replacement"], "replacement.png", { type: "image/png" })] });
    await React.act(async () => input.dispatchEvent(new Event("change", { bubbles: true })));
    React.act(() => current.dispatch({ type: "OUTLINE_COMMITTED", outline: exportOutline }));
    const before = current.history;
    await React.act(async () => finish({ imageUrl: "replacement", naturalSize: { width: 800, height: 600 } }));
    expect(current.imageUrl).toBe("data:image/png;base64,original");
    expect(document.querySelector('[role="alertdialog"]')?.textContent).toContain("Replace this photo and clear its trace?");
    React.act(() => [...document.querySelectorAll<HTMLButtonElement>('[role="alertdialog"] button')].find(button => button.textContent === "Keep working")!.click());
    expect(current.history).toBe(before);
    expect(current.outline).toEqual(exportOutline);
    decodeImageFileMock.mockResolvedValueOnce({ imageUrl: "replacement", naturalSize: { width: 800, height: 600 } });
    await React.act(async () => input.dispatchEvent(new Event("change", { bubbles: true })));
    React.act(() => [...document.querySelectorAll<HTMLButtonElement>('[role="alertdialog"] button')].find(button => button.textContent === "Replace photo and clear trace")!.click());
    expect(current.imageUrl).toBe("replacement");
    expect(current.outline).toEqual([]);
    expect(current.history.stack).toHaveLength(1);
  });

  it.each(["unsupported", "oversized"])("rejects a %s replacement before decoding and preserves the trace", async kind => {
    let current!: ReturnType<typeof useTrace>;
    function Probe(): null { current = useTrace(); return null; }
    await React.act(async () => root.render(<PanelProvider><TraceProvider><Probe /><SeedExportOutline format="svg" /><TracePage /></TraceProvider></PanelProvider>));
    const before = { imageUrl: current.imageUrl, outline: current.outline, history: current.history, calibration: current.calibration };
    const file = kind === "unsupported" ? new File(["text"], "notes.txt", { type: "text/plain" }) : new File(["photo"], "large.png", { type: "image/png" });
    if (kind === "oversized") Object.defineProperty(file, "size", { value: TRACE_PHOTO_MAX_BYTES + 1 });
    const input = host.querySelector<HTMLInputElement>('input[aria-label="Choose another photo"]')!;
    Object.defineProperty(input, "files", { configurable: true, value: [file] });
    await React.act(async () => input.dispatchEvent(new Event("change", { bubbles: true })));
    expect(decodeImageFileMock).not.toHaveBeenCalled();
    expect(current).toMatchObject(before);
    expect(document.querySelector('[role="alertdialog"]')).toBeNull();
    expect(host.querySelector('[data-testid="trace-photo-error"]')?.textContent).toContain(kind === "unsupported" ? "Choose a PNG, JPG, or WebP photo" : "Choose a photo up to 10 MB");
    decodeImageFileMock.mockResolvedValueOnce({ imageUrl: "replacement", naturalSize: { width: 800, height: 600 } });
    Object.defineProperty(input, "files", { configurable: true, value: [new File(["photo"], "valid.webp", { type: "image/webp" })] });
    await React.act(async () => input.dispatchEvent(new Event("change", { bubbles: true })));
    expect(host.querySelector('[data-testid="trace-photo-error"]')).toBeNull();
    expect(document.querySelector('[role="alertdialog"]')?.textContent).toContain("Replace this photo");
    expect(current).toMatchObject(before);
  });

  it.each([false, true])("shows a photo decode error without changing edited work (mobile=%s)", async mobile => {
    vi.stubGlobal("matchMedia", () => ({ matches: mobile, addEventListener: () => {}, removeEventListener: () => {} }));
    let current!: ReturnType<typeof useTrace>;
    let panel!: ReturnType<typeof usePanelState>;
    function Probe(): null { current = useTrace(); panel = usePanelState(); return null; }
    await React.act(async () => root.render(<PanelProvider><TraceProvider><Probe /><SeedExportOutline format="svg" /><TracePage /></TraceProvider></PanelProvider>));
    React.act(() => panel.setPanelOpen(true));
    const before = { outline: current.outline, history: current.history, calibration: current.calibration };
    decodeImageFileMock.mockRejectedValueOnce(new Error("Unsupported image"));
    const input = host.querySelector<HTMLInputElement>('input[type="file"]')!;
    Object.defineProperty(input, "files", { configurable: true, value: [new File(["bad"], "bad.png", { type: "image/png" })] });
    await React.act(async () => input.dispatchEvent(new Event("change", { bubbles: true })));
    expect(document.querySelector('[role="alertdialog"]')).toBeNull();
    expect(current.outline).toBe(before.outline);
    expect(current.history).toBe(before.history);
    expect(current.calibration).toBe(before.calibration);
    expect(panel.panelOpen).toBe(!mobile);
    expect(host.querySelector('[data-testid="trace-photo-error"]')?.textContent).toContain("Save it as PNG, JPG, or WebP and try again");
    expect(host.querySelector('[data-testid="trace-photo-error"]')?.textContent).not.toContain("Unsupported image");
    React.act(() => host.querySelector<HTMLButtonElement>('[data-testid="trace-photo-error"] button')!.click());
    expect(host.querySelector('[data-testid="trace-photo-error"]')).toBeNull();
  });

  it("focuses a usable drop target after a failed recovery without opening a chooser", async () => {
    let failRecovery!: (reason: Error) => void;
    vi.mocked(loadTraceDraft).mockReturnValueOnce(new Promise((_, reject) => { failRecovery = reject; }));
    let panel!: ReturnType<typeof usePanelState>;
    function Probe() { panel = usePanelState(); return null; }
    await React.act(async () => root.render(<PanelProvider><TraceProvider persist><Probe /><TracePage /></TraceProvider></PanelProvider>));
    const click = vi.spyOn(host.querySelector<HTMLInputElement>('[aria-label="Choose another photo"]')!, "click");
    await React.act(async () => panel.setFocusPhotoRequested(true));
    expect(panel.traceEntry).toBeNull();
    await React.act(async () => failRecovery(new Error("Unreadable")));
    expect(host.textContent).toContain("Couldn’t restore");
    expect(typeof panel.traceEntry).toBe("function");
    expect(document.activeElement?.getAttribute("aria-label")).toBe("Choose a photo");
    expect(click).not.toHaveBeenCalled();
  });

  it.each([true, false])("waits for recovery before reviewing a chosen photo (valid=%s)", async (valid) => {
    let finishRecovery!: (draft: TraceDraft) => void;
    vi.mocked(loadTraceDraft).mockReturnValueOnce(new Promise(resolve => { finishRecovery = resolve; }));
    let current!: ReturnType<typeof useTrace>;
    let panel!: ReturnType<typeof usePanelState>;
    function Probe(): null { current = useTrace(); panel = usePanelState(); return null; }
    const recovered = traceDraftSnapshot({ ...initialTraceState, imageUrl: "data:image/png;base64,recovered", fileName: "Recovered", imageSize: { width: 800, height: 600 }, outline: exportOutline })!;
    if (valid) decodeImageFileMock.mockResolvedValueOnce({ imageUrl: "replacement", naturalSize: { width: 800, height: 600 } });
    else decodeImageFileMock.mockRejectedValueOnce(new Error("Invalid photo"));
    await React.act(async () => root.render(<PanelProvider><TraceProvider persist><Probe /><TracePage /></TraceProvider></PanelProvider>));
    expect(panel.traceEntry).toBeNull();
    const input = host.querySelector<HTMLInputElement>('input[type="file"]')!;
    Object.defineProperty(input, "files", { configurable: true, value: [new File(["replacement"], "replacement.png", { type: "image/png" })] });
    await React.act(async () => input.dispatchEvent(new Event("change", { bubbles: true })));
    expect(decodeImageFileMock).not.toHaveBeenCalled();
    await React.act(async () => finishRecovery(recovered));
    expect(decodeImageFileMock).toHaveBeenCalledOnce();
    expect(panel.traceEntry).toBe("continue");
    expect(current.imageUrl).toBe(recovered.state.imageUrl);
    expect(current.outline).toEqual(exportOutline);
    if (valid) {
      expect(document.querySelector('[role="alertdialog"]')?.textContent).toContain("Replace this photo");
      React.act(() => [...document.querySelectorAll<HTMLButtonElement>('[role="alertdialog"] button')].find(button => button.textContent === "Replace photo and clear trace")!.click());
      expect(current.imageUrl).toBe("replacement");
    } else expect(document.querySelector('[role="alertdialog"]')).toBeNull();
  });

  it.each([false, true])("keeps save failures visible over the canvas with controls closed (mobile=%s)", async mobile => {
    vi.stubGlobal("matchMedia", () => ({ matches: mobile, addEventListener: () => {}, removeEventListener: () => {} }));
    Object.defineProperty(window, "innerWidth", { value: mobile ? 390 : 1440, configurable: true, writable: true });
    vi.mocked(saveTraceDraft).mockRejectedValue(new Error("Storage full"));
    await React.act(async () => root.render(<PanelProvider><TraceProvider persist><SeedExportOutline format="svg" /><TracePage /></TraceProvider></PanelProvider>));
    await React.act(async () => new Promise(resolve => setTimeout(resolve, 250)));
    expect(host.querySelector('[data-testid="trace-save-error"]')?.textContent).toContain("Keep this page open");
  });

  it("cancels Trace export without building or downloading", async () => {
    await React.act(async () => root.render(<PanelProvider><TraceProvider><SeedExportOutline format="stl" /><TracePage /></TraceProvider></PanelProvider>));
    React.act(() => host.querySelector<HTMLButtonElement>('[data-testid="export-trace"]')!.click());
    React.act(() => [...document.querySelectorAll<HTMLButtonElement>('[role="dialog"] button')].find((button) => button.textContent === "Cancel")!.click());
    expect(generateSTL).not.toHaveBeenCalled();
    expect(downloadBlob).not.toHaveBeenCalled();
  });

  it("does not download a file when Trace STL generation fails", async () => {
    vi.mocked(generateSTL).mockRejectedValueOnce(new Error("Mesh failed"));
    await React.act(async () => root.render(<PanelProvider><TraceProvider><SeedExportOutline format="stl" /><TracePage /></TraceProvider></PanelProvider>));
    React.act(() => host.querySelector<HTMLButtonElement>('[data-testid="export-trace"]')!.click());
    await chooseExportFormat("stl");
    await React.act(async () => document.querySelector<HTMLButtonElement>('[data-testid="button-confirm-export"]')!.click());
    expect(generateSTL).toHaveBeenCalledTimes(1);
    expect(downloadBlob).not.toHaveBeenCalled();
  });

  it("offers a single ready chooser and focuses the empty target after navigation", async () => {
    let panel!: ReturnType<typeof usePanelState>;
    function Probe() { panel = usePanelState(); return null; }
    await React.act(async () => root.render(<PanelProvider><Probe /><TraceProvider><TracePage /></TraceProvider></PanelProvider>));
    const click = vi.spyOn(host.querySelector<HTMLInputElement>('[aria-label="Choose another photo"]')!, "click").mockImplementation(() => {});
    await React.act(async () => panel.setFocusPhotoRequested(true));
    expect(document.activeElement?.getAttribute("aria-label")).toBe("Choose a photo");
    expect(click).not.toHaveBeenCalled();
    if (typeof panel.traceEntry !== "function") throw new Error("Expected a ready photo input");
    panel.traceEntry();
    expect(click).toHaveBeenCalledTimes(1);
    expect(host.textContent).toContain("a known measurement");
    expect([...host.querySelectorAll("button")].filter(button => button.textContent === "Download optional calibration aids")).toHaveLength(1);
    await React.act(async () => root.render(<PanelProvider><Probe /></PanelProvider>));
    expect(panel.traceEntry).toBeNull();
  });

  it("keeps the current photo visible until its replacement is decoded", async () => {
    let resolveReplacement:
      | ((value: {
          imageUrl: string;
          naturalSize: { width: number; height: number };
        }) => void)
      | undefined;
    decodeImageFileMock.mockReturnValue(
      new Promise((resolve) => {
        resolveReplacement = resolve;
      }),
    );

    await React.act(async () => {
      root.render(
        <PanelProvider>
          <TraceProvider>
            <SeedReadySource />
            <SourceStateProbe />
            <TracePage />
          </TraceProvider>
        </PanelProvider>,
      );
      await Promise.resolve();
    });

    const file = new File(["replacement"], "replacement.png", {
      type: "image/png",
    });
    const input = host.querySelector<HTMLInputElement>('input[type="file"]');
    Object.defineProperty(input, "files", {
      configurable: true,
      value: [file],
    });

    await React.act(async () => {
      input?.dispatchEvent(new Event("change", { bubbles: true }));
      await Promise.resolve();
    });

    expect(decodeImageFileMock).toHaveBeenCalledWith(file);
    expect(host.querySelector('[data-testid="source-state"]')?.textContent).toBe(
      "data:image/png;base64,original|800x600",
    );

    await React.act(async () => {
      resolveReplacement?.({
        imageUrl: "data:image/png;base64,replacement",
        naturalSize: { width: 1600, height: 1200 },
      });
      await Promise.resolve();
    });

    expect(host.querySelector('[data-testid="source-state"]')?.textContent).toBe(
      "data:image/png;base64,replacement|800x600",
    );
  });

  it("detects in the newly committed region instead of a stale region from the previous render", async () => {
    await React.act(async () => root.render(<PanelProvider><TraceProvider><WorkflowController /><TracePage /></TraceProvider></PanelProvider>));
    React.act(() => host.querySelector<HTMLButtonElement>('[data-testid="set-region"]')!.click());
    await React.act(async () => host.querySelector<HTMLButtonElement>('[data-testid="commit-new-region"]')!.click());
    expect(getImageDataMock).toHaveBeenCalledExactlyOnceWith({ x: 80, y: 90, width: 200, height: 100 });
    expect(processImageMock).toHaveBeenCalledOnce();
  });

  it("stays busy during source sampling and discards a frame after the source changes", async () => {
    let current!: ReturnType<typeof useTrace>, finish!: (value: unknown) => void;
    function Probe(): null { current=useTrace();return null; }
    await React.act(async()=>root.render(<PanelProvider><TraceProvider><WorkflowController/><Probe/><TracePage/></TraceProvider></PanelProvider>));
    getToolDetectionFrameMock.mockReturnValue(new Promise(resolve=>{finish=resolve;}));
    await React.act(async()=>host.querySelector<HTMLButtonElement>('[data-testid="commit-new-region"]')!.click());
    expect(current.processing).toBe(true);
    React.act(()=>current.dispatch({type:"SOURCE_CLEARED"}));
    await React.act(async()=>finish({imageData:getImageDataMock(),region:{x:80,y:90,width:200,height:100},toWorking:{x:1,y:1}}));
    expect(processImageMock).not.toHaveBeenCalled();expect(current.processing).toBe(false);expect(current.outline).toEqual([]);
  });

  it.each(["restart", "switch", "failure"])("%s detection preserves photo setup and commits settings with geometry, undoably", async action => {
    let current!: ReturnType<typeof useTrace>;
    function Probe() { current = useTrace(); return null; }
    await React.act(async () => root.render(<PanelProvider><TraceProvider><WorkflowController /><Probe /><TracePage /></TraceProvider></PanelProvider>));
    React.act(() => {
      current.dispatch({ type: "SET_REGION", region: { x: 10, y: 20, width: 300, height: 200 } });
      current.dispatch({ type: "SET_CALIBRATION", calibration: { startX: 0, startY: 0, endX: 100, endY: 0, lengthMm: 50 } });
      current.dispatch({ type: "SET_MARGIN", margin: 1 });
      current.dispatch({ type: "SET_SENSITIVITY", sensitivity: 97 });
      current.dispatch({ type: "SET_TOLERANCE", tolerancePx: 3 });
      current.dispatch({ type: "SET_SMOOTHING", smoothing: 2 });
      current.dispatch({ type: "DETECTED", imageUrl: current.imageUrl, region: { x: 10, y: 20, width: 300, height: 200 }, outline: exportOutline, rawOutline: exportOutline,
        detectionHints: [{ kind: "tool", points: [{ x: 25, y: 25 }], radius: 4 }], svg: "" });
      current.dispatch({ type: "OUTLINE_COMMITTED", outline: exportOutline.map(shape => ({ ...shape, outer: shape.outer.map(p => ({ ...p, x: p.x + 2 })) })), label: "Move outline" });
    });
    const before = current;
    let finish!: (result: unknown) => void, fail!: (error: Error) => void;
    processImageMock.mockReturnValueOnce(new Promise((resolve, reject) => { finish = resolve; fail = reject; }));
    await React.act(async () => host.querySelector<HTMLButtonElement>(`[data-testid="${action === "switch" ? "switch" : "restart"}-detection"]`)!.click());
    expect(current.processing).toBe(true);
    expect(current.outline).toBe(before.outline); expect(current.history).toBe(before.history);
    expect(current.sensitivity).toBe(97); expect(current.tolerancePx).toBe(3); expect(current.smoothing).toBe(2); expect(current.boundaryMethod).toBe("teed");
    expect(getImageDataMock).toHaveBeenLastCalledWith(before.region);
    expect(processImageMock.mock.lastCall![1]).toMatchObject({ margin: 1, calibration: before.calibration,
      region: { originalRegion: before.region, isCropped: true }, detect: { boundary: action === "switch" ? "color" : "teed", sensitivity: 128, tolerancePx: 1.2, smoothing: 1 } });
    expect(processImageMock.mock.lastCall![1].detect.hints ?? []).toEqual([]);
    if (action === "failure") {
      await React.act(async () => fail(new Error("Detection failed")));
      expect(current.outline).toBe(before.outline); expect(current.history).toBe(before.history);
      expect(current.sensitivity).toBe(97); expect(current.tolerancePx).toBe(3); expect(current.smoothing).toBe(2);
      expect(current.detectionHints).toBe(before.detectionHints);
    } else {
      const fresh = exportOutline.map(shape => ({ ...shape, outer: shape.outer.map(p => ({ ...p, x: p.x + 10 })) }));
      await React.act(async () => finish({ outline: fresh, rawOutline: fresh, refinementBase: fresh, svg: "" }));
      expect(current.outline).toBe(fresh); expect(current.rawOutline).toBe(fresh);
      expect(current.sensitivity).toBe(128); expect(current.tolerancePx).toBe(1.2); expect(current.smoothing).toBe(1);
      expect(current.boundaryMethod).toBe(action === "switch" ? "color" : "teed"); expect(current.detectionHints).toEqual([]);
      expect(current.history.index).toBe(before.history.index + 1);
      React.act(() => current.undo());
      expect(current.outline).toBe(before.outline); expect(current.rawOutline).toBe(before.rawOutline);
      expect(current.sensitivity).toBe(97); expect(current.tolerancePx).toBe(3); expect(current.smoothing).toBe(2);
      expect(current.boundaryMethod).toBe("teed"); expect(current.detectionHints).toEqual(before.detectionHints);
      React.act(() => current.redo()); expect(current.outline).toBe(fresh); expect(current.sensitivity).toBe(128);
    }
    expect(current.processing).toBe(false); expect(current.imageUrl).toBe(before.imageUrl);
    expect(current.calibration).toBe(before.calibration); expect(current.region).toBe(before.region); expect(current.margin).toBe(1);
  });

  it.each([false, true])("replays saved marks only with experimental features enabled (%s) and preserves Undo", async enabled => {
    let current!: ReturnType<typeof useTrace>;
    function Probe() { current = useTrace(); return null; }
    await React.act(async () => root.render(<ExperimentalFeaturesProvider><PanelProvider><TraceProvider><WorkflowController /><Probe /><TracePage /></TraceProvider></PanelProvider></ExperimentalFeaturesProvider>));
    setExperimentalTools(enabled);
    const region = { x: 10, y: 20, width: 300, height: 200 };
    React.act(() => {
      current.dispatch({ type: "SET_REGION", region });
      current.dispatch({ type: "DETECTED", imageUrl: current.imageUrl, region, outline: exportOutline, rawOutline: exportOutline,
        detectionHints: [{ kind: "paper", points: [{ x: 25, y: 25 }], radius: 4 }], svg: "" });
    });
    const draft = traceDraftSnapshot(current)!;
    React.act(() => current.dispatch({ type: "TRACE_DRAFT_RESTORED", draft }));
    expect(current.outline).toEqual(exportOutline);
    const saved = current;
    expect(saved.detectionHints).toHaveLength(1);
    await React.act(async () => host.querySelector<HTMLButtonElement>('[data-testid="run-detection"]')!.click());
    expect(processImageMock.mock.lastCall![1].detect.hints).toEqual(enabled ? saved.detectionHints : []);
    expect(current.detectionHints).toEqual(enabled ? saved.detectionHints : []);
    React.act(() => current.undo());
    expect(current.outline).toEqual(saved.outline);
    expect(current.detectionHints).toEqual(saved.detectionHints);
    setExperimentalTools(false);
  });

  it("discards a brush result that finishes after experimental editing is switched off", async () => {
    let current!: ReturnType<typeof useTrace>;
    function Probe() { current = useTrace(); return null; }
    await React.act(async () => root.render(<ExperimentalFeaturesProvider><PanelProvider><TraceProvider><WorkflowController /><Probe /><TracePage /></TraceProvider></PanelProvider></ExperimentalFeaturesProvider>));
    setExperimentalTools(true);
    React.act(() => host.querySelector<HTMLButtonElement>('[data-testid="set-region"]')!.click());
    const history = current.history;
    let finish!: (value: unknown) => void;
    processImageMock.mockReturnValueOnce(new Promise(resolve => { finish = resolve; }));
    await React.act(async () => host.querySelector<HTMLButtonElement>('[data-testid="submit-brush"]')!.click());
    const { hints, signal } = processImageMock.mock.lastCall![1].detect;
    expect(current.processing).toBe(true);
    expect(hints).toEqual([{ kind: "paper", points: [{ x: 25, y: 25 }], radius: 4 }]);
    setExperimentalTools(false);
    expect(signal.aborted).toBe(true);
    expect(host.querySelector('[data-testid="submit-brush"]')).toBeNull();
    await React.act(async () => finish({ outline: exportOutline, rawOutline: exportOutline, svg: "" }));
    expect(current.history).toBe(history);
    expect(current.processing).toBe(false);
    expect(current.detectionHints).toEqual([]);
  });

  it("uses original-photo crop pixels for the default tool-edge detection", async () => {
    await React.act(async () => root.render(<PanelProvider><TraceProvider><WorkflowController /><TracePage /></TraceProvider></PanelProvider>));
    const imageData = { width: 400, height: 200, data: new Uint8ClampedArray(400 * 200 * 4).fill(255) };
    const region = { x: 80, y: 90, width: 200, height: 100 };
    getToolDetectionFrameMock.mockReturnValue({ imageData, region, toWorking: { x: .5, y: .5 } });
    await React.act(async () => host.querySelector<HTMLButtonElement>('[data-testid="commit-new-region"]')!.click());
    expect(getToolDetectionFrameMock).toHaveBeenCalledWith(region, expect.any(AbortSignal));
    expect(getImageDataMock).not.toHaveBeenCalled();
    expect(processImageMock).toHaveBeenCalledWith(imageData, expect.objectContaining({
      autoCleanup: true, smoothBoundary: true, editableCurves: false,
      region: { originalRegion: region, isCropped: true, toWorking: { x: .5, y: .5 } },
      detect: expect.objectContaining({ boundary: "teed", sensitivity: 128 }),
    }));
  });

  it("passes the newly enabled curve choice into re-detection before the store render catches up", async () => {
    await React.act(async () => root.render(<PanelProvider><TraceProvider><WorkflowController /><TracePage /></TraceProvider></PanelProvider>));
    React.act(() => host.querySelector<HTMLButtonElement>('[data-testid="set-region"]')!.click());
    await React.act(async () => host.querySelector<HTMLButtonElement>('[data-testid="re-detect-native"]')!.click());
    expect(processImageMock.mock.lastCall![1]).toMatchObject({ autoCleanup: true, editableCurves: true });
  });

  it("keeps shaded, recognized Pocketry paper in tool-edge mode", async () => {
    function Automatic() { const { dispatch } = useTrace(); React.useEffect(() => dispatch({ type: "SET_BOUNDARY_METHOD", method: "auto" }), [dispatch]); return null; }
    await React.act(async () => root.render(<PanelProvider><TraceProvider><WorkflowController /><Automatic /><TracePage /></TraceProvider></PanelProvider>));
    const width = 120, height = 180, data = new Uint8ClampedArray(width * height * 4);
    for (let y = 0; y < height; y++) for (let x = 0; x < width; x++)
      data.set(y < 8 && x < 30 ? [185, 180, 175, 255] : [112, 108, 105, 255], (y * width + x) * 4);
    getToolDetectionFrameMock.mockReturnValue({ imageData: { width, height, data },
      region: { x: 80, y: 90, width: 200, height: 100 }, toWorking: { x: 1, y: 1 } });
    getDetectionFrameMock.mockReturnValue(detectionFrame());
    vi.mocked(autoCalibrate).mockResolvedValue(detectedSheet());
    await React.act(async () => host.querySelector<HTMLButtonElement>('[data-testid="commit-new-region"]')!.click());
    expect(processImageMock.mock.lastCall![1].detect.boundary).toBe("teed");
    expect(processImageMock.mock.lastCall![1].autoCleanup).toBe(true);
  });

  it.each([false, true])("Automatic uses color for a dark background or requested interior holes (holes=%s)", async holes => {
    function Automatic() { const { dispatch } = useTrace(); React.useEffect(() => {
      dispatch({ type: "SET_BOUNDARY_METHOD", method: "auto" });
      dispatch({ type: "SET_INCLUDE_INTERIOR_HOLES", include: holes });
    }, [dispatch]); return null; }
    await React.act(async () => root.render(<PanelProvider><TraceProvider><WorkflowController /><Automatic /><TracePage /></TraceProvider></PanelProvider>));
    const data = new Uint8ClampedArray(40 * 20 * 4).fill(holes ? 255 : 45);
    for (let i = 3; i < data.length; i += 4) data[i] = 255;
    getToolDetectionFrameMock.mockReturnValue({ imageData: { width: 40, height: 20, data },
      region: { x: 80, y: 90, width: 200, height: 100 }, toWorking: { x: 5, y: 5 } });
    await React.act(async () => host.querySelector<HTMLButtonElement>('[data-testid="commit-new-region"]')!.click());
    expect(getImageDataMock).toHaveBeenCalledWith({ x: 80, y: 90, width: 200, height: 100 });
    expect(processImageMock.mock.lastCall![1].detect.boundary).toBe("color");
  });

  it("waits for a detection region instead of tracing immediately on image load", async () => {
    await React.act(async () => {
      root.render(
        <PanelProvider>
          <TraceProvider>
            <WorkflowController />
            <TracePage />
          </TraceProvider>
        </PanelProvider>,
      );
      await Promise.resolve();
    });

    expect(processImageMock).not.toHaveBeenCalled();
    expect(getImageDataMock).not.toHaveBeenCalled();

    await React.act(async () => {
      host.querySelector<HTMLButtonElement>('[data-testid="set-region"]')?.click();
      await Promise.resolve();
    });
    await React.act(async () => {
      host
        .querySelector<HTMLButtonElement>('[data-testid="run-detection"]')
        ?.click();
      await Promise.resolve();
    });

    expect(getImageDataMock).toHaveBeenCalledWith({
      x: 10,
      y: 20,
      width: 300,
      height: 200,
    });
    expect(processImageMock).toHaveBeenCalledTimes(1);
  });

  it("recognizes an aid independently of the accepted ruler and maps it into the cropped trace", async () => {
    await React.act(async () => root.render(<PanelProvider><TraceProvider><WorkflowController /><TracePage /></TraceProvider></PanelProvider>));
    getDetectionFrameMock.mockReturnValue({ imageData: getImageDataMock(), toWorking: { x: .5, y: .25 }, sourceImageUrl: "data:image/png;base64,source" });
    vi.mocked(autoCalibrate).mockResolvedValue({ kind: "calibrated-strip",
      calibration: { startX: 200, startY: 400, endX: 200, endY: 500, lengthMm: 35 },
      solution: { mmPerPx: .35, markerIds: [22, 23], pairCount: 1, maxDeviation: 0, ruler: { a: { x: 200, y: 400 }, b: { x: 200, y: 500 }, lengthMm: 35 } },
      aidOutline: [{ x: 200, y: 400 }, { x: 240, y: 400 }, { x: 240, y: 600 }, { x: 200, y: 600 }],
    });
    await React.act(async () => host.querySelector<HTMLButtonElement>('[data-testid="commit-new-region"]')!.click());
    expect(processImageMock.mock.lastCall![1].detect.occlusions).toEqual([[{ x: 20, y: 10 }, { x: 40, y: 10 }, { x: 40, y: 60 }, { x: 20, y: 60 }]]);
  });

  it.each(["Keep waiting", "Try Color contrast", "Cancel"])("handles a slow trace with %s and ignores stale results", async choice => {
    let current!: ReturnType<typeof useTrace>;
    function Probe() { current = useTrace(); return null; }
    await React.act(async () => root.render(<PanelProvider><TraceProvider><WorkflowController /><Probe /><TracePage /></TraceProvider></PanelProvider>));
    const region = { x: 80, y: 90, width: 200, height: 100 };
    const calibration = { startX: 0, startY: 0, endX: 100, endY: 0, lengthMm: 50 };
    React.act(() => current.dispatch({ type: "SET_CALIBRATION", calibration }));
    const imageData = { width: 400, height: 200, data: new Uint8ClampedArray(400 * 200 * 4) };
    getToolDetectionFrameMock.mockReturnValue({ imageData, region, toWorking: { x: .5, y: .5 } });
    let finish!: (value: unknown) => void;
    const extend = vi.fn(() => true);
    processImageMock.mockImplementationOnce((_, options) => {
      options.onSlow(extend);
      return new Promise(resolve => { finish = resolve; });
    }).mockResolvedValue({ outline: exportOutline, rawOutline: exportOutline, svg: "color" });
    await React.act(async () => host.querySelector<HTMLButtonElement>('[data-testid="commit-new-region"]')!.click());
    const first = processImageMock.mock.calls[0][1];
    const button = [...document.querySelectorAll<HTMLButtonElement>('[role="alertdialog"] button')].find(b => b.textContent === choice);
    expect(button).toBeDefined();
    expect(document.querySelector('[role="alertdialog"]')?.textContent).toContain("may miss parts");
    await React.act(async () => button!.click());
    expect(document.querySelector('[role="alertdialog"]')).toBeNull();
    expect(first.detect.signal.aborted).toBe(choice !== "Keep waiting");
    expect(extend).toHaveBeenCalledTimes(choice === "Keep waiting" ? 1 : 0);
    expect(current.processing).toBe(choice === "Keep waiting");
    expect(processImageMock).toHaveBeenCalledTimes(choice === "Try Color contrast" ? 2 : 1);
    if (choice === "Try Color contrast") {
      expect(getToolDetectionFrameMock).toHaveBeenCalledOnce();
      expect(getImageDataMock).toHaveBeenCalledWith(region);
      expect(processImageMock.mock.lastCall![1]).toMatchObject({ calibration, region: { originalRegion: region },
        detect: { boundary: "color", highDetail: false } });
    }
    await React.act(async () => finish({ outline: exportOutline, rawOutline: exportOutline, svg: "first" }));
    expect(current.processing).toBe(false);
    expect(current.calibration).toEqual(calibration);
    expect(current.region).toEqual(region);
    expect(current.boundaryMethod).toBe(choice === "Try Color contrast" ? "color" : "teed");
    expect(current.outline).toEqual(choice === "Cancel" ? [] : exportOutline);
  });

  it.each(["ModelTimeoutError", "TimeoutError"])("offers explicit recovery after %s", async name => {
    await React.act(async () => root.render(<PanelProvider><TraceProvider><WorkflowController /><TracePage /></TraceProvider></PanelProvider>));
    processImageMock.mockRejectedValueOnce(Object.assign(new Error("private details"), { name }));
    await React.act(async () => host.querySelector<HTMLButtonElement>('[data-testid="commit-new-region"]')!.click());
    const dialog = document.querySelector('[role="alertdialog"]')!;
    expect(dialog.textContent).toContain(name === "ModelTimeoutError" ? "download timed out" : "Tracing timed out");
    expect(dialog.textContent).not.toContain("private details");
    expect(processImageMock).toHaveBeenCalledOnce();
    await React.act(async () => [...dialog.querySelectorAll("button")].find(b => b.textContent === "Try Color contrast")!.click());
    expect(processImageMock.mock.lastCall![1].detect.boundary).toBe("color");
  });

  it("announces active outline detection and aborts it when Cancel is clicked", async () => {
    let signal: AbortSignal | undefined;
    processImageMock.mockImplementation((_img, opts) => {
      signal = opts?.detect?.signal;
      return new Promise(() => {});
    });
    await React.act(async () => root.render(<PanelProvider><TraceProvider><WorkflowController /><TracePage /></TraceProvider></PanelProvider>));
    await React.act(async () => host.querySelector<HTMLButtonElement>('[data-testid="set-region"]')!.click());
    await React.act(async () => {
      host.querySelector<HTMLButtonElement>('[data-testid="run-detection"]')!.click();
      await Promise.resolve();
    });
    const status = host.querySelector('[data-testid="trace-processing-status"]')!;
    expect(status).not.toBeNull();
    expect(status.getAttribute("role")).toBe("status");
    expect(status.getAttribute("aria-live")).toBe("polite");
    expect(status.textContent).toContain("Detecting tool outline…");
    const cancel = host.querySelector<HTMLButtonElement>('[data-testid="button-cancel-trace-processing"]')!;
    expect(cancel).not.toBeNull();
    expect(signal?.aborted).toBe(false);
    await React.act(async () => cancel.click());
    expect(signal?.aborted).toBe(true);
    expect(host.querySelector('[data-testid="trace-processing-status"]')).toBeNull();
  });
});
