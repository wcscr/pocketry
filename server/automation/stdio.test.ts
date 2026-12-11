import { PassThrough, Readable, Writable } from "node:stream";
import { describe, expect, it, vi } from "vitest";
import packageJson from "../../package.json" with { type: "json" };
import type { LibraryFolder } from "../../shared/project-library/adapter";
import { ConnectedLibrary } from "../../shared/project-library/library";
import { folderFixture, raceFolders } from "../project-library/folder.test-support";
import { AutomationService } from "./service";
import { ProjectEditLocks } from "./project-locks";
import {
  extractMcpImages,
  MAX_MCP_IMAGE_BYTES,
  MAX_MCP_REPLY_IMAGE_BYTES,
  MCP_INSTRUCTIONS,
  MCP_VERSION,
  mcpToolDefinitions,
  mcpToolRegistry,
  readCliInput,
  serveMcp,
  withMcpImages,
} from "./stdio";

const artifacts = {
  async write() { throw new Error("Unexpected artifact"); },
  async model() { throw new Error("Unexpected geometry build"); },
};
const service = new AutomationService(new ConnectedLibrary({
  async *entries() {}, async read() { return null; }, async publish() { throw new Error("Unexpected write"); },
}), artifacts, new ProjectEditLocks(async () => () => {}));

