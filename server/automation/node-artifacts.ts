import { Worker } from "node:worker_threads";
import type { NodeLibraryFolder } from "../project-library/node-folder";
import type { TracedShape } from "../../shared/gridfinity/cutout";
import type { ProjectDoc } from "../../shared/gridfinity/project";
import type { SvgBinSummary } from "../../shared/gridfinity/svg-bin";
import type { AutomationModelFormat, FitCheckExportOptions } from "./export-worker";
import {
  EXPORT_TIMEOUT_MS,
  PREVIEW_TIMEOUT_MS,
  TRACE_TIMEOUT_MS,
  CommandError,
  type AutomationArtifacts,
  type AutomationCompute,
} from "./service";
import type { SvgWorkerReply, SvgWorkerTask } from "./svg-worker";
import type {
  EditTraceOutlineInput,
  EditTraceOutlineRuntimeResult,
  InspectPhotoInput,
  InspectPhotoRuntimeResult,
  TracePhotoInput,
  TracePhotoRuntimeResult,
} from "./node-trace-runtime";
import type { TraceWorkerReply, TraceWorkerTask } from "./trace-worker";
import { LibraryError } from "../../shared/project-library/format";

export { TRACE_TIMEOUT_MS };

export interface AutomationTraceCompute {
  inspectPhoto(input: InspectPhotoInput, signal: AbortSignal): Promise<InspectPhotoRuntimeResult>;
  tracePhoto(input: Omit<TracePhotoInput, "signal">, signal: AbortSignal): Promise<TracePhotoRuntimeResult>;
  editTraceOutline(input: EditTraceOutlineInput, signal: AbortSignal): Promise<EditTraceOutlineRuntimeResult>;
}

export interface NodeComputeOptions {
  timeoutMs?: number;
  workerUrl?: string | URL;
  traceTimeoutMs?: number;
  traceWorkerUrl?: string | URL;
}

export async function runNodeSvgWorker<T>(
  task: SvgWorkerTask,
  signal: AbortSignal,
  options?: NodeComputeOptions,
): Promise<T> {
  if (signal.aborted) throw new CommandError("cancelled", "The command stopped before its next operation.");
  const timeoutMs = options?.timeoutMs ?? PREVIEW_TIMEOUT_MS;
  const workerUrl = options?.workerUrl ?? new URL("svg-worker.js", import.meta.url);
  const worker = new Worker(workerUrl, {
    workerData: task,
    resourceLimits: { maxOldGenerationSizeMb: 512 },
    stdout: true,
    stderr: true,
  });
  worker.stdout.pipe(process.stderr, { end: false });
  worker.stderr.pipe(process.stderr, { end: false });
  const result = Promise.withResolvers<T>();
  const cancel = () => result.reject(new CommandError("cancelled", "SVG processing stopped before completing."));
  const timer = setTimeout(
    () => result.reject(new LibraryError("resource-limit", "SVG processing exceeded its time limit.")),
    timeoutMs,
  );
  signal.addEventListener("abort", cancel, { once: true });
  worker.once("message", (reply: SvgWorkerReply) => {
    if (reply.ok) result.resolve(reply.result as T);
    else result.reject(new LibraryError(reply.code, reply.message));
  });
  worker.once("error", error => {
    const code = error && typeof error === "object" && "code" in error ? error.code : undefined;
    if (code === "ERR_WORKER_OUT_OF_MEMORY") {
      result.reject(new LibraryError("resource-limit", "SVG processing exceeded the worker memory limit."));
    } else {
      result.reject(new CommandError("export-failed", error.message));
    }
  });
  worker.once("exit", () => result.reject(new CommandError("export-failed", "The SVG worker stopped without a result.")));
  try { return await result.promise; }
  finally {
    clearTimeout(timer);
    signal.removeEventListener("abort", cancel);
    await worker.terminate();
  }
}

export function nodeCompute(options?: NodeComputeOptions): AutomationCompute {
  const trace = nodeTraceCompute({
    timeoutMs: options?.traceTimeoutMs ?? options?.timeoutMs,
    workerUrl: options?.traceWorkerUrl,
  });
  return {
    planSvgBin: (input, signal) =>
      runNodeSvgWorker<{ summary: SvgBinSummary; project: Record<string, unknown> }>(
        { kind: "plan-svg-bin", ...input },
        signal,
        options,
      ),
    importSvgShape: (input, signal) =>
      runNodeSvgWorker<TracedShape>({ kind: "import-svg-shape", ...input }, signal, options),
    renderLayoutSvg: (project, signal) =>
      runNodeSvgWorker<string>({ kind: "layout-svg", project }, signal, options),
    inspectPhoto: (input, signal) => trace.inspectPhoto(input, signal),
    tracePhoto: (input, signal) => trace.tracePhoto(input, signal),
    editTraceOutline: (input, signal) => trace.editTraceOutline(input, signal),
  };
}

