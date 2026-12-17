import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { createRequire } from "node:module";
import { runInNewContext } from "node:vm";
import { describe, expect, it, vi } from "vitest";
import { createTeedDetector, loadTeedModel, ModelTimeoutError, TEED_MODEL_URL } from "./teed";
import { createDetectionLog } from "./diagnostics";
import { detectOutline } from "./pipeline";
import type { OpenCV } from "./segment-opencv";
import * as reconstruction from "./reconstruct-edges";

async function shippedCV(): Promise<OpenCV> {
  const module = { exports: {} };
  runInNewContext(readFileSync(new URL("../../../public/opencv/opencv.js", import.meta.url), "utf8"), {
    module, exports: module.exports, require: createRequire(import.meta.url),
    __dirname: ".", process, Buffer, console, setTimeout, clearTimeout,
    performance, TextDecoder, TextEncoder, WebAssembly,
  });
  return await module.exports;
}

const model = () => new Uint8Array(readFileSync(resolve("client/public/models/teed/teed-512-f1a4f305.onnx")));
describe("self-hosted learned-outline model", () => {
  it("runs the real bundled graph, caches only identical pixels, and retains color outlines on model failure", async () => {
    const cv = await shippedCV();
    const load = vi.fn(async () => model());
    const teed = createTeedDetector(load);
    // Runtime/cache contract uses synthetic pixels; photo qualification belongs
    // to the original-photo UI workflow, never a prepared crop.
    const image = { width: 384, height: 600, data: new Uint8ClampedArray(384 * 600 * 4).fill(255) };
    for (let y = 80; y < 520; y++) for (let x = 120; x < 260; x++) {
      const i = (y * image.width + x) * 4;
      image.data[i] = image.data[i + 1] = image.data[i + 2] = 40;
    }
    try {
      const log = createDetectionLog();
      const firstAttempt = log.start("auto", "teed", image);
      const first = await detectOutline(image, { boundary: "teed", onStage: firstAttempt.record }, { loadCV: async () => cv, teed });
      expect(first.refinement?.cached).toBe(false);
      expect(first.refinement?.automaticSensitivity).toBe(true);
      expect(first.refinement?.edgeThresholdTrials).toBeLessThanOrEqual(28);
      expect(first.outline.length).toBeGreaterThan(0);
      const cachedAttempt = log.start("teed", "teed", image);
      const cached = await detectOutline(image, { boundary: "teed", sensitivity: 135, onStage: cachedAttempt.record }, { loadCV: async () => cv, teed });
      expect(cached.refinement?.cached).toBe(true);
      expect(cached.refinement?.automaticSensitivity).toBe(false);
      expect(cached.refinement?.edgeThresholdTrials).toBe(1);
      expect(cached.refinement?.edgeReconstruction).toBeUndefined();
      const changed = { ...image, data: image.data.slice().fill(128) };
      for (let i = 3; i < changed.data.length; i += 4) changed.data[i] = 255;
      const other = await detectOutline(changed, { boundary: "teed" }, { loadCV: async () => cv, teed });
      expect(other.refinement?.cached).toBe(false);
      expect(load).toHaveBeenCalledTimes(1);
      teed.dispose();
      const broken = createTeedDetector(async () => { throw new Error("offline"); });
      const failedAttempt = log.start("teed", "teed", image);
      const fallback = await detectOutline(image, { boundary: "teed", onStage: failedAttempt.record }, { loadCV: async () => cv, teed: broken });
      const plain = await detectOutline(image, {}, { loadCV: async () => cv });
      expect(fallback.refinement).toMatchObject({ status: "fallback", reason: "teed-unavailable" });
      expect(fallback.outline).toEqual(plain.outline);
      broken.dispose();
      expect(log.snapshot()).toMatchObject([{ model: "verified" }, { model: "reused" },
        { model: "failed", detector: "color", fallback: "teed-unavailable", error: { code: "model-failed" } }]);
      const stalled = createTeedDetector(async () => { throw new ModelTimeoutError(); });
      const attempt = log.start("teed", "teed", image);
      await expect(detectOutline(image, { boundary: "teed", onStage: attempt.record },
        { loadCV: async () => cv, teed: stalled })).rejects.toThrow(ModelTimeoutError);
      expect(log.snapshot().at(-1)).toMatchObject({ detector: "teed", model: "timed-out", error: { code: "model-timeout" } });
    } finally { teed.dispose(); }
  }, 30_000);

  it.each(["recover", "complete", "manual", "incomplete", "lost-seed", "unknown", "merge", "failed-retry"] as const)(
    "bounds area-sampling recovery and preserves the primary result: %s", async scenario => {
      const cv = await shippedCV(), width = 2048, height = 1024, count = 512 * 256;
      const image = { width, height, data: new Uint8ClampedArray(width * height * 4).fill(255) };
      // Fine stripes expose a real difference between bilinear and area input.
      for (let y = 80; y < 420; y++) for (let x = 80; x < 940; x++) {
        const i = (y * width + x) * 4;
        image.data[i] = image.data[i + 1] = image.data[i + 2] = x % 4 === 0 ? 20 : 180;
      }
      const seeds = new Uint8Array(count), partial = new Uint8Array(count), complete = new Uint8Array(count);
      for (let y = 50; y < 200; y++) for (let x = 50; x < 460; x++) {
        const i = y * 512 + x; seeds[i] = 255; complete[i] = 1;
        if (x < 300) partial[i] = 1;
      }
      if (scenario === "merge") {
        for (let y = 50; y < 200; y++) for (let x = 230; x < 330; x++) {
          seeds[y * 512 + x] = 0; partial[y * 512 + x] = 0;
        }
      }
      if (scenario === "lost-seed") complete[100 * 512 + 100] = 0;
      const make = (mask: Uint8Array, coverage: number) => ({ result: { mask, score: mask.map(v => v * 255) },
        selection: { edgeThreshold: .6, edgeThresholdTrials: 3, automaticSensitivity: true, seedCoverage: coverage } });
      const reconstruct = vi.spyOn(reconstruction, "reconstructEdges")
        .mockReturnValueOnce(make(scenario === "complete" ? complete : partial, scenario === "complete" ? 1 : .6))
        .mockReturnValue(make(complete, scenario === "incomplete" ? .8 : 1));
      const inputs: Float32Array[] = [];
      const forward = vi.fn(() => {
        if (scenario === "failed-retry" && inputs.length === 2) throw new Error("retry unavailable");
        return { data32F: new Float32Array(512 * 512), delete: vi.fn() };
      });
      const net = { setInput: (mat: { data32F: Float32Array }) => inputs.push(mat.data32F.slice()), forward, delete: vi.fn() };
      const readNet = vi.spyOn(cv, "readNetFromONNX").mockReturnValue(net);
      const detector = createTeedDetector(async () => new Uint8Array());
      try {
        const options = { sensitivity: scenario === "manual" ? 97 : 128, ...(scenario === "unknown" ? { occlusions: [[{x:1250,y:210},{x:1500,y:210},{x:1500,y:600},{x:1250,y:600}]] } : {}) };
        const baseline = {
          score: seeds, evidence: seeds, width: 512, height: 256, iso: 128, otsu: 128, scale: .25, offsetX: 0, offsetY: 0,
        };
        const log = createDetectionLog();
        const attempt = log.start("teed", "teed", image);
        const result = await detector.segment(cv, image, { ...options, onStage: attempt.record }, baseline);
        if (scenario === "failed-retry") expect(log.snapshot()[0]).toMatchObject({
          retry: true, model: "verified", error: { code: "retry-failed", stage: "inference" },
        });
        const retry = !["complete", "manual"].includes(scenario);
        expect(forward).toHaveBeenCalledTimes(retry ? 2 : 1);
        if (retry) expect(inputs[0].some((value, i) => value !== inputs[1][i])).toBe(true);
        expect(result.selection?.inputSampling).toBe(scenario === "recover" ? "area-recovery" : undefined);
        if (retry) expect(result.selection?.samplingRetry).toBe(true);
        if (scenario === "recover") expect(result.selection?.seedCoverage).toBe(1);
        if (["incomplete", "lost-seed", "unknown", "merge", "failed-retry"].includes(scenario)) expect(result.selection?.seedCoverage).toBe(.6);
        if (scenario === "recover") {
          reconstruct.mockReturnValueOnce(make(partial, .6)).mockReturnValue(make(complete, 1));
          const repeated = await detector.segment(cv, image, options, baseline);
          expect(repeated.cached).toBe(true);
          expect(repeated.selection?.inputSampling).toBe("area-recovery");
          expect(forward).toHaveBeenCalledTimes(2);
        }
        if (scenario === "manual") expect(reconstruct).not.toHaveBeenCalled();
        if (scenario === "failed-retry") expect(result.field).toBeDefined();
      } finally { detector.dispose(); readNet.mockRestore(); reconstruct.mockRestore(); }
    });

  it.each(["warm", "cold", "coarse unavailable", "manual"] as const)(
    "uses only matching coarse evidence on a high-detail retry (%s)", async scenario => {
      const cv = await shippedCV(), width = 120, height = 30;
      const image = { width, height, data: new Uint8ClampedArray(width * height * 4).fill(255) };
      const score = new Uint8Array(width * height);
      for (let y = 8; y < 22; y++) for (let x = 31; x < 89; x++) score[y * width + x] = 255;
      const baseline = { width, height, score, evidence: Uint8Array.from(score, value => Math.max(90, value)),
        iso: 128, otsu: 128, scale: 1, offsetX: 0, offsetY: 0 };
      const loaded: number[] = [], forwarded: number[] = [];
      const detector = createTeedDetector(async (_signal, highDetail) => {
        loaded.push(highDetail ? 768 : 512);
        if (!highDetail && scenario === "coarse unavailable") throw new Error("offline");
        return new Uint8Array();
      });
      const readNet = vi.spyOn(cv, "readNetFromONNX").mockImplementation(() => {
        const side = loaded.at(-1)!;
        return { setInput() {}, delete() {}, forward() {
          forwarded.push(side);
          const data32F = new Float32Array(side * side);
          const left = side / 4, right = side === 512 ? side * .75 : side * .5;
          const top = side * 7 / 16, bottom = side * 9 / 16;
          for (let y = top; y <= bottom; y++) for (let x = left; x <= right; x++) {
            if (x === left || x === right || y === top || y === bottom) data32F[y * side + x] = 1;
          }
          return { data32F, delete() {} };
        } };
      });
      try {
        if (scenario === "warm") await detector.segment(cv, image, {}, baseline);
        const retry = await detector.segment(cv, image, { highDetail: true, sensitivity: scenario === "manual" ? 130 : 128 }, baseline);
        expect(retry.field?.width).toBe(768);
        if (scenario === "warm" || scenario === "cold") {
          expect(retry.selection?.edgeReconstruction).toBe("cross-scale-recovery");
          expect(forwarded).toEqual(scenario === "warm" ? [512, 768] : [768, 512]);
        } else {
          expect(retry.selection?.edgeReconstruction).toBeUndefined();
          expect(loaded).toEqual(scenario === "manual" ? [768] : [768, 512]);
        }
      } finally { detector.dispose(); readNet.mockRestore(); }
    },
  );

  it("rejects a learned mask that fragments a formerly connected silhouette", async () => {
    const cv = await shippedCV(), width = 100, height = 100;
    const data = new Uint8ClampedArray(width * height * 4).fill(255), score = new Uint8Array(width * height);
    for (let y = 20; y < 80; y++) for (let x = 20; x < 80; x++) {
      const i = y * width + x; data[i * 4] = data[i * 4 + 1] = data[i * 4 + 2] = 30;
      if (x < 45 || x > 55) score[i] = 255;
    }
    const teed = { dispose: vi.fn(), segment: vi.fn(async () => ({ field: {
      score, width, height, scale: 1, offsetX: 0, offsetY: 0, iso: 128, otsu: 128,
    } })) };
    const result = await detectOutline({ width, height, data }, { boundary: "teed" }, { loadCV: async () => cv, teed });
    expect(result.refinement).toMatchObject({ status: "fallback", reason: "fragmented-outline" });
    expect(result.outline).toHaveLength(1);
  });
  it.each(["request", "body"])("bounds a stalled model %s independently and aborts the transfer", async phase => {
    vi.useFakeTimers();
    try {
      const cancel = vi.fn();
      let signal: AbortSignal | null | undefined;
      const request: typeof fetch = (_, init) => {
        signal = init?.signal;
        if (phase === "request") return new Promise(() => {});
        return new Promise(resolve => setTimeout(() => resolve(new Response(new ReadableStream({ cancel }))), 12_000));
      };
      const result = expect(loadTeedModel(undefined, request)).rejects.toThrow(ModelTimeoutError);
      if (phase === "body") await vi.advanceTimersByTimeAsync(12_000);
      await vi.advanceTimersByTimeAsync(14_999);
      expect(signal?.aborted).toBe(false);
      await vi.advanceTimersByTimeAsync(1);
      await result;
      expect(signal?.aborted).toBe(true);
      if (phase === "body") expect(cancel).toHaveBeenCalledOnce();
      expect(vi.getTimerCount()).toBe(0);
    } finally { vi.useRealTimers(); }
  });

  it("preserves caller cancellation during a download", async () => {
    const controller = new AbortController();
    const result = loadTeedModel(controller.signal, () => new Promise(() => {}));
    controller.abort();
    await expect(result).rejects.toMatchObject({ name: "AbortError" });
  });

  it("verifies the exact bundled graph before returning bytes", async () => {
    const bytes = model();
    const request = vi.fn(async () => new Response(bytes));
    expect(await loadTeedModel(undefined, request)).toEqual(bytes);
    expect(request).toHaveBeenCalledWith(TEED_MODEL_URL, { cache: "force-cache", signal: expect.any(AbortSignal) });
  });
  it("verifies both graph sizes and rejects the standard asset at the high-detail URL", async () => {
    const bytes = new Uint8Array(readFileSync(resolve("client/public/models/teed/teed-768-b50a01b1.onnx")));
    const request = vi.fn(async () => new Response(bytes));
    expect(await loadTeedModel(undefined, request, true)).toEqual(bytes);
    expect(request.mock.calls[0]).toEqual(["/models/teed/teed-768-b50a01b1.onnx", { cache: "force-cache", signal: expect.any(AbortSignal) }]);
    await expect(loadTeedModel(undefined, async () => new Response(model()), true)).rejects.toThrow("verification");
    // Four protobuf dimension values change, two each in the input and output.
    const standard = model();
    expect(bytes.filter((value, index) => value !== standard[index])).toEqual(Uint8Array.of(6, 6, 6, 6));
  });

  it("rejects an unsupported high-detail outline instead of substituting color geometry", async () => {
    const image = { width: 80, height: 80, data: new Uint8ClampedArray(80 * 80 * 4).fill(255) };
    const cv = await shippedCV();
    const teed = { segment: vi.fn(async () => ({ reason: "selection-too-tight" })), dispose: vi.fn() };
    const options = { boundary: "teed", highDetail: true } as const;
    await expect(detectOutline(image, options, { loadCV: async () => cv, teed })).rejects.toThrow("could not close");
    await expect(detectOutline(image, { ...options, engine: "js" })).rejects.toThrow("could not run");
    expect(teed.segment).toHaveBeenCalledOnce();
  });
  it("rejects corrupt, truncated and oversized assets", async () => {
    const corrupt = model(); corrupt[corrupt.length - 5] ^= 1;
    await expect(loadTeedModel(undefined, async () => new Response(corrupt))).rejects.toThrow("verification");
    await expect(loadTeedModel(undefined, async () => new Response(corrupt.slice(0, 20)))).rejects.toThrow("Incomplete");
    await expect(loadTeedModel(undefined, async () => new Response(new Uint8Array(300_000)))).rejects.toThrow("size");
  });
  it("does not download a model for ordinary detection and reports a JS fallback", async () => {
    const loadCV = vi.fn();
    const segment = vi.fn();
    const image = { width: 8, height: 8, data: new Uint8ClampedArray(8 * 8 * 4).fill(255) };
    const ordinary = await detectOutline(image, { engine: "js" }, { loadCV, teed: { segment, dispose: vi.fn() } });
    expect(ordinary.refinement).toBeUndefined();
    const fallback = await detectOutline(image, { engine: "js", boundary: "teed" }, { loadCV, teed: { segment, dispose: vi.fn() } });
    expect(fallback.refinement).toMatchObject({ status: "fallback", reason: "teed-unavailable" });
    expect(segment).not.toHaveBeenCalled(); expect(loadCV).not.toHaveBeenCalled();
  });
  it("never converts cancellation into a usable fallback", async () => {
    const controller = new AbortController(); controller.abort();
    const loadCV = vi.fn();
    await expect(detectOutline({ width: 3, height: 3, data: new Uint8ClampedArray(36) },
      { boundary: "teed", signal: controller.signal }, { loadCV })).rejects.toMatchObject({ name: "AbortError" });
    expect(loadCV).not.toHaveBeenCalled();
  });
});
