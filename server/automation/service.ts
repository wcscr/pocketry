import { z } from "zod";
import { INITIAL_BIN_SPEC } from "../../client/src/state/bin-store";
import { applyProjectEditBatch } from "../../client/src/state/project-edit-batch";
import { binDimensionsMm } from "../../client/src/lib/gridfinity/bin";
import { importSvgShape } from "../../client/src/lib/geometry/svg-import";
import {
  SURFACE_FIT_CHECK_DEFAULT_THICKNESS_MM,
  SURFACE_FIT_CHECK_MAX_THICKNESS_MM,
  SURFACE_FIT_CHECK_MIN_THICKNESS_MM,
} from "../../client/src/lib/gridfinity/worker-api";
import { MODEL_FORMATS } from "../../client/src/lib/project/model-export";
import { minAreaObb } from "../../shared/geometry/obb";
import { ringBounds } from "../../shared/geometry/rings";
import { binLengthMm, binWidthMm } from "../../shared/gridfinity/bin-size";
import {
  defaultPocketFloorThicknessMm,
  effectiveFingerHoleBottomFilletMm,
  effectiveFingerHoleDepthMm,
  effectiveFingerHoleTopFilletMm,
  effectivePocketBottomFilletMm,
  effectivePocketSectionBottomFilletMm,
  effectivePocketTopFilletMm,
  hasFlatFingerHoleBottom,
  pocketDepths,
  pocketLayoutAllowanceMm,
  pocketOccupiedOutline,
  pocketSectionOutlines,
  resolvePlacedPocketDepth,
  type TracedShape,
} from "../../shared/gridfinity/cutout";
import { infillTopZ } from "../../shared/gridfinity/fill";
import { surfaceFitCheckStyleSchema } from "../../shared/gridfinity/fit-check";
import { labelTabSurfaces, labelTabWritingArea } from "../../shared/gridfinity/label-tab-surfaces";
import { renderProjectLayoutSvg } from "../../shared/gridfinity/layout-svg";
import type { AutomationModelFormat, FitCheckExportOptions } from "./export-worker";
import { PROJECT_SCHEMA_VERSION, serializeProjectDoc, type ProjectDoc } from "../../shared/gridfinity/project";
import { MAX_PROJECT_EDITS, projectEditSchema, svgRefSchema, type ProjectEdit } from "../../shared/gridfinity/project-edits";
import { projectLayoutIssues } from "../../shared/gridfinity/project-validation";
import { activeSnapLabelFace, activeSnapLabelSettings, snapLabelTabKeys } from "../../shared/gridfinity/snap-label";
import { BASE_HEIGHT, binHeightMm, binWallThicknessMm, D_WALL, STACKING_LIP_DEPTH } from "../../shared/gridfinity/standard";
import { surfaceTextSurface } from "../../shared/gridfinity/surface-text";
import { planSvgBin, svgBinOptionsSchema, type SvgBinOptions, type SvgBinSummary } from "../../shared/gridfinity/svg-bin";
import { binSpecSchema, parseBinSpec } from "../../shared/gridfinity/types";
import {
  assignedProjectId, digest, encode, FOLDER_FORMAT_VERSION, FOLDER_LIMITS, inputFingerprint, LibraryError,
  projectIdSchema, projectNameSchema, readFolderProject, requestIdSchema, revisionIdSchema,
} from "../../shared/project-library/format";
import { ConnectedLibrary, type RequestOutcome } from "../../shared/project-library/library";
import { MAX_CACHED_OVERLAYS, MAX_STAGED_PLANS, MAX_STAGED_PLANS_TOTAL_BYTES } from "../project-library/node-folder";
import type { TraceContourEdit } from "./contour-edits";
import { MAX_CONTOUR_EDITS, MAX_CONTOUR_HOLES, MAX_CONTOUR_SHAPES, MAX_CONTOUR_VERTICES, withinContourInputBudget } from "./contour-budget";
import { withMcpImages } from "./mcp-images";
import type {
  CalibrationOverride,
  EditTraceOutlineInput,
  EditTraceOutlineRuntimeResult,
  InspectPhotoInput,
  InspectPhotoRuntimeResult,
  TracePhotoInput,
  TracePhotoRuntimeResult,
} from "./node-trace-runtime";
import {
  TRACE_PHOTO_MAX_BYTES,
  TRACE_PHOTO_MAX_PIXELS,
  TRACE_PHOTO_MAX_SIDE,
  type PhotoHeaderInfo,
} from "./photo-codec";
import { ProjectBusyError, type ProjectEditLocks } from "./project-locks";

export const AUTOMATION_VERSION = 1;
export const MAX_DETAIL_BYTES = 4 * 1024 * 1024;
export const MAX_SVG_BYTES = 2 * 1024 * 1024;
export const ARTIFACT_MAX_BYTES = 192 * 1024 * 1024;
export const EXPORT_TIMEOUT_MS = 120_000;
export const PREVIEW_TIMEOUT_MS = 30_000;
export const TRACE_TIMEOUT_MS = 60_000;
const MAX_LAYOUT_OBJECTS = 256;
const MAX_LAYOUT_OBB_SHAPE_POINTS = 1024;
const MAX_LAYOUT_OBB_TOTAL_POINTS = 4096;
const AUTO_PHOTO_SCAN_MAX_FILES = 32;
const AUTO_PHOTO_SCAN_MAX_BYTES = 64 * 1024 * 1024;
const AUTO_CALIBRATABLE_STATUSES = new Set(["calibrated", "calibrated-strip"]);

function extractSvgPhotoProvenance(svgText: string): { sourceSha256?: string; calibration?: string } {
  const match = svgText.match(/<!--\s*Pocketry trace provenance:\s*([\s\S]*?)-->/);
  if (!match) return {};
  const fields: Record<string, string> = {};
  for (const token of match[1].trim().split(/\s+/)) {
    const eq = token.indexOf("=");
    if (eq > 0) fields[token.slice(0, eq)] = token.slice(eq + 1);
  }
  const rawSha = fields.sourcePhotoSha256;
  const sourceSha256 = rawSha && /^[0-9a-f]{64}$/i.test(rawSha) ? rawSha.toLowerCase() : undefined;
  return { sourceSha256, calibration: fields.calibration };
}

type ArtifactExtension = "3mf" | "stl" | "svg" | "pocketry.json" | "png" | "jpg";
export interface AutomationArtifacts {
  write(extension: ArtifactExtension, bytes: Uint8Array, label?: string): Promise<string>;
  writeOverlay?(extension: "png" | "jpg", bytes: Uint8Array, signal?: AbortSignal): Promise<string>;
  remove?(artifactPath: string): Promise<void>;
  model(project: ProjectDoc, format: AutomationModelFormat, signal: AbortSignal, fitCheck?: FitCheckExportOptions): Promise<Uint8Array>;
}

/** Cancellable CPU-bound SVG planning, SVG import, 2D layout rendering, and photo tracing. */
export interface AutomationCompute {
  planSvgBin(
    input: { svgText: string; widthMm?: number; name: string; id: string; options: SvgBinOptions },
    signal: AbortSignal,
  ): Promise<{ summary: SvgBinSummary; project: Record<string, unknown> }>;
  importSvgShape(
    input: { svgText: string; widthMm?: number; name: string; id: string },
    signal: AbortSignal,
  ): Promise<TracedShape>;
  renderLayoutSvg(project: ProjectDoc, signal: AbortSignal): Promise<string>;
  inspectPhoto?(input: InspectPhotoInput, signal: AbortSignal): Promise<InspectPhotoRuntimeResult>;
  tracePhoto?(input: Omit<TracePhotoInput, "signal">, signal: AbortSignal): Promise<TracePhotoRuntimeResult>;
  editTraceOutline?(input: EditTraceOutlineInput, signal: AbortSignal): Promise<EditTraceOutlineRuntimeResult>;
}

export function inlineCompute(): AutomationCompute {
  return {
    async planSvgBin({ svgText, widthMm, name, id, options }, signal) {
      checkCancellation(signal);
      const shape = importSvgShape(svgText, { widthMm, name, id });
      checkCancellation(signal);
      const planned = planSvgBin(shape, options);
      checkCancellation(signal);
      return { summary: planned.summary, project: serializeProjectDoc(planned.project) };
    },
    async importSvgShape({ svgText, widthMm, name, id }, signal) {
      checkCancellation(signal);
      return importSvgShape(svgText, { widthMm, name, id });
    },
    async renderLayoutSvg(project, signal) {
      checkCancellation(signal);
      return renderProjectLayoutSvg(project);
    },
  };
}

/** Confined auxiliary folder operations (SVG/photo inbox, non-overwriting SVG save, and staged plans). */
export interface AutomationWorkspace {
  listSvgImports(): Promise<{ imports: { name: string; bytes: number }[]; truncated: boolean }>;
  readSvgImport(name: string, maxBytes: number): Promise<Uint8Array>;
  svgImportExists?(name: string): Promise<boolean>;
  writeSvgImport?(name: string, bytes: Uint8Array, maxBytes?: number): Promise<string>;
  replaceSvgImport?(
    name: string,
    expectedSha256: string,
    bytes: Uint8Array,
    maxBytes?: number,
    signal?: AbortSignal,
  ): Promise<string>;
  listPhotos?(): Promise<{ photos: { filename: string; bytes: number; modifiedAt: string }[]; truncated: boolean }>;
  readPhoto?(name: string, maxBytes?: number): Promise<{ bytes: Uint8Array; modifiedAt: string; header: PhotoHeaderInfo }>;
  savePlan(planId: string, bytes: Uint8Array, signal?: AbortSignal): Promise<void>;
  readPlan(planId: string, maxBytes: number): Promise<Uint8Array | null>;
}

/** Decode raw SVG bytes read from disk, honoring UTF-16/UTF-8 BOMs and explicit XML encoding declarations. */
export function decodeSvgBytes(bytes: Uint8Array): string {
  if (bytes.byteLength >= 2) {
    if (bytes[0] === 0xff && bytes[1] === 0xfe) {
      return new TextDecoder("utf-16le", { fatal: false }).decode(bytes.subarray(2));
    }
    if (bytes[0] === 0xfe && bytes[1] === 0xff) {
      return new TextDecoder("utf-16be", { fatal: false }).decode(bytes.subarray(2));
    }
  }
  const hasUtf8Bom = bytes.byteLength >= 3 && bytes[0] === 0xef && bytes[1] === 0xbb && bytes[2] === 0xbf;
  const payload = hasUtf8Bom ? bytes.subarray(3) : bytes;
  const prefix = new TextDecoder("latin1").decode(payload.subarray(0, 256));
  const declared = prefix.match(/^\s*<\?xml[^>]*encoding\s*=\s*["']([^"']+)["']/i)?.[1]?.trim().toLowerCase();
  if (declared && declared !== "utf-8" && declared !== "utf8") {
    const label = declared === "iso-8859-1" || declared === "iso8859-1" || declared === "latin1" || declared === "latin-1"
      ? "windows-1252"
      : declared;
    try {
      return new TextDecoder(label).decode(payload);
    } catch {
      throw new LibraryError("validation", `Unsupported SVG character encoding "${declared}". Save the SVG as UTF-8.`);
    }
  }
  return new TextDecoder("utf-8", { fatal: false }).decode(payload);
}

function memoryWorkspace(): AutomationWorkspace {
  const plans = new Map<string, Uint8Array>();
  let totalBytes = 0;
  return {
    async listSvgImports() { return { imports: [], truncated: false }; },
    async readSvgImport(name) { throw new LibraryError("not-found", "SVG import not found.", { svgRef: name }); },
    async savePlan(planId, bytes, signal) {
      if (signal) checkCancellation(signal);
      if (bytes.byteLength > MAX_STAGED_PLANS_TOTAL_BYTES) {
        throw new LibraryError("resource-limit", "The staged plan exceeds the staged plan byte limit.", { planId });
      }
      const existing = plans.get(planId);
      if (existing) {
        totalBytes -= existing.byteLength;
        plans.delete(planId);
      }
      while (plans.size >= MAX_STAGED_PLANS || totalBytes + bytes.byteLength > MAX_STAGED_PLANS_TOTAL_BYTES) {
        const oldest = plans.keys().next().value;
        if (oldest === undefined) break;
        totalBytes -= plans.get(oldest)!.byteLength;
        plans.delete(oldest);
      }
      plans.set(planId, bytes);
      totalBytes += bytes.byteLength;
    },
    async readPlan(planId) { return plans.get(planId) ?? null; },
  };
}

