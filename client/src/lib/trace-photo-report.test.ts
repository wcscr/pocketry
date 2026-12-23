import { strFromU8, unzipSync } from "fflate";
import { expect, it } from "vitest";
import { createDetectionLog } from "./detect/diagnostics";
import { initialTraceState } from "@/state/trace-store";
import { createTracePhotoReport, createTracePhotoSubmission, traceReportEmailHref, traceReportPhoto, TRACE_REPORT_NOTE_LIMIT } from "./trace-photo-report";

const png = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jRZkAAAAASUVORK5CYII=";
const now = new Date("2026-11-24T15:00:00Z");

it("preserves original bytes after perspective correction and reports only this trace", () => {
  const trace = { ...initialTraceState, imageUrl: "data:image/png;base64,corrected", perspectiveOriginalImageUrl: png,
    perspectiveOriginalImageRotation: 1 as const, imageRotation: 2 as const, fileName: "../../My tool",
    imageSize: { width: 800, height: 600 },
    calibration: { startX: 10, startY: 20, endX: 110, endY: 20, lengthMm: 50 },
    region: { x: 30, y: 40, width: 50, height: 60 }, sensitivity: 97,
    outline: [{ outer: [{ x: 30, y: 40 }, { x: 80, y: 40 }, { x: 80, y: 100 }], holes: [] }],
    detectionHints: [{ kind: "tool" as const, points: [{ x: 50, y: 60 }], radius: 4 }],
    otherProject: "private project", location: "https://example.test/?secret=token" };
  const before = JSON.stringify(trace);
  const result = createTracePhotoReport(trace, "  The tip is missing.  ", "test browser", now);
  expect(result.fileName).toMatch(/^pocketry-trace-report-[a-f0-9]{24}\.zip$/);
  const files = unzipSync(result.bytes);
  expect(Object.keys(files).sort()).toEqual(["original-photo.png", "tracing-details.json"]);
  expect(files["original-photo.png"]).toEqual(Uint8Array.from(atob(png.split(",")[1]), char => char.charCodeAt(0)));
  const details = JSON.parse(strFromU8(files["tracing-details.json"]));
  expect(details).toMatchObject({ reportSchemaVersion: 1, createdAt: now.toISOString(),
    description: "The tip is missing.", userAgent: "test browser",
    photo: { file: "original-photo.png", name: "../../My tool", size: { width: 1, height: 1 }, rotation: 1 },
    trace: { imageSize: trace.imageSize, imageRotation: 2, calibration: trace.calibration,
      region: trace.region, sensitivity: 97, outline: trace.outline } });
  expect(details.trace).not.toHaveProperty("detectionHints");
  expect(strFromU8(files["tracing-details.json"])).not.toMatch(/data:image|corrected|secret=token|private project|otherProject/);
  expect(JSON.stringify(trace)).toBe(before);
  expect(traceReportPhoto(trace)).toBe(png);
});

it("includes bounded detector diagnostics after a timeout and a manual switch", async () => {
  const log = createDetectionLog();
  const raster = { width: 1200, height: 600 };
  log.start("color", "color", raster).finish("cancelled");
  const timedOut = log.start("auto", "teed", raster);
  timedOut.record("model-request");
  timedOut.record("model-body");
  timedOut.record("model-timeout");
  timedOut.finish("timed-out");
  const slow = log.start("teed", "teed", raster);
  slow.record("model-verified");
  slow.record("retry");
  slow.record("inference");
  slow.extend();
  slow.finish("switched");
  slow.record("cleanup");
  slow.finish("completed");
  log.start("color", "color", { width: 300, height: 150 }).finish("completed");
  const trace = { ...initialTraceState, imageUrl: png, detectionAttempts: log.snapshot() };
  const submission = await createTracePhotoSubmission(trace, "", "", "browser", now);
  expect(JSON.parse(submission.details).trace.detectionAttempts).toMatchObject([
    { requested: "auto", detector: "teed", model: "timed-out", outcome: "timed-out", stage: "model-body",
      error: { code: "model-timeout", stage: "model-body" } },
    { model: "verified", outcome: "switched", fallback: "user-selected-color", stage: "inference",
      retry: true, extended: true, elapsedMs: expect.any(Number), width: 1200, height: 600 },
    { detector: "color", model: "not-requested", outcome: "completed", width: 300, height: 150 },
  ]);
  expect(createDetectionLog().snapshot()).toEqual([]);
});

