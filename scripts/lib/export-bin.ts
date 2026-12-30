import { mkdir, mkdtemp, open, rename, rm, unlink, writeFile, type FileHandle } from "node:fs/promises";
import { createHash } from "node:crypto";
import { createRequire } from "node:module";
import { basename, join, resolve } from "node:path";
import Module, { type ManifoldToplevel } from "manifold-3d";
import { importSvgShape } from "../../client/src/lib/geometry/svg-import";
import { planSvgBin, type SvgBinPlan } from "../../shared/gridfinity/svg-bin";
import { parseProjectDoc, serializeProjectFile, type ProjectDoc } from "../../shared/gridfinity/project";
import { validateBinSpec, validateLayout, type ValidationIssue } from "../../shared/gridfinity/validate";
import { binDimensionsMm } from "../../client/src/lib/gridfinity/bin";
import { createBinWorkerHandlers } from "../../client/src/lib/gridfinity/bin-worker-handlers";
import { BUILD_BIN_METHOD, type BuildBinRequest, type BuildBinResult } from "../../client/src/lib/gridfinity/worker-api";
import type { HandlerContext, TransferableResult } from "../../client/src/lib/worker/host";
import { prepareModelExport } from "../../client/src/lib/project/model-export";
import { PROJECT_FILE_MAX_BYTES } from "../../shared/gridfinity/import-limits";
import { DEFAULT_BIN_MATERIALS } from "../../shared/gridfinity/materials";
import { hasColorablePocketSurfaces } from "../../shared/gridfinity/pocket-color";

export const MAX_SVG_BYTES = 2 * 1024 * 1024;
export const MAX_DIAGNOSTIC_CHARS = 300;
const MAX_DERIVED_STEM_LENGTH = 100;

export interface ExportResult {
  paths: { stl: string; threeMf: string; project?: string };
  dimensions: ReturnType<typeof binDimensionsMm>;
  volumeCm3: number;
  triangles: number;
  warnings: ValidationIssue[];
}

let runtime: Promise<ManifoldToplevel> | undefined;

/** Node owns WASM loading; the browser/worker and Node inject the same kernel. */
async function loadNodeRuntime(): Promise<ManifoldToplevel> {
  runtime ??= Module({
    locateFile: () => createRequire(import.meta.url).resolve("manifold-3d/manifold.wasm"),
  }).then(wasm => { wasm.setup(); return wasm; });
  return runtime;
}

async function readBoundedFile(path: string, maximumBytes: number): Promise<string> {
  const file = await open(path, "r");
  const tooLarge = () => new Error(`File exceeds ${maximumBytes / 1024 / 1024} MB: ${path}`);
  try {
    const info = await file.stat();
    if (!info.isFile()) throw new Error(`Expected a file: ${path}`);
    if (info.size > maximumBytes) throw tooLarge();
    // Read from this handle, at most limit + 1 bytes even if the file grows.
    const buffer = Buffer.alloc(maximumBytes + 1);
    let total = 0;
    while (total < buffer.length) {
      const { bytesRead } = await file.read(buffer, total, buffer.length - total, total);
      if (!bytesRead) break;
      total += bytesRead;
    }
    if (total > maximumBytes) throw tooLarge();
    return buffer.subarray(0, total).toString("utf8");
  } finally {
    await file.close();
  }
}

/** Shared CLI/MCP boundary: SVGs remain local, with a bounded input size. */
export function readSvgFile(path: string): Promise<string> {
  return readBoundedFile(path, MAX_SVG_BYTES);
}

/** Read existing versioned Pocketry projects through their normal migration gate. */
export async function readProjectFile(path: string): Promise<ProjectDoc> {
  const project = parseProjectDoc(JSON.parse(await readBoundedFile(path, PROJECT_FILE_MAX_BYTES)));
  if (!project) throw new Error("Invalid or unsupported Pocketry project.");
  return project;
}

/** Plan an editable single-pocket Gridfinity bin from closed SVG markup. */
export function planSvgTextBin(
  svgText: string,
  options: unknown,
  importOptions: { widthMm?: number; name?: string } = {},
): SvgBinPlan {
  const name = importOptions.name?.trim() || "SVG pocket";
  // Shapes are immutable by id in Pocketry. Different SVGs or calibrations
  // must never share the preview cache/library key when projects are switched.
  const id = `svg-${createHash("sha256").update(svgText)
    .update(JSON.stringify({ widthMm: importOptions.widthMm, name })).digest("hex")}`;
  const shape = importSvgShape(svgText, {
    ...importOptions,
    name, id,
  });
  return planSvgBin(shape, options);
}

