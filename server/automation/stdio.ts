import { once } from "node:events";
import type { Readable, Writable } from "node:stream";
import { z } from "zod";
import packageJson from "../../package.json" with { type: "json" };
import { LibraryError } from "../../shared/project-library/format";
import { commandFailure, CommandError, commitProjectMcpInput, copyProjectMcpInput, type AutomationService } from "./service";

export const MCP_VERSION = "2025-11-25";
export const MCP_LINE_BYTES = 8 * 1024 * 1024;
export const CLI_INPUT_BYTES = 65 * 1024 * 1024;
export const MAX_MCP_IMAGE_BYTES = 512 * 1024;
export const MAX_MCP_REPLY_IMAGE_BYTES = 1024 * 1024;
const MCP_IMAGES = Symbol("pocketry.mcpImages");
const BASE64_PATTERN = /^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/;
const PNG_SIGNATURE = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

export interface McpImageContent {
  /** Base64-encoded image bytes (<= 512 KiB decoded per image, <= 1 MiB total per reply). */
  data: string;
  mimeType: "image/jpeg" | "image/png";
}

function isValidPng(bytes: Uint8Array): boolean {
  if (bytes.length < 33) return false;
  for (let i = 0; i < PNG_SIGNATURE.length; i++) {
    if (bytes[i] !== PNG_SIGNATURE[i]) return false;
  }
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  let offset = PNG_SIGNATURE.length;
  let seenIhdr = false;
  let seenIdat = false;
  let seenIend = false;
  while (offset + 12 <= bytes.length) {
    const chunkLen = view.getUint32(offset);
    if (chunkLen > 0x7fffffff || offset + 12 + chunkLen > bytes.length) return false;
    const type = String.fromCharCode(bytes[offset + 4], bytes[offset + 5], bytes[offset + 6], bytes[offset + 7]);
    if (!seenIhdr) {
      if (type !== "IHDR" || chunkLen !== 13) return false;
      const width = view.getUint32(offset + 8);
      const height = view.getUint32(offset + 12);
      if (width === 0 || height === 0) return false;
      seenIhdr = true;
    } else if (type === "IDAT") {
      seenIdat = true;
    } else if (type === "IEND") {
      if (chunkLen !== 0) return false;
      seenIend = true;
      offset += 12;
      break;
    }
    offset += 12 + chunkLen;
  }
  return seenIhdr && seenIdat && seenIend && offset === bytes.length;
}

function isValidJpeg(bytes: Uint8Array): boolean {
  if (bytes.length < 16 || bytes[0] !== 0xff || bytes[1] !== 0xd8) return false;
  if (bytes[bytes.length - 2] !== 0xff || bytes[bytes.length - 1] !== 0xd9) return false;
  let offset = 2;
  let seenSof = false;
  while (offset < bytes.length - 1) {
    if (bytes[offset] !== 0xff) return false;
    while (offset < bytes.length && bytes[offset] === 0xff) offset++;
    if (offset >= bytes.length) return false;
    const marker = bytes[offset++];
    if (marker === 0x00 || marker === 0x01 || (marker >= 0xd0 && marker <= 0xd8)) continue;
    if (marker === 0xd9) return false;
    if (offset + 2 > bytes.length) return false;
    const segmentLen = (bytes[offset] << 8) | bytes[offset + 1];
    if (segmentLen < 2 || offset + segmentLen > bytes.length) return false;
    const isSof =
      (marker >= 0xc0 && marker <= 0xc3) ||
      (marker >= 0xc5 && marker <= 0xc7) ||
      (marker >= 0xc9 && marker <= 0xcb) ||
      (marker >= 0xcd && marker <= 0xcf);
    if (isSof) {
      if (segmentLen < 8) return false;
      const height = (bytes[offset + 3] << 8) | bytes[offset + 4];
      const width = (bytes[offset + 5] << 8) | bytes[offset + 6];
      if (width === 0 || height === 0) return false;
      seenSof = true;
    }
    if (marker === 0xda) {
      // Start of Scan: entropy-coded scan data runs through the verified trailing EOI.
      return seenSof && offset + segmentLen <= bytes.length - 2;
    }
    offset += segmentLen;
  }
  return false;
}

