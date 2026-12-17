import Module from "manifold-3d";
import { existsSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { parentPort, workerData } from "node:worker_threads";
import { writeBinarySTL } from "../../client/src/lib/export/stl-writer";
import { EXPORT_QUALITY } from "../../client/src/lib/gridfinity/bin";
import { createBinWorkerHandlers } from "../../client/src/lib/gridfinity/bin-worker-handlers";
import {
  BUILD_BIN_METHOD,
  BUILD_SURFACE_FIT_CHECK_METHOD,
  SURFACE_FIT_CHECK_DEFAULT_THICKNESS_MM,
  type BuildBinRequest,
  type BuildBinResult,
  type BuildSurfaceFitCheckRequest,
  type BuildSurfaceFitCheckResult,
} from "../../client/src/lib/gridfinity/worker-api";
import type { HandlerContext, TransferableResult } from "../../client/src/lib/worker/host";
import { binSizeLabel } from "../../client/src/lib/project/export";
import { prepareModelExport, type ModelFormat } from "../../client/src/lib/project/model-export";
import type { SurfaceFitCheckStyle } from "../../shared/gridfinity/fit-check";
import type { ProjectDoc } from "../../shared/gridfinity/project";
import { withoutFontSources } from "../../shared/gridfinity/project-font-sources";

export type AutomationModelFormat = ModelFormat | "fit-check-stl";
export interface FitCheckExportOptions {
  thicknessMm?: number;
  style?: SurfaceFitCheckStyle;
}

const data = workerData as { project: ProjectDoc; format: AutomationModelFormat; fitCheck?: FitCheckExportOptions };
const require = createRequire(import.meta.url);
const port = parentPort!;
const bundledManifoldWasm = resolve(dirname(fileURLToPath(import.meta.url)), "../public/manifold/manifold.wasm");

try {
  const handlers = createBinWorkerHandlers(async () => {
    const wasmPath = existsSync(bundledManifoldWasm)
      ? bundledManifoldWasm
      : require.resolve("manifold-3d/manifold.wasm");
    const wasm = await Module({ locateFile: () => wasmPath });
    wasm.setup();
    return wasm;
  });
  let bytes: Uint8Array;
  if (data.format === "fit-check-stl") {
    const buildFitCheck = handlers[BUILD_SURFACE_FIT_CHECK_METHOD] as (
      request: BuildSurfaceFitCheckRequest, context: HandlerContext,
    ) => Promise<TransferableResult<BuildSurfaceFitCheckResult>>;
    const result = await buildFitCheck({
      spec: withoutFontSources(data.project.spec),
      layout: {
        shapes: data.project.shapes,
        cutouts: data.project.cutouts,
        fingerHoles: data.project.fingerHoles,
      },
      thicknessMm: data.fitCheck?.thicknessMm ?? SURFACE_FIT_CHECK_DEFAULT_THICKNESS_MM,
      style: data.fitCheck?.style ?? "outline",
      quality: EXPORT_QUALITY,
    }, { signal: new AbortController().signal, progress: () => {} });
    bytes = new Uint8Array(writeBinarySTL(
      { positions: result.value.mesh.positions, indices: result.value.mesh.indices },
      `fit check ${binSizeLabel(data.project.spec)}`,
    ));
  } else {
    const model = prepareModelExport(data.project, data.format);
    const build = handlers[BUILD_BIN_METHOD] as (
      request: BuildBinRequest, context: HandlerContext,
    ) => Promise<TransferableResult<BuildBinResult>>;
    const result = await build(model.buildRequest, { signal: new AbortController().signal, progress: () => {} });
    bytes = model.serialize(result.value);
  }
  port.postMessage({ bytes }, [bytes.buffer as ArrayBuffer]);
} catch (cause) {
  port.postMessage({ message: cause instanceof Error ? cause.message.slice(0, 800) : "The geometry worker failed." });
}