export class CommandError extends Error {
  constructor(readonly code: "invalid-command" | "cancelled" | "busy" | "export-failed", message: string) {
    super(message);
    this.name = "CommandError";
  }
}

export interface CommandFailure {
  ok: false;
  error: { code: string; message: string; details?: Record<string, unknown> };
}

export function commandFailure(cause: unknown): CommandFailure {
  if (cause instanceof ProjectBusyError) {
    return { ok: false, error: { code: "busy", message: cause.message, details: { projectId: cause.projectId } } };
  }
  if (cause instanceof z.ZodError) {
    return { ok: false, error: { code: "validation", message: "Invalid project settings.", details: { issues: cause.issues.slice(0, 25) } } };
  }
  if (cause instanceof LibraryError || cause instanceof CommandError) {
    return { ok: false, error: {
      code: cause.code, message: cause.message, ...(cause instanceof LibraryError && cause.details ? { details: cause.details } : {}),
    } };
  }
  return { ok: false, error: { code: "storage", message: "The local command failed. Inspect the request ID before resuming a mutation." } };
}

const checkCancellation = (signal: AbortSignal) => {
  if (signal.aborted) throw new CommandError("cancelled", "The command stopped before its next operation.");
};

const roundMm = (value: number) => Math.round(value * 1000) / 1000;

const projectRef = z.strictObject({ projectId: projectIdSchema, revision: revisionIdSchema });
const targetRef = projectRef.extend({ revision: revisionIdSchema.optional() });
const readDetails = ["summary", "layout", "geometry", "history"] as const;
const editList = z.array(projectEditSchema).min(1).max(MAX_PROJECT_EDITS);
const exportFormat = z.enum([...MODEL_FORMATS, "fit-check-stl", "layout-svg", "backup"]);
const exportRevisionInput = projectRef.extend({
  format: exportFormat,
  thicknessMm: z.number().finite().min(SURFACE_FIT_CHECK_MIN_THICKNESS_MM).max(SURFACE_FIT_CHECK_MAX_THICKNESS_MM).optional()
    .describe(`Surface fit-check thickness in millimeters (${SURFACE_FIT_CHECK_MIN_THICKNESS_MM} to ${SURFACE_FIT_CHECK_MAX_THICKNESS_MM}, default ${SURFACE_FIT_CHECK_DEFAULT_THICKNESS_MM}). Only for fit-check-stl.`),
  fitCheckStyle: surfaceFitCheckStyleSchema.optional()
    .describe("Surface fit-check style: 5 mm tool-outline rings (default outline) or full bin plate (full). Only for fit-check-stl."),
}).refine(
  input => input.format === "fit-check-stl" || (input.thicknessMm === undefined && input.fitCheckStyle === undefined),
  "thicknessMm and fitCheckStyle apply only to fit-check-stl.",
).meta({
  anyOf: [
    { properties: { format: { const: "fit-check-stl" } } },
    { not: { anyOf: [{ required: ["thicknessMm"] }, { required: ["fitCheckStyle"] }] } },
  ],
});
const editTokenSchema = z.uuid().describe("Edit token from begin_edit in this MCP connection.");
const STAGED_EDIT_PLAN_KIND = "edit-batch" as const;
const planIdSchema = z.string().regex(/^plan-[0-9a-f]{64}$/, "Expected a planId returned by stage_svg_bin.")
  .describe("Content-addressed plan ID from stage_svg_bin.");
const editPlanIdSchema = z.string().regex(/^plan-[0-9a-f]{64}$/, "Expected a planId returned by stage_edits.")
  .describe("Content-addressed plan ID from stage_edits (bound to this projectId and base revision).");
const previewTokenSchema = z.string().regex(/^preview-[0-9a-f]{64}$/, "Expected a previewToken returned by apply_edits.")
  .describe("Optional read-only preview token from apply_edits. When supplied, commit_project verifies that the revision, edits, and referenced SVG files still match the preview.");
const svgDigestSchema = z.string().regex(/^[0-9a-f]{64}$/);
const stagedEditPlanSchema = z.strictObject({
  kind: z.literal(STAGED_EDIT_PLAN_KIND),
  version: z.literal(1),
  projectId: projectIdSchema,
  baseRevision: revisionIdSchema,
  edits: editList,
  svgDigests: z.record(svgRefSchema, svgDigestSchema).optional(),
});

async function computeEditPreviewToken(
  projectId: string,
  baseRevision: string,
  edits: readonly ProjectEdit[],
  svgDigests: Readonly<Record<string, string>>,
): Promise<string> {
  const hash = await inputFingerprint({
    kind: "edit-preview",
    version: 1,
    projectId,
    baseRevision,
    edits,
    svgDigests,
  });
  return `preview-${hash}`;
}

export const copyProjectMcpInput = projectRef.extend({
  requestId: requestIdSchema,
  name: projectNameSchema,
  expectedBase: z.null(),
});

const copyProjectInput = copyProjectMcpInput.extend({
  planId: editPlanIdSchema.optional(),
  edits: editList.optional(),
}).refine(input => !(input.planId && input.edits), "Provide either planId or edits, not both.").meta({
  not: { required: ["planId", "edits"] },
});

export const commitProjectMcpInput = z.strictObject({
  requestId: requestIdSchema,
  projectId: projectIdSchema,
  expectedBase: revisionIdSchema,
  edits: editList,
  previewToken: previewTokenSchema.optional(),
  editToken: editTokenSchema.optional(),
});

const commitProjectInput = z.strictObject({
  requestId: requestIdSchema,
  projectId: projectIdSchema,
  expectedBase: revisionIdSchema,
  planId: editPlanIdSchema.optional(),
  edits: editList.optional(),
  previewToken: previewTokenSchema.optional(),
  editToken: editTokenSchema.optional(),
}).refine(
  input => Boolean(input.planId) !== Boolean(input.edits),
  "Provide either planId (from stage_edits) or edits, not both.",
).refine(
  input => !(input.planId && input.previewToken),
  "Do not combine planId with previewToken.",
).meta({
  allOf: [
    { oneOf: [{ required: ["planId"] }, { required: ["edits"] }] },
    { not: { required: ["planId", "previewToken"] } },
  ],
});

const svgBinSourceFields = {
  svg: z.string().min(1).max(MAX_SVG_BYTES).optional()
    .describe("Closed SVG outline document in UTF-8 text. Prefer svgRef when the file is already in the library folder."),
  svgRef: svgRefSchema.optional(),
  widthMm: z.number().finite().positive().optional()
    .describe("Real artwork width in millimeters when the SVG lacks physical units."),
  options: svgBinOptionsSchema
    .describe("Pocket depth, optional seated height, clearance, finger access, and Gridfinity sizing options."),
};

const stageSvgBinInput = z.strictObject(svgBinSourceFields)
  .refine(input => Boolean(input.svg) !== Boolean(input.svgRef), "Provide either svg or svgRef, not both.")
  .meta({ oneOf: [{ required: ["svg"] }, { required: ["svgRef"] }] });

const previewSvgBinInput = z.strictObject({
  ...svgBinSourceFields,
  includeProject: z.boolean().default(true)
    .describe("Include full editable project JSON in the reply (default true for API v1 compatibility). Set false for a read-only sizing summary, or use stage_svg_bin for compact planId handoff."),
}).refine(input => Boolean(input.svg) !== Boolean(input.svgRef), "Provide either svg or svgRef, not both.")
  .meta({ oneOf: [{ required: ["svg"] }, { required: ["svgRef"] }] });

const WINDOWS_RESERVED_NAME_RE = /^(?:[cC][oO][nN]|[pP][rR][nN]|[aA][uU][xX]|[nN][uU][lL]|[cC][oO][mM][1-9]|[lL][pP][tT][1-9]) *(?:\.|$)/;
const RESERVED_POCKETRY_PREFIX_RE = /^[pP][oO][cC][kK][eE][tT][rR][yY]-/;
const EXPORTED_OVERLAY_PHOTO_RE = /^[pP][oO][cC][kK][eE][tT][rR][yY]-[eE][xX][pP][oO][rR][tT]-(?:[a-zA-Z0-9](?:[a-zA-Z0-9-]{0,46}[a-zA-Z0-9])?-)?[0-9a-fA-F]{8}(?:-[0-9a-fA-F]{4}){3}-[0-9a-fA-F]{12}\.(?:[pP][nN][gG]|[jJ][pP][eE]?[gG])$/;

const photoRefSchema = z.string()
  .regex(/^[a-zA-Z0-9][a-zA-Z0-9 _.-]{0,120}\.(?:[jJ][pP][eE]?[gG]|[pP][nN][gG]|[wW][eE][bB][pP])$/, "Expected a single photo filename without paths.")
  .refine(
    value => !value.includes("..") && !WINDOWS_RESERVED_NAME_RE.test(value) && !EXPORTED_OVERLAY_PHOTO_RE.test(value),
    "Paths, reserved device names, and generated export overlays are not allowed.",
  )
  .meta({ not: { pattern: `\\.\\.|${WINDOWS_RESERVED_NAME_RE.source}|${EXPORTED_OVERLAY_PHOTO_RE.source}` } })
  .describe("Root photo filename.");

const saveSvgNameSchema = z.string()
  .regex(/^[a-zA-Z0-9][a-zA-Z0-9 _.-]{0,120}\.[sS][vV][gG]$/, "Expected a single .svg filename without paths.")
  .refine(
    value => !value.includes("..") && !WINDOWS_RESERVED_NAME_RE.test(value) && !RESERVED_POCKETRY_PREFIX_RE.test(value),
    "Paths, reserved device names, and the pocketry- prefix are not allowed.",
  )
  .meta({ not: { pattern: `\\.\\.|${WINDOWS_RESERVED_NAME_RE.source}|${RESERVED_POCKETRY_PREFIX_RE.source}` } })
  .describe("New root .svg filename (non-overwriting; no pocketry- prefix).");

const pointPxSchema = z.strictObject({
  x: z.number().finite().min(0).max(TRACE_PHOTO_MAX_SIDE),
  y: z.number().finite().min(0).max(TRACE_PHOTO_MAX_SIDE),
});

const calibrationOverrideSchema = z.discriminatedUnion("kind", [
  z.strictObject({
    kind: z.literal("paper-corners"),
    paper: z.enum(["a4", "letter"]),
    corners: z.array(pointPxSchema).length(4).describe("4 clockwise TL,TR,BR,BL corners."),
    orientation: z.enum(["portrait", "landscape"]).optional(),
  }),
  z.strictObject({
    kind: z.literal("manual-ruler"),
    startPx: pointPxSchema,
    endPx: pointPxSchema,
    lengthMm: z.number().finite().positive().max(2000),
  }),
]).describe("In uncalibrated workingSizePx.");

const roiPxSchema = z.strictObject({
  x: z.number().finite().min(0).max(TRACE_PHOTO_MAX_SIDE),
  y: z.number().finite().min(0).max(TRACE_PHOTO_MAX_SIDE),
  width: z.number().finite().min(16).max(TRACE_PHOTO_MAX_SIDE),
  height: z.number().finite().min(16).max(TRACE_PHOTO_MAX_SIDE),
}).describe("Crop in workingSizePx.");

const inspectPhotoInputSchema = z.strictObject({
  photoRef: photoRefSchema,
  calibrationOverride: calibrationOverrideSchema.optional(),
  includeOverlayImage: z.boolean().optional().describe("MCP only: inline JPEG (<=512 KiB)."),
});

