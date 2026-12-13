import { execFileSync } from "node:child_process";
import { mkdtemp, readdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { nodeTraceCompute, runNodeTraceWorker } from "./node-artifacts";
import { encodePng } from "./photo-codec";

let workerDir: string;

beforeEach(async () => {
  workerDir = await mkdtemp(join(tmpdir(), "pocketry-trace-worker-test-"));
});

afterEach(async () => {
  await rm(workerDir, { recursive: true, force: true });
});

async function writeHangingTraceWorker(markerPath: string): Promise<string> {
  const scriptPath = join(workerDir, "hanging-trace-worker.mjs");
  await writeFile(
    scriptPath,
    `
import { writeFileSync } from "node:fs";
console.log("noisy-worker-stdout-must-not-pollute-mcp");
writeFileSync(${JSON.stringify(markerPath)}, "started");
const end = Date.now() + 60_000;
while (Date.now() < end) {}
`,
    "utf8",
  );
  return scriptPath;
}

async function waitForMarker(dir: string, markerName: string, timeoutMs = 5_000): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const entries = await readdir(dir);
    if (entries.includes(markerName)) return;
    await new Promise(r => setTimeout(r, 10));
  }
  throw new Error(`Timed out waiting for marker ${markerName}`);
}

describe("disposable trace-worker lifecycle", () => {
  it("terminates on timeout and AbortSignal cancellation cleanly", async () => {
    const markerPath = join(workerDir, "started");
    const workerUrl = await writeHangingTraceWorker(markerPath);
    const tinyPng = await encodePng({
      width: 4,
      height: 4,
      data: new Uint8ClampedArray(4 * 4 * 4).fill(255),
    });

    // Timeout case
    const traceTimeout = nodeTraceCompute({ workerUrl, timeoutMs: 120 });
    await expect(
      traceTimeout.inspectPhoto({ photoBytes: tinyPng }, new AbortController().signal),
    ).rejects.toMatchObject({ code: "resource-limit" });

    // AbortSignal cancellation case
    const cancelMarker = join(workerDir, "cancel-started");
    const cancelWorkerUrl = await writeHangingTraceWorker(cancelMarker);
    const controller = new AbortController();
    const pending = runNodeTraceWorker(
      { kind: "inspect-photo", photoBytes: tinyPng },
      controller.signal,
      { workerUrl: cancelWorkerUrl, timeoutMs: 30_000 },
    );
    await waitForMarker(workerDir, "cancel-started");
    controller.abort();
    await expect(pending).rejects.toMatchObject({ code: "cancelled" });
  });

  it("runs bundled dist/automation/trace-worker.js for inspect-photo and trace-photo in isolation", async () => {
    const bundledWorkerUrl = resolve("dist/automation/trace-worker.js");
    const trace = nodeTraceCompute({ workerUrl: bundledWorkerUrl, timeoutMs: 30_000 });

    const width = 320;
    const height = 240;
    const data = new Uint8ClampedArray(width * height * 4).fill(255);
    for (let i = 0; i < data.length; i += 4) {
      data[i] = 245;
      data[i + 1] = 245;
      data[i + 2] = 245;
    }
    for (let y = 70; y < 170; y++) {
      for (let x = 90; x < 230; x++) {
        const i = (y * width + x) * 4;
        data[i] = 35;
        data[i + 1] = 38;
        data[i + 2] = 44;
      }
    }
    const pngBytes = await encodePng({ width, height, data });
    const calibrationOverride = {
      kind: "manual-ruler" as const,
      startPx: { x: 0, y: 0 },
      endPx: { x: 200, y: 0 },
      lengthMm: 50,
    };

    const inspected = await trace.inspectPhoto(
      { photoBytes: pngBytes, calibrationOverride, includeInlineJpeg: true },
      new AbortController().signal,
    );
    expect(inspected.calibrationStatus).toBe("manual-ruler");
    expect(inspected.mmPerPx).toBeCloseTo(0.25, 4);
    expect(inspected.overlayPng.byteLength).toBeGreaterThan(100);
    expect(inspected.inlineOverlayJpegBase64).toBeDefined();

    const traced = await trace.tracePhoto(
      {
        photoBytes: pngBytes,
        calibrationOverride,
        roi: { x: 50, y: 40, width: 220, height: 160 },
        boundary: "teed",
        marginMm: 0.5,
        annotateVertices: true,
        includeVertices: true,
      },
      new AbortController().signal,
    );
    expect(traced.detector.selected).toBe("teed");
    expect(traced.detector.engine).toBe("opencv");
    expect(traced.outlineSummary.partCount).toBe(1);
    expect(traced.outlineSummary.widthMm).toBeGreaterThan(34);
    expect(traced.outlineSummary.widthMm).toBeLessThan(38);
    expect(traced.contours?.[0].outer.length).toBeGreaterThanOrEqual(4);
    expect(traced.svgText).toContain("<svg");

    const edited = await trace.editTraceOutline(
      {
        svgText: traced.svgText,
        photoBytes: pngBytes,
        calibrationOverride,
        roi: { x: 50, y: 40, width: 220, height: 160 },
        edits: [{ type: "simplify", contourIndex: 0, toleranceMm: 0.5 }],
        annotateVertices: true,
        includeVertices: true,
        includeInlineJpeg: true,
      },
      new AbortController().signal,
    );
    expect(edited.crossesItself).toBe(false);
    expect(edited.outlineSummary.partCount).toBe(1);
    expect(edited.inlineOverlayJpegBase64).toBeDefined();
    expect(Array.isArray(edited.suspectSegments)).toBe(true);

    // Verify viewCropPx is forwarded through the actual bundled trace-worker.js boundary
    // (produces a distinct zoomed PNG, reports the clamped crop, and rejects out-of-bounds crops).
    const zoomed = await trace.editTraceOutline(
      {
        svgText: traced.svgText,
        photoBytes: pngBytes,
        calibrationOverride,
        roi: { x: 50, y: 40, width: 220, height: 160 },
        viewCropPx: { x: 85, y: 65, width: 80, height: 60 },
        edits: [],
        annotateVertices: true,
      },
      new AbortController().signal,
    );
    expect(zoomed.overlayCropPx).toEqual({ x: 85, y: 65, width: 80, height: 60 });
    expect(zoomed.roi).toEqual({ x: 50, y: 40, width: 220, height: 160 });
    expect(Buffer.from(zoomed.overlayPng).equals(Buffer.from(edited.overlayPng))).toBe(false);

    await expect(
      trace.editTraceOutline(
        {
          svgText: traced.svgText,
          photoBytes: pngBytes,
          calibrationOverride,
          roi: { x: 50, y: 40, width: 220, height: 160 },
          viewCropPx: { x: 9999, y: 9999, width: 80, height: 60 },
          edits: [],
        },
        new AbortController().signal,
      ),
    ).rejects.toMatchObject({ code: "validation", message: expect.stringMatching(/viewCropPx/i) });

    // Verify bundled dist/automation/trace-worker.js resolves OpenCV & TEED assets from a non-repo cwd.
    const photoPath = join(workerDir, "tool.png");
    const runnerPath = join(workerDir, "run-worker.mjs");
    await writeFile(photoPath, pngBytes);
    await writeFile(
      runnerPath,
      `
import { readFileSync } from "node:fs";
import { Worker } from "node:worker_threads";
const worker = new Worker(${JSON.stringify(bundledWorkerUrl)}, {
  workerData: {
    kind: "trace-photo",
    photoBytes: new Uint8Array(readFileSync(${JSON.stringify(photoPath)})),
    calibrationOverride: ${JSON.stringify(calibrationOverride)},
    roi: { x: 50, y: 40, width: 220, height: 160 },
    boundary: "teed",
  },
});
worker.once("message", (reply) => {
  if (!reply.ok) { console.error(reply); process.exit(1); }
  console.log(JSON.stringify({ selected: reply.result.detector.selected, engine: reply.result.detector.engine, parts: reply.result.outlineSummary.partCount }));
  worker.terminate();
});
worker.once("error", (err) => { console.error(err); process.exit(1); });
`,
      "utf8",
    );
    const out = execFileSync(process.execPath, [runnerPath], { cwd: workerDir, encoding: "utf8", timeout: 30_000 });
    expect(JSON.parse(out.trim())).toEqual({ selected: "teed", engine: "opencv", parts: 1 });
  }, 60_000);
});