/** Import and plan without building a mesh or creating any files. */
export async function readSvgBin(
  svgPath: string,
  options: unknown,
  importOptions: { widthMm?: number; name?: string } = {},
): Promise<SvgBinPlan> {
  const svgText = await readSvgFile(svgPath);
  const name = importOptions.name ?? basename(svgPath).replace(/\.svg$/i, "");
  return planSvgTextBin(svgText, options, { ...importOptions, name });
}

/** Unnamed empty bins can replace files in this namespace on case-insensitive filesystems too. */
export function isLegacyExportStem(stem: string): boolean {
  return /^bin-[1-9]\d*x[1-9]\d*x[1-9]\d*(?:\.5)?(?:-solid)?(?:-nolip)?$/i.test(stem);
}

/** Derive a safe filename stem for an input SVG or project, outside the legacy namespace. */
export function deriveExportStem(inputPath: string, fallback = "pocketry-export"): string {
  const stripped = basename(inputPath).replace(/(?:\.pocketry\.json|\.json|\.svg)$/i, "");
  const cleaned = stripped
    .replace(/[^a-zA-Z0-9_.-]+/g, "-")
    .replace(/\.{2,}/g, ".")
    .replace(/-{2,}/g, "-")
    .replace(/^[._-]+|[._-]+$/g, "")
    .slice(0, MAX_DERIVED_STEM_LENGTH)
    .replace(/[._-]+$/g, "");
  const stem = cleaned && /^[a-zA-Z0-9]/.test(cleaned) ? cleaned : fallback;
  if (!isLegacyExportStem(stem)) return stem;
  const suffix = "-export";
  return `${stem.slice(0, MAX_DERIVED_STEM_LENGTH - suffix.length)}${suffix}`;
}

/** Escape terminal control characters and bound length before printing CLI diagnostics. */
export function sanitizeDiagnostic(text: string, maxLength = MAX_DIAGNOSTIC_CHARS): string {
  const singleLine = text
    // Strip ANSI/OSC terminal escape sequences before escaping remaining controls.
    .replace(/\x1b\][^\x07\x1b]*(?:\x07|\x1b\\)/g, " ")
    .replace(/\x1b\[[0-9;?]*[ -/]*[@-~]/g, " ")
    .replace(/\x1b[@-Z\\-_]/g, " ")
    .replace(/[\r\n\t]+/g, " ")
    .replace(/[\x00-\x1f\x7f-\x9f]/g, ch => `\\x${ch.charCodeAt(0).toString(16).padStart(2, "0")}`)
    .replace(/\s{2,}/g, " ")
    .trim();
  if (singleLine.length <= maxLength) return singleLine;
  return `${singleLine.slice(0, Math.max(1, maxLength - 1)).trimEnd()}…`;
}

function exportName(project: ProjectDoc, requested?: string): string {
  const name = requested ?? `gridfinity-bin-${project.spec.gridX}x${project.spec.gridY}x${project.spec.heightUnits}`;
  if (!/^[a-zA-Z0-9][a-zA-Z0-9_.-]{0,100}$/.test(name) || name.includes("..")) {
    throw new Error("Export name must be a filename stem (letters, digits, dash, underscore or dot; no paths).");
  }
  return name;
}

interface ExportOutput {
  path: string;
  data: Uint8Array | string;
}

async function replaceOutputs(directory: string, entries: readonly ExportOutput[]): Promise<void> {
  // Stage on the same filesystem so each replacement is an atomic rename.
  const staging = await mkdtemp(join(directory, ".pocketry-export-"));
  try {
    const staged = entries.map(entry => ({ ...entry, temporaryPath: join(staging, basename(entry.path)) }));
    for (const entry of staged) {
      await writeFile(entry.temporaryPath, entry.data);
    }
    for (const entry of staged) {
      await rename(entry.temporaryPath, entry.path);
    }
  } finally {
    await rm(staging, { recursive: true, force: true });
  }
}

async function writeNewOutputs(entries: readonly ExportOutput[]): Promise<void> {
  const opened: (ExportOutput & { handle: FileHandle })[] = [];
  try {
    for (const entry of entries) {
      const handle = await open(entry.path, "wx");
      opened.push({ ...entry, handle });
    }
    for (const entry of opened) {
      await entry.handle.writeFile(entry.data);
    }
  } catch (cause) {
    await Promise.allSettled(opened.map(entry => entry.handle.close()));
    await Promise.allSettled(opened.map(entry => unlink(entry.path)));
    if (cause && typeof cause === "object" && "code" in cause && cause.code === "EEXIST") {
      const target = "path" in cause && typeof cause.path === "string" ? cause.path : "the output path";
      throw new Error(`Refusing to overwrite existing file: ${target}. Choose --name or a different --out directory.`);
    }
    throw cause;
  }
  await Promise.all(opened.map(entry => entry.handle.close()));
}