const tracePhotoInputSchema = z.strictObject({
  photoRef: photoRefSchema,
  roi: roiPxSchema.optional(),
  calibrationOverride: calibrationOverrideSchema.optional(),
  boundary: z.enum(["auto", "teed", "color"]).optional().describe("auto uses teed on light paper unless includeInteriorHoles."),
  highDetail: z.boolean().optional().describe("768 px TEED graph (TEED only)."),
  sensitivity: z.number().finite().min(0).max(255).optional().describe("0-255; 128=auto."),
  includeInteriorHoles: z.boolean().optional(),
  marginMm: z.number().finite().min(0).max(5).optional().describe("Outward offset mm."),
  annotateVertices: z.boolean().optional().describe("Draw grid + vertex indices on zoomed overlay."),
  includeVertices: z.boolean().optional().describe("Include working-px contour vertex rings."),
  saveSvgName: saveSvgNameSchema.optional(),
  includeOverlayImage: z.boolean().optional().describe("MCP only: inline JPEG (<=512 KiB)."),
}).refine(
  input => !(input.highDetail === true && (input.boundary === "color" || (input.includeInteriorHoles === true && input.boundary !== "teed"))),
  "highDetail requires TEED boundary detection (not boundary:\"color\" or auto with includeInteriorHoles).",
).meta({
  not: {
    allOf: [
      { required: ["highDetail"], properties: { highDetail: { const: true } } },
      {
        anyOf: [
          { required: ["boundary"], properties: { boundary: { const: "color" } } },
          {
            required: ["includeInteriorHoles"],
            properties: { includeInteriorHoles: { const: true } },
            not: { required: ["boundary"], properties: { boundary: { const: "teed" } } },
          },
        ],
      },
    ],
  },
});

const contourIdxSchema = z.number().int().min(0).max(MAX_CONTOUR_SHAPES - 1);
const holeIdxSchema = z.number().int().min(0).max(63).optional();
const vertexIdxSchema = z.number().int().min(0).max(19_999);

const contourEditSchema = z.discriminatedUnion("type", [
  z.strictObject({
    type: z.literal("replace_span"),
    contourIndex: contourIdxSchema,
    holeIndex: holeIdxSchema,
    fromIndex: vertexIdxSchema,
    toIndex: vertexIdxSchema,
    points: z.array(pointPxSchema).max(256),
  }),
  z.strictObject({
    type: z.literal("delete_vertices"),
    contourIndex: contourIdxSchema,
    holeIndex: holeIdxSchema,
    indices: z.array(vertexIdxSchema).min(1).max(256),
  }),
  z.strictObject({
    type: z.literal("move_vertex"),
    contourIndex: contourIdxSchema,
    holeIndex: holeIdxSchema,
    index: vertexIdxSchema,
    point: pointPxSchema,
  }),
  z.strictObject({
    type: z.literal("insert_vertex"),
    contourIndex: contourIdxSchema,
    holeIndex: holeIdxSchema,
    afterIndex: vertexIdxSchema,
    point: pointPxSchema,
  }),
  z.strictObject({
    type: z.literal("add_contour"),
    points: z.array(pointPxSchema).min(3).max(512),
    role: z.enum(["pocket", "hole"]).optional(),
  }),
  z.strictObject({
    type: z.literal("remove_contour"),
    contourIndex: contourIdxSchema,
    holeIndex: holeIdxSchema,
  }),
  z.strictObject({
    type: z.literal("set_contour_role"),
    contourIndex: contourIdxSchema,
    holeIndex: holeIdxSchema,
    role: z.enum(["pocket", "hole"]),
  }),
  z.strictObject({
    type: z.literal("apply_symmetry"),
    contourIndex: contourIdxSchema,
    side: z.enum(["left", "right", "average"]).optional(),
    axis: z.strictObject({ start: pointPxSchema, end: pointPxSchema }).optional(),
    alignUpright: z.boolean().optional(),
  }),
  z.strictObject({
    type: z.literal("simplify"),
    contourIndex: contourIdxSchema.optional(),
    toleranceMm: z.number().finite().positive().max(5),
  }),
]);

const inlineContourPointSchema = z.strictObject({
  i: z.number().int().min(0).optional(),
  x: z.number().finite(),
  y: z.number().finite(),
});

const inlineContourSchema = z.strictObject({
  contourIndex: contourIdxSchema.optional(),
  outer: z.array(inlineContourPointSchema).min(3).max(4096),
  holes: z.array(z.array(inlineContourPointSchema).min(3).max(4096)).max(MAX_CONTOUR_HOLES).optional(),
});

const editTraceOutlineFields = z.strictObject({
  svgRef: svgRefSchema.optional(),
  contours: z.array(inlineContourSchema).min(1).max(MAX_CONTOUR_SHAPES).optional(),
  workingSizePx: z.strictObject({
    width: z.number().int().min(16).max(TRACE_PHOTO_MAX_SIDE),
    height: z.number().int().min(16).max(TRACE_PHOTO_MAX_SIDE),
  }).optional(),
  mmPerPx: z.number().finite().positive().max(100).optional(),
  photoRef: photoRefSchema.optional(),
  roi: roiPxSchema.optional(),
  viewCropPx: roiPxSchema.optional().describe("Working-px sub-crop for zoomed overlay."),
  calibrationOverride: calibrationOverrideSchema.optional(),
  edits: z.array(contourEditSchema).max(MAX_CONTOUR_EDITS),
  annotateVertices: z.boolean().optional().describe("Default true when edits non-empty; false when edits empty."),
  includeVertices: z.boolean().optional(),
  saveSvgName: saveSvgNameSchema.optional(),
  replaceSvg: z.strictObject({
    svgRef: saveSvgNameSchema,
    expectedSha256: z.string().regex(/^[0-9a-fA-F]{64}$/),
  }).optional(),
  includeOverlayImage: z.boolean().optional().describe("MCP only: inline JPEG (<=512 KiB)."),
}).refine(
  input => Boolean(input.svgRef) !== Boolean(input.contours),
  "Provide either svgRef or contours, not both.",
).refine(
  input => !(input.saveSvgName && input.replaceSvg),
  "Provide at most one of saveSvgName or replaceSvg.",
).refine(
  input => !input.replaceSvg || input.svgRef === input.replaceSvg.svgRef,
  "Replacement requires the same source svgRef. Save inline contours under a new name first.",
).meta({
  allOf: [
    { oneOf: [{ required: ["svgRef"] }, { required: ["contours"] }] },
    { not: { required: ["saveSvgName", "replaceSvg"] } },
    { not: { required: ["contours", "replaceSvg"] } },
  ],
});

const editTraceOutlineInputSchema = z.preprocess((raw, ctx) => {
  if (raw && typeof raw === "object" && !withinContourInputBudget(
    "contours" in raw ? raw.contours : undefined, "edits" in raw ? raw.edits : undefined,
  )) {
    ctx.addIssue({ code: "custom", message: `Contour input exceeds shape, edit or aggregate vertex limits (${MAX_CONTOUR_VERTICES} vertices).` });
    return z.NEVER;
  }
  return raw;
}, editTraceOutlineFields);

const importProjectInput = z.strictObject({
  name: projectNameSchema,
  requestId: requestIdSchema,
  expectedBase: z.null(),
  document: z.record(z.string(), z.unknown()).optional()
    .describe("Contents of an editable Pocketry project backup."),
  planId: planIdSchema.optional(),
}).refine(input => Boolean(input.document) !== Boolean(input.planId), "Provide either document or planId, not both.")
  .meta({ oneOf: [{ required: ["document"] }, { required: ["planId"] }] });

function checkLayoutSize(project: ProjectDoc) {
  if (project.cutouts.length + project.fingerHoles.length + project.spec.surfaceTexts.length > MAX_LAYOUT_OBJECTS) {
    throw new LibraryError("resource-limit", `Automation supports up to ${MAX_LAYOUT_OBJECTS} placed objects for layout checks and model exports.`);
  }
}

function validationFor(project: ProjectDoc) {
  checkLayoutSize(project);
  const issues = projectLayoutIssues(project);
  return {
    ok: !issues.some(issue => issue.severity === "error"),
    issueCount: issues.length,
    issues: issues.slice(0, 50),
  };
}

function summarize(doc: ProjectDoc) {
  return {
    name: doc.name ?? null,
    schemaVersion: doc.schemaVersion,
    dimensionsMm: binDimensionsMm(doc.spec),
    fill: doc.spec.fill,
    compartments: doc.spec.compartments,
    shapes: doc.shapes.length,
    pockets: doc.cutouts.length,
    fingerAccess: doc.fingerHoles.length,
    labels: doc.spec.surfaceTexts.length,
    historySteps: doc.history?.stack.length ?? 0,
  };
}

function describeEditChanges(before: ProjectDoc, after: ProjectDoc, adjustedPocketIds: readonly string[]) {
  const beforePocketIds = new Set(before.cutouts.map(cutout => cutout.id));
  const beforeFingerIds = new Set(before.fingerHoles.map(hole => hole.id));
  const beforeLabelIds = new Set(before.spec.surfaceTexts.map(label => label.id));
  const created = {
    pocketIds: after.cutouts.filter(cutout => !beforePocketIds.has(cutout.id)).map(cutout => cutout.id),
    fingerIds: after.fingerHoles.filter(hole => !beforeFingerIds.has(hole.id)).map(hole => hole.id),
    labelIds: after.spec.surfaceTexts.filter(label => !beforeLabelIds.has(label.id)).map(label => label.id),
  };

  const adjustedSet = new Set(adjustedPocketIds);
  const adjustedPockets = after.cutouts.flatMap(cutout => {
    if (!adjustedSet.has(cutout.id)) return [];
    return [{
      id: cutout.id,
      ...(cutout.split ? { splitDepths: cutout.split.depths } : { depth: cutout.depth }),
    }];
  });

  return {
    created,
    ...(adjustedPockets.length > 0 ? { adjustedPockets } : {}),
  };
}