it("works before calibration or detection succeeds, without a region or outline", () => {
  const trace = { ...initialTraceState, imageUrl: png, fileName: "" };
  const result = createTracePhotoReport(trace, "", "browser", now);
  const files = unzipSync(result.bytes);
  const report = JSON.parse(strFromU8(files["tracing-details.json"]));
  expect(report.trace).toMatchObject({ calibration: null, region: null, outline: [], detectionComplete: false });
  expect(report.photo.rotation).toBe(0);
  expect(report.appVersion).toMatch(/^\d+\.\d+\.\d+$/);
});

it("gives each archive a distinct ASCII name and preserves the Unicode source name in its details", () => {
  const fileName = `${"a".repeat(79)}𠀀`;
  const trace = { ...initialTraceState, imageUrl: png, fileName };
  const first = createTracePhotoReport(trace, "Missing handle", "browser", now);
  const second = createTracePhotoReport(trace, "Missing tip", "browser", now);

  expect(first.fileName).not.toBe(second.fileName);
  for (const [report, description] of [[first, "Missing handle"], [second, "Missing tip"]] as const) {
    expect(report.fileName).toMatch(/^pocketry-trace-report-[a-f0-9]{24}\.zip$/);
    expect(new URL(traceReportEmailHref(report.fileName)).searchParams.get("body")).toContain(report.fileName);
    const details = JSON.parse(strFromU8(unzipSync(report.bytes)["tracing-details.json"]));
    expect(details).toMatchObject({ description, photo: { name: fileName } });
  }
});

it("bounds the optional description", () => {
  const result = createTracePhotoReport({ ...initialTraceState, imageUrl: png }, "x".repeat(TRACE_REPORT_NOTE_LIMIT + 100), "browser", now);
  expect(JSON.parse(strFromU8(unzipSync(result.bytes)["tracing-details.json"])).description).toHaveLength(TRACE_REPORT_NOTE_LIMIT);
});

it.each([null, "https://example.test/photo.png", "data:image/svg+xml;base64,PHN2Zy8+", "data:image/png;base64,broken", "data:image/png;base64,%%%"])(
  "refuses missing, remote, unsupported or corrupt photo data: %s", imageUrl => {
    expect(() => createTracePhotoReport({ ...initialTraceState, imageUrl }, "", "browser", now)).toThrow();
  });

it("opens an addressed draft with an encoded subject and manual attachment reminder", () => {
  const href = traceReportEmailHref("photo & tool.zip");
  expect(href.startsWith("mailto:pocketryapp@gmail.com?")).toBe(true);
  const params = new URLSearchParams(href.split("?")[1]);
  expect(params.get("subject")).toMatch(/Pocketry .*: tracing problem/);
  expect(params.get("body")).toContain("Attach the downloaded file before sending: photo & tool.zip");
  expect(params.has("attachment")).toBe(false);
  expect(params.has("attach")).toBe(false);
});

it("prepares the same original photo and details for direct submission with optional email", async () => {
  const trace = { ...initialTraceState, imageUrl: "data:image/png;base64,corrected", perspectiveOriginalImageUrl: png };
  const payload = await createTracePhotoSubmission(trace, "  Missing tip  ", " visitor@example.com ", "browser", now);
  expect(payload.photo).toEqual({ type: "image/png", content: png.split(",")[1] });
  expect(payload.replyEmail).toBe("visitor@example.com");
  expect(JSON.parse(payload.details)).toMatchObject({ description: "Missing tip", photo: { file: "original-photo.png" } });
  await expect(createTracePhotoSubmission(trace, "", "", "browser", now)).resolves.toMatchObject({ replyEmail: "" });
  await expect(createTracePhotoSubmission(trace, "", "invalid", "browser", now)).rejects.toThrow();
});
