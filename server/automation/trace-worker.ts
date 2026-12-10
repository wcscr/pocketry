import { parentPort, workerData } from "node:worker_threads";
import type { Rect } from "../../shared/geometry/types";
import { LibraryError, type LibraryErrorCode } from "../../shared/project-library/format";
import {
  inspectPhotoInNode,
  tracePhotoInNode,
  type CalibrationOverride,
  type InspectPhotoRuntimeResult,
  type TracePhotoRuntimeResult,
} from "./node-trace-runtime";

export type TraceWorkerTask =
  | {
      kind: "inspect-photo";
      photoBytes: Uint8Array;
      calibrationOverride?: CalibrationOverride;
      includeInlineJpeg?: boolean;
    }
  | {
      kind: "trace-photo";
      photoBytes: Uint8Array;
      roi?: Rect;
      calibrationOverride?: CalibrationOverride;
      boundary?: "auto" | "teed" | "color";
      highDetail?: boolean;
      sensitivity?: number;
      includeInteriorHoles?: boolean;
      marginMm?: number;
      includeInlineJpeg?: boolean;
    };

export type TraceWorkerReply =
  | { ok: true; result: InspectPhotoRuntimeResult | TracePhotoRuntimeResult }
  | { ok: false; code: LibraryErrorCode; message: string };

const task = workerData as TraceWorkerTask;
const port = parentPort!;

(async () => {
  try {
    let result: InspectPhotoRuntimeResult | TracePhotoRuntimeResult;
    if (task.kind === "inspect-photo") {
      result = await inspectPhotoInNode({
        photoBytes: task.photoBytes,
        calibrationOverride: task.calibrationOverride,
        includeInlineJpeg: task.includeInlineJpeg,
      });
    } else {
      result = await tracePhotoInNode({
        photoBytes: task.photoBytes,
        roi: task.roi,
        calibrationOverride: task.calibrationOverride,
        boundary: task.boundary,
        highDetail: task.highDetail,
        sensitivity: task.sensitivity,
        includeInteriorHoles: task.includeInteriorHoles,
        marginMm: task.marginMm,
        includeInlineJpeg: task.includeInlineJpeg,
      });
    }
    const transferable =
      result.overlayPng.byteOffset === 0 &&
      result.overlayPng.byteLength === result.overlayPng.buffer.byteLength &&
      result.overlayPng.buffer instanceof ArrayBuffer
        ? [result.overlayPng.buffer]
        : [];
    port.postMessage({ ok: true, result } satisfies TraceWorkerReply, transferable);
  } catch (cause) {
    if (cause instanceof LibraryError) {
      port.postMessage({ ok: false, code: cause.code, message: cause.message.slice(0, 800) } satisfies TraceWorkerReply);
      return;
    }
    port.postMessage({
      ok: false,
      code: "storage",
      message: "Photo tracing failed due to an internal runtime error.",
    } satisfies TraceWorkerReply);
  }
})();