/** Token-efficient, vertex-free object inventory and physical bin envelope. */
function summarizeLayout(doc: ProjectDoc) {
  const { spec } = doc;
  const wallMm = binWallThicknessMm(spec);
  const shapesById = new Map(doc.shapes.map(shape => [shape.id, shape]));
  const outerMm = binDimensionsMm(spec);
  const defaultFloorMm = defaultPocketFloorThicknessMm(spec);
  const tabSurfaces = labelTabSurfaces(spec);
  const resolvedTabSurfaces = tabSurfaces.map(surface => {
    const area = labelTabWritingArea(spec, surface, 0);
    const bounds = area && area.bounds.maxX - area.bounds.minX > 1e-6 && area.bounds.maxY - area.bounds.minY > 1e-6
      ? area.bounds
      : null;
    return {
      key: surface.key,
      topZMm: roundMm(surface.z),
      textRotationDeg: surface.textRotationDeg,
      writableBoundsMm: bounds
        ? {
            minX: roundMm(bounds.minX),
            maxX: roundMm(bounds.maxX),
            minY: roundMm(bounds.minY),
            maxY: roundMm(bounds.maxY),
          }
        : null,
    };
  });
  const activeSnap = activeSnapLabelSettings(spec);
  let remainingObbPoints = MAX_LAYOUT_OBB_TOTAL_POINTS;
  return {
    envelope: {
      outerMm,
      footprintKind: spec.footprint.kind,
      ...(spec.footprint.kind === "custom" ? { cells: spec.footprint.cells } : {}),
      interiorMm: spec.footprint.kind === "rectangle"
        ? {
            widthMm: roundMm(Math.max(0, binWidthMm(spec) - 2 * wallMm)),
            lengthMm: roundMm(Math.max(0, binLengthMm(spec) - 2 * wallMm)),
          }
        : null,
      grid: {
        x: spec.gridX,
        y: spec.gridY,
        pitch: spec.gridPitch,
        heightUnits: spec.heightUnits,
        ...(spec.arbitrarySizeMm ? { arbitrarySizeMm: spec.arbitrarySizeMm } : {}),
      },
      bottom: spec.pegBottom ? "peg" : spec.flatBottom ? "flat" : "gridfinity",
      magnetHoles: spec.magnetHoles,
      ...(spec.magnetStyle ? { magnetStyle: spec.magnetStyle } : {}),
      screwHoles: spec.screwHoles,
      magnetCrushRibs: spec.magnetCrushRibs,
      lip: spec.lip,
      lipIntrusionMm: spec.lip === "standard" ? roundMm(STACKING_LIP_DEPTH - D_WALL) : 0,
      wallThicknessMm: roundMm(wallMm),
      ...(spec.wallSlant ? { wallSlant: spec.wallSlant } : {}),
      fill: spec.fill,
      fillHeightPercent: spec.fillHeightPercent ?? 100,
      adjustFixedPocketDepths: spec.adjustFixedPocketDepths,
      infillTopZMm: roundMm(infillTopZ(spec)),
      baseHeightMm: roundMm(Math.min(BASE_HEIGHT, binHeightMm(spec.heightUnits))),
      defaultPocketFloorMm: roundMm(defaultFloorMm),
      compartments: {
        ...spec.compartments,
        ...(spec.fill === "solid" ? { dormant: true } : {}),
      },
      ...(spec.labelTab ? { labelTab: spec.labelTab } : {}),
      ...(resolvedTabSurfaces.length ? { labelTabSurfaces: resolvedTabSurfaces } : {}),
      ...(activeSnap ? {
        snapLabels: {
          enabled: true,
          face: activeSnapLabelFace(activeSnap) ? "expanded" : "flush",
          labelCount: activeSnap.labels.length,
          tabKeys: snapLabelTabKeys(activeSnap, tabSurfaces),
        },
      } : {}),
      ...(spec.textColor ? { textColor: spec.textColor } : {}),
    },
    shapes: doc.shapes.map(shape => {
      let outerCount = 0;
      let holeCount = 0;
      for (const part of shape.outlineMm) {
        outerCount += part.outer.length;
        holeCount += part.holes.length;
      }
      let obbMm: { width: number; length: number; angleDeg: number } | undefined;
      if (outerCount > 0 && outerCount <= MAX_LAYOUT_OBB_SHAPE_POINTS && outerCount <= remainingObbPoints) {
        remainingObbPoints -= outerCount;
        const obb = minAreaObb(shape.outlineMm.flatMap(part => part.outer));
        obbMm = { width: roundMm(obb.widthMm), length: roundMm(obb.heightMm), angleDeg: roundMm(obb.angleDeg) };
      }
      return {
        id: shape.id,
        name: shape.name,
        sizeMm: {
          width: roundMm(shape.bboxMm.maxX - shape.bboxMm.minX),
          length: roundMm(shape.bboxMm.maxY - shape.bboxMm.minY),
        },
        ...(obbMm ? { obbMm } : {}),
        pointCount: shape.pointCount,
        ...(holeCount ? { holeCount } : {}),
        ...(shape.traceMarginMm !== undefined ? { traceMarginMm: shape.traceMarginMm } : {}),
      };
    }),
    pockets: doc.cutouts.map(cutout => {
      const shape = shapesById.get(cutout.shapeId);
      const activeDepths = pocketDepths(cutout);
      const requestedCornerRoundMm = roundMm(cutout.cornerRoundMm);
      const effectiveCornerRoundMm = cutout.profileBottom ? 0 : requestedCornerRoundMm;
      const requestedTopFilletMm = roundMm(cutout.topFilletMm);
      const effectiveTopFilletMm = roundMm(effectivePocketTopFilletMm(spec, cutout, shape));
      const requestedBottomFilletMm = roundMm(cutout.bottomFilletMm);
      const effectiveBottomFilletMm = roundMm(effectivePocketBottomFilletMm(spec, cutout, shape));
      const sectionShapes = pocketSectionOutlines(cutout, shape);
      const resolvedDepths = activeDepths.map((depth, index) => {
        const sectionShape = sectionShapes[index];
        const resolved = sectionShape ? resolvePlacedPocketDepth(spec, depth, sectionShape, cutout) : null;
        const sectionBottomFilletMm = roundMm(effectivePocketSectionBottomFilletMm(spec, cutout, depth, sectionShape));
        return {
          depth,
          resolvedDepthMm: resolved?.depthMm != null ? roundMm(resolved.depthMm) : null,
          floorZMm: resolved?.floorZ != null ? roundMm(resolved.floorZ) : null,
          ...(activeDepths.length > 1 && (sectionBottomFilletMm > 0 || requestedBottomFilletMm > 0)
            ? {
                bottomFilletMm: sectionBottomFilletMm,
                ...(sectionBottomFilletMm !== requestedBottomFilletMm ? { requestedBottomFilletMm } : {}),
              }
            : {}),
        };
      });
      const single = resolvedDepths.length === 1 ? resolvedDepths[0] : null;
      let boundsMm: { minX: number; maxX: number; minY: number; maxY: number } | undefined;
      if (shape) {
        let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
        for (const part of pocketOccupiedOutline(shape, cutout, spec)) {
          const b = ringBounds(part.outer);
          if (!b) continue;
          if (b.minX < minX) minX = b.minX;
          if (b.minY < minY) minY = b.minY;
          if (b.maxX > maxX) maxX = b.maxX;
          if (b.maxY > maxY) maxY = b.maxY;
        }
        if (Number.isFinite(minX)) {
          const allowance = pocketLayoutAllowanceMm(cutout);
          boundsMm = {
            minX: roundMm(minX - allowance),
            maxX: roundMm(maxX + allowance),
            minY: roundMm(minY - allowance),
            maxY: roundMm(maxY + allowance),
          };
        }
      }
      return {
        id: cutout.id,
        ...(cutout.name ? { name: cutout.name } : {}),
        shapeId: cutout.shapeId,
        role: cutout.role ?? "pocket",
        positionMm: { x: roundMm(cutout.position.x), y: roundMm(cutout.position.y) },
        rotationDeg: roundMm(cutout.rotationDeg),
        ...(cutout.mirrored ? { mirrored: true } : {}),
        ...(boundsMm ? { boundsMm } : {}),
        clearanceMm: cutout.clearanceMm,
        ...(effectiveCornerRoundMm > 0 || requestedCornerRoundMm > 0 ? {
          cornerRoundMm: effectiveCornerRoundMm,
          ...(effectiveCornerRoundMm !== requestedCornerRoundMm ? { requestedCornerRoundMm } : {}),
        } : {}),
        ...(effectiveTopFilletMm > 0 || requestedTopFilletMm > 0 ? {
          topFilletMm: effectiveTopFilletMm,
          ...(effectiveTopFilletMm !== requestedTopFilletMm ? { requestedTopFilletMm } : {}),
        } : {}),
        ...(effectiveBottomFilletMm > 0 || requestedBottomFilletMm > 0 ? {
          bottomFilletMm: effectiveBottomFilletMm,
          ...(effectiveBottomFilletMm !== requestedBottomFilletMm ? { requestedBottomFilletMm } : {}),
        } : {}),
        ...(single
          ? {
              depth: single.depth,
              resolvedDepthMm: single.resolvedDepthMm,
              floorZMm: single.floorZMm,
            }
          : { splitSections: resolvedDepths }),
        ...(cutout.depthPending ? { depthPending: true } : {}),
        ...(cutout.profileBottom ? { hasProfileBottom: true } : {}),
        ...(cutout.tilt && (cutout.tilt.xDeg || cutout.tilt.yDeg) ? { tiltDeg: { x: roundMm(cutout.tilt.xDeg), y: roundMm(cutout.tilt.yDeg) } } : {}),
        ...(cutout.colorCoverage ? { colorCoverage: cutout.colorCoverage } : {}),
        ...(cutout.placementGroup ? { placementGroupId: cutout.placementGroup.id } : {}),
      };
    }),
    fingerAccess: doc.fingerHoles.map(hole => {
      const effectiveDepthMm = roundMm(effectiveFingerHoleDepthMm(hole));
      const requestedDepthMm = roundMm(hole.depthMm);
      const effectiveTopFilletMm = roundMm(effectiveFingerHoleTopFilletMm(hole));
      const requestedTopFilletMm = roundMm(hole.topFilletMm);
      const flatBottom = hasFlatFingerHoleBottom(hole);
      const effectiveBottomFilletMm = flatBottom ? roundMm(effectiveFingerHoleBottomFilletMm(hole)) : 0;
      const requestedBottomFilletMm = roundMm(hole.bottomFilletMm);
      return {
        id: hole.id,
        ...(hole.name ? { name: hole.name } : {}),
        kind: hole.kind,
        centerMm: { x: roundMm(hole.center.x), y: roundMm(hole.center.y) },
        diameterMm: hole.diameterMm,
        depthMm: effectiveDepthMm,
        ...(effectiveDepthMm !== requestedDepthMm ? { requestedDepthMm } : {}),
        ...(hole.lengthMm !== undefined ? { lengthMm: hole.lengthMm } : {}),
        ...(hole.rotationDeg ? { rotationDeg: roundMm(hole.rotationDeg) } : {}),
        ...(effectiveTopFilletMm > 0 || requestedTopFilletMm > 0 ? {
          topFilletMm: effectiveTopFilletMm,
          ...(effectiveTopFilletMm !== requestedTopFilletMm ? { requestedTopFilletMm } : {}),
        } : {}),
        ...(effectiveBottomFilletMm > 0 || requestedBottomFilletMm > 0 ? {
          bottomFilletMm: effectiveBottomFilletMm,
          ...(effectiveBottomFilletMm !== requestedBottomFilletMm ? { requestedBottomFilletMm } : {}),
        } : {}),
        ...(hole.placementGroup ? { placementGroupId: hole.placementGroup.id } : {}),
      };
    }),
    labels: spec.surfaceTexts.map(label => ({
      id: label.id,
      ...(label.name ? { name: label.name } : {}),
      text: label.text,
      surface: surfaceTextSurface(spec, label),
      positionMm: { x: roundMm(label.position.x), y: roundMm(label.position.y) },
      font: typeof label.font === "string" ? label.font : label.font.name,
      style: label.style ?? "raised",
      sizeMm: label.sizeMm,
      heightMm: label.heightMm,
      ...(label.rotationDeg ? { rotationDeg: roundMm(label.rotationDeg) } : {}),
      ...(label.symbol ? { symbol: label.symbol } : {}),
      ...(label.symbolRotationDeg !== undefined ? { symbolRotationDeg: roundMm(label.symbolRotationDeg) } : {}),
      ...(label.symbolSizeMm !== undefined ? { symbolSizeMm: label.symbolSizeMm } : {}),
      ...(label.symbolGapMm !== undefined ? { symbolGapMm: label.symbolGapMm } : {}),
    })),
    materials: doc.materials ?? null,
  };
}

function tool<S extends z.ZodType, Output>(
  schema: S, description: string, readOnly: boolean,
  run: (input: z.output<S>, signal: AbortSignal) => Output | Promise<Output>,
) {
  return {
    description,
    readOnly,
    schema,
    async execute(input: unknown, signal: AbortSignal) {
      const parsed = schema.safeParse(input);
      if (!parsed.success) throw new LibraryError("validation", "Invalid command arguments.", {
        issues: parsed.error.issues.slice(0, 25).map(issue => ({ path: issue.path, message: issue.message })),
      });
      checkCancellation(signal);
      return await run(parsed.data, signal);
    },
  };
}

/** Both transports call these same typed definitions and validated operations. */
export class AutomationService {
  private readonly workspace: AutomationWorkspace;
  private readonly compute: AutomationCompute;