export async function buildNodeModel(
  project: ProjectDoc,
  format: AutomationModelFormat,
  signal: AbortSignal,
  fitCheck?: FitCheckExportOptions,
): Promise<Uint8Array> {
  if (signal.aborted) throw new CommandError("cancelled", "Export was cancelled before geometry started.");
  const worker = new Worker(new URL("export-worker.js", import.meta.url), {
    workerData: { project, format, ...(fitCheck ? { fitCheck } : {}) },
    resourceLimits: { maxOldGenerationSizeMb: 512 },
    stdout: true,
    stderr: true,
  });
  worker.stdout.pipe(process.stderr, { end: false });
  worker.stderr.pipe(process.stderr, { end: false });
  const result = Promise.withResolvers<Uint8Array>();
  const cancel = () => result.reject(new CommandError("cancelled", "Export stopped before an artifact was published."));
  const timer = setTimeout(() => result.reject(new LibraryError("resource-limit", "Export exceeded its two-minute geometry budget.")), EXPORT_TIMEOUT_MS);
  signal.addEventListener("abort", cancel, { once: true });
  worker.once("message", (reply: { bytes: Uint8Array } | { message: string }) => {
    if ("bytes" in reply) result.resolve(reply.bytes);
    else result.reject(new CommandError("export-failed", reply.message));
  });
  worker.once("error", error => result.reject(new CommandError("export-failed", error.message)));
  worker.once("exit", () => result.reject(new CommandError("export-failed", "The geometry worker stopped without an artifact.")));
  try { return await result.promise; }
  finally {
    clearTimeout(timer);
    signal.removeEventListener("abort", cancel);
    await worker.terminate();
  }
}

export async function runNodeTraceWorker<T extends InspectPhotoRuntimeResult | TracePhotoRuntimeResult | EditTraceOutlineRuntimeResult>(
  task: TraceWorkerTask,
  signal: AbortSignal,
  options?: NodeComputeOptions,
): Promise<T> {
  if (signal.aborted) throw new CommandError("cancelled", "The command stopped before photo tracing started.");
  const timeoutMs = options?.traceTimeoutMs ?? options?.timeoutMs ?? TRACE_TIMEOUT_MS;
  const workerUrl = options?.traceWorkerUrl ?? options?.workerUrl ?? new URL("trace-worker.js", import.meta.url);
  const worker = new Worker(workerUrl, {
    workerData: task,
    resourceLimits: { maxOldGenerationSizeMb: 512 },
    stdout: true,
    stderr: true,
  });
  worker.stdout.on("error", () => {});
  worker.stderr.on("error", () => {});
  worker.stdout.pipe(process.stderr, { end: false });
  worker.stderr.pipe(process.stderr, { end: false });
  const result = Promise.withResolvers<T>();
  const cancel = () => result.reject(new CommandError("cancelled", "Photo tracing stopped before completing."));
  const timer = setTimeout(
    () => result.reject(new LibraryError("resource-limit", "Photo tracing exceeded its time limit.")),
    timeoutMs,
  );
  signal.addEventListener("abort", cancel, { once: true });
  worker.once("message", (reply: TraceWorkerReply) => {
    if (reply.ok) result.resolve(reply.result as T);
    else result.reject(new LibraryError(reply.code, reply.message));
  });
  worker.once("messageerror", () => {
    result.reject(new CommandError("export-failed", "The trace worker returned an unreadable message."));
  });
  worker.once("error", error => {
    const code = error && typeof error === "object" && "code" in error ? error.code : undefined;
    if (code === "ERR_WORKER_OUT_OF_MEMORY") {
      result.reject(new LibraryError("resource-limit", "Photo tracing exceeded the worker memory limit."));
    } else {
      result.reject(new CommandError("export-failed", error.message));
    }
  });
  worker.once("exit", () => result.reject(new CommandError("export-failed", "The trace worker stopped without a result.")));
  try { return await result.promise; }
  finally {
    clearTimeout(timer);
    signal.removeEventListener("abort", cancel);
    worker.stdout.unpipe(process.stderr);
    worker.stderr.unpipe(process.stderr);
    await worker.terminate();
  }
}

export function nodeTraceCompute(options?: NodeComputeOptions): AutomationTraceCompute {
  return {
    inspectPhoto: (input, signal) =>
      runNodeTraceWorker<InspectPhotoRuntimeResult>({ kind: "inspect-photo", ...input }, signal, options),
    tracePhoto: (input, signal) =>
      runNodeTraceWorker<TracePhotoRuntimeResult>({ kind: "trace-photo", ...input }, signal, options),
    editTraceOutline: (input, signal) =>
      runNodeTraceWorker<EditTraceOutlineRuntimeResult>({ kind: "edit-trace-outline", ...input }, signal, options),
  };
}

export function nodeArtifacts(folder: NodeLibraryFolder): AutomationArtifacts {
  return {
    model: buildNodeModel,
    write: (extension, bytes, label) => folder.publishArtifact(extension, bytes, label),
    writeOverlay: (extension, bytes, signal) => folder.publishOverlay(extension, bytes, signal),
    remove: (artifactPath) => folder.removeArtifact(artifactPath),
  };
}
