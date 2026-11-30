import { PassThrough, Readable, Writable } from "node:stream";
import { describe, expect, it, vi } from "vitest";
import type { LibraryFolder } from "../../shared/project-library/adapter";
import { ConnectedLibrary } from "../../shared/project-library/library";
import { folderFixture, raceFolders } from "../project-library/folder.test-support";
import { AutomationService } from "./service";
import { ProjectEditLocks } from "./project-locks";
import { MCP_INSTRUCTIONS, MCP_VERSION, mcpToolDefinitions, readCliInput, serveMcp } from "./stdio";

const artifacts = {
  async write() { throw new Error("Unexpected artifact"); },
  async model() { throw new Error("Unexpected geometry build"); },
};
const service = new AutomationService(new ConnectedLibrary({
  async *entries() {}, async read() { return null; }, async publish() { throw new Error("Unexpected write"); },
}), artifacts, new ProjectEditLocks(async () => () => {}));

describe("stdio automation", () => {
  it("negotiates MCP, publishes schemas, and runs a tool with protocol-only output", async () => {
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
      expect.objectContaining({ id: 2, result: expect.objectContaining({ protocolVersion: MCP_VERSION, instructions: MCP_INSTRUCTIONS }) }),
      expect.objectContaining({ id: 3, result: { tools: expect.arrayContaining([
        expect.objectContaining({ name: "commit_project", inputSchema: expect.objectContaining({
          type: "object",
          required: expect.arrayContaining(["requestId", "projectId", "expectedBase"]),
          properties: expect.objectContaining({ planId: expect.any(Object), edits: expect.any(Object) }),
        }) }),
        expect.objectContaining({ name: "apply_edits", annotations: expect.objectContaining({ readOnlyHint: true }) }),
        expect.objectContaining({ name: "stage_edits", annotations: expect.objectContaining({ readOnlyHint: false }) }),
        expect.objectContaining({ name: "list_imports", annotations: expect.objectContaining({ readOnlyHint: true }) }),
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
  });

  it("compacts MCP tools/list schemas without duplicating edit or SVG option schemas", () => {
    const tools = mcpToolDefinitions(service);
    const byName = new Map(tools.map(tool => [tool.name, tool]));
    const serialized = JSON.stringify(tools);
    expect(serialized).not.toContain('"$schema"');
    expect(serialized).not.toContain("00000000-0000-0000-0000-000000000000");

    const applyEdits = JSON.stringify(byName.get("apply_edits")!.inputSchema);
    const stageEdits = JSON.stringify(byName.get("stage_edits")!.inputSchema);
    const commitProject = JSON.stringify(byName.get("commit_project")!.inputSchema);
    const copyProject = JSON.stringify(byName.get("copy_project")!.inputSchema);
    const stageSvg = JSON.stringify(byName.get("stage_svg_bin")!.inputSchema);
    const previewSvg = JSON.stringify(byName.get("preview_svg_bin")!.inputSchema);

    expect(applyEdits).toContain("set_compartments");
    expect(applyEdits).toContain("set_pocket_clearance");
    expect(stageEdits).not.toContain("set_compartments");
    expect(commitProject).not.toContain("set_compartments");
    expect(copyProject).not.toContain("set_compartments");
    expect(commitProject).toContain('"planId"');
    expect(copyProject).toContain('"planId"');
    expect(stageSvg).toContain("objectDepthMm");
    expect(previewSvg).not.toContain("objectDepthMm");
    expect(Buffer.byteLength(serialized)).toBeLessThan(16_000);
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
});