  constructor(private readonly library: ConnectedLibrary, private readonly artifacts: AutomationArtifacts,
    private readonly locks: ProjectEditLocks, workspace?: AutomationWorkspace, compute?: AutomationCompute) {
    this.workspace = workspace ?? memoryWorkspace();
    this.compute = compute ?? inlineCompute();
  }

  readonly commands = {
    capabilities: tool(z.strictObject({}), "Discover local Pocketry commands and versions.", true, () => ({
      apiVersion: AUTOMATION_VERSION,
      folderFormat: FOLDER_FORMAT_VERSION,
      projectSchemaVersion: PROJECT_SCHEMA_VERSION,
      reads: "completed named folder revisions",
      readDetails: [...readDetails],
      edits: projectEditSchema.options.map(option => option.shape.type.value),
      editing: { lock: "per-project", sessionTools: ["begin_edit", "end_edit"], sessionTransport: "mcp" },
      exportFormats: exportFormat.options,
      limits: {
        ...FOLDER_LIMITS, edits: MAX_PROJECT_EDITS, page: 100, detailBytes: MAX_DETAIL_BYTES,
        svgBytes: MAX_SVG_BYTES, stagedPlans: MAX_STAGED_PLANS, cachedOverlays: MAX_CACHED_OVERLAYS,
        exportTimeoutMs: EXPORT_TIMEOUT_MS,
        previewTimeoutMs: PREVIEW_TIMEOUT_MS, traceTimeoutMs: TRACE_TIMEOUT_MS,
        photoBytes: TRACE_PHOTO_MAX_BYTES, photoMaxPixels: TRACE_PHOTO_MAX_PIXELS, photoMaxSidePx: TRACE_PHOTO_MAX_SIDE,
        layoutObjects: MAX_LAYOUT_OBJECTS,
      },
    })),
    list_projects: tool(z.strictObject({
      after: projectIdSchema.optional(),
      limit: z.number().int().min(1).max(100).default(25),
    }), "List projects in project-ID order. Use nextAfter as the next page’s after token.", true, async ({ after, limit }) => {
      const projects = (await this.library.list()).filter(project => after === undefined || project.projectId > after);
      const page = projects.slice(0, limit);
      return { projects: page, nextAfter: projects.length > limit ? page.at(-1)!.projectId : null };
    }),
    list_imports: tool(z.strictObject({}),
      "List root .svg outlines (imports[].name -> svgRef) and root photos (photos[].filename -> photoRef) inside the connected library folder.",
      true, async () => {
        const [svgList, photoList] = await Promise.all([
          this.workspace.listSvgImports(),
          this.workspace.listPhotos ? this.workspace.listPhotos() : Promise.resolve({ photos: [], truncated: false }),
        ]);
        return {
          imports: svgList.imports,
          photos: photoList.photos,
          truncated: svgList.truncated || photoList.truncated,
        };
      }),
    inspect_photo: tool(inspectPhotoInputSchema,
      "Inspect a library photo: EXIF-orient, calibrate/rectify, write a gridded diagnostic overlay PNG (includeOverlayImage attaches inline JPEG <= 512 KiB).",
      false, async ({ photoRef, calibrationOverride, includeOverlayImage }, signal) => {
        if (!this.workspace.readPhoto) {
          throw new LibraryError("storage", "Photo inspection requires a connected local library folder.");
        }
        if (!this.compute.inspectPhoto) {
          throw new LibraryError("storage", "Photo inspection requires a configured trace compute runner.");
        }
        const loaded = await this.workspace.readPhoto(photoRef, TRACE_PHOTO_MAX_BYTES);
        checkCancellation(signal);
        const inspected = await this.compute.inspectPhoto({
          photoBytes: loaded.bytes,
          calibrationOverride: calibrationOverride as CalibrationOverride | undefined,
          includeInlineJpeg: Boolean(includeOverlayImage),
        }, signal);
        checkCancellation(signal);
        const overlayPath = await this.writeOverlayArtifact(inspected.overlayPng, signal);
        const overlayArtifact = {
          path: overlayPath,
          bytes: inspected.overlayPng.byteLength,
          sha256: await digest(inspected.overlayPng),
          mimeType: "image/png" as const,
        };
        const response: Record<string, unknown> = {
          photoRef,
          sourceSha256: inspected.sourceSha256,
          format: inspected.format,
          orientation: inspected.orientation,
          originalSizePx: inspected.originalSizePx,
          workingSizePx: inspected.workingSizePx,
          rectified: inspected.rectified,
          calibrationStatus: inspected.calibrationStatus,
          mmPerPx: inspected.mmPerPx,
          ...(inspected.paper ? { paper: inspected.paper } : {}),
          ...(inspected.template ? { template: inspected.template } : {}),
          ...(inspected.paperBounds ? { paperBounds: inspected.paperBounds } : {}),
          ...(inspected.defaultSafeRoi ? { defaultSafeRoi: inspected.defaultSafeRoi } : {}),
          ...(inspected.detectedPaperCorners ? { detectedPaperCorners: inspected.detectedPaperCorners } : {}),
          warnings: inspected.warnings,
          overlayArtifact,
        };
        if (includeOverlayImage && inspected.inlineOverlayJpegBase64) {
          return withMcpImages(response, [{ data: inspected.inlineOverlayJpegBase64, mimeType: "image/jpeg" }]);
        }
        return response;
      }),
    trace_photo: tool(tracePhotoInputSchema,
      "Trace a calibrated photo ROI, write an ROI-zoomed contour overlay PNG (annotateVertices/includeVertices for editing; includeOverlayImage for inline JPEG), and optionally save a new .svg.",
      false, async ({
        photoRef, roi, calibrationOverride, boundary, highDetail, sensitivity,
        includeInteriorHoles, marginMm, annotateVertices, includeVertices, saveSvgName, includeOverlayImage,
      }, signal) => {
        if (!this.workspace.readPhoto) {
          throw new LibraryError("storage", "Photo tracing requires a connected local library folder.");
        }
        if (!this.compute.tracePhoto) {
          throw new LibraryError("storage", "Photo tracing requires a configured trace compute runner.");
        }
        if (saveSvgName) {
          if (RESERVED_POCKETRY_PREFIX_RE.test(saveSvgName)) {
            throw new LibraryError("validation", "saveSvgName must not start with the reserved pocketry- prefix.");
          }
          if (!this.workspace.writeSvgImport) {
            throw new LibraryError("storage", "Saving traced SVGs requires a writable local library folder.");
          }
          if (this.workspace.svgImportExists && await this.workspace.svgImportExists(saveSvgName)) {
            throw new LibraryError(
              "conflict",
              `An SVG file named "${saveSvgName}" already exists in the library folder. Choose a different saveSvgName.`,
              { svgRef: saveSvgName },
            );
          }
        }
        const loaded = await this.workspace.readPhoto(photoRef, TRACE_PHOTO_MAX_BYTES);
        checkCancellation(signal);
        const traced = await this.compute.tracePhoto({
          photoBytes: loaded.bytes,
          roi,
          calibrationOverride: calibrationOverride as CalibrationOverride | undefined,
          boundary,
          highDetail,
          sensitivity,
          includeInteriorHoles,
          marginMm,
          annotateVertices,
          includeVertices,
          includeInlineJpeg: Boolean(includeOverlayImage),
        }, signal);
        checkCancellation(signal);
        const overlayPath = await this.writeOverlayArtifact(traced.overlayPng, signal);
        const overlayArtifact = {
          path: overlayPath,
          bytes: traced.overlayPng.byteLength,
          sha256: await digest(traced.overlayPng),
          mimeType: "image/png" as const,
        };
        let savedSvg: { svgRef: string; path: string; bytes: number; sha256: string } | undefined;
        if (saveSvgName && this.workspace.writeSvgImport) {
          try {
            checkCancellation(signal);
            const svgBytes = encode(traced.svgText);
            const svgPath = await this.workspace.writeSvgImport(saveSvgName, svgBytes, MAX_SVG_BYTES);
            savedSvg = {
              svgRef: saveSvgName,
              path: svgPath,
              bytes: svgBytes.byteLength,
              sha256: await digest(svgBytes),
            };
          } catch (error) {
            await this.artifacts.remove?.(overlayPath).catch(() => {});
            if (signal.aborted || (error instanceof Error && error.name === "AbortError")) {
              throw new CommandError("cancelled", "The command stopped before its next operation.");
            }
            throw error;
          }
        }
        const response: Record<string, unknown> = {
          photoRef,
          sourceSha256: traced.sourceSha256,
          format: traced.format,
          orientation: traced.orientation,
          workingSizePx: traced.workingSizePx,
          roi: traced.roi,
          ...(traced.overlayCropPx ? { overlayCropPx: traced.overlayCropPx } : {}),
          calibrationStatus: traced.calibrationStatus,
          mmPerPx: traced.mmPerPx,
          detector: traced.detector,
          outlineSummary: traced.outlineSummary,
          ...(traced.contours ? { contours: traced.contours } : {}),
          suspectSegments: traced.suspectSegments,
          inferredOccludedEdge: traced.inferredOccludedEdge,
          estimatedEdgeRegionCount: traced.estimatedEdgeRegionCount,
          warnings: traced.warnings,
          overlayArtifact,
          ...(savedSvg ? { savedSvg } : {}),
        };
        if (includeOverlayImage && traced.inlineOverlayJpegBase64) {
          return withMcpImages(response, [{ data: traced.inlineOverlayJpegBase64, mimeType: "image/jpeg" }]);
        }
        return response;
      }),
    edit_trace_outline: tool(editTraceOutlineInputSchema,
      "Edit a traced outline (replace_span, delete/move/insert vertices, contours, roles, symmetry, simplify), re-render ROI-zoomed photo overlay, and optionally save or CAS-replace an .svg.",
      false, async ({
        svgRef, contours, workingSizePx, mmPerPx, photoRef, roi, viewCropPx, calibrationOverride,
        edits, annotateVertices, includeVertices, saveSvgName, replaceSvg, includeOverlayImage,
      }, signal) => {
        if (!this.compute.editTraceOutline) {
          throw new LibraryError("storage", "Contour editing requires a configured trace compute runner.");
        }
        if (saveSvgName) {
          if (RESERVED_POCKETRY_PREFIX_RE.test(saveSvgName)) {
            throw new LibraryError("validation", "saveSvgName must not start with the reserved pocketry- prefix.");
          }
          if (!this.workspace.writeSvgImport) {
            throw new LibraryError("storage", "Saving edited SVGs requires a writable local library folder.");
          }
          if (this.workspace.svgImportExists && await this.workspace.svgImportExists(saveSvgName)) {
            throw new LibraryError(
              "conflict",
              `An SVG file named "${saveSvgName}" already exists in the library folder. Choose a different saveSvgName or use replaceSvg.`,
              { svgRef: saveSvgName },
            );
          }
        }
        if (replaceSvg) {
          if (RESERVED_POCKETRY_PREFIX_RE.test(replaceSvg.svgRef)) {
            throw new LibraryError("validation", "replaceSvg.svgRef must not start with the reserved pocketry- prefix.");
          }
          if (!this.workspace.replaceSvgImport) {
            throw new LibraryError("storage", "Replacing SVGs requires a writable local library folder.");
          }
        }
        let svgText: string | undefined;
        let sourceSvgSha256: string | undefined;
        if (svgRef) {
          const svgBytes = await this.workspace.readSvgImport(svgRef, MAX_SVG_BYTES);
          if (svgBytes.byteLength > MAX_SVG_BYTES) {
            throw new LibraryError("resource-limit", "The SVG outline exceeds the 2 MiB size limit.");
          }
          sourceSvgSha256 = await digest(svgBytes);
          if (replaceSvg && sourceSvgSha256 !== replaceSvg.expectedSha256.toLowerCase()) {
            throw new LibraryError("conflict", "The source SVG has changed. Reopen the current SVG before replacing it.");
          }
          svgText = decodeSvgBytes(svgBytes);
          checkCancellation(signal);
        }
        let photoBytes: Uint8Array | undefined;
        let resolvedPhotoRef: string | undefined = photoRef;
        if (photoRef) {
          if (!this.workspace.readPhoto) {
            throw new LibraryError("storage", "Photo overlay rendering requires a connected local library folder.");
          }
          const loaded = await this.workspace.readPhoto(photoRef, TRACE_PHOTO_MAX_BYTES);
          photoBytes = loaded.bytes;
          checkCancellation(signal);
        } else if (svgText && this.workspace.listPhotos && this.workspace.readPhoto) {
          const prov = extractSvgPhotoProvenance(svgText);
          if (prov.sourceSha256 && prov.calibration && AUTO_CALIBRATABLE_STATUSES.has(prov.calibration)) {
            const listed = await this.workspace.listPhotos();
            let scannedFiles = 0;
            let scannedBytes = 0;
            for (const candidate of listed.photos) {
              checkCancellation(signal);
              if (scannedFiles >= AUTO_PHOTO_SCAN_MAX_FILES) break;
              if (candidate.bytes > TRACE_PHOTO_MAX_BYTES) continue;
              if (scannedBytes + candidate.bytes > AUTO_PHOTO_SCAN_MAX_BYTES) continue;
              scannedFiles += 1;
              scannedBytes += candidate.bytes;
              try {
                const loaded = await this.workspace.readPhoto(candidate.filename, TRACE_PHOTO_MAX_BYTES);
                if ((await digest(loaded.bytes)) === prov.sourceSha256) {
                  photoBytes = loaded.bytes;
                  resolvedPhotoRef = candidate.filename;
                  break;
                }
              } catch {
                // Ignore unrelated unreadable photos while looking up a matching sourcePhotoSha256.
              }
            }
          }
        }
        const normalizedContours = contours?.map(c => ({
          outer: c.outer.map(p => ({ x: p.x, y: p.y })),
          ...(c.holes ? { holes: c.holes.map(h => h.map(p => ({ x: p.x, y: p.y }))) } : {}),
        }));
        const edited = await this.compute.editTraceOutline({
          svgText,
          contours: normalizedContours,
          workingSizePx,
          mmPerPx,
          photoBytes,
          roi,
          viewCropPx,
          calibrationOverride: calibrationOverride as CalibrationOverride | undefined,
          edits: edits as TraceContourEdit[],
          annotateVertices: annotateVertices ?? (edits.length > 0),
          includeVertices: includeVertices ?? false,
          includeInlineJpeg: Boolean(includeOverlayImage),
        }, signal);
        checkCancellation(signal);
        if ((saveSvgName || replaceSvg) && edited.crossesItself) {
          throw new LibraryError(
            "validation",
            "Cannot save a self-intersecting or touching contour. Preview without saveSvgName/replaceSvg and repair the crossing first.",
          );
        }
        const overlayPath = await this.writeOverlayArtifact(edited.overlayPng, signal);
        const overlayArtifact = {
          path: overlayPath,
          bytes: edited.overlayPng.byteLength,
          sha256: await digest(edited.overlayPng),
          mimeType: "image/png" as const,
        };
        let savedSvg: { svgRef: string; path: string; bytes: number; sha256: string; replaced?: boolean } | undefined;
        if (saveSvgName && this.workspace.writeSvgImport) {
          try {
            checkCancellation(signal);
            const svgBytes = encode(edited.svgText);
            const svgPath = await this.workspace.writeSvgImport(saveSvgName, svgBytes, MAX_SVG_BYTES);
            savedSvg = {
              svgRef: saveSvgName,
              path: svgPath,
              bytes: svgBytes.byteLength,
              sha256: await digest(svgBytes),
            };
          } catch (error) {
            await this.artifacts.remove?.(overlayPath).catch(() => {});
            if (signal.aborted || (error instanceof Error && error.name === "AbortError")) {
              throw new CommandError("cancelled", "The command stopped before its next operation.");
            }
            throw error;
          }
        } else if (replaceSvg && this.workspace.replaceSvgImport) {
          try {
            checkCancellation(signal);
            const svgBytes = encode(edited.svgText);
            const svgPath = await this.workspace.replaceSvgImport(
              replaceSvg.svgRef,
              replaceSvg.expectedSha256,
              svgBytes,
              MAX_SVG_BYTES,
              signal,
            );
            savedSvg = {
              svgRef: replaceSvg.svgRef,
              path: svgPath,
              bytes: svgBytes.byteLength,
              sha256: await digest(svgBytes),
              replaced: true,
            };
          } catch (error) {
            await this.artifacts.remove?.(overlayPath).catch(() => {});
            if (signal.aborted || (error instanceof Error && error.name === "AbortError")) {
              throw new CommandError("cancelled", "The command stopped before its next operation.");
            }
            throw error;
          }
        }
        const response: Record<string, unknown> = {
          ...(svgRef ? { svgRef, sourceSvgSha256 } : {}),
          ...(resolvedPhotoRef ? { photoRef: resolvedPhotoRef } : {}),
          ...(edited.sourcePhotoSha256 ? { sourcePhotoSha256: edited.sourcePhotoSha256 } : {}),
          workingSizePx: edited.workingSizePx,
          roi: edited.roi,
          overlayCropPx: edited.overlayCropPx,
          mmPerPx: edited.mmPerPx,
          outlineSummary: edited.outlineSummary,
          ...(includeVertices && edited.contours ? { contours: edited.contours } : {}),
          crossesItself: edited.crossesItself,
          suspectSegments: edited.suspectSegments,
          warnings: edited.warnings,
          overlayArtifact,
          ...(savedSvg ? { savedSvg } : {}),
        };
        if (encode(JSON.stringify(response)).byteLength > MAX_DETAIL_BYTES) {
          throw new LibraryError("resource-limit", "The edited contour reply exceeds the detail size limit. Pass includeVertices:false or simplify the outline.");
        }
        if (includeOverlayImage && edited.inlineOverlayJpegBase64) {
          return withMcpImages(response, [{ data: edited.inlineOverlayJpegBase64, mimeType: "image/jpeg" }]);
        }
        return response;
      }),
    read_project: tool(targetRef.extend({
      detail: z.enum(readDetails).default("summary"),
    }), "Read a completed revision. Prefer detail:\"layout\" for compact IDs, positions, depths, and bin envelope without polygon vertices.", true,
      async ({ projectId, revision, detail }, signal) => {
        const saved = await this.library.read(projectId, revision);
        checkCancellation(signal);
        if (detail === "layout") checkLayoutSize(saved.doc);
        const summary = summarize(saved.doc);
        const data = detail === "summary"
          ? undefined
          : detail === "layout"
            ? summarizeLayout(saved.doc)
            : detail === "history"
              ? saved.doc.history ?? null
              : {
                  spec: saved.doc.spec, shapes: saved.doc.shapes, cutouts: saved.doc.cutouts,
                  fingerHoles: saved.doc.fingerHoles, materials: saved.doc.materials,
                };
        if (data && encode(JSON.stringify(data)).byteLength > MAX_DETAIL_BYTES) {
          throw new LibraryError("resource-limit", "The requested detail is too large. Export a project backup for this revision.", { projectId, revision: saved.revision });
        }
        return { projectId, revision: saved.revision, summary, ...(detail === "summary" ? {} : { [detail]: data }) };
      }),
    validate_project: tool(targetRef, "Run document and layout checks for a saved revision. Exact solid validation happens during export.", true,
      async ({ projectId, revision }) => {
        const saved = await this.library.read(projectId, revision);
        return { projectId, revision: saved.revision, validation: validationFor(saved.doc) };
      }),
    begin_edit: tool(z.strictObject({ projectId: projectIdSchema }),
      "Start an exclusive edit session for this project. Returns the current revision and an edit token. MCP only.", false,
      async ({ projectId }, signal) => {
        await this.library.assertProjectExists(projectId);
        checkCancellation(signal);
        return this.locks.begin(projectId, async () => {
          const saved = await this.library.read(projectId);
          checkCancellation(signal);
          return { projectId, revision: saved.revision };
        });
      }),
    end_edit: tool(z.strictObject({ projectId: projectIdSchema, editToken: editTokenSchema }),
      "Release this worker’s project edit session. MCP only.", false, ({ projectId, editToken }) => {
        this.locks.end(projectId, editToken);
        return { projectId, released: true };
      }),
    apply_edits: tool(projectRef.extend({
      edits: editList,
      includeLayout: z.boolean().optional().describe("Include post-edit layout (envelope, pocket bounds, tab surfaces, labels)."),
    }), "Read-only preview of a bounded semantic edit batch. Writes nothing. Returns previewToken (or null if invalid) binding revision, edits, and referenced SVG digests for commit_project.", true,
      async ({ projectId, revision, edits, includeLayout }, signal) => {
        const saved = await this.library.read(projectId, revision);
        checkCancellation(signal);
        const { resolvedSvgs, svgDigests } = await this.resolveSvgEdits(edits);
        checkCancellation(signal);
        const result = await this.edit(saved.doc, edits, resolvedSvgs, signal);
        const previewToken = result.validation.ok
          ? await computeEditPreviewToken(projectId, revision, edits, svgDigests)
          : null;
        const layout = includeLayout ? summarizeLayout(result.project) : undefined;
        if (layout && encode(JSON.stringify(layout)).byteLength > MAX_DETAIL_BYTES) {
          throw new LibraryError("resource-limit", "The previewed layout exceeds the response size limit.", { projectId, revision });
        }
        return {
          projectId,
          baseRevision: revision,
          previewToken,
          summary: summarize(result.project),
          ...describeEditChanges(saved.doc, result.project, result.adjustedPocketIds),
          ...(layout ? { layout } : {}),
          validation: result.validation,
        };
      }),
    stage_edits: tool(projectRef.extend({ edits: editList }), "Preview and stage a validated semantic edit batch as a content-addressed plan file in the library folder (pinning SHA-256 digests of any referenced SVG imports). Returns planId (or null if invalid) to pass to commit_project or copy_project without repeating edits.", false,
      async ({ projectId, revision, edits }, signal) => {
        const saved = await this.library.read(projectId, revision);
        checkCancellation(signal);
        const { resolvedSvgs, svgDigests } = await this.resolveSvgEdits(edits);
        checkCancellation(signal);
        const result = await this.edit(saved.doc, edits, resolvedSvgs, signal);
        let planId: string | null = null;
        if (result.validation.ok) {
          const planBytes = encode(JSON.stringify({
            kind: STAGED_EDIT_PLAN_KIND,
            version: 1,
            projectId,
            baseRevision: revision,
            edits,
            ...(Object.keys(svgDigests).length > 0 ? { svgDigests } : {}),
          }));
          planId = await this.stagePlan(planBytes, signal);
        }
        return {
          projectId,
          baseRevision: revision,
          planId,
          summary: summarize(result.project),
          ...describeEditChanges(saved.doc, result.project, result.adjustedPocketIds),
          validation: result.validation,
        };
      }),
    preview_svg_bin: tool(previewSvgBinInput,
      "Read-only preview of a single-pocket Gridfinity bin from svgRef (in the library folder) or inline svg. Writes nothing. Returns summary and project by default (includeProject: false omits project). Use stage_svg_bin for compact planId handoff to import_project.",
      true,
      async ({ svg, svgRef, widthMm, options, includeProject }, signal) => {
        const { summary, project } = await this.planSvgFromInput({ svg, svgRef, widthMm, options }, signal);
        const response = includeProject ? { summary, project } : { summary };
        if (encode(JSON.stringify(response)).byteLength > MAX_DETAIL_BYTES) {
          throw new LibraryError("resource-limit", "The planned project exceeds the response size limit. Use includeProject: false or stage_svg_bin.");
        }
        return response;
      }),
    stage_svg_bin: tool(stageSvgBinInput,
      "Plan and stage a single-pocket Gridfinity bin from svgRef (in the library folder) or inline svg as a content-addressed plan file in the library folder. Returns compact summary and planId for import_project without echoing geometry.",
      false,
      async ({ svg, svgRef, widthMm, options }, signal) => {
        const { summary, project } = await this.planSvgFromInput({ svg, svgRef, widthMm, options }, signal);
        const planBytes = encode(JSON.stringify(project));
        if (planBytes.byteLength > MAX_DETAIL_BYTES) {
          throw new LibraryError("resource-limit", "The planned project exceeds the staged plan size limit. Simplify the SVG outline first.");
        }
        const planId = await this.stagePlan(planBytes, signal);
        return { planId, summary };
      }),
    create_project: tool(z.strictObject({
      name: projectNameSchema, requestId: requestIdSchema,
      // The expected absence of the generated ID is the creation base.
      expectedBase: z.null(),
      gridX: binSpecSchema.in.shape.gridX.optional(),
      gridY: binSpecSchema.in.shape.gridY.optional(),
      gridPitch: binSpecSchema.in.shape.gridPitch.removeDefault().optional(),
      arbitrarySizeMm: binSpecSchema.in.shape.arbitrarySizeMm.removeDefault().optional(),
      heightUnits: binSpecSchema.in.shape.heightUnits.optional().describe("Body height in 7 mm units. Grid bins use 0.5u increments."),
      lip: binSpecSchema.in.shape.lip.removeDefault().optional(),
      fill: z.enum(["none", "solid"]).optional(),
      adjustFixedPocketDepths: z.boolean().optional(),
      flatBottom: z.boolean().optional(),
      magnetHoles: z.boolean().optional(),
      screwHoles: z.boolean().optional(),
      magnetCrushRibs: z.boolean().optional(),
    }), "Create and commit an empty Gridfinity or exact-mm project with a new stable ID.", false,
      async (input, signal) => this.publish("create_project", input, signal, async () => {
        const {
          name, gridX, gridY, gridPitch, arbitrarySizeMm, heightUnits, lip, fill,
          adjustFixedPocketDepths, flatBottom, magnetHoles, screwHoles, magnetCrushRibs,
        } = input;
        const nextFill = fill ?? INITIAL_BIN_SPEC.fill;
        if (adjustFixedPocketDepths !== undefined && nextFill !== "solid") {
          throw new LibraryError("validation", "adjustFixedPocketDepths requires a solid-fill bin.");
        }
        const isArbitrary = arbitrarySizeMm !== undefined && arbitrarySizeMm !== null;
        if (isArbitrary) {
          if (gridX !== undefined || gridY !== undefined || gridPitch !== undefined) {
            throw new LibraryError("validation", "Do not mix gridX, gridY, or gridPitch with arbitrarySizeMm.");
          }
          if (flatBottom === false) {
            throw new LibraryError("validation", "Arbitrary sizes require flatBottom: true.");
          }
          if (magnetHoles || screwHoles || magnetCrushRibs) {
            throw new LibraryError("validation", "Magnet and screw holes apply only to Gridfinity feet, not arbitrary-size bins.");
          }
        }
        const nextFlatBottom = isArbitrary ? true : (flatBottom ?? INITIAL_BIN_SPEC.flatBottom);
        const nextAutoFlatBottom = isArbitrary && flatBottom === undefined;
        const nextPitch = gridPitch ?? INITIAL_BIN_SPEC.gridPitch;
        if (magnetHoles || screwHoles || magnetCrushRibs) {
          if (nextFlatBottom) {
            throw new LibraryError("validation", "Magnet and screw holes apply only to Gridfinity feet, not flat-bottom bins.");
          }
          if (nextPitch !== "full") {
            throw new LibraryError("validation", "Magnet and screw holes require the full 42 mm grid pitch.");
          }
        }
        if (magnetCrushRibs && !magnetHoles) {
          throw new LibraryError("validation", "magnetCrushRibs requires magnetHoles: true.");
        }
        const spec = parseBinSpec({
          ...INITIAL_BIN_SPEC,
          gridX: gridX ?? INITIAL_BIN_SPEC.gridX,
          gridY: gridY ?? INITIAL_BIN_SPEC.gridY,
          gridPitch: nextPitch,
          arbitrarySizeMm: arbitrarySizeMm ?? null,
          heightUnits: heightUnits ?? INITIAL_BIN_SPEC.heightUnits,
          lip: lip ?? INITIAL_BIN_SPEC.lip,
          fill: nextFill,
          adjustFixedPocketDepths: adjustFixedPocketDepths ?? INITIAL_BIN_SPEC.adjustFixedPocketDepths,
          flatBottom: nextFlatBottom,
          autoFlatBottom: nextAutoFlatBottom,
          magnetHoles: magnetHoles ?? false,
          screwHoles: screwHoles ?? false,
          magnetCrushRibs: magnetCrushRibs ?? false,
        });
        const project = { schemaVersion: PROJECT_SCHEMA_VERSION, name, spec, shapes: [], cutouts: [], fingerHoles: [] };
        return { project, parents: [], requireValidLayout: true };
      })),
    import_project: tool(importProjectInput,
      "Import a staged planId (from stage_svg_bin) or a full backup document as a named project. Shape, placement, label, and history identities are preserved.",
      false,
      async (input, signal) => {
        // Guard raw inline documents before canonical hashing or replay lookup.
        const inlineProject = input.document ? readFolderProject(input.document) : null;
        return this.publish("import_project", input, signal, async () => {
          if (inlineProject) return { project: { ...inlineProject, name: input.name }, parents: [] };
          const parsed = await this.readStagedJson(input.planId!, "Staged plan not found. Run stage_svg_bin again.");
          if (parsed.kind === STAGED_EDIT_PLAN_KIND) {
            throw new LibraryError("validation", "This planId is a CLI edit batch from stage_edits; pass it to commit_project or copy_project via the CLI (over MCP, call commit_project with inline edits).", { planId: input.planId });
          }
          const project = readFolderProject(parsed);
          return { project: { ...project, name: input.name }, parents: [] };
        });
      }),
    copy_project: tool(copyProjectInput,
      "Copy a pinned source revision to a new project. Optional planId (from stage_edits) or edits are applied before the copy’s single publication.", false,
      async (input, signal) => this.publish("copy_project", input, signal, async () => {
        const resolved = input.planId
          ? await this.resolveStagedEdits(input.planId, input.projectId, input.revision)
          : input.edits
            ? { edits: input.edits, resolvedSvgs: (await this.resolveSvgEdits(input.edits)).resolvedSvgs }
            : null;
        const source = await this.library.read(input.projectId, input.revision);
        const project = resolved ? (await this.edit(source.doc, resolved.edits, resolved.resolvedSvgs, signal)).project : source.doc;
        return {
          project: { ...project, name: input.name },
          parents: [], requireValidLayout: Boolean(resolved),
        };
      })),
    commit_project: tool(commitProjectInput,
      "Commit a validated batch (via planId from stage_edits or inline edits with optional previewToken from apply_edits) against the expected single head, retaining one undo step.", false,
      async ({ editToken, ...input }, signal) => {
        let resolvedBatch: { edits: ProjectEdit[]; resolvedSvgs: Map<string, { text: string; digest: string }> } | undefined;
        return this.publish("commit_project", input, signal, async () => {
          const batch = resolvedBatch ?? (input.planId
            ? await this.resolveStagedEdits(input.planId, input.projectId, input.expectedBase)
            : await this.resolveDirectEdits(input.projectId, input.expectedBase, input.edits!, input.previewToken));
          const source = await this.library.read(input.projectId, input.expectedBase);
          return {
            project: (await this.edit(source.doc, batch.edits, batch.resolvedSvgs, signal)).project,
            parents: [input.expectedBase], requireValidLayout: true,
          };
        }, {
          projectId: input.projectId,
          editToken,
          // Verify immutable staged planId or read-only previewToken (including pinned SVG digests) after idempotency lookup and before claiming the project lock.
          preflight: input.planId
            ? async () => { resolvedBatch = await this.resolveStagedEdits(input.planId!, input.projectId, input.expectedBase); }
            : input.previewToken
              ? async () => { resolvedBatch = await this.resolveDirectEdits(input.projectId, input.expectedBase, input.edits!, input.previewToken); }
              : undefined,
        });
      }),
    inspect_request: tool(z.strictObject({ requestId: requestIdSchema, revision: revisionIdSchema.optional() }), "Find an operation’s durable publication and its current heads after a lost or uncertain reply.", true,
      async ({ requestId, revision }) => this.library.inspect(requestId, revision)),
    keep_both: tool(z.strictObject({
      requestId: requestIdSchema, projectId: projectIdSchema,
      expectedHeads: z.array(revisionIdSchema).min(2).max(FOLDER_LIMITS.parents),
      keep: revisionIdSchema, editToken: editTokenSchema.optional(),
    }), "Retain the chosen head under the original ID and copy competing live heads to new IDs.", false,
      async ({ requestId, projectId, expectedHeads, keep, editToken }, signal) => {
        await this.library.assertProjectExists(projectId);
        checkCancellation(signal);
        return this.locks.run(projectId, editToken, async () => {
          checkCancellation(signal);
          return this.library.keepBoth(requestId, projectId, expectedHeads, keep, () => checkCancellation(signal));
        });
      }),
    export_revision: tool(exportRevisionInput,
      "Export an exact saved revision to a local artifact. Formats include STL, 3MF, multicolor 3MF, surface fit-check STL (fit-check-stl), 2D top-down layout preview SVG (layout-svg, no 3D build), and editable backup.", false,
      async ({ projectId, revision, format, thicknessMm, fitCheckStyle }, signal) => {
        const saved = await this.library.read(projectId, revision);
        checkCancellation(signal);
        if (format !== "backup") checkLayoutSize(saved.doc);
        const fitCheck = format === "fit-check-stl"
          ? { thicknessMm: thicknessMm ?? SURFACE_FIT_CHECK_DEFAULT_THICKNESS_MM, style: fitCheckStyle ?? "outline" as const }
          : undefined;
        if (fitCheck) {
          if (saved.doc.spec.fill === "none") {
            throw new LibraryError("validation", "Surface fit-check export requires a solid-fill bin.");
          }
          if (fitCheck.style === "outline" && saved.doc.cutouts.length === 0) {
            throw new LibraryError("validation", "Surface fit-check outline export requires at least one pocket.");
          }
          if (fitCheck.style === "full" && saved.doc.cutouts.length === 0 && saved.doc.fingerHoles.length === 0) {
            throw new LibraryError("validation", "Surface fit-check export requires at least one pocket or finger access.");
          }
          // Match Bin's surface fit-check gating: non-text layout errors block export, while misplaced labels do not.
          const blocking = projectLayoutIssues(saved.doc).filter(issue => issue.severity === "error" && !issue.surfaceTextIds?.length);
          if (blocking.length) {
            throw new LibraryError("validation", blocking.map(issue => issue.message).join("\n"));
          }
        } else if (format !== "backup" && format !== "layout-svg") {
          // Match Bin's 3D export gating: fail fast on layout errors before spawning a Manifold WASM worker.
          const blocking = projectLayoutIssues(saved.doc).filter(issue => issue.severity === "error");
          if (blocking.length) {
            throw new LibraryError("validation", blocking.map(issue => issue.message).join("\n"));
          }
        }
        const bytes = format === "backup"
          ? encode(JSON.stringify(serializeProjectDoc(saved.doc)))
          : format === "layout-svg"
            ? encode(await this.compute.renderLayoutSvg(saved.doc, signal))
            : await this.artifacts.model(saved.doc, format, signal, fitCheck);
        checkCancellation(signal);
        const limit = format === "backup" ? FOLDER_LIMITS.projectBytes : format === "layout-svg" ? MAX_DETAIL_BYTES : ARTIFACT_MAX_BYTES;
        if (bytes.byteLength > limit) throw new LibraryError("resource-limit", "The generated artifact is too large.");
        const extension: ArtifactExtension = format === "backup"
          ? "pocketry.json"
          : format === "layout-svg"
            ? "svg"
            : format === "stl" || format === "fit-check-stl"
              ? "stl"
              : "3mf";
        const sha256 = await digest(bytes);
        checkCancellation(signal);
        const formatTag = format === "fit-check-stl"
          ? "fit-check"
          : format === "layout-svg"
            ? "layout"
            : format === "3mf-multicolor"
              ? "multicolor"
              : format === "3mf-bambu"
                ? "bambu"
                : format === "3mf-prusa"
                  ? "prusa"
                  : "";
        const label = formatTag ? `${saved.doc.name}-${formatTag}` : saved.doc.name;
        const path = await this.artifacts.write(extension, bytes, label);
        return { projectId, revision, artifact: { format, path, bytes: bytes.byteLength, sha256 } };
      }),
  };