function decodeAndValidateMcpImage(image: McpImageContent): { entry: McpImageContent; decodedBytes: number } {
  if (image.mimeType !== "image/jpeg" && image.mimeType !== "image/png") {
    throw new LibraryError("validation", `Unsupported MCP image MIME type: ${String(image.mimeType)}`);
  }
  if (typeof image.data !== "string" || image.data.length === 0 || image.data.length % 4 !== 0) {
    throw new LibraryError("validation", "MCP image payload must be a non-empty canonical base64 string.");
  }
  const padding = image.data.endsWith("==") ? 2 : image.data.endsWith("=") ? 1 : 0;
  const expectedBytes = (image.data.length / 4) * 3 - padding;
  if (expectedBytes <= 0 || expectedBytes > MAX_MCP_IMAGE_BYTES) {
    throw new LibraryError("resource-limit", `MCP image payload must be between 1 and ${MAX_MCP_IMAGE_BYTES} bytes.`);
  }
  if (!BASE64_PATTERN.test(image.data)) {
    throw new LibraryError("validation", "MCP image payload must be a non-empty canonical base64 string.");
  }
  const decoded = Buffer.from(image.data, "base64");
  if (decoded.length !== expectedBytes || decoded.toString("base64") !== image.data) {
    throw new LibraryError("validation", "MCP image payload must be a non-empty canonical base64 string.");
  }
  const validFormat = image.mimeType === "image/png" ? isValidPng(decoded) : isValidJpeg(decoded);
  if (!validFormat) {
    throw new LibraryError("validation", `MCP image payload is not a valid ${image.mimeType} image.`);
  }
  return { entry: { data: image.data, mimeType: image.mimeType }, decodedBytes: decoded.length };
}

/** Attach bounded, format-validated MCP image content blocks to a tool result without altering
 * `structuredContent` or CLI JSON stdout (`JSON.stringify` ignores symbols). */
export function withMcpImages<T extends Record<string, unknown>>(
  result: T,
  images: readonly McpImageContent[],
): T {
  let totalBytes = 0;
  const validated: McpImageContent[] = [];
  for (const image of images) {
    const { entry, decodedBytes } = decodeAndValidateMcpImage(image);
    totalBytes += decodedBytes;
    if (totalBytes > MAX_MCP_REPLY_IMAGE_BYTES) {
      throw new LibraryError(
        "resource-limit",
        `Total MCP reply image payload must not exceed ${MAX_MCP_REPLY_IMAGE_BYTES} bytes.`,
      );
    }
    validated.push(entry);
  }
  Object.defineProperty(result, MCP_IMAGES, { value: Object.freeze(validated), enumerable: false });
  return result;
}

/** Read any MCP image blocks attached via {@link withMcpImages}. */
export function extractMcpImages(result: unknown): readonly McpImageContent[] {
  if (!result || typeof result !== "object") return [];
  const attached = (result as Record<symbol, unknown>)[MCP_IMAGES];
  return Array.isArray(attached) ? attached as McpImageContent[] : [];
}

export const MCP_INSTRUCTIONS =
  "Pocketry local bin automation. Coordinates are mm, y-up, centered on the bin; Gridfinity height units are 7 mm. " +
  "To inspect a saved project without wasting tokens on polygon vertices, call read_project with detail:\"layout\" (not \"geometry\"), or export a fast 2D top-down preview via export_revision format:\"layout-svg\". " +
  "To create a single-pocket Gridfinity bin from an SVG without echoing geometry, call list_imports and pass svgRef (an .svg file in the library folder) or inline svg to stage_svg_bin, " +
  "then pass the returned planId directly to import_project (preview_svg_bin is read-only and returns project JSON by default for import_project document; pass includeProject:false for a sizing-only preview). " +
  "To edit an existing project (set_bin_spec, set_compartments, add_svg_pocket, add_basic_pocket, arrange_layout, update_pocket, remove_pocket, finger-access edits, set_label_tab, add/update/remove_label, set_materials), preview with apply_edits (strictly read-only; pass includeLayout:true to inspect post-arrange pocket bounds/tabs without an extra commit; returns previewToken binding revision, edits, and SVG digests) then publish with commit_project (passing previewToken when previewed). To edit a copy, call copy_project then commit_project. " +
  "Confirm real tool dimensions, seated height, finger access, and clearance with the person, " +
  "open the saved project in Pocketry for review, and recommend a thin surface fit-check print (export_revision format:\"fit-check-stl\") before printing the full bin.";

export interface McpCommandEntry {
  description: string;
  schema: z.ZodType;
  readOnly: boolean;
}

/**
 * MCP exposes a lean edit surface so the large self-contained edit union is
 * advertised only twice (`apply_edits` read-only preview + `commit_project`
 * direct publish) while `copy_project` stays a pure copy and `stage_edits`
 * remains CLI-only. Both `tools/list` and `tools/call` validate through this
 * registry so advertised JSON Schemas match runtime Zod validation exactly.
 */