describe("stdio automation", () => {
  it("rejects a source and edit over the combined limit before parsing point objects", () => {
    const ring = Array(4_000).fill(null);
    const result = service.commands.edit_trace_outline.schema.safeParse({
      contours: [{ outer: ring, holes: [ring, ring, ring, ring] }],
      edits: [{ type: "insert_vertex", point: { x: 1, y: 1 } }],
    });
    expect(result.success).toBe(false);
    if (!result.success) expect(result.error.issues).toEqual([
      expect.objectContaining({ path: [], message: expect.stringContaining("aggregate vertex") }),
    ]);
  });

  it("negotiates MCP, publishes schemas, and runs a tool with protocol-only output", async () => {
    expect(MCP_INSTRUCTIONS.indexOf("before the first library tool call")).toBeGreaterThan(-1);
    expect(MCP_INSTRUCTIONS.indexOf("before the first library tool call")).toBeLessThan(MCP_INSTRUCTIONS.indexOf("then inspect_photo"));
    expect(MCP_INSTRUCTIONS).toContain("local paths");
    expect(MCP_INSTRUCTIONS).toContain("permission for photo pixels");

    const request = (id: number, method: string, params?: object) => ({ jsonrpc: "2.0", id, method, params });
    const frames = [
      request(1, "server/discover"),
      request(2, "initialize", { protocolVersion: MCP_VERSION, capabilities: {}, clientInfo: { name: "test", version: "1.0" } }),
      { jsonrpc: "2.0", method: "notifications/initialized" },
      request(3, "tools/list"),
      request(4, "tools/call", { name: "capabilities" }),
    ];
    const received: unknown[] = [];
    const output = new Writable({ write(chunk, _encoding, callback) { received.push(JSON.parse(chunk.toString())); callback(); } });
    await serveMcp(service, Readable.from(frames.map(frame => Buffer.from(JSON.stringify(frame) + "\n"))), output);
    expect(received).toEqual([
      expect.objectContaining({ id: 1, error: { code: -32601, message: "Method not found." } }),
      expect.objectContaining({ id: 2, result: expect.objectContaining({
        protocolVersion: MCP_VERSION,
        serverInfo: { name: "pocketry", version: packageJson.version },
        instructions: MCP_INSTRUCTIONS,
      }) }),
      expect.objectContaining({ id: 3, result: { tools: expect.arrayContaining([
        expect.objectContaining({ name: "commit_project", annotations: expect.objectContaining({ readOnlyHint: false }), inputSchema: expect.objectContaining({
          type: "object",
          required: expect.arrayContaining(["requestId", "projectId", "expectedBase", "edits"]),
          properties: expect.objectContaining({ edits: expect.any(Object) }),
        }) }),
        expect.objectContaining({ name: "copy_project", annotations: expect.objectContaining({ readOnlyHint: false }), inputSchema: expect.objectContaining({
          type: "object",
          required: expect.arrayContaining(["requestId", "projectId", "revision", "name", "expectedBase"]),
        }) }),
        expect.objectContaining({ name: "apply_edits", annotations: expect.objectContaining({ readOnlyHint: true }) }),
        expect.objectContaining({ name: "list_imports", annotations: expect.objectContaining({ readOnlyHint: true }) }),
        expect.objectContaining({ name: "inspect_photo", annotations: expect.objectContaining({ readOnlyHint: false }) }),
        expect.objectContaining({ name: "trace_photo", annotations: expect.objectContaining({ readOnlyHint: false }) }),
        expect.objectContaining({ name: "edit_trace_outline", annotations: expect.objectContaining({ readOnlyHint: false }) }),
        expect.objectContaining({ name: "read_project", inputSchema: expect.objectContaining({ properties: expect.objectContaining({
          detail: expect.objectContaining({ enum: expect.arrayContaining(["summary", "layout", "geometry", "history"]) }),
        }) }) }),
        expect.objectContaining({ name: "preview_svg_bin", annotations: expect.objectContaining({ readOnlyHint: true }), inputSchema: expect.objectContaining({ type: "object", required: expect.arrayContaining(["options"]) }) }),
        expect.objectContaining({ name: "stage_svg_bin", annotations: expect.objectContaining({ readOnlyHint: false }), inputSchema: expect.objectContaining({ type: "object", required: expect.arrayContaining(["options"]) }) }),
        expect.objectContaining({ name: "import_project", inputSchema: expect.objectContaining({ properties: expect.objectContaining({ planId: expect.any(Object), document: expect.any(Object) }) }) }),
        expect.objectContaining({ name: "export_revision", inputSchema: expect.objectContaining({ properties: expect.objectContaining({ thicknessMm: expect.any(Object), fitCheckStyle: expect.any(Object) }) }) }),
      ]) } }),
      expect.objectContaining({ id: 4, result: expect.objectContaining({
        isError: false, structuredContent: expect.objectContaining({ ok: true, result: expect.objectContaining({ apiVersion: 1, readDetails: ["summary", "layout", "geometry", "history"], exportFormats: expect.arrayContaining(["fit-check-stl"]) }) }),
      }) }),
    ]);

    const previewFrames = [
      request(1, "initialize", { protocolVersion: MCP_VERSION, capabilities: {}, clientInfo: { name: "test", version: "1.0" } }),
      { jsonrpc: "2.0", method: "notifications/initialized" },
      request(2, "tools/call", { name: "stage_svg_bin", arguments: {
        svg: '<svg xmlns="http://www.w3.org/2000/svg" width="30mm" height="16mm" viewBox="0 0 30 16"><rect x="2" y="2" width="26" height="12"/></svg>',
        options: { objectDepthMm: 8 },
      } }),
    ];
    const previewReplies: unknown[] = [];
    const previewOutput = new Writable({ write(chunk, _encoding, callback) { previewReplies.push(JSON.parse(chunk.toString())); callback(); } });
    await serveMcp(service, Readable.from(previewFrames.map(frame => Buffer.from(JSON.stringify(frame) + "\n"))), previewOutput);
    expect(previewReplies).toEqual([
      expect.objectContaining({ id: 1, result: expect.objectContaining({ protocolVersion: MCP_VERSION, instructions: MCP_INSTRUCTIONS }) }),
      expect.objectContaining({ id: 2, result: expect.objectContaining({
        isError: false, structuredContent: expect.objectContaining({ ok: true, result: expect.objectContaining({
          planId: expect.stringMatching(/^plan-[0-9a-f]{64}$/),
          summary: expect.objectContaining({ gridX: 1, gridY: 1 }),
        }) }),
      }) }),
    ]);
    expect(JSON.stringify(previewReplies[1])).not.toContain("outlineMm");

    // CLI-only stage_edits is rejected on MCP with invalid-command.
    const cliOnlyFrames = [
      request(1, "initialize", { protocolVersion: MCP_VERSION, capabilities: {}, clientInfo: { name: "test", version: "1.0" } }),
      { jsonrpc: "2.0", method: "notifications/initialized" },
      request(2, "tools/call", { name: "stage_edits", arguments: {
        projectId: "bin-1", revision: "a".repeat(64), edits: [{ type: "set_compartments", settings: { rows: 2 } }],
      } }),
    ];
    const cliOnlyReplies: unknown[] = [];
    const cliOnlyOutput = new Writable({ write(chunk, _encoding, callback) { cliOnlyReplies.push(JSON.parse(chunk.toString())); callback(); } });
    await serveMcp(service, Readable.from(cliOnlyFrames.map(frame => Buffer.from(JSON.stringify(frame) + "\n"))), cliOnlyOutput);
    expect(cliOnlyReplies[1]).toEqual(expect.objectContaining({
      id: 2,
      result: expect.objectContaining({
        isError: true,
        structuredContent: expect.objectContaining({ ok: false, error: expect.objectContaining({ code: "invalid-command" }) }),
      }),
    }));
  });

  it("publishes self-contained MCP input schemas that agree with runtime Zod validation", () => {
    const registry = mcpToolRegistry(service);
    const tools = mcpToolDefinitions(service);
    const byName = new Map(tools.map(tool => [tool.name, tool]));
    const serialized = JSON.stringify(tools);
    expect(serialized).not.toContain('"$schema"');
    expect(byName.has("stage_edits")).toBe(false);
    // No advertised MCP tool name, description, or schema may steer agents toward CLI-only stage_edits.
    expect(serialized).not.toContain("stage_edits");
    // Guard against silent MCP catalog bloat (Option 1B + Phase 8C + Phase 8.6 edit_trace_outline <= 60,000 B).
    expect(Buffer.byteLength(serialized, "utf8")).toBeLessThanOrEqual(60_000);

    // Only apply_edits and commit_project advertise the full edit union; copy_project stays a pure copy.
    expect(JSON.stringify(byName.get("copy_project")!.inputSchema)).not.toContain("set_compartments");
    for (const name of ["apply_edits", "commit_project"] as const) {
      const schemaText = JSON.stringify(byName.get(name)!.inputSchema);
      expect(schemaText).toContain("set_compartments");
      expect(schemaText).toContain("add_svg_pocket");
      expect(schemaText).toContain("add_basic_pocket");
      expect(schemaText).toContain("arrange_layout");
      expect(schemaText).toContain("update_pocket");
      expect(schemaText).toContain("set_pocket_clearance");
      expect(schemaText).toContain("set_label_tab");
      expect(schemaText).toContain("add_label");
      expect(schemaText).toContain("update_label");
      expect(schemaText).toContain("remove_label");
      expect(schemaText).toContain("set_label_text");
      expect(schemaText).toContain("set_materials");
    }
    for (const name of ["preview_svg_bin", "stage_svg_bin"] as const) {
      const schemaText = JSON.stringify(byName.get(name)!.inputSchema);
      expect(schemaText).toContain("objectDepthMm");
      expect(schemaText).toContain("clearanceMm");
    }

    const matchesJsonSchema = (schema: Record<string, unknown>, value: unknown): boolean => {
      if ("const" in schema && value !== schema.const) return false;
      if (Array.isArray(schema.enum) && !schema.enum.includes(value)) return false;
      if (schema.type !== undefined) {
        const types = Array.isArray(schema.type) ? schema.type : [schema.type];
        const ok = types.some(type => {
          if (type === "null") return value === null;
          if (type === "array") return Array.isArray(value);
          if (type === "object") return value !== null && typeof value === "object" && !Array.isArray(value);
          if (type === "integer") return typeof value === "number" && Number.isInteger(value);
          if (type === "number") return typeof value === "number" && Number.isFinite(value);
          return typeof value === type;
        });
        if (!ok) return false;
      }
      if (typeof value === "string") {
        if (typeof schema.minLength === "number" && value.length < schema.minLength) return false;
        if (typeof schema.maxLength === "number" && value.length > schema.maxLength) return false;
        if (typeof schema.pattern === "string" && !new RegExp(schema.pattern).test(value)) return false;
      }
      if (typeof value === "number") {
        if (typeof schema.minimum === "number" && value < schema.minimum) return false;
        if (typeof schema.maximum === "number" && value > schema.maximum) return false;
        if (typeof schema.exclusiveMinimum === "number" && value <= schema.exclusiveMinimum) return false;
        if (typeof schema.exclusiveMaximum === "number" && value >= schema.exclusiveMaximum) return false;
      }
      if (Array.isArray(value)) {
        if (typeof schema.minItems === "number" && value.length < schema.minItems) return false;
        if (typeof schema.maxItems === "number" && value.length > schema.maxItems) return false;
        if (schema.items && typeof schema.items === "object" && !Array.isArray(schema.items)) {
          for (const item of value) {
            if (!matchesJsonSchema(schema.items as Record<string, unknown>, item)) return false;
          }
        }
      }
      if (value !== null && typeof value === "object" && !Array.isArray(value)) {
        const record = value as Record<string, unknown>;
        const keys = Object.keys(record);
        if (typeof schema.minProperties === "number" && keys.length < schema.minProperties) return false;
        if (typeof schema.maxProperties === "number" && keys.length > schema.maxProperties) return false;
        if (Array.isArray(schema.required)) {
          for (const req of schema.required) {
            if (!(req in record)) return false;
          }
        }
        const props = (schema.properties ?? {}) as Record<string, Record<string, unknown>>;
        for (const [key, propValue] of Object.entries(record)) {
          if (key in props) {
            if (!matchesJsonSchema(props[key], propValue)) return false;
          } else if (schema.additionalProperties === false) {
            return false;
          } else if (schema.additionalProperties && typeof schema.additionalProperties === "object") {
            if (!matchesJsonSchema(schema.additionalProperties as Record<string, unknown>, propValue)) return false;
          }
        }
      }
      if (Array.isArray(schema.anyOf) && !schema.anyOf.some(branch => matchesJsonSchema(branch as Record<string, unknown>, value))) return false;
      if (Array.isArray(schema.oneOf) && schema.oneOf.filter(branch => matchesJsonSchema(branch as Record<string, unknown>, value)).length !== 1) return false;
      if (Array.isArray(schema.allOf) && !schema.allOf.every(branch => matchesJsonSchema(branch as Record<string, unknown>, value))) return false;
      if (schema.not && typeof schema.not === "object" && matchesJsonSchema(schema.not as Record<string, unknown>, value)) return false;
      return true;
    };

    const hex64 = "a".repeat(64);
    const planId = `plan-${hex64}`;
    const revision = hex64;
    const validEdit = { type: "set_compartments", settings: { enabled: true, rows: 2 } };
    const validSvg = "<svg/>";

    const cases: Array<[keyof typeof service.commands, unknown, boolean]> = [
      // preview_svg_bin & stage_svg_bin: require options.objectDepthMm and XOR svg/svgRef.
      ["preview_svg_bin", { svg: validSvg, options: {} }, false],
      ["preview_svg_bin", { svg: validSvg, options: { objectDepthMm: 10 } }, true],
      ["preview_svg_bin", { svgRef: "calipers.svg", options: { objectDepthMm: 10 }, includeProject: false }, true],
      ["preview_svg_bin", { svgRef: "CALIPERS.SVG", options: { objectDepthMm: 10 } }, true],
      ["preview_svg_bin", { options: { objectDepthMm: 10 } }, false],
      ["preview_svg_bin", { svg: validSvg, svgRef: "calipers.svg", options: { objectDepthMm: 10 } }, false],
      ["preview_svg_bin", { svgRef: "bad..name.svg", options: { objectDepthMm: 10 } }, false],
      ["stage_svg_bin", { svg: validSvg, options: {} }, false],
      ["stage_svg_bin", { svgRef: "calipers.svg", options: { objectDepthMm: 10 } }, true],
      ["stage_svg_bin", { svgRef: "Mixed.Svg", options: { objectDepthMm: 10 } }, true],
      ["stage_svg_bin", { svg: validSvg, svgRef: "calipers.svg", options: { objectDepthMm: 10 } }, false],

      // apply_edits: full edit union validation, including Phase 6A/6B/6C edits.
      ["apply_edits", { projectId: "bin-1", revision, edits: [validEdit] }, true],
      ["apply_edits", { projectId: "bin-1", revision, edits: [{ type: "set_bin_spec", settings: { gridX: 3, gridY: 2, heightUnits: 5, lip: "none", fill: "solid", fillHeightPercent: 85, magnetHoles: true, screwHoles: true, magnetCrushRibs: true, adjustFixedPocketDepths: true } }] }, true],
      ["apply_edits", { projectId: "bin-1", revision, edits: [{ type: "set_bin_spec", settings: { gridPitch: "half", flatBottom: true } }] }, true],
      ["apply_edits", { projectId: "bin-1", revision, edits: [{ type: "set_bin_spec", settings: { arbitrarySizeMm: { width: 100, length: 65 } } }] }, true],
      ["apply_edits", { projectId: "bin-1", revision, edits: [{ type: "set_bin_spec", settings: { arbitrarySizeMm: null } }] }, true],
      ["apply_edits", { projectId: "bin-1", revision, edits: [{ type: "set_bin_spec", settings: { arbitrarySizeMm: { width: 5, length: 65 } } }] }, false],
      ["apply_edits", { projectId: "bin-1", revision, edits: [{ type: "set_bin_spec", settings: { wallThicknessMm: null } }] }, true],
      ["apply_edits", { projectId: "bin-1", revision, edits: [{ type: "set_bin_spec", settings: { wallThicknessMm: 2.5 } }] }, true],
      ["apply_edits", { projectId: "bin-1", revision, edits: [{ type: "set_bin_spec", settings: {} }] }, false],
      ["create_project", { name: "Arbitrary", requestId: "req-arb", expectedBase: null, arbitrarySizeMm: { width: 90, length: 50 }, heightUnits: 2, flatBottom: true }, true],
      ["create_project", { name: "Magnets", requestId: "req-mag", expectedBase: null, gridX: 2, gridY: 2, gridPitch: "full", heightUnits: 4, magnetHoles: true, magnetCrushRibs: true, screwHoles: false, lip: "none" }, true],
      ["create_project", { name: "BadPitch", requestId: "req-bad", expectedBase: null, gridPitch: "eighth" }, false],
      ["apply_edits", { projectId: "bin-1", revision, edits: [{ type: "add_basic_pocket", shape: "rectangle", widthMm: 30, lengthMm: 15, depth: { mode: "mm", value: 10 } }] }, true],
      ["apply_edits", { projectId: "bin-1", revision, edits: [{ type: "add_basic_pocket", shape: "rounded-rectangle", widthMm: 30, lengthMm: 15, cornerRadiusMm: 3, depth: { mode: "remaining", floorThicknessMm: 7 } }] }, true],
      ["apply_edits", { projectId: "bin-1", revision, edits: [{ type: "add_basic_pocket", shape: "circle", diameterMm: 18, depth: { mode: "through" }, topFilletMm: 1 }] }, true],
      ["apply_edits", { projectId: "bin-1", revision, edits: [{ type: "add_basic_pocket", shape: "triangle", widthMm: 20, lengthMm: 20, depth: { mode: "mm", value: 8 } }] }, false],
      ["apply_edits", { projectId: "bin-1", revision, edits: [{ type: "arrange_layout" }] }, true],
      ["apply_edits", { projectId: "bin-1", revision, edits: [{ type: "arrange_layout", keepBinSize: true }] }, true],
      ["apply_edits", { projectId: "bin-1", revision, edits: [{ type: "arrange_layout", extra: 1 }] }, false],
      ["apply_edits", { projectId: "bin-1", revision, edits: [{ type: "set_label_tab", settings: { enabled: true, wall: "north", width: "full", recessMm: 0.5, frontRim: true } }] }, true],
      ["apply_edits", { projectId: "bin-1", revision, edits: [{ type: "set_label_tab", settings: { enabled: false } }] }, true],
      ["apply_edits", { projectId: "bin-1", revision, edits: [{ type: "set_label_tab", settings: {} }] }, false],
      ["apply_edits", { projectId: "bin-1", revision, edits: [{ type: "add_label", text: "M4 × 12", symbol: "socket-bolt", surface: "label-tab", font: "helvetiker", style: "inset", sizeMm: 5, heightMm: 0.5 }] }, true],
      ["apply_edits", { projectId: "bin-1", revision, edits: [{ type: "add_label", text: "M4", symbol: "not-a-symbol" }] }, false],
      ["apply_edits", { projectId: "bin-1", revision, edits: [{ type: "add_label", text: "M4", style: "engraved" }] }, false],
      ["apply_edits", { projectId: "bin-1", revision, edits: [{ type: "update_label", labelId: "label-1", settings: { text: "M5", symbol: null, style: "raised", positionMm: { x: 0, y: 12 }, rotationDeg: 90 } }] }, true],
      ["apply_edits", { projectId: "bin-1", revision, edits: [{ type: "update_label", labelId: "label-1", settings: {} }] }, false],
      ["apply_edits", { projectId: "bin-1", revision, edits: [{ type: "remove_label", labelId: "label-1" }] }, true],
      ["apply_edits", { projectId: "bin-1", revision, edits: [{ type: "set_materials", settings: { textColor: "#112233" } }] }, true],
      ["apply_edits", { projectId: "bin-1", revision, edits: [{ type: "set_materials", settings: { textColor: null } }] }, true],
      ["apply_edits", { projectId: "bin-1", revision, edits: [{ type: "set_materials", settings: { textColor: "red" } }] }, false],
      ["apply_edits", { projectId: "bin-1", revision, edits: [{ type: "add_svg_pocket", svgRef: "calipers.svg", positionMm: { x: -20, y: 0 }, depth: { mode: "mm", value: 10 }, cornerRoundMm: 1, topFilletMm: 1, bottomFilletMm: 2 }] }, true],
      ["apply_edits", { projectId: "bin-1", revision, edits: [{ type: "add_svg_pocket", svgRef: "calipers.svg", depth: { mode: "mm", value: 10 }, bottomFilletMm: 7 }] }, false],
      ["apply_edits", { projectId: "bin-1", revision, edits: [{ type: "add_svg_pocket", svgRef: "CALIPERS.SVG", depth: { mode: "remaining", floorThicknessMm: 7 } }] }, true],
      ["apply_edits", { projectId: "bin-1", revision, edits: [{ type: "add_svg_pocket", svgRef: "bad..name.svg", depth: { mode: "mm", value: 10 } }] }, false],
      ["apply_edits", { projectId: "bin-1", revision, edits: [{ type: "add_svg_pocket", svgRef: "calipers.svg" }] }, false],
      ["apply_edits", { projectId: "bin-1", revision, edits: [{ type: "update_pocket", pocketId: "p-1", settings: { positionMm: { x: 10, y: -5 }, rotationDeg: 90, cornerRoundMm: 0.5, topFilletMm: 1, bottomFilletMm: 2 } }] }, true],
      ["apply_edits", { projectId: "bin-1", revision, edits: [{ type: "update_pocket", pocketId: "p-1", settings: { topFilletMm: 6 } }] }, false],
      ["apply_edits", { projectId: "bin-1", revision, edits: [{ type: "update_pocket", pocketId: "p-1", settings: { cornerRoundMm: -1 } }] }, false],
      ["apply_edits", { projectId: "bin-1", revision, edits: [{ type: "update_pocket", pocketId: "p-1", settings: {} }] }, false],
      ["apply_edits", { projectId: "bin-1", revision, edits: [{ type: "remove_pocket", pocketId: "p-1" }] }, true],
      ["apply_edits", { projectId: "bin-1", revision, edits: [{ type: "remove_pocket", pocketId: "" }] }, false],
      ["apply_edits", { projectId: "bin-1", revision, edits: [{ type: "add_finger_access", centerMm: { x: 0, y: 10 }, kind: "oblong-straight", diameterMm: 18, depthMm: 10, lengthMm: 30, rotationDeg: 90 }] }, true],
      ["apply_edits", { projectId: "bin-1", revision, edits: [{ type: "add_finger_access", centerMm: { x: 0, y: 0 }, diameterMm: 95 }] }, false],
      ["apply_edits", { projectId: "bin-1", revision, edits: [{ type: "add_finger_access", diameterMm: 18 }] }, false],
      ["apply_edits", { projectId: "bin-1", revision, edits: [{ type: "update_finger_access", fingerId: "finger-1", settings: { centerMm: { x: 5, y: 0 }, depthMm: 14 } }] }, true],
      ["apply_edits", { projectId: "bin-1", revision, edits: [{ type: "update_finger_access", fingerId: "finger-1", settings: {} }] }, false],
      ["apply_edits", { projectId: "bin-1", revision, edits: [{ type: "remove_finger_access", fingerId: "finger-1" }] }, true],
      ["apply_edits", { projectId: "bin-1", revision, edits: [{ type: "set_compartments", settings: {} }] }, false],
      ["apply_edits", { projectId: "bin-1", revision, edits: [{ type: "unknown_edit" }] }, false],
      ["apply_edits", { projectId: "bin-1", revision, edits: [{ type: "set_materials", settings: {} }] }, false],

      // commit_project (MCP): direct edits required (stage_edits is CLI-only), optional previewToken from apply_edits.
      ["commit_project", { requestId: "r1", projectId: "bin-1", expectedBase: revision, edits: [validEdit] }, true],
      ["commit_project", { requestId: "r1", projectId: "bin-1", expectedBase: revision, edits: [validEdit], previewToken: `preview-${hex64}` }, true],
      ["commit_project", { requestId: "r1", projectId: "bin-1", expectedBase: revision, edits: [validEdit], previewToken: "not-a-preview-token" }, false],
      ["commit_project", { requestId: "r1", projectId: "bin-1", expectedBase: revision, planId }, false],
      ["commit_project", { requestId: "r1", projectId: "bin-1", expectedBase: revision }, false],
      ["commit_project", { requestId: "r1", projectId: "bin-1", expectedBase: revision, planId, edits: [validEdit] }, false],
      ["commit_project", { requestId: "r1", projectId: "bin-1", expectedBase: revision, edits: [{ type: "bad" }] }, false],

      // copy_project (MCP): pure copy without inline edits or planId.
      ["copy_project", { requestId: "r2", projectId: "bin-1", revision, name: "Copy", expectedBase: null }, true],
      ["copy_project", { requestId: "r2", projectId: "bin-1", revision, name: "Copy", expectedBase: null, planId }, false],
      ["copy_project", { requestId: "r2", projectId: "bin-1", revision, name: "Copy", expectedBase: null, edits: [validEdit] }, false],
      ["copy_project", { requestId: "r2", projectId: "bin-1", revision, name: "Copy", expectedBase: null, planId, edits: [validEdit] }, false],
      ["copy_project", { requestId: "r2", projectId: "bin-1", revision, name: "Copy", expectedBase: null, edits: [{ type: "bad" }] }, false],

      // import_project: XOR document / planId.
      ["import_project", { requestId: "r3", name: "Imp", expectedBase: null, planId }, true],
      ["import_project", { requestId: "r3", name: "Imp", expectedBase: null, document: {} }, true],
      ["import_project", { requestId: "r3", name: "Imp", expectedBase: null }, false],
      ["import_project", { requestId: "r3", name: "Imp", expectedBase: null, planId, document: {} }, false],

      // export_revision: thicknessMm / fitCheckStyle only for fit-check-stl.
      ["export_revision", { projectId: "bin-1", revision, format: "fit-check-stl", thicknessMm: 0.8, fitCheckStyle: "outline" }, true],
      ["export_revision", { projectId: "bin-1", revision, format: "layout-svg" }, true],
      ["export_revision", { projectId: "bin-1", revision, format: "layout-svg", thicknessMm: 0.8 }, false],
      ["export_revision", { projectId: "bin-1", revision, format: "stl" }, true],
      ["export_revision", { projectId: "bin-1", revision, format: "stl", thicknessMm: 0.8 }, false],
      ["export_revision", { projectId: "bin-1", revision, format: "3mf", fitCheckStyle: "full" }, false],

      // inspect_photo & trace_photo: photoRef, ROI, calibrationOverride, highDetail, and saveSvgName parity.
      ["inspect_photo", { photoRef: "wrench.jpg" }, true],
      ["inspect_photo", { photoRef: "IMG_1042.PNG", includeOverlayImage: true }, true],
      ["inspect_photo", { photoRef: "photo.webp", calibrationOverride: { kind: "manual-ruler", startPx: { x: 0, y: 0 }, endPx: { x: 400, y: 0 }, lengthMm: 100 } }, true],
      ["inspect_photo", { photoRef: "photo.jpg", calibrationOverride: { kind: "paper-corners", paper: "letter", orientation: "landscape", corners: [{ x: 0, y: 0 }, { x: 100, y: 0 }, { x: 100, y: 100 }, { x: 0, y: 100 }] } }, true],
      ["inspect_photo", { photoRef: "photo.jpg", calibrationOverride: { kind: "paper-corners", paper: "letter", corners: [{ x: 0, y: 0 }, { x: 100, y: 0 }] } }, false],
      ["inspect_photo", { photoRef: "bad..photo.jpg" }, false],
      ["inspect_photo", { photoRef: "NUL.png" }, false],
      ["inspect_photo", { photoRef: "pocketry-export-11111111-2222-3333-4444-555555555555.png" }, false],
      ["inspect_photo", { photoRef: "tool.gif" }, false],
      ["trace_photo", { photoRef: "wrench.jpg", roi: { x: 10, y: 20, width: 200, height: 150 }, boundary: "teed", highDetail: true, marginMm: 0.5, annotateVertices: true, includeVertices: true, saveSvgName: "wrench.svg", includeOverlayImage: true }, true],
      ["trace_photo", { photoRef: "wrench.jpg", boundary: "color", highDetail: true }, false],
      ["trace_photo", { photoRef: "wrench.jpg", includeInteriorHoles: true, highDetail: true }, false],
      ["trace_photo", { photoRef: "wrench.jpg", boundary: "auto", includeInteriorHoles: true, highDetail: true }, false],
      ["trace_photo", { photoRef: "wrench.jpg", boundary: "teed", includeInteriorHoles: true, highDetail: true }, true],
      ["trace_photo", { photoRef: "wrench.jpg", roi: { x: 10, y: 20, width: 8, height: 150 } }, false],
      ["trace_photo", { photoRef: "wrench.jpg", boundary: "invalid" }, false],
      ["trace_photo", { photoRef: "wrench.jpg", marginMm: 6 }, false],
      ["trace_photo", { photoRef: "wrench.jpg", saveSvgName: "bad..name.svg" }, false],
      ["trace_photo", { photoRef: "wrench.jpg", saveSvgName: "pocketry-reserved.svg" }, false],
      ["trace_photo", { photoRef: "wrench.jpg", saveSvgName: "CON.svg" }, false],
      ["edit_trace_outline", { svgRef: "wrench.svg", photoRef: "wrench.jpg", edits: [{ type: "replace_span", contourIndex: 0, fromIndex: 2, toIndex: 5, points: [{ x: 100, y: 120 }] }], includeOverlayImage: true }, true],
      ["edit_trace_outline", { contours: [{ outer: [{ x: 0, y: 0 }, { x: 50, y: 0 }, { x: 50, y: 50 }] }], workingSizePx: { width: 200, height: 200 }, mmPerPx: 0.25, edits: [{ type: "apply_symmetry", contourIndex: 0, side: "average" }], saveSvgName: "sym.svg" }, true],
      ["edit_trace_outline", { contours: [{ contourIndex: 0, outer: [{ i: 0, x: 0, y: 0 }, { i: 1, x: 50, y: 0 }, { i: 2, x: 50, y: 50 }], holes: [[{ i: 0, x: 10, y: 10 }, { i: 1, x: 20, y: 10 }, { i: 2, x: 20, y: 20 }]] }], workingSizePx: { width: 200, height: 200 }, mmPerPx: 0.25, edits: [] }, true],
      ["edit_trace_outline", { contours: [{ contourIndex: 0, extra: 1, outer: [{ i: 0, x: 0, y: 0 }, { i: 1, x: 50, y: 0 }, { i: 2, x: 50, y: 50 }] }], workingSizePx: { width: 200, height: 200 }, mmPerPx: 0.25, edits: [] }, false],
      ["edit_trace_outline", { svgRef: "wrench.svg", edits: [], replaceSvg: { svgRef: "wrench.svg", expectedSha256: hex64 } }, true],
      ["edit_trace_outline", { edits: [] }, false],
      ["edit_trace_outline", { svgRef: "wrench.svg", contours: [{ outer: [{ x: 0, y: 0 }, { x: 50, y: 0 }, { x: 50, y: 50 }] }], edits: [] }, false],
      ["edit_trace_outline", { svgRef: "wrench.svg", edits: [], saveSvgName: "a.svg", replaceSvg: { svgRef: "wrench.svg", expectedSha256: hex64 } }, false],
      ["edit_trace_outline", { svgRef: "wrench.svg", edits: [{ type: "simplify", toleranceMm: 10 }] }, false],
      ["stage_svg_bin", { svgRef: "LPT1.svg", options: { objectDepthMm: 10 } }, false],
    ];

    for (const [toolName, payload, expected] of cases) {
      const advertised = byName.get(toolName)!.inputSchema;
      const schemaAccepted = matchesJsonSchema(advertised, payload);
      const runtimeAccepted = registry.get(toolName)!.schema.safeParse(payload).success;
      expect({ toolName, payload, schemaAccepted, runtimeAccepted }).toEqual({
        toolName, payload, schemaAccepted: expected, runtimeAccepted: expected,
      });
    }
  });

  it("reads a single CLI JSON object and rejects malformed input", async () => {
    expect(await readCliInput(Readable.from([Buffer.from('{"limit":2}')]))).toEqual({ limit: 2 });
    await expect(readCliInput(Readable.from([Buffer.from("{")]))).rejects.toMatchObject({ code: "validation" });
  });

  it("honors cancellation during conflict recovery preflight without publishing a revision", async () => {
    const files = new Map<string, Uint8Array>();
    const folder: LibraryFolder = {
      async *entries() { for (const name of files.keys()) yield { name, kind: "file" }; },
      async read(name) { return files.has(name) ? { bytes: files.get(name)!, modifiedAt: 0 } : null; },
      async publish(name, bytes) { files.set(name, bytes); },
    };
    const library = new ConnectedLibrary(folder);
    const change = (parents: string[], columns: number) => ({ projectId: "tray", parents, name: "Tray", doc: folderFixture("Tray", columns) });
    const seed = await library.commit({ requestId: "create", changes: [change([], 1)] });
    if (!("publications" in seed)) throw new Error("Missing seed publication");
    const base = seed.publications[0].revision;
    await Promise.all(raceFolders(folder, folder).map((writer, index) => new ConnectedLibrary(writer)
      .commit({ requestId: `writer-${index}`, changes: [change([base], index + 2)] })));
    const original = await library.list();
    const expectedHeads = original[0].heads.map(head => head.revision);
    expect(expectedHeads).toHaveLength(2);

    const scanning = Promise.withResolvers<void>();
    const resume = Promise.withResolvers<void>();
    const cancelled = Promise.withResolvers<void>();
    let scans = 0;
    const pausingFolder: LibraryFolder = {
      ...folder,
      async *entries() {
        if (++scans === 2) {
          scanning.resolve();
          await resume.promise;
        }
        yield* folder.entries();
      },
    };
    const running = new AutomationService(new ConnectedLibrary(pausingFolder), artifacts, new ProjectEditLocks(async () => () => {}));
    const execute = running.execute.bind(running);
    vi.spyOn(running, "execute").mockImplementation((name, args, signal) => {
      signal?.addEventListener("abort", () => cancelled.resolve(), { once: true });
      return execute(name, args, signal);
    });
    const input = new PassThrough();
    const received: { id: number }[] = [];
    const output = new Writable({ write(chunk, _encoding, done) { received.push(JSON.parse(chunk.toString())); done(); } });
    const server = serveMcp(running, input, output);
    const send = (message: object) => input.write(JSON.stringify({ jsonrpc: "2.0", ...message }) + "\n");

    try {
      send({ id: 1, method: "initialize", params: { protocolVersion: MCP_VERSION, capabilities: {}, clientInfo: { name: "test", version: "1" } } });
      send({ method: "notifications/initialized" });
      send({ id: 2, method: "tools/call", params: { name: "keep_both", arguments: {
        requestId: "cancelled-recovery", projectId: "tray", expectedHeads, keep: expectedHeads[0],
      } } });
      await scanning.promise;
      send({ method: "notifications/cancelled", params: { requestId: 2 } });
      await cancelled.promise;
    } finally {
      resume.resolve();
      input.end();
      await server;
    }
    expect(received.map(reply => reply.id)).toEqual([1]);
    expect(await library.inspect("cancelled-recovery")).toMatchObject({ status: "not-found" });
    expect(await library.list()).toEqual(original);
    expect(files.size).toBe(3);
  });

  it("preserves issue.path arrays on MCP validation errors and enforces previewToken across SVG edits", async () => {
    const request = (id: number, method: string, params?: object) => ({ jsonrpc: "2.0", id, method, params });

    // Validation errors over MCP must preserve issue.path as an array (matching service.ts and CLI).
    const validationInput = new PassThrough();
    const invalidReplies: Array<{ id: number; result?: { isError?: boolean; structuredContent?: unknown } }> = [];
    let validationWaiter: (() => void) | null = null;
    const invalidOutput = new Writable({
      write(chunk, _encoding, done) {
        invalidReplies.push(JSON.parse(chunk.toString()));
        validationWaiter?.();
        validationWaiter = null;
        done();
      },
    });
    const sendValidationAndWait = async (frame: object) => {
      const before = invalidReplies.length;
      const done = new Promise<void>(resolve => { validationWaiter = resolve; });
      validationInput.write(JSON.stringify(frame) + "\n");
      if (invalidReplies.length === before) await done;
      return invalidReplies.at(-1)!;
    };
    const validationServer = serveMcp(service, validationInput, invalidOutput);
    try {
      await sendValidationAndWait(request(1, "initialize", { protocolVersion: MCP_VERSION, capabilities: {}, clientInfo: { name: "test", version: "1.0" } }));
      validationInput.write(JSON.stringify({ jsonrpc: "2.0", method: "notifications/initialized" }) + "\n");

      const limitReply = await sendValidationAndWait(request(2, "tools/call", { name: "list_projects", arguments: { limit: 0 } }));
      expect(limitReply.result).toMatchObject({
        isError: true,
        structuredContent: {
          ok: false,
          error: {
            code: "validation",
            details: {
              issues: [expect.objectContaining({ path: ["limit"], message: expect.any(String) })],
            },
          },
        },
      });

      const nestedReply = await sendValidationAndWait(request(3, "tools/call", {
        name: "apply_edits",
        arguments: {
          projectId: "bin-1",
          revision: "a".repeat(64),
          edits: [{ type: "add_basic_pocket", shape: "rectangle", widthMm: -5, lengthMm: 10, depth: { mode: "mm", value: 8 } }],
        },
      }));
      expect(nestedReply.result).toMatchObject({
        isError: true,
        structuredContent: {
          ok: false,
          error: {
            code: "validation",
            details: {
              issues: expect.arrayContaining([
                expect.objectContaining({ path: ["edits", 0, "widthMm"], message: expect.any(String) }),
              ]),
            },
          },
        },
      });
    } finally {
      validationInput.end();
      await validationServer;
    }

    // End-to-end MCP previewToken check: replacing an SVG between apply_edits and commit_project fails with conflict.
    const files = new Map<string, Uint8Array>();
    const folder: LibraryFolder = {
      async *entries() { for (const name of files.keys()) yield { name, kind: "file" }; },
      async read(name) { return files.has(name) ? { bytes: files.get(name)!, modifiedAt: 0 } : null; },
      async publish(name, bytes) { files.set(name, bytes); },
    };
    const svg20 = '<svg xmlns="http://www.w3.org/2000/svg" width="20mm" height="10mm" viewBox="0 0 20 10"><rect x="0" y="0" width="20" height="10"/></svg>';
    const svg32 = '<svg xmlns="http://www.w3.org/2000/svg" width="32mm" height="10mm" viewBox="0 0 32 10"><rect x="0" y="0" width="32" height="10"/></svg>';
    let currentSvg = svg20;
    const liveService = new AutomationService(
      new ConnectedLibrary(folder),
      artifacts,
      new ProjectEditLocks(async () => () => {}),
      {
        async listSvgImports() { return { imports: [{ name: "tool.svg", bytes: Buffer.byteLength(currentSvg) }], truncated: false }; },
        async readSvgImport(name) {
          if (name !== "tool.svg") throw new Error("unexpected svg");
          return Buffer.from(currentSvg, "utf8");
        },
        async savePlan() { throw new Error("apply_edits must not stage files"); },
        async readPlan() { return null; },
      },
    );

    const created = await liveService.commands.create_project.execute({
      name: "MCP Preview Token", requestId: "mcp-pt-create", expectedBase: null, gridX: 2, gridY: 1, heightUnits: 4, fill: "solid",
    }, new AbortController().signal);
    if (!("publications" in created.outcome)) throw new Error("Missing publication");
    const projectId = created.outcome.publications[0].projectIds[0];
    const baseRevision = created.outcome.publications[0].revision;
    const edits = [{ type: "add_svg_pocket", svgRef: "tool.svg", depth: { mode: "mm", value: 10 } }];

    const input = new PassThrough();
    const replies: Array<{ id: number; result?: { isError?: boolean; structuredContent?: { ok: boolean; result?: Record<string, unknown>; error?: { code: string } } } }> = [];
    let waiter: (() => void) | null = null;
    const output = new Writable({
      write(chunk, _encoding, done) {
        replies.push(JSON.parse(chunk.toString()));
        waiter?.();
        waiter = null;
        done();
      },
    });
    const sendAndWait = async (frame: object) => {
      const before = replies.length;
      const done = new Promise<void>(resolve => { waiter = resolve; });
      input.write(JSON.stringify(frame) + "\n");
      if (replies.length === before) await done;
      return replies.at(-1)!;
    };
    const server = serveMcp(liveService, input, output);
    try {
      await sendAndWait(request(1, "initialize", { protocolVersion: MCP_VERSION, capabilities: {}, clientInfo: { name: "test", version: "1.0" } }));
      input.write(JSON.stringify({ jsonrpc: "2.0", method: "notifications/initialized" }) + "\n");

      const preview = await sendAndWait(request(2, "tools/call", {
        name: "apply_edits",
        arguments: { projectId, revision: baseRevision, edits },
      }));
      expect(preview.result?.isError).toBe(false);
      const token20 = preview.result?.structuredContent?.result?.previewToken;
      expect(token20).toMatch(/^preview-[0-9a-f]{64}$/);

      // Replace the SVG file (20 mm -> 32 mm) and try committing with the 20 mm previewToken.
      currentSvg = svg32;
      const conflicted = await sendAndWait(request(3, "tools/call", {
        name: "commit_project",
        arguments: { requestId: "mcp-pt-drift", projectId, expectedBase: baseRevision, edits, previewToken: token20 },
      }));
      expect(conflicted.result).toMatchObject({
        isError: true,
        structuredContent: { ok: false, error: { code: "conflict" } },
      });

      // Re-preview the 32 mm SVG and commit with the fresh previewToken.
      const preview32 = await sendAndWait(request(4, "tools/call", {
        name: "apply_edits",
        arguments: { projectId, revision: baseRevision, edits },
      }));
      const token32 = preview32.result?.structuredContent?.result?.previewToken;
      expect(token32).toMatch(/^preview-[0-9a-f]{64}$/);
      expect(token32).not.toBe(token20);

      const committed = await sendAndWait(request(5, "tools/call", {
        name: "commit_project",
        arguments: { requestId: "mcp-pt-commit-32", projectId, expectedBase: baseRevision, edits, previewToken: token32 },
      }));
      expect(committed.result?.isError).toBe(false);
    } finally {
      input.end();
      await server;
    }
  });

  it("emits validated, size-capped MCP image content blocks via withMcpImages while keeping structuredContent and CLI JSON image-free", async () => {
    const validPngBase64 = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=";
    // Minimal structurally valid 1x1 baseline JPEG (SOI + SOF0 + SOS + scan + EOI).
    const validJpegBase64 = Buffer.from([
      0xff, 0xd8,
      0xff, 0xc0, 0x00, 0x0b, 0x08, 0x00, 0x01, 0x00, 0x01, 0x01, 0x01, 0x11, 0x00,
      0xff, 0xda, 0x00, 0x08, 0x01, 0x01, 0x00, 0x00, 0x3f, 0x00,
      0x00,
      0xff, 0xd9,
    ]).toString("base64");
    const makePngChunk = (type: string, data: Buffer) => {
      const len = Buffer.alloc(4);
      len.writeUInt32BE(data.length, 0);
      return Buffer.concat([len, Buffer.from(type, "ascii"), data, Buffer.alloc(4)]);
    };
    const makeSizedPng = (payloadBytes: number) => {
      const sig = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
      const ihdr = Buffer.from([0, 0, 0, 1, 0, 0, 0, 1, 8, 2, 0, 0, 0]);
      return Buffer.concat([
        sig,
        makePngChunk("IHDR", ihdr),
        makePngChunk("IDAT", Buffer.alloc(payloadBytes)),
        makePngChunk("IEND", Buffer.alloc(0)),
      ]).toString("base64");
    };

    const payload = withMcpImages({ summary: "ok" }, [
      { data: validJpegBase64, mimeType: "image/jpeg" },
      { data: validPngBase64, mimeType: "image/png" },
    ]);
    // CLI JSON serialization omits symbol-attached images.
    expect(JSON.stringify(payload)).toBe('{"summary":"ok"}');
    expect(extractMcpImages(payload)).toEqual([
      { data: validJpegBase64, mimeType: "image/jpeg" },
      { data: validPngBase64, mimeType: "image/png" },
    ]);
    expect(Object.isFrozen(extractMcpImages(payload)[0])).toBe(true);

    // Reject malformed/non-canonical base64, invalid/mismatched payloads, APNG, 0-byte IDAT/scan, and >16384 px bombs.
    expect(() => withMcpImages({ summary: "bad-b64" }, [{ data: "not base64!!!", mimeType: "image/png" }])).toThrow(/base64/i);
    expect(() => withMcpImages({ summary: "header-only-jpeg" }, [{ data: Buffer.from([0xff, 0xd8, 0xff, 0xd9]).toString("base64"), mimeType: "image/jpeg" }])).toThrow(/not a valid image\/jpeg/);
    const emptyScanJpeg = Buffer.from([
      0xff, 0xd8,
      0xff, 0xc0, 0x00, 0x0b, 0x08, 0x00, 0x01, 0x00, 0x01, 0x01, 0x01, 0x11, 0x00,
      0xff, 0xda, 0x00, 0x08, 0x01, 0x01, 0x00, 0x00, 0x3f, 0x00,
      0xff, 0xd9,
    ]).toString("base64");
    expect(() => withMcpImages({ summary: "empty-scan-jpeg" }, [{ data: emptyScanJpeg, mimeType: "image/jpeg" }])).toThrow(/not a valid image\/jpeg/);
    expect(() => withMcpImages({ summary: "zero-idat-png" }, [{ data: makeSizedPng(0), mimeType: "image/png" }])).toThrow(/not a valid image\/png/);
    const apngSig = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
    const apng = Buffer.concat([
      apngSig,
      makePngChunk("IHDR", Buffer.from([0, 0, 0, 1, 0, 0, 0, 1, 8, 2, 0, 0, 0])),
      makePngChunk("acTL", Buffer.alloc(8)),
      makePngChunk("IDAT", Buffer.from([0])),
      makePngChunk("IEND", Buffer.alloc(0)),
    ]).toString("base64");
    expect(() => withMcpImages({ summary: "apng" }, [{ data: apng, mimeType: "image/png" }])).toThrow(/not a valid image\/png/);
    const bombIhdr = Buffer.from([0, 0, 0x4e, 0x20, 0, 0, 0, 1, 8, 2, 0, 0, 0]); // 20000x1
    const bombPng = Buffer.concat([
      apngSig,
      makePngChunk("IHDR", bombIhdr),
      makePngChunk("IDAT", Buffer.from([0])),
      makePngChunk("IEND", Buffer.alloc(0)),
    ]).toString("base64");
    expect(() => withMcpImages({ summary: "bomb-png" }, [{ data: bombPng, mimeType: "image/png" }])).toThrow(/not a valid image\/png/);
    expect(() => withMcpImages({ summary: "wrong-mime" }, [{ data: validPngBase64, mimeType: "image/jpeg" }])).toThrow(/not a valid image\/jpeg/);
    expect(() => withMcpImages({ summary: "wrong-mime-2" }, [{ data: validJpegBase64, mimeType: "image/png" }])).toThrow(/not a valid image\/png/);

    // Reject single oversized image payloads (> 512 KiB decoded).
    const oversized = makeSizedPng(MAX_MCP_IMAGE_BYTES);
    expect(() => withMcpImages({ summary: "big" }, [{ data: oversized, mimeType: "image/png" }])).toThrow(/MCP image payload/);

    // Allow multiple valid images within the per-reply cap, and reject totals > 1 MiB.
    const chunkPng = makeSizedPng(400 * 1024);
    expect(extractMcpImages(withMcpImages({ summary: "two" }, [
      { data: chunkPng, mimeType: "image/png" },
      { data: chunkPng, mimeType: "image/png" },
    ]))).toHaveLength(2);
    expect(MAX_MCP_REPLY_IMAGE_BYTES).toBe(1024 * 1024);
    expect(() => withMcpImages({ summary: "three" }, [
      { data: chunkPng, mimeType: "image/png" },
      { data: chunkPng, mimeType: "image/png" },
      { data: chunkPng, mimeType: "image/png" },
    ])).toThrow(/Total MCP reply image payload/);

    // Verify serveMcp emits both text and image content blocks while structuredContent stays clean.
    const spyService = new AutomationService(new ConnectedLibrary({
      async *entries() {}, async read() { return null; }, async publish() { throw new Error("Unexpected write"); },
    }), artifacts, new ProjectEditLocks(async () => () => {}));
    const caps = await spyService.commands.capabilities.execute({}, new AbortController().signal);
    vi.spyOn(spyService, "execute").mockResolvedValueOnce(
      withMcpImages({ ...caps }, [{ data: validJpegBase64, mimeType: "image/jpeg" }]),
    );
    const frames = [
      { jsonrpc: "2.0", id: 1, method: "initialize", params: { protocolVersion: MCP_VERSION, capabilities: {}, clientInfo: { name: "test", version: "1.0" } } },
      { jsonrpc: "2.0", method: "notifications/initialized" },
      { jsonrpc: "2.0", id: 2, method: "tools/call", params: { name: "capabilities", arguments: {} } },
    ];
    const received: Array<{ id: number; result?: { content?: unknown[]; structuredContent?: unknown; isError?: boolean } }> = [];
    const output = new Writable({ write(chunk, _encoding, callback) { received.push(JSON.parse(chunk.toString())); callback(); } });
    await serveMcp(spyService, Readable.from(frames.map(frame => Buffer.from(JSON.stringify(frame) + "\n"))), output);
    const callReply = received.find(frame => frame.id === 2)!;
    expect(callReply.result?.isError).toBe(false);
    expect(callReply.result?.content).toEqual([
      { type: "text", text: JSON.stringify({ ok: true, result: caps }) },
      { type: "image", data: validJpegBase64, mimeType: "image/jpeg" },
    ]);
    expect(callReply.result?.structuredContent).toEqual({
      ok: true,
      result: caps,
    });
    expect(caps.limits).toMatchObject({
      photoBytes: 10 * 1024 * 1024,
      photoMaxPixels: 50_000_000,
      photoMaxSidePx: 16_384,
      traceTimeoutMs: 60_000,
    });

    // Verify notifications/cancelled aborts an in-flight trace_photo call before writing overlay or SVG.
    let traceStarted!: () => void;
    const startedPromise = new Promise<void>(resolve => { traceStarted = resolve; });
    let traceAborted = false;
    let writes = 0;
    const cancelService = new AutomationService(
      new ConnectedLibrary({
        async *entries() {},
        async read() { return null; },
        async publish() { throw new Error("Unexpected publish"); },
      }),
      {
        async write() { writes++; return "/tmp/unexpected.png"; },
        async model() { throw new Error("Unexpected model"); },
      },
      new ProjectEditLocks(async () => () => {}),
      {
        async listSvgImports() { return { imports: [], truncated: false }; },
        async readSvgImport() { throw new Error("Unexpected svg read"); },
        async svgImportExists() { return false; },
        async writeSvgImport() { writes++; return "/tmp/unexpected.svg"; },
        async readPhoto() {
          return { bytes: new Uint8Array([1, 2, 3]), modifiedAt: new Date(0).toISOString(), header: { format: "png", mimeType: "image/png", width: 1, height: 1 } };
        },
        async savePlan() {},
        async readPlan() { return null; },
      },
      {
        async planSvgBin() { throw new Error("unused"); },
        async importSvgShape() { throw new Error("unused"); },
        async renderLayoutSvg() { throw new Error("unused"); },
        async tracePhoto(_input, signal) {
          traceStarted();
          return await new Promise((_resolve, reject) => {
            signal.addEventListener("abort", () => {
              traceAborted = true;
              reject(new Error("aborted"));
            }, { once: true });
          });
        },
      },
    );
    const cancelIn = new PassThrough();
    const cancelReplies: Array<{ id: number; result?: unknown }> = [];
    let cancelWaiter: (() => void) | null = null;
    const cancelOut = new Writable({
      write(chunk, _enc, cb) {
        cancelReplies.push(JSON.parse(chunk.toString()));
        cancelWaiter?.();
        cancelWaiter = null;
        cb();
      },
    });
    const waitReply = async (frame: object) => {
      const before = cancelReplies.length;
      const done = new Promise<void>(resolve => { cancelWaiter = resolve; });
      cancelIn.write(JSON.stringify(frame) + "\n");
      if (cancelReplies.length === before) await done;
      return cancelReplies.at(-1)!;
    };
    const cancelServer = serveMcp(cancelService, cancelIn, cancelOut);
    try {
      await waitReply({ jsonrpc: "2.0", id: 1, method: "initialize", params: { protocolVersion: MCP_VERSION, capabilities: {}, clientInfo: { name: "test", version: "1.0" } } });
      cancelIn.write(JSON.stringify({ jsonrpc: "2.0", method: "notifications/initialized" }) + "\n");
      cancelIn.write(JSON.stringify({
        jsonrpc: "2.0",
        id: 2,
        method: "tools/call",
        params: { name: "trace_photo", arguments: { photoRef: "tool.png", saveSvgName: "cancelled.svg" } },
      }) + "\n");
      await startedPromise;
      cancelIn.write(JSON.stringify({ jsonrpc: "2.0", method: "notifications/cancelled", params: { requestId: 2 } }) + "\n");
      const pingReply = await waitReply({ jsonrpc: "2.0", id: 3, method: "ping" });
      expect(pingReply.id).toBe(3);
    } finally {
      cancelIn.end();
      await cancelServer;
    }
    expect(traceAborted).toBe(true);
    expect(writes).toBe(0);
    expect(cancelReplies.some(r => r.id === 2)).toBe(false);
  });
});