  async execute(command: string, input: unknown, signal = new AbortController().signal) {
    if (!Object.prototype.hasOwnProperty.call(this.commands, command)) {
      throw new CommandError("invalid-command", "Unknown Pocketry command. Call capabilities or list MCP tools.");
    }
    return this.commands[command as keyof typeof this.commands].execute(input, signal);
  }

  close(): void { this.locks.close(); }

  private async planSvgFromInput(
    { svg, svgRef, widthMm, options }: z.output<typeof stageSvgBinInput>,
    signal: AbortSignal,
  ) {
    const svgBytes = svgRef ? await this.workspace.readSvgImport(svgRef, MAX_SVG_BYTES) : encode(svg!);
    if (svgBytes.byteLength > MAX_SVG_BYTES) {
      throw new LibraryError("resource-limit", "The SVG outline exceeds the 2 MiB size limit.");
    }
    const svgText = svgRef ? decodeSvgBytes(svgBytes) : svg!;
    const name = options.name ?? (svgRef ? svgRef.replace(/\.svg$/i, "") : "SVG pocket");
    const id = `svg-${await digest(encode(`${svgText}${JSON.stringify({ widthMm, name })}`))}`;
    checkCancellation(signal);
    try {
      const planned = await this.compute.planSvgBin({ svgText, widthMm, name, id, options }, signal);
      checkCancellation(signal);
      return planned;
    } catch (cause) {
      if (cause instanceof LibraryError || cause instanceof CommandError) throw cause;
      throw new LibraryError("validation", cause instanceof Error ? cause.message : "Could not plan a Gridfinity bin from this SVG.");
    }
  }

