import { readFileSync } from "node:fs";
import { gunzipSync } from "node:zlib";
import { describe, expect, it } from "vitest";
import { createPocketryTemplateDictionary } from "../../client/src/lib/calibrate/detect";
import {
  TEMPLATE_PAPER_MM,
  templateInkRegionsInPixels,
  templateMarkerCentersMm,
  templateMarkerSizeMm,
  type TemplateVariant,
} from "../../client/src/lib/calibrate/template";
import { createTeedDetector } from "../../client/src/lib/detect/teed";
import { planSvgBin } from "../../shared/gridfinity/svg-bin";
import { importSvgShape } from "../../client/src/lib/geometry/svg-import";
import { processImage } from "../../client/src/lib/image-processor";
import craftsmanMetadata from "../../client/src/lib/detect/fixtures/craftsman-sheet.json";
import { decodePhoto, encodeJpeg, encodePng } from "./photo-codec";
import {
  computeTraceOverlayCrop,
  editTraceOutlineInNode,
  inspectPhotoInNode,
  loadNodeOpenCV,
  loadNodeTeedModelBytes,
  OVERLAY_MAX_SIDE_PX,
  renderTraceOverlayRgba,
  resolveAutomationPublicAsset,
  tracePhotoInNode,
} from "./node-trace-runtime";
import { MAX_MCP_IMAGE_BYTES, withMcpImages } from "./stdio";

/** Render a synthetic plain white-background photo with one dark rectangular tool (no ArUco markers). */
async function buildPlainPhoto(
  width: number,
  height: number,
  rect: { x: number; y: number; w: number; h: number },
): Promise<Uint8Array> {
  const data = new Uint8ClampedArray(width * height * 4);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const i = (y * width + x) * 4;
      const inRect = x >= rect.x && x < rect.x + rect.w && y >= rect.y && y < rect.y + rect.h;
      const v = inRect ? 30 : 246;
      data[i] = v;
      data[i + 1] = v;
      data[i + 2] = v;
      data[i + 3] = 255;
    }
  }
  return encodePng({ width, height, data });
}

/** Render a synthetic Pocketry calibration sheet (v3/v2 markers) with a dark rectangular tool. */
async function buildCalibratedSheetPhoto(
  toolWidthMm: number,
  toolHeightMm: number,
  pxPerMm = 4,
  template: TemplateVariant = "letter",
): Promise<Uint8Array> {
  const cv = await loadNodeOpenCV();
  const paper = TEMPLATE_PAPER_MM[template.startsWith("a4") ? "a4" : "letter"];
  const padPx = 40;
  const width = Math.round(paper.width * pxPerMm) + padPx * 2;
  const height = Math.round(paper.height * pxPerMm) + padPx * 2;
  const data = new Uint8ClampedArray(width * height * 4);
  // Dark table border outside paper, white paper inside.
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const i = (y * width + x) * 4;
      const onPaper = x >= padPx && x < width - padPx && y >= padPx && y < height - padPx;
      const v = onPaper ? 248 : 50;
      data[i] = v;
      data[i + 1] = v;
      data[i + 2] = v;
      data[i + 3] = 255;
    }
  }
  const dict = createPocketryTemplateDictionary(cv);
  const markerMat = new cv.Mat();
  try {
    const markerPx = Math.round(templateMarkerSizeMm(template) * pxPerMm);
    for (const center of templateMarkerCentersMm(template)) {
      dict.generateImageMarker(center.id, markerPx, markerMat, 1);
      const startX = Math.round(padPx + center.x * pxPerMm - markerPx / 2);
      const startY = Math.round(padPx + center.y * pxPerMm - markerPx / 2);
      for (let r = 0; r < markerPx; r++) {
        for (let c = 0; c < markerPx; c++) {
          const i = ((startY + r) * width + (startX + c)) * 4;
          const v = markerMat.data[r * markerPx + c];
          data[i] = v;
          data[i + 1] = v;
          data[i + 2] = v;
          data[i + 3] = 255;
        }
      }
    }
  } finally {
    dict.delete();
    markerMat.delete();
  }
  // Draw a crisp dark tool centered on the sheet.
  const cx = Math.round(padPx + (paper.width / 2) * pxPerMm);
  const cy = Math.round(padPx + (paper.height / 2) * pxPerMm);
  const halfW = Math.round((toolWidthMm * pxPerMm) / 2);
  const halfH = Math.round((toolHeightMm * pxPerMm) / 2);
  for (let y = cy - halfH; y < cy + halfH; y++) {
    for (let x = cx - halfW; x < cx + halfW; x++) {
      const i = (y * width + x) * 4;
      data[i] = 35;
      data[i + 1] = 40;
      data[i + 2] = 48;
      data[i + 3] = 255;
    }
  }
  return encodePng({ width, height, data });
}

