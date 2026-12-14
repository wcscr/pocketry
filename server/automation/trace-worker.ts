import { parentPort, workerData } from "node:worker_threads";
import type { Point, Rect } from "../../shared/geometry/types";
import { LibraryError, type LibraryErrorCode } from "../../shared/project-library/format";
import type { TraceContourEdit } from "./contour-edits";
import {
  editTraceOutlineInNode,
  inspectPhotoInNode,
  tracePhotoInNode,
  type CalibrationOverride,
  type EditTraceOutlineRuntimeResult,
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
      annotateVertices?: boolean;
      includeVertices?: boolean;
      includeInlineJpeg?: boolean;
    }
  | {
      kind: "edit-trace-outline";
      svgText?: string;
      contours?: { outer: Point[]; holes?: Point[][] }[];
      workingSizePx?: { width: number; height: number };
      mmPerPx?: number;
      photoBytes?: Uint8Array;
      roi?: Rect;
      viewCropPx?: Rect;
      calibrationOverride?: CalibrationOverride;
      edits: TraceContourEdit[];
      annotateVertices?: boolean;
      includeVertices?: boolean;
      includeInlineJpeg?: boolean;
    };

export type TraceWorkerReply =
  | { ok: true; result: InspectPhotoRuntimeResult | TracePhotoRuntimeResult | EditTraceOutlineRuntimeResult }
  | { ok: false; code: LibraryErrorCode; message: string };

const task = workerData as TraceWorkerTask;
const port = parentPort!;

(async () => {
  try {
    let result: InspectPhotoRuntimeResult | TracePhotoRuntimeResult | EditTraceOutlineRuntimeResult;
    if (task.kind === "inspect-photo") {
      result = await inspectPhotoInNode({
        photoBytes: task.photoBytes,
        calibrationOverride: task.calibrationOverride,
        includeInlineJpeg: task.includeInlineJpeg,
      });
    } else if (task.kind === "trace-photo") {
      result = await tracePhotoInNode({
        photoBytes: task.photoBytes,
        roi: task.roi,
        calibrationOverride: task.calibrationOverride,
        boundary: task.boundary,
        highDetail: task.highDetail,
        sensitivity: task.sensitivity,
        includeInteriorHoles: task.includeInteriorHoles,
        marginMm: task.marginMm,
        annotateVertices: task.annotateVertices,
        includeVertices: task.includeVertices,
        includeInlineJpeg: task.includeInlineJpeg,
      });
    } else {
      result = await editTraceOutlineInNode({
        svgText: task.svgText,
        contours: task.contours,
        workingSizePx: task.workingSizePx,
        mmPerPx: task.mmPerPx,
        photoBytes: task.photoBytes,
        roi: task.roi,
        viewCropPx: task.viewCropPx,
        calibrationOverride: task.calibrationOverride,
        edits: task.edits,
        annotateVertices: task.annotateVertices,
        includeVertices: task.includeVertices,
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