  private async stagePlan(bytes: Uint8Array, signal: AbortSignal): Promise<string> {
    if (bytes.byteLength > MAX_DETAIL_BYTES) {
      throw new LibraryError("resource-limit", "The staged plan exceeds the byte limit.");
    }
    const planId = `plan-${await digest(bytes)}`;
    checkCancellation(signal);
    try {
      await this.workspace.savePlan(planId, bytes, signal);
    } catch (cause) {
      if (signal.aborted || (cause instanceof Error && cause.name === "AbortError")) {
        throw new CommandError("cancelled", "The command stopped before its next operation.");
      }
      throw cause;
    }
    checkCancellation(signal);
    return planId;
  }

  private async readStagedJson(planId: string, missingMessage: string): Promise<Record<string, unknown>> {
    const planBytes = await this.workspace.readPlan(planId, MAX_DETAIL_BYTES);
    if (!planBytes) throw new LibraryError("not-found", missingMessage, { planId });
    if (`plan-${await digest(planBytes)}` !== planId) {
      throw new LibraryError("corrupt", "Staged plan content does not match its planId.", { planId });
    }
    let parsed: unknown;
    try { parsed = JSON.parse(new TextDecoder().decode(planBytes)); }
    catch { throw new LibraryError("corrupt", "The staged plan could not be parsed.", { planId }); }
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
      throw new LibraryError("corrupt", "The staged plan is not a valid JSON object.", { planId });
    }
    return parsed as Record<string, unknown>;
  }

  private async resolveSvgEdits(
    edits: readonly ProjectEdit[],
    pinnedDigests?: Readonly<Record<string, string>>,
    planId?: string,
    previewPinned = false,
  ): Promise<{ resolvedSvgs: Map<string, { text: string; digest: string }>; svgDigests: Record<string, string> }> {
    const refs = [...new Set(
      edits
        .filter((edit): edit is Extract<ProjectEdit, { type: "add_svg_pocket" }> => edit.type === "add_svg_pocket")
        .map(edit => edit.svgRef),
    )].sort();
    if (pinnedDigests !== undefined) {
      const pinnedKeys = Object.keys(pinnedDigests).sort();
      if (pinnedKeys.length !== refs.length || pinnedKeys.some((key, index) => key !== refs[index])) {
        throw new LibraryError("corrupt", "The staged edit plan SVG digests do not match its edits.", { planId });
      }
    }
    const resolvedSvgs = new Map<string, { text: string; digest: string }>();
    const svgDigests: Record<string, string> = {};
    for (const svgRef of refs) {
      let rawBytes: Uint8Array;
      try {
        rawBytes = await this.workspace.readSvgImport(svgRef, MAX_SVG_BYTES);
      } catch (cause) {
        if (cause instanceof LibraryError && cause.code === "not-found") {
          if (pinnedDigests !== undefined) {
            throw new LibraryError("conflict", "A staged SVG import was removed after staging. Run stage_edits again.", { svgRef, planId });
          }
          if (previewPinned) {
            throw new LibraryError("conflict", "A previewed SVG import was removed after preview. Run apply_edits again.", { svgRef });
          }
        }
        throw cause;
      }
      if (rawBytes.byteLength > MAX_SVG_BYTES) {
        throw new LibraryError("resource-limit", "The SVG outline exceeds the 2 MiB size limit.", { svgRef });
      }
      const actualDigest = await digest(rawBytes);
      if (pinnedDigests !== undefined && actualDigest !== pinnedDigests[svgRef]) {
        throw new LibraryError("conflict", "A staged SVG import changed after staging. Run stage_edits again.", { svgRef, planId });
      }
      resolvedSvgs.set(svgRef, { text: decodeSvgBytes(rawBytes), digest: actualDigest });
      svgDigests[svgRef] = actualDigest;
    }
    return { resolvedSvgs, svgDigests };
  }

  private async resolveDirectEdits(
    projectId: string,
    expectedBase: string,
    edits: readonly ProjectEdit[],
    previewToken?: string,
  ): Promise<{ edits: ProjectEdit[]; resolvedSvgs: Map<string, { text: string; digest: string }> }> {
    const { resolvedSvgs, svgDigests } = await this.resolveSvgEdits(edits, undefined, undefined, previewToken !== undefined);
    if (previewToken !== undefined) {
      const actualToken = await computeEditPreviewToken(projectId, expectedBase, edits, svgDigests);
      if (actualToken !== previewToken) {
        throw new LibraryError(
          "conflict",
          "The previewToken does not match the current project revision, edits, or SVG imports. Run apply_edits again before committing.",
          { projectId, expectedBase },
        );
      }
    }
    return { edits: [...edits], resolvedSvgs };
  }

  private async resolveStagedEdits(
    planId: string,
    projectId: string,
    baseRevision: string,
  ): Promise<{ edits: ProjectEdit[]; resolvedSvgs: Map<string, { text: string; digest: string }> }> {
    const parsed = await this.readStagedJson(planId, "Staged edit plan not found. Run stage_edits again.");
    if (parsed.kind !== STAGED_EDIT_PLAN_KIND) {
      if ("schemaVersion" in parsed && "spec" in parsed) {
        throw new LibraryError("validation", "This planId is a planned project from stage_svg_bin; pass it to import_project.", { planId });
      }
      throw new LibraryError("corrupt", "The staged plan is not a valid edit batch.", { planId });
    }
    const plan = stagedEditPlanSchema.safeParse(parsed);
    if (!plan.success) {
      throw new LibraryError("corrupt", "The staged edit plan is invalid.", { planId });
    }
    if (plan.data.projectId !== projectId || plan.data.baseRevision !== baseRevision) {
      throw new LibraryError(
        "validation",
        "This staged edit plan belongs to a different project or base revision. Run stage_edits again.",
        { planId, projectId, baseRevision },
      );
    }
    const { resolvedSvgs } = await this.resolveSvgEdits(plan.data.edits, plan.data.svgDigests ?? {}, planId);
    return { edits: plan.data.edits, resolvedSvgs };
  }

  private async edit(
    project: ProjectDoc,
    edits: readonly ProjectEdit[],
    resolvedSvgs: ReadonlyMap<string, { text: string; digest: string }> = new Map(),
    signal: AbortSignal = new AbortController().signal,
  ) {
    checkLayoutSize(project);
    const result = await applyProjectEditBatch(project, edits, {
      resolveSvgPocket: async (edit) => {
        checkCancellation(signal);
        const resolved = resolvedSvgs.get(edit.svgRef);
        if (resolved === undefined) {
          throw new LibraryError("not-found", "SVG import not found.", { svgRef: edit.svgRef });
        }
        const shapeName = edit.svgRef.replace(/\.[sS][vV][gG]$/, "");
        const id = `svg-${await digest(encode(`${resolved.digest}${JSON.stringify({ widthMm: edit.widthMm })}`))}`;
        return await this.compute.importSvgShape({ svgText: resolved.text, widthMm: edit.widthMm, name: shapeName, id }, signal);
      },
    });
    checkCancellation(signal);
    if (result.error) {
      if (result.error.cause instanceof CommandError) throw result.error.cause;
      if (result.error.cause instanceof LibraryError && result.error.cause.code !== "validation") {
        throw result.error.cause;
      }
      throw new LibraryError("validation", result.error.message, { editIndex: result.error.index });
    }
    const normalized = readFolderProject(serializeProjectDoc(result.project));
    return { project: normalized, adjustedPocketIds: result.adjustedPocketIds, validation: validationFor(normalized) };
  }

  private writeOverlayArtifact(bytes: Uint8Array, signal: AbortSignal): Promise<string> {
    if (this.artifacts.writeOverlay) {
      return this.artifacts.writeOverlay("png", bytes, signal);
    }
    return this.artifacts.write("png", bytes);
  }

  private async publish(
    command: string,
    input: { requestId: string },
    signal: AbortSignal,
    prepare: () => Promise<{ project: ProjectDoc; parents: string[]; requireValidLayout?: boolean }>,
    target?: { projectId: string; editToken?: string; preflight?: () => Promise<void> },
  ): Promise<{ outcome: RequestOutcome; validation?: ReturnType<typeof validationFor> }> {
    const fingerprint = await inputFingerprint({ apiVersion: AUTOMATION_VERSION, command, input });
    const previous = await this.library.inspect(input.requestId);
    if ("publications" in previous) {
      if (previous.publications.some(publication => publication.fingerprint === fingerprint)) return { outcome: previous };
      throw new LibraryError("request-reused", "This request ID already has different input.", { requestId: input.requestId });
    }
    const projectId = target?.projectId ?? await assignedProjectId(input.requestId);
    const preparePublication = async () => {
      checkCancellation(signal);
      const { project, parents, requireValidLayout } = await prepare();
      const validation = validationFor(project);
      if (requireValidLayout && !validation.ok) {
        throw new LibraryError("validation", "The batch would leave the project with design errors. No changes were published.", { validation });
      }
      return { project, parents, validation };
    };
    // Check known targets before creating a sidecar. For new projects, validate
    // the input (including a copy's pinned source) before locking the new ID.
    if (target) {
      await this.library.assertProjectExists(projectId);
      await target.preflight?.();
    }
    const prepared = target ? undefined : await preparePublication();
    checkCancellation(signal);
    return this.locks.run(projectId, target?.editToken, async () => {
      const { project, parents, validation } = prepared ?? await preparePublication();
      checkCancellation(signal);
      const outcome = await this.library.commit({
        requestId: input.requestId, fingerprint,
        changes: [{ projectId, parents, name: project.name!, doc: project }],
      }, () => checkCancellation(signal));
      return { outcome, validation };
    });
  }
}