describe("node-trace-runtime and Node-portable processImage", () => {
  it("resolves bundled OpenCV and SHA-256-verified TEED assets and runs processImage with OpenCV+TEED in Node", async () => {
    expect(resolveAutomationPublicAsset("opencv/opencv.js")).toMatch(/opencv\.js$/);
    const teed512 = loadNodeTeedModelBytes(false);
    const teed768 = loadNodeTeedModelBytes(true);
    expect(teed512.byteLength).toBe(248782);
    expect(teed768.byteLength).toBe(248782);

    const cv = await loadNodeOpenCV();
    const teed = createTeedDetector(async (_signal, highDetail) => loadNodeTeedModelBytes(Boolean(highDetail)));
    try {
      const crop = {
        width: craftsmanMetadata.width,
        height: craftsmanMetadata.height,
        data: new Uint8ClampedArray(gunzipSync(
          readFileSync(new URL("../../client/src/lib/detect/fixtures/craftsman-sheet.rgba.gz", import.meta.url)),
        )),
      };
      const calibration = { startX: 0, startY: 0, endX: 100, endY: 0, lengthMm: 100 * craftsmanMetadata.mmPerPx };
      // Confirm Worker is undefined in Node, yet injected runtime executes real OpenCV + TEED (not JS fallback).
      expect(typeof Worker).toBe("undefined");
      const result = await processImage(crop, {
        autoCleanup: true,
        smoothBoundary: true,
        calibration,
        margin: 0.5,
        detect: { boundary: "teed", sensitivity: 72 },
        runtime: { loadCV: async () => cv, teed },
      });
      expect(result.engine).toBe("opencv");
      expect(result.outline.length).toBeGreaterThan(0);
      expect(result.cleanup?.applied).toBe(true);
    } finally {
      teed.dispose();
    }
  }, 45_000);

  it("inspects and traces a calibrated sheet photo end-to-end with OpenCV+TEED, overlays, marginMm, and SVG import parity", async () => {
    const photoBytes = await buildCalibratedSheetPhoto(60, 24, 4);
    const inspected = await inspectPhotoInNode({ photoBytes, includeInlineJpeg: true });
    expect(inspected.calibrationStatus).toBe("calibrated");
    expect(inspected.rectified).toBe(true);
    expect(inspected.paper).toBe("letter");
    expect(inspected.mmPerPx).toBeGreaterThan(0.2);
    expect(inspected.mmPerPx).toBeLessThan(0.35);
    expect(inspected.defaultSafeRoi).toBeDefined();
    expect(inspected.overlayPng.byteLength).toBeGreaterThan(100);
    expect(inspected.inlineOverlayJpegBase64).toBeDefined();
    // Validate inline JPEG overlay passes MCP image transport validation (<= 512 KiB, valid JPEG).
    const wrapped = withMcpImages({ ok: true }, [{ data: inspected.inlineOverlayJpegBase64!, mimeType: "image/jpeg" }]);
    expect(wrapped).toEqual({ ok: true });

    // Trace with marginMm = 0 and then marginMm = 1 (exercises both OpenCV and Manifold WASM in the same process).
    const traced0 = await tracePhotoInNode({
      photoBytes,
      boundary: "auto",
      marginMm: 0,
      includeInlineJpeg: true,
    });
    expect(traced0.calibrationStatus).toBe("calibrated");
    expect(traced0.detector.engine).toBe("opencv");
    expect(traced0.outlineSummary.partCount).toBe(1);
    expect(traced0.outlineSummary.widthMm).toBeGreaterThan(59);
    expect(traced0.outlineSummary.widthMm).toBeLessThan(62.5);
    expect(traced0.outlineSummary.heightMm).toBeGreaterThan(23);
    expect(traced0.outlineSummary.heightMm).toBeLessThan(26.5);
    expect(traced0.svgText).toContain(`sourcePhotoSha256=${inspected.sourceSha256}`);
    expect(traced0.inlineOverlayJpegBase64).toBeDefined();
    expect(Buffer.byteLength(traced0.inlineOverlayJpegBase64!, "base64")).toBeLessThanOrEqual(MAX_MCP_IMAGE_BYTES);

    // Verify exported SVG imports back into Pocketry at matching physical millimeter dimensions.
    const imported = importSvgShape(traced0.svgText, { name: "Test Tool", id: "tool-1" });
    expect(imported.bboxMm.maxX - imported.bboxMm.minX).toBeCloseTo(traced0.outlineSummary.widthMm, 0);
    expect(imported.bboxMm.maxY - imported.bboxMm.minY).toBeCloseTo(traced0.outlineSummary.heightMm, 0);

    const tracedMargin = await tracePhotoInNode({
      photoBytes,
      boundary: "auto",
      marginMm: 1,
    });
    expect(tracedMargin.outlineSummary.widthMm).toBeGreaterThan(traced0.outlineSummary.widthMm + 1.4);
    expect(tracedMargin.outlineSummary.heightMm).toBeGreaterThan(traced0.outlineSummary.heightMm + 1.4);
  }, 60_000);

  it("recognizes the real 100 mm measurement-aid photo fixture and handles uncalibrated plain-paper photos honestly", async () => {
    // 1. Real 100mm-ruler-photo.rgba.gz fixture placed on a photo canvas.
    const width = 880;
    const height = 1174;
    const data = new Uint8ClampedArray(width * height * 4).fill(255);
    const crop = gunzipSync(
      readFileSync(new URL("../../client/src/lib/calibrate/fixtures/100mm-ruler-photo.rgba.gz", import.meta.url)),
    );
    for (let y = 0; y < 188; y++) {
      data.set(crop.subarray(y * 70 * 4, (y + 1) * 70 * 4), ((y + 486) * width + 382) * 4);
    }
    const aidPng = await encodePng({ width, height, data });
    const aidInspected = await inspectPhotoInNode({ photoBytes: aidPng });
    expect(aidInspected.calibrationStatus).toBe("calibrated-strip");
    expect(aidInspected.mmPerPx).toBeCloseTo(0.632, 2);

    // 2. Uncalibrated photo with no markers refuses trace_photo without override, and accepts manual-ruler override.
    const plainW = 640;
    const plainH = 480;
    const plainData = new Uint8ClampedArray(plainW * plainH * 4).fill(245);
    for (let y = 160; y < 320; y++) {
      for (let x = 200; x < 440; x++) {
        const i = (y * plainW + x) * 4;
        plainData[i] = 40;
        plainData[i + 1] = 40;
        plainData[i + 2] = 40;
        plainData[i + 3] = 255;
      }
    }
    const plainJpeg = await encodeJpeg({ width: plainW, height: plainH, data: plainData }, 85);
    const uncalInspect = await inspectPhotoInNode({ photoBytes: plainJpeg });
    expect(uncalInspect.calibrationStatus).toBe("no-markers");
    expect(uncalInspect.mmPerPx).toBeNull();
    await expect(tracePhotoInNode({ photoBytes: plainJpeg, roi: { x: 150, y: 120, width: 340, height: 240 } }))
      .rejects.toThrow(/Cannot trace uncalibrated photo/);

    const manualTraced = await tracePhotoInNode({
      photoBytes: plainJpeg,
      roi: { x: 150, y: 120, width: 340, height: 240 },
      calibrationOverride: { kind: "manual-ruler", startPx: { x: 0, y: 0 }, endPx: { x: 400, y: 0 }, lengthMm: 100 },
      boundary: "color",
    });
    expect(manualTraced.calibrationStatus).toBe("manual-ruler");
    // 240x160 px at 0.25 mm/px = 60x40 mm
    expect(manualTraced.outlineSummary.widthMm).toBeCloseTo(60, 0);
    expect(manualTraced.outlineSummary.heightMm).toBeCloseTo(40, 0);
  }, 60_000);

  it("interprets calibrationOverride in uncalibrated workingSizePx on >6 MP photos and rejects CCW quads or NaN ROI", async () => {
    // 3200x2400 = 7.68 MP (> 6 MP RECTIFIED_IMAGE_MAX), so inspect_photo downscales workingSizePx.
    const rawW = 3200;
    const rawH = 2400;
    const data = new Uint8ClampedArray(rawW * rawH * 4);
    // Dark background, white Letter-aspect paper (2159x2794 scaled to 1400x1082 landscape), dark tool inside.
    const paperX0 = 400;
    const paperY0 = 300;
    const paperW = 2400; // 279.4 mm landscape -> ~8.59 px/mm
    const paperH = 1854; // 215.9 mm
    const toolX0 = paperX0 + 800;
    const toolY0 = paperY0 + 600;
    const toolW = 800; // exactly 1/3 of paperW => 93.13 mm
    const toolH = 400; // 400 / 1854 * 215.9 => 46.58 mm
    for (let y = 0; y < rawH; y++) {
      for (let x = 0; x < rawW; x++) {
        const i = (y * rawW + x) * 4;
        const onTool = x >= toolX0 && x < toolX0 + toolW && y >= toolY0 && y < toolY0 + toolH;
        const onPaper = x >= paperX0 && x < paperX0 + paperW && y >= paperY0 && y < paperY0 + paperH;
        const v = onTool ? 35 : onPaper ? 248 : 40;
        data[i] = v;
        data[i + 1] = v;
        data[i + 2] = v;
        data[i + 3] = 255;
      }
    }
    const bigJpeg = await encodeJpeg({ width: rawW, height: rawH, data }, 85);
    const inspected = await inspectPhotoInNode({ photoBytes: bigJpeg });
    expect(inspected.originalSizePx).toEqual({ width: rawW, height: rawH });
    expect(inspected.workingSizePx.width).toBeLessThan(rawW);

    // 1. Manual ruler defined in uncalibrated workingSizePx must match true physical tool size (no double-scaling).
    const sx = inspected.workingSizePx.width / rawW;
    const sy = inspected.workingSizePx.height / rawH;
    const rulerStartX = Math.round(paperX0 * sx);
    const rulerEndX = Math.round((paperX0 + paperW) * sx);
    const rulerTraced = await tracePhotoInNode({
      photoBytes: bigJpeg,
      calibrationOverride: {
        kind: "manual-ruler",
        startPx: { x: rulerStartX, y: Math.round(paperY0 * sy) },
        endPx: { x: rulerEndX, y: Math.round(paperY0 * sy) },
        lengthMm: 279.4,
      },
      roi: {
        x: Math.round((toolX0 - 80) * sx),
        y: Math.round((toolY0 - 80) * sy),
        width: Math.round((toolW + 160) * sx),
        height: Math.round((toolH + 160) * sy),
      },
      boundary: "color",
    });
    expect(rulerTraced.outlineSummary.widthMm).toBeGreaterThan(90);
    expect(rulerTraced.outlineSummary.widthMm).toBeLessThan(96);
    expect(rulerTraced.outlineSummary.heightMm).toBeGreaterThan(44);
    expect(rulerTraced.outlineSummary.heightMm).toBeLessThan(49);

    // 2. Paper corners in uncalibrated workingSizePx (clockwise) rectify cleanly; CCW quad is rejected.
    const cwCorners: [{ x: number; y: number }, { x: number; y: number }, { x: number; y: number }, { x: number; y: number }] = [
      { x: paperX0 * sx, y: paperY0 * sy },
      { x: (paperX0 + paperW) * sx, y: paperY0 * sy },
      { x: (paperX0 + paperW) * sx, y: (paperY0 + paperH) * sy },
      { x: paperX0 * sx, y: (paperY0 + paperH) * sy },
    ];
    const ccwCorners: typeof cwCorners = [cwCorners[0], cwCorners[3], cwCorners[2], cwCorners[1]];
    await expect(inspectPhotoInNode({
      photoBytes: bigJpeg,
      calibrationOverride: { kind: "paper-corners", paper: "letter", corners: ccwCorners },
    })).rejects.toThrow(/clockwise/);

    const paperInspected = await inspectPhotoInNode({
      photoBytes: bigJpeg,
      calibrationOverride: { kind: "paper-corners", paper: "letter", corners: cwCorners, orientation: "landscape" },
    });
    expect(paperInspected.calibrationStatus).toBe("paper-corners");
    expect(paperInspected.rectified).toBe(true);
    expect(paperInspected.paperBounds).toBeDefined();

    // 3. NaN ROI is rejected cleanly.
    await expect(tracePhotoInNode({
      photoBytes: bigJpeg,
      calibrationOverride: {
        kind: "manual-ruler",
        startPx: { x: rulerStartX, y: 10 },
        endPx: { x: rulerEndX, y: 10 },
        lengthMm: 279.4,
      },
      roi: { x: Number.NaN, y: 10, width: 100, height: 100 },
      boundary: "color",
    })).rejects.toThrow(/finite/);
  }, 60_000);

  it("keeps letter-experimental defaultSafeRoi clear of printed ink regions and resolves interior holes on export", async () => {
    const expPhoto = await buildCalibratedSheetPhoto(50, 30, 4, "letter-experimental");
    const inspected = await inspectPhotoInNode({ photoBytes: expPhoto });
    expect(inspected.template).toBe("letter-experimental");
    expect(inspected.defaultSafeRoi).toBeDefined();
    expect(inspected.paperBounds).toBeDefined();
    const safe = inspected.defaultSafeRoi!;
    const inkRegions = templateInkRegionsInPixels("letter-experimental", inspected.paperBounds!);
    for (const ink of inkRegions) {
      const overlapsX = safe.x < ink.x + ink.width && safe.x + safe.width > ink.x;
      const overlapsY = safe.y < ink.y + ink.height && safe.y + safe.height > ink.y;
      expect(overlapsX && overlapsY).toBe(false);
    }

    // Ring/washer shape (dark square with white interior hole) exported with includeInteriorHoles: true.
    const w = 400;
    const h = 400;
    const rgba = new Uint8ClampedArray(w * h * 4).fill(255);
    for (let y = 80; y < 320; y++) {
      for (let x = 80; x < 320; x++) {
        const inHole = x >= 150 && x < 250 && y >= 150 && y < 250;
        if (inHole) continue;
        const i = (y * w + x) * 4;
        rgba[i] = 30;
        rgba[i + 1] = 30;
        rgba[i + 2] = 30;
        rgba[i + 3] = 255;
      }
    }
    const washerPng = await encodePng({ width: w, height: h, data: rgba });
    const tracedHole = await tracePhotoInNode({
      photoBytes: washerPng,
      calibrationOverride: { kind: "manual-ruler", startPx: { x: 0, y: 0 }, endPx: { x: 400, y: 0 }, lengthMm: 100 },
      roi: { x: 20, y: 20, width: 360, height: 360 },
      boundary: "color",
      includeInteriorHoles: true,
    });
    expect(tracedHole.outlineSummary.partCount).toBe(1);
    expect(tracedHole.outlineSummary.holeCount).toBe(1);
    const imported = importSvgShape(tracedHole.svgText, { name: "Washer", id: "washer-1" });
    expect(imported.bboxMm.maxX - imported.bboxMm.minX).toBeCloseTo(60, 0);
  }, 60_000);

  it("renders ROI-zoomed trace verification overlays with context padding and accurate contour mapping", async () => {
    // 1. Unit checks for computeTraceOverlayCrop padding, outline/estimated-edge expansion, and clamping.
    const tightCrop = computeTraceOverlayCrop(
      { width: 2000, height: 2600 },
      { x: 600, y: 900, width: 200, height: 400 },
      [],
    );
    // 12% of 400 = 48 px context padding around the ROI.
    expect(tightCrop).toEqual({ x: 552, y: 852, width: 296, height: 496 });

    const expandedCrop = computeTraceOverlayCrop(
      { width: 1000, height: 1000 },
      { x: 400, y: 400, width: 100, height: 100 },
      [{ outer: [{ x: 370, y: 410 }, { x: 530, y: 410 }, { x: 530, y: 490 }, { x: 370, y: 490 }], holes: [] }],
      [[{ x: 420, y: 540 }, { x: 480, y: 540 }, { x: 450, y: 550 }]],
    );
    // Focus box covers x=[370..530] (160 px), y=[400..550] (150 px), min pad=24 px.
    expect(expandedCrop).toEqual({ x: 346, y: 376, width: 208, height: 198 });

    const clampedCrop = computeTraceOverlayCrop(
      { width: 300, height: 200 },
      { x: 0, y: 0, width: 290, height: 195 },
      [],
    );
    expect(clampedCrop).toEqual({ x: 0, y: 0, width: 300, height: 200 });

    // 2. End-to-end small tool ROI on a full Letter calibration sheet zooms tightly around the ROI.
    const photoBytes = await buildCalibratedSheetPhoto(30, 14, 5);
    const inspected = await inspectPhotoInNode({ photoBytes });
    expect(inspected.calibrationStatus).toBe("calibrated");
    const cx = Math.round(inspected.workingSizePx.width / 2);
    const cy = Math.round(inspected.workingSizePx.height / 2);
    const tightRoi = { x: cx - 120, y: cy - 80, width: 240, height: 160 };

    const traced = await tracePhotoInNode({
      photoBytes,
      roi: tightRoi,
      boundary: "auto",
      includeInlineJpeg: true,
    });
    expect(traced.overlayCropPx.width).toBeLessThan(inspected.workingSizePx.width / 2);
    expect(traced.overlayCropPx.height).toBeLessThan(inspected.workingSizePx.height / 2);
    expect(traced.overlayCropPx.x).toBeLessThanOrEqual(tightRoi.x);
    expect(traced.overlayCropPx.y).toBeLessThanOrEqual(tightRoi.y);
    expect(traced.overlayCropPx.x + traced.overlayCropPx.width).toBeGreaterThanOrEqual(tightRoi.x + tightRoi.width);
    expect(traced.overlayCropPx.y + traced.overlayCropPx.height).toBeGreaterThanOrEqual(tightRoi.y + tightRoi.height);

    const decodedOverlay = (await decodePhoto(traced.overlayPng)).image;
    expect(Math.max(decodedOverlay.width, decodedOverlay.height)).toBeLessThanOrEqual(OVERLAY_MAX_SIDE_PX);
    // Zoomed overlay must render the small ROI at much higher resolution than the raw crop (> 1.5x upscale).
    expect(decodedOverlay.width).toBeGreaterThan(traced.overlayCropPx.width * 1.5);
    expect(traced.inlineOverlayJpegBase64).toBeDefined();
    expect(Buffer.byteLength(traced.inlineOverlayJpegBase64!, "base64")).toBeLessThanOrEqual(MAX_MCP_IMAGE_BYTES);

    // Verify bright green contour pixels are drawn inside the zoomed overlay (mapped relative to overlayCropPx).
    let greenPixels = 0;
    for (let i = 0; i < decodedOverlay.data.length; i += 4) {
      const r = decodedOverlay.data[i];
      const g = decodedOverlay.data[i + 1];
      const b = decodedOverlay.data[i + 2];
      if (g > 180 && g > r + 80 && g > b + 80) greenPixels++;
    }
    expect(greenPixels).toBeGreaterThan(200);

    // Direct renderTraceOverlayRgba call with explicit estimatedEdgeRegions draws amber pixels too.
    const cv = await loadNodeOpenCV();
    const blank = { width: 800, height: 800, data: new Uint8ClampedArray(800 * 800 * 4).fill(245) };
    const overlay = renderTraceOverlayRgba(cv, blank, {
      roi: { x: 300, y: 300, width: 200, height: 120 },
      outline: [{ outer: [{ x: 330, y: 320 }, { x: 470, y: 320 }, { x: 470, y: 400 }, { x: 330, y: 400 }], holes: [] }],
      estimatedEdgeRegions: [[{ x: 330, y: 320 }, { x: 470, y: 320 }, { x: 470, y: 330 }, { x: 330, y: 330 }]],
      outlineSizeMm: { widthMm: 35, heightMm: 20 },
    });
    expect(Math.max(overlay.width, overlay.height)).toBeLessThanOrEqual(OVERLAY_MAX_SIDE_PX);
    expect(overlay.width).toBeGreaterThan(overlay.height);
    let amberPixels = 0;
    for (let i = 0; i < overlay.data.length; i += 4) {
      if (overlay.data[i] > 200 && overlay.data[i + 1] > 120 && overlay.data[i + 2] < 60) amberPixels++;
    }
    expect(amberPixels).toBeGreaterThan(50);
  }, 60_000);

  it("edits the previewed contour and vertex when reopening an SVG in drawing order", async () => {
    const svgText = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 140 90" width="140mm" height="90mm">
      <rect x="10" y="10" width="20" height="20"/>
      <path fill-rule="evenodd" d="M50 10 H110 V50 H50 Z M70 20 V30 H90 V20 Z"/>
    </svg>`;
    const preview = await editTraceOutlineInNode({ svgText, edits: [], includeVertices: true });
    const [large, small] = preview.contours!;
    expect(large.holes).toHaveLength(1);
    expect(small.outer[0].x).toBeLessThan(50);
    // Apply the displayed indices to the original file, as the next MCP call does.
    const corner = large.outer.find(p => p.x === 50 && p.y === 10)!;
    const edited = await editTraceOutlineInNode({
      svgText,
      edits: [
        { type: "remove_contour", contourIndex: small.contourIndex },
        { type: "move_vertex", contourIndex: large.contourIndex, index: corner.i, point: { x: 49, y: 9 } },
      ],
      includeVertices: true,
    });
    expect(edited.outlineSummary).toMatchObject({ partCount: 1, holeCount: 1, widthMm: 61, heightMm: 41 });
    expect(edited.contours![0].outer).toContainEqual({ ...corner, x: 49, y: 9 });
    expect(edited.contours![0].holes).toEqual(large.holes);
    const reopened = await editTraceOutlineInNode({ svgText: edited.svgText, edits: [], includeVertices: true });
    expect(reopened.contours).toEqual(edited.contours);
  });

  it("keeps a nested pocket cut open through preview, SVG reopen and Bin import", async () => {
    const svgText = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 120 80" width="120mm" height="80mm"><rect x="10" y="10" width="90" height="50"/></svg>';
    const points = [{ x: 30, y: 25 }, { x: 54, y: 25 }, { x: 54, y: 37 }, { x: 30, y: 37 }];
    const edited = await editTraceOutlineInNode({
      svgText, edits: [{ type: "add_contour", role: "pocket", points }], includeVertices: true,
    });
    expect(edited.outlineSummary).toMatchObject({ partCount: 1, holeCount: 0, widthMm: 90, heightMm: 50 });
    const reopened = await editTraceOutlineInNode({ svgText: edited.svgText, edits: [], includeVertices: true });
    expect(reopened.contours).toEqual(edited.contours);
    const { project } = planSvgBin(importSvgShape(edited.svgText), { objectDepthMm: 10 });
    expect(project.shapes[0].outlineMm).toHaveLength(1);
    expect(project.shapes[0].outlineMm[0].holes).toHaveLength(0);
  });

  it("preserves a real pocket inside a fully enclosed hole", async () => {
    const svgText = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 80" width="100mm" height="80mm">
      <path fill-rule="evenodd" d="M5 5 H95 V75 H5 Z M20 20 H80 V60 H20 Z M35 30 H65 V50 H35 Z"/>
    </svg>`;
    const preview = await editTraceOutlineInNode({ svgText, edits: [], includeVertices: true });
    expect(preview.outlineSummary).toMatchObject({ partCount: 2, holeCount: 1 });
    const reopened = await editTraceOutlineInNode({ svgText: preview.svgText, edits: [], includeVertices: true });
    expect(reopened.contours).toEqual(preview.contours);
    expect(importSvgShape(preview.svgText).outlineMm.map(shape => shape.holes.length)).toEqual([1, 0]);
  });

  it("annotates vertices on trace_photo and edits traced contours on the rectified photo via editTraceOutlineInNode", async () => {
    const photoBytes = await buildCalibratedSheetPhoto(50, 24, 4);
    const traced = await tracePhotoInNode({
      photoBytes,
      boundary: "auto",
      annotateVertices: true,
      includeVertices: true,
      includeInlineJpeg: true,
    });
    expect(traced.contours).toBeDefined();
    expect(traced.contours!.length).toBe(1);
    expect(traced.contours![0].outer.length).toBeGreaterThanOrEqual(4);
    expect(traced.inlineOverlayJpegBase64).toBeDefined();

    // Edit via saved SVG round-trip + photo backdrop: simplify + add an interior hole contour.
    const outer = traced.contours![0].outer;
    const cx = outer.reduce((s, p) => s + p.x, 0) / outer.length;
    const cy = outer.reduce((s, p) => s + p.y, 0) / outer.length;
    const editedFromSvg = await editTraceOutlineInNode({
      svgText: traced.svgText,
      photoBytes,
      roi: traced.roi,
      edits: [
        { type: "simplify", contourIndex: 0, toleranceMm: 0.4 },
        {
          type: "add_contour",
          role: "hole",
          points: [
            { x: cx - 16, y: cy - 10 },
            { x: cx + 16, y: cy - 10 },
            { x: cx + 16, y: cy + 10 },
            { x: cx - 16, y: cy + 10 },
          ],
        },
      ],
      annotateVertices: true,
      includeVertices: true,
      includeInlineJpeg: true,
    });
    expect(editedFromSvg.crossesItself).toBe(false);
    expect(editedFromSvg.outlineSummary.holeCount).toBe(1);
    expect(editedFromSvg.contours?.[0].holes).toHaveLength(1);
    expect(editedFromSvg.svgText).toContain(`sourcePhotoSha256=${traced.sourceSha256}`);
    expect(editedFromSvg.svgText).toContain("_edited");
    expect(editedFromSvg.inlineOverlayJpegBase64).toBeDefined();
    expect(Buffer.byteLength(editedFromSvg.inlineOverlayJpegBase64!, "base64")).toBeLessThanOrEqual(MAX_MCP_IMAGE_BYTES);

    // Edit inline contours directly without a photo backdrop (photo-less SVG cleanup).
    const editedInline = await editTraceOutlineInNode({
      contours: [{ outer: outer.map(v => ({ x: v.x, y: v.y })) }],
      workingSizePx: traced.workingSizePx,
      mmPerPx: traced.mmPerPx,
      edits: [{ type: "apply_symmetry", contourIndex: 0, side: "left" }],
      annotateVertices: true,
      includeVertices: true,
    });
    expect(editedInline.crossesItself).toBe(false);
    expect(editedInline.overlayPng.byteLength).toBeGreaterThan(200);
    const imported = importSvgShape(editedInline.svgText, { name: "Sym Tool", id: "sym-1" });
    expect(imported.bboxMm.maxX - imported.bboxMm.minX).toBeCloseTo(editedInline.outlineSummary.widthMm, 0);

    // Standalone edit preserves both sourcePhotoSha256 and calibration provenance (including hyphenated modes)
    // and explicitly warns that the overlay rendered on a blank background without a photo.
    const standaloneFromCalibrated = await editTraceOutlineInNode({
      svgText: traced.svgText,
      edits: [{ type: "simplify", contourIndex: 0, toleranceMm: 0.4 }],
    });
    expect(standaloneFromCalibrated.sourcePhotoSha256).toBe(traced.sourceSha256);
    expect(standaloneFromCalibrated.svgText).toContain(`sourcePhotoSha256=${traced.sourceSha256}`);
    expect(standaloneFromCalibrated.svgText).toContain(`calibration=${traced.calibrationStatus}`);
    expect(standaloneFromCalibrated.warnings.some(w => /blank background without a photo/i.test(w))).toBe(true);

    // Reopening a traced SVG against a different same-sized photo is rejected (no silent source rebinding).
    const otherPhotoBytes = await buildCalibratedSheetPhoto(38, 18, 4);
    await expect(editTraceOutlineInNode({
      svgText: standaloneFromCalibrated.svgText,
      photoBytes: otherPhotoBytes,
      edits: [],
    })).rejects.toMatchObject({ code: "validation", message: expect.stringMatching(/sourcePhotoSha256 mismatch/i) });

    // Reopening a manual-ruler SVG with a doubled ruler scale rejects instead of silently keeping the old width,
    // and standalone editing preserves both manual-ruler provenance and ruler metadata.
    const plainPhotoA = await buildPlainPhoto(320, 240, { x: 100, y: 70, w: 110, h: 80 });
    const plainPhotoB = await buildPlainPhoto(320, 240, { x: 80, y: 60, w: 140, h: 90 });
    const rulerOverride = {
      kind: "manual-ruler" as const,
      startPx: { x: 20, y: 20 },
      endPx: { x: 220, y: 20 },
      lengthMm: 50,
    };
    const rulerTraced = await tracePhotoInNode({
      photoBytes: plainPhotoA,
      roi: { x: 60, y: 40, width: 200, height: 150 },
      calibrationOverride: rulerOverride,
      boundary: "color",
      includeVertices: true,
    });
    const standaloneRuler = await editTraceOutlineInNode({
      svgText: rulerTraced.svgText,
      edits: [{ type: "simplify", contourIndex: 0, toleranceMm: 0.3 }],
    });
    expect(standaloneRuler.sourcePhotoSha256).toBe(rulerTraced.sourceSha256);
    expect(standaloneRuler.svgText).toContain(`sourcePhotoSha256=${rulerTraced.sourceSha256}`);
    expect(standaloneRuler.svgText).toContain("calibration=manual-ruler");
    expect(standaloneRuler.svgText).toContain("<dc:rulerLengthMm>50</dc:rulerLengthMm>");

    await expect(editTraceOutlineInNode({
      svgText: standaloneRuler.svgText,
      photoBytes: plainPhotoB,
      calibrationOverride: rulerOverride,
      edits: [],
    })).rejects.toMatchObject({ code: "validation", message: expect.stringMatching(/sourcePhotoSha256 mismatch/i) });

    await expect(editTraceOutlineInNode({
      svgText: standaloneRuler.svgText,
      photoBytes: plainPhotoA,
      calibrationOverride: { ...rulerOverride, lengthMm: 100 },
      edits: [],
    })).rejects.toMatchObject({ code: "validation", message: expect.stringMatching(/calibration scale.*does not match/i) });

    await expect(editTraceOutlineInNode({
      svgText: standaloneRuler.svgText,
      photoBytes: plainPhotoA,
      edits: [],
    })).rejects.toMatchObject({ code: "validation", message: expect.stringMatching(/uncalibrated/i) });

    // Default annotateVertices is false when edits is empty (clean final review) and true when edits is non-empty.
    const defaultEmpty = await editTraceOutlineInNode({ svgText: rulerTraced.svgText, edits: [] });
    const explicitFalseEmpty = await editTraceOutlineInNode({ svgText: rulerTraced.svgText, edits: [], annotateVertices: false });
    const explicitTrueEmpty = await editTraceOutlineInNode({ svgText: rulerTraced.svgText, edits: [], annotateVertices: true });
    expect(Buffer.from(defaultEmpty.overlayPng).equals(Buffer.from(explicitFalseEmpty.overlayPng))).toBe(true);
    expect(Buffer.from(defaultEmpty.overlayPng).equals(Buffer.from(explicitTrueEmpty.overlayPng))).toBe(false);

    const simplifyEdit = [{ type: "simplify" as const, contourIndex: 0, toleranceMm: 0.3 }];
    const defaultEdited = await editTraceOutlineInNode({ svgText: rulerTraced.svgText, edits: simplifyEdit });
    const explicitTrueEdited = await editTraceOutlineInNode({ svgText: rulerTraced.svgText, edits: simplifyEdit, annotateVertices: true });
    const explicitFalseEdited = await editTraceOutlineInNode({ svgText: rulerTraced.svgText, edits: simplifyEdit, annotateVertices: false });
    expect(Buffer.from(defaultEdited.overlayPng).equals(Buffer.from(explicitTrueEdited.overlayPng))).toBe(true);
    expect(Buffer.from(defaultEdited.overlayPng).equals(Buffer.from(explicitFalseEdited.overlayPng))).toBe(false);
    // suspectSegments is returned on trace & edit results, and viewCropPx zooms the overlay without altering roi or SVG.
    expect(Array.isArray(rulerTraced.suspectSegments)).toBe(true);
    const fullOverlay = await editTraceOutlineInNode({
      svgText: rulerTraced.svgText,
      photoBytes: plainPhotoA,
      calibrationOverride: rulerOverride,
      roi: { x: 60, y: 40, width: 200, height: 150 },
      edits: [],
    });
    const zoomedOverlay = await editTraceOutlineInNode({
      svgText: rulerTraced.svgText,
      photoBytes: plainPhotoA,
      calibrationOverride: rulerOverride,
      roi: { x: 60, y: 40, width: 200, height: 150 },
      viewCropPx: { x: 90, y: 60, width: 80, height: 60 },
      edits: [],
    });
    expect(Array.isArray(zoomedOverlay.suspectSegments)).toBe(true);
    expect(zoomedOverlay.overlayCropPx).toEqual({ x: 90, y: 60, width: 80, height: 60 });
    expect(zoomedOverlay.roi).toEqual(fullOverlay.roi);
    expect(zoomedOverlay.svgText).toBe(fullOverlay.svgText);
    expect(Buffer.from(zoomedOverlay.overlayPng).equals(Buffer.from(fullOverlay.overlayPng))).toBe(false);

    await expect(editTraceOutlineInNode({
      svgText: rulerTraced.svgText,
      viewCropPx: { x: 9999, y: 9999, width: 50, height: 50 },
      edits: [],
    })).rejects.toMatchObject({ code: "validation", message: expect.stringMatching(/viewCropPx/i) });
  }, 60_000);
});