export function mcpToolRegistry(service: AutomationService): ReadonlyMap<string, McpCommandEntry> {
  const entries = new Map<string, McpCommandEntry>();
  for (const [name, command] of Object.entries(service.commands)) {
    if (name === "stage_edits") continue;
    if (name === "apply_edits") {
      entries.set(name, {
        description: "Read-only preview of a bounded semantic edit batch. Writes nothing. Returns previewToken (or null if invalid) binding revision, edits, and SVG digests for commit_project.",
        schema: command.schema,
        readOnly: true,
      });
      continue;
    }
    if (name === "commit_project") {
      entries.set(name, {
        description: "Apply a validated semantic edit batch to an existing project and publish one new revision. Provide expectedBase equal to the saved revision, optional previewToken from apply_edits to verify unchanged inputs/SVGs, and editToken inside a begin_edit session.",
        schema: commitProjectMcpInput,
        readOnly: false,
      });
      continue;
    }
    if (name === "copy_project") {
      entries.set(name, {
        description: "Copy a saved project revision under a new project ID and name. To modify the copy, follow with commit_project.",
        schema: copyProjectMcpInput,
        readOnly: false,
      });
      continue;
    }
    entries.set(name, {
      description: command.description,
      schema: command.schema,
      readOnly: command.readOnly,
    });
  }
  return entries;
}

function stripDraftHeader(node: unknown): unknown {
  if (Array.isArray(node)) return node.map(stripDraftHeader);
  if (!node || typeof node !== "object") return node;
  const out: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(node as Record<string, unknown>)) {
    if (key === "$schema") continue;
    out[key] = stripDraftHeader(value);
  }
  return out;
}

function toolDefinitionsFromRegistry(registry: ReadonlyMap<string, McpCommandEntry>) {
  return [...registry.entries()].map(([name, command]) => ({
    name,
    description: command.description,
    inputSchema: stripDraftHeader(z.toJSONSchema(command.schema, { io: "input" })) as Record<string, unknown>,
    annotations: { readOnlyHint: command.readOnly, openWorldHint: false },
  }));
}

/** Build self-contained MCP tool definitions whose advertised JSON Schemas match runtime Zod validation. */
export function mcpToolDefinitions(service: AutomationService) {
  return toolDefinitionsFromRegistry(mcpToolRegistry(service));
}

export async function readCliInput(stream: Readable) {
  const chunks: Buffer[] = [];
  let length = 0;
  for await (const chunk of stream as AsyncIterable<Buffer>) {
    length += chunk.length;
    if (length > CLI_INPUT_BYTES) throw new LibraryError("resource-limit", "CLI input is too large.");
    chunks.push(chunk);
  }
  const input = Buffer.concat(chunks).toString("utf8").trim();
  try { return input ? JSON.parse(input) as unknown : {}; }
  catch { throw new LibraryError("validation", "Provide one JSON argument object on stdin."); }
}

async function* lines(input: Readable) {
  let chunks: Buffer[] = [];
  let length = 0;
  for await (const chunk of input as AsyncIterable<Buffer>) {
    for (let start = 0; start < chunk.length;) {
      const newline = chunk.indexOf(10, start);
      const segment = chunk.subarray(start, newline < 0 ? chunk.length : newline);
      length += segment.length;
      if (length <= MCP_LINE_BYTES) chunks.push(segment);
      else chunks = [];
      if (newline < 0) break;
      yield length > MCP_LINE_BYTES ? null : Buffer.concat(chunks).toString("utf8");
      length = 0;
      chunks = [];
      start = newline + 1;
    }
  }
}

const rpcId = z.union([z.string(), z.number().int()]);
const rpcMessage = z.strictObject({
  jsonrpc: z.literal("2.0"),
  method: z.string().min(1),
  id: rpcId.optional(),
  params: z.record(z.string(), z.unknown()).optional(),
});
const initialize = z.looseObject({
  protocolVersion: z.string(), capabilities: z.record(z.string(), z.unknown()),
  clientInfo: z.looseObject({ name: z.string(), version: z.string() }),
});
const toolCall = z.looseObject({ name: z.string(), arguments: z.record(z.string(), z.unknown()).optional() });

/** The small stdio-only MCP tools subset. One active command bounds resource
 * use and lets the reader continue accepting cancellation notifications. */
