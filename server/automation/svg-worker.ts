import { parentPort, workerData } from "node:worker_threads";
import { importSvgShape } from "../../client/src/lib/geometry/svg-import";
import { renderProjectLayoutSvg } from "../../shared/gridfinity/layout-svg";
import { serializeProjectDoc, type ProjectDoc } from "../../shared/gridfinity/project";
import { planSvgBin, type SvgBinOptions } from "../../shared/gridfinity/svg-bin";
import { LibraryError, type LibraryErrorCode } from "../../shared/project-library/format";

export type SvgWorkerTask =
  | { kind: "plan-svg-bin"; svgText: string; widthMm?: number; name: string; id: string; options: SvgBinOptions }
  | { kind: "import-svg-shape"; svgText: string; widthMm?: number; name: string; id: string }
  | { kind: "layout-svg"; project: ProjectDoc };

export type SvgWorkerReply =
  | { ok: true; result: unknown }
  | { ok: false; code: LibraryErrorCode; message: string };

const task = workerData as SvgWorkerTask;
const port = parentPort!;

try {
  let result: unknown;
  switch (task.kind) {
    case "plan-svg-bin": {
      const shape = importSvgShape(task.svgText, { widthMm: task.widthMm, name: task.name, id: task.id });
      const planned = planSvgBin(shape, task.options);
      result = { summary: planned.summary, project: serializeProjectDoc(planned.project) };
      break;
    }
    case "import-svg-shape": {
      result = importSvgShape(task.svgText, { widthMm: task.widthMm, name: task.name, id: task.id });
      break;
    }
    case "layout-svg": {
      result = renderProjectLayoutSvg(task.project);
      break;
    }
  }
  port.postMessage({ ok: true, result } satisfies SvgWorkerReply);
} catch (cause) {
  const code: LibraryErrorCode = cause instanceof LibraryError ? cause.code : "validation";
  const message = cause instanceof Error ? cause.message.slice(0, 800) : "SVG processing failed.";
  port.postMessage({ ok: false, code, message } satisfies SvgWorkerReply);
}