/**
 * Build, validate and serialize before writing using the shared model exporter.
 * Writes STL and 3MF; `saveProject` also writes an editable `.pocketry.json`,
 * which only new workflows (SVG planning) request so legacy exports keep their
 * two-file output. Non-legacy exports refuse to overwrite existing files unless
 * `overwrite: true` is explicitly passed.
 */
export async function exportProject(
  input: ProjectDoc,
  outDir: string,
  requestedName?: string,
  { saveProject = false, overwrite = false }: { saveProject?: boolean; overwrite?: boolean } = {},
): Promise<ExportResult> {
  const project = parseProjectDoc(input);
  if (!project) throw new Error("Invalid or unsupported Pocketry project.");
  if (new Set(project.shapes.map(shape => shape.id)).size !== project.shapes.length) {
    throw new Error("Project shape ids must be unique.");
  }
  const name = exportName(project, requestedName);
  const shapesById = new Map(project.shapes.map(shape => [shape.id, shape]));
  const issues = [
    ...validateBinSpec(project.spec).issues,
    ...validateLayout(project.spec, project.cutouts, shapesById, project.fingerHoles),
  ];
  const assertValid = (found: readonly ValidationIssue[]) => {
    const errors = found.filter(issue => issue.severity === "error");
    if (errors.length) throw new Error(errors.map(issue => issue.message).join("\n"));
  };
  assertValid(issues);

  const materials = project.materials ?? DEFAULT_BIN_MATERIALS;
  const wantsMulticolor = Boolean(
    (project.spec.fill === "solid" && project.spec.recessedBorder?.enabled && (materials.colorPocketFloors || materials.raisedTopColor || materials.recessFloorColor)) ||
    (materials.colorPocketFloors && (project.spec.fill === "none" || project.cutouts.some(hasColorablePocketSurfaces)))
    || (materials.labelBackgroundColor !== null && project.spec.labelTab)
    || materials.colorStackingRim
    || (project.spec.surfaceTexts.some(item => item.style !== "deboss" && (item.ink || project.spec.textColor !== null))),
  );
  const buildModel = prepareModelExport(project, wantsMulticolor ? "3mf-multicolor" : "3mf");
  const handlers = createBinWorkerHandlers(loadNodeRuntime);
  const build = handlers[BUILD_BIN_METHOD] as (
    request: BuildBinRequest, context: HandlerContext,
  ) => Promise<TransferableResult<BuildBinResult>>;
  const built = await build(buildModel.buildRequest, { signal: new AbortController().signal, progress: () => {} });
  if (built.value.stats.volumeMm3 <= 0 || built.value.stats.triangles <= 0) {
    throw new Error("The bin did not produce a valid, nonempty printable solid.");
  }

  const stl = prepareModelExport(project, "stl").serialize(built.value);
  const hasExtraColorParts = Boolean(
    built.value.materialMeshes?.raisedTop?.indices.length || built.value.materialMeshes?.recessFloor?.indices.length
    || built.value.materialMeshes?.pocketFloors?.indices.length
    || built.value.materialMeshes?.stackingRim?.indices.length
    || built.value.materialMeshes?.labelBackground?.indices.length
    || (built.value.textMeshes?.some(part => part.label.ink || project.spec.textColor !== null)),
  );
  const threeMf = prepareModelExport(project, wantsMulticolor && hasExtraColorParts ? "3mf-multicolor" : "3mf").serialize(built.value);
  const projectJson = JSON.stringify(serializeProjectFile(project), null, 2) + "\n";

  const directory = resolve(outDir);
  const paths: ExportResult["paths"] = { stl: join(directory, `${name}.stl`), threeMf: join(directory, `${name}.3mf`) };
  const stlOutput = { path: paths.stl, data: stl };
  const threeMfOutput = { path: paths.threeMf, data: threeMf };
  // A legacy 3MF replacement must succeed before the existing STL is replaced.
  const outputs: ExportOutput[] = overwrite ? [threeMfOutput, stlOutput] : [stlOutput, threeMfOutput];
  if (saveProject) {
    paths.project = join(directory, `${name}.pocketry.json`);
    outputs.push({ path: paths.project, data: projectJson });
  }
  await mkdir(directory, { recursive: true });
  if (overwrite) await replaceOutputs(directory, outputs);
  else await writeNewOutputs(outputs);

  return {
    paths,
    dimensions: binDimensionsMm(project.spec),
    volumeCm3: built.value.stats.volumeMm3 / 1000,
    triangles: built.value.stats.triangles,
    warnings: [...issues, ...(built.value.validationIssues ?? [])].filter(issue => issue.severity === "warning"),
  };
}