export async function serveMcp(service: AutomationService, input: Readable, output: Writable) {
  let started = false, ready = false;
  const session: {
    active?: { id: string | number; cancel: AbortController; result: Promise<void> };
    pendingIds: Set<string | number>;
    cleanup: Promise<void>;
  } = { pendingIds: new Set(), cleanup: Promise.resolve() };
  const reply = (id: string | number | null, body: object) => {
    output.write(JSON.stringify({ jsonrpc: "2.0", id, ...body }) + "\n");
  };
  const error = (id: string | number | null, code: number, message: string) => reply(id, { error: { code, message } });
  const registry = mcpToolRegistry(service);
  const tools = toolDefinitionsFromRegistry(registry);
  const executeMcpTool = async (name: string, args: Record<string, unknown>, signal: AbortSignal) => {
    const command = registry.get(name);
    if (!command) {
      const message = name === "stage_edits"
        ? "stage_edits is CLI-only. Over MCP, preview with apply_edits and publish directly with commit_project."
        : `Unknown command: ${name}`;
      throw new CommandError("invalid-command", message);
    }
    const parsed = command.schema.safeParse(args);
    if (!parsed.success) {
      throw new LibraryError("validation", "Invalid command arguments.", {
        issues: parsed.error.issues.slice(0, 25).map(issue => ({ path: issue.path, message: issue.message })),
      });
    }
    return await service.execute(name, parsed.data, signal);
  };

  try {
    for await (const line of lines(input)) {
      if (output.writableNeedDrain) await once(output, "drain");
      if (line === null) { error(null, -32000, "MCP message exceeds the byte limit."); continue; }
      if (!line.trim()) continue;
      let raw: unknown;
      try { raw = JSON.parse(line); }
      catch { error(null, -32700, "Invalid JSON."); continue; }
      const message = rpcMessage.safeParse(raw);
      if (!message.success) { error(null, -32600, "Invalid JSON-RPC message."); continue; }

      const { id, method, params } = message.data;
      const active = session.active;
      if (id === undefined) {
        if (method === "notifications/initialized" && started) ready = true;
        if (method === "notifications/cancelled" && active && active.id === params?.requestId) {
          active.cancel.abort();
          delete session.active;
        }
        continue;
      }
      if (method === "ping") { reply(id, { result: {} }); continue; }
      if (method === "initialize") {
        if (started || !initialize.safeParse(params).success) { error(id, -32602, "Invalid or repeated initialization."); continue; }
        started = true;
        reply(id, { result: {
          protocolVersion: MCP_VERSION,
          capabilities: { tools: {} },
          serverInfo: { name: "pocketry", version: packageJson.version },
          instructions: MCP_INSTRUCTIONS,
        } });
        continue;
      }
      if (method !== "tools/list" && method !== "tools/call") { error(id, -32601, "Method not found."); continue; }
      if (!ready) { error(id, -32002, "Initialize the MCP connection first."); continue; }
      if (method === "tools/list") { reply(id, { result: { tools } }); continue; }
      const call = toolCall.safeParse(params);
      if (!call.success) { error(id, -32602, "Use a tool name and an argument object."); continue; }
      if (session.pendingIds.has(id)) { error(id, -32600, "A request with this ID is already active."); continue; }
      if (session.active || session.pendingIds.size >= 8) {
        const failure = commandFailure(new CommandError("busy", "Another command is active. Wait for it before retrying."));
        reply(id, { result: { content: [{ type: "text", text: JSON.stringify(failure) }], structuredContent: failure, isError: true } });
        continue;
      }
      const cancel = new AbortController();
      const priorCleanup = session.cleanup;
      const result = priorCleanup.catch(() => {})
        .then(() => {
          if (cancel.signal.aborted) return;
          return executeMcpTool(call.data.name, call.data.arguments ?? {}, cancel.signal)
            .then(outcome => ({ ok: true as const, result: outcome }))
            .catch(commandFailure)
            .then(outcome => {
              if (!cancel.signal.aborted) {
                const images = outcome.ok ? extractMcpImages(outcome.result) : [];
                const content: (
                  | { type: "text"; text: string }
                  | { type: "image"; data: string; mimeType: "image/jpeg" | "image/png" }
                )[] = [
                  { type: "text", text: JSON.stringify(outcome) },
                  ...images.map(image => ({ type: "image" as const, data: image.data, mimeType: image.mimeType })),
                ];
                reply(id, { result: { content, structuredContent: outcome, isError: !outcome.ok } });
              }
            });
        })
        .finally(() => {
          session.pendingIds.delete(id);
          if (session.active?.id === id) delete session.active;
        });
      session.pendingIds.add(id);
      session.active = { id, cancel, result };
      session.cleanup = result;
    }
  } finally {
    // Keep the worker’s edit lock through any draining or active command when input ends.
    await session.cleanup;
  }
}
