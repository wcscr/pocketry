import { mkdtemp, readdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { PassThrough, Writable } from "node:stream";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { ConnectedLibrary } from "../../shared/project-library/library";
import type { LibraryFolder } from "../../shared/project-library/adapter";
import { NodeLibraryFolder } from "../project-library/node-folder";
import { nodeCompute } from "./node-artifacts";
import { nodeProjectEditLocks } from "./project-locks";
import { AutomationService, MAX_SVG_BYTES } from "./service";
import { MCP_VERSION, serveMcp } from "./stdio";

const SAMPLE_SVG = '<svg xmlns="http://www.w3.org/2000/svg" width="30mm" height="16mm" viewBox="0 0 30 16"><rect x="2" y="2" width="26" height="12"/></svg>';

let root: string;
let workerDir: string;

beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), "pocketry-svg-worker-lib-"));
  workerDir = await mkdtemp(join(tmpdir(), "pocketry-svg-worker-script-"));
});

afterEach(async () => {
  await rm(root, { recursive: true, force: true });
  await rm(workerDir, { recursive: true, force: true });
});

async function writeHangingWorker(startedMarkerPath: string): Promise<string> {
  const scriptPath = join(workerDir, "hanging-worker.mjs");
  // Synchronously block the worker thread with a CPU loop (mirroring heavy SVG planning)
  // after writing a marker file so the test knows the worker is actively executing.
  const code = `
import { writeFileSync } from "node:fs";
writeFileSync(${JSON.stringify(startedMarkerPath)}, "running");
const end = Date.now() + 60_000;
while (Date.now() < end) {
  // Busy-spin inside worker thread to prove the main MCP event loop stays responsive.
}
`;
  await writeFile(scriptPath, code, "utf8");
  return scriptPath;
}

async function waitForFile(path: string, timeoutMs = 5_000): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    try {
      const files = await readdir(workerDir);
      if (files.some(name => join(workerDir, name) === path)) return;
    } catch {
      // Directory still initializing
    }
    await new Promise(resolve => setTimeout(resolve, 10));
  }
  throw new Error(`Timed out waiting for marker file ${path}`);
}

function createMcpHarness(service: AutomationService) {
  const input = new PassThrough();
  const waiters = new Map<number, (message: Record<string, unknown>) => void>();
  const received: Record<string, unknown>[] = [];
  const output = new Writable({
    write(chunk, _encoding, done) {
      const text = chunk.toString();
      for (const line of text.split("\n")) {
        if (!line.trim()) continue;
        const msg = JSON.parse(line) as Record<string, unknown>;
        received.push(msg);
        if (typeof msg.id === "number" && waiters.has(msg.id)) {
          waiters.get(msg.id)!(msg);
          waiters.delete(msg.id);
        }
      }
      done();
    },
  });
  const server = serveMcp(service, input, output);
  const send = (message: object) => input.write(JSON.stringify({ jsonrpc: "2.0", ...message }) + "\n");
  const nextReply = (id: number, timeoutMs = 5_000) => new Promise<Record<string, unknown>>((resolve, reject) => {
    const existing = received.find(msg => msg.id === id);
    if (existing) { resolve(existing); return; }
    const timer = setTimeout(() => {
      waiters.delete(id);
      reject(new Error(`Timed out waiting for reply id=${id}`));
    }, timeoutMs);
    waiters.set(id, msg => {
      clearTimeout(timer);
      resolve(msg);
    });
  });
  return { input, received, server, send, nextReply };
}

describe("cancellable SVG worker lifecycle", () => {
  it("answers ping during an in-flight preview, terminates the worker on cancel, and runs the next call on the same connection", async () => {
    const markerPath = join(workerDir, "worker-started");
    const workerUrl = await writeHangingWorker(markerPath);
    const folder = await NodeLibraryFolder.connect(root);
    const service = new AutomationService(
      new ConnectedLibrary(folder),
      {
        write: (ext, bytes) => folder.publishArtifact(ext, bytes),
        model: async () => { throw new Error("Unexpected model export"); },
      },
      nodeProjectEditLocks(folder),
      folder,
      nodeCompute({ workerUrl, timeoutMs: 30_000 }),
    );
    const mcp = createMcpHarness(service);

    try {
      mcp.send({ id: 1, method: "initialize", params: { protocolVersion: MCP_VERSION, capabilities: {}, clientInfo: { name: "test", version: "1" } } });
      await mcp.nextReply(1);
      mcp.send({ method: "notifications/initialized" });

      // Start a CPU-bound preview inside the worker.
      mcp.send({ id: 2, method: "tools/call", params: { name: "preview_svg_bin", arguments: { svg: SAMPLE_SVG, options: { objectDepthMm: 8 } } } });
      await waitForFile(markerPath);

      // Ping must succeed immediately while the worker thread is spinning.
      mcp.send({ id: 3, method: "ping" });
      const pingReply = await mcp.nextReply(3);
      expect(pingReply).toEqual({ jsonrpc: "2.0", id: 3, result: {} });

      // Cancel the preview and immediately issue the next tool call on the same connection.
      mcp.send({ method: "notifications/cancelled", params: { requestId: 2 } });
      mcp.send({ id: 4, method: "tools/call", params: { name: "capabilities", arguments: {} } });
      const nextCall = await mcp.nextReply(4) as { result: { isError: boolean; structuredContent: { ok: boolean } } };
      expect(nextCall.result.isError).toBe(false);
      expect(nextCall.result.structuredContent.ok).toBe(true);
    } finally {
      mcp.input.end();
      await mcp.server;
      service.close();
    }

    // Cancelled preview emitted no response for id=2 and wrote nothing to the library folder.
    expect(mcp.received.some(msg => msg.id === 2)).toBe(false);
    expect(await readdir(root)).toEqual([]);
  });

  it("returns resource-limit and releases the worker when a preview exceeds its wall-clock time limit", async () => {
    const markerPath = join(workerDir, "timeout-started");
    const workerUrl = await writeHangingWorker(markerPath);
    const folder = await NodeLibraryFolder.connect(root);
    const service = new AutomationService(
      new ConnectedLibrary(folder),
      {
        write: (ext, bytes) => folder.publishArtifact(ext, bytes),
        model: async () => { throw new Error("Unexpected model export"); },
      },
      nodeProjectEditLocks(folder),
      folder,
      nodeCompute({ workerUrl, timeoutMs: 120 }),
    );
    const mcp = createMcpHarness(service);

    try {
      mcp.send({ id: 1, method: "initialize", params: { protocolVersion: MCP_VERSION, capabilities: {}, clientInfo: { name: "test", version: "1" } } });
      await mcp.nextReply(1);
      mcp.send({ method: "notifications/initialized" });

      mcp.send({ id: 2, method: "tools/call", params: { name: "preview_svg_bin", arguments: { svg: SAMPLE_SVG, options: { objectDepthMm: 8 } } } });
      const timeoutReply = await mcp.nextReply(2) as {
        result: { isError: boolean; structuredContent: { ok: false; error: { code: string; message: string } } };
      };
      expect(timeoutReply.result.isError).toBe(true);
      expect(timeoutReply.result.structuredContent).toMatchObject({
        ok: false,
        error: { code: "resource-limit" },
      });

      // Active slot and worker are released; subsequent commands run normally.
      mcp.send({ id: 3, method: "tools/call", params: { name: "capabilities", arguments: {} } });
      const nextReply = await mcp.nextReply(3) as { result: { isError: boolean; structuredContent: { ok: boolean } } };
      expect(nextReply.result.isError).toBe(false);
      expect(nextReply.result.structuredContent.ok).toBe(true);
    } finally {
      mcp.input.end();
      await mcp.server;
      service.close();
    }

    expect(await readdir(root)).toEqual([]);
  });

  it("propagates worker validation errors and preserves read-only preview results and size limits", async () => {
    const echoWorkerPath = join(workerDir, "result-worker.mjs");
    await writeFile(echoWorkerPath, `
import { parentPort, workerData } from "node:worker_threads";
if (workerData.svgText.includes("bad-svg")) {
  parentPort.postMessage({ ok: false, code: "validation", message: "SVG import: Open path; close every pocket outline first." });
} else {
  parentPort.postMessage({
    ok: true,
    result: {
      summary: { gridX: 1, gridY: 1, heightUnits: 2, warnings: [] },
      project: { schemaVersion: 61, name: workerData.name, spec: {}, shapes: [], cutouts: [], fingerHoles: [] },
    },
  });
}
`, "utf8");
    const workerUrl = echoWorkerPath;
    const folder = await NodeLibraryFolder.connect(root);
    const service = new AutomationService(
      new ConnectedLibrary(folder),
      {
        write: (ext, bytes) => folder.publishArtifact(ext, bytes),
        model: async () => { throw new Error("Unexpected model export"); },
      },
      nodeProjectEditLocks(folder),
      folder,
      nodeCompute({ workerUrl, timeoutMs: 5_000 }),
    );

    const preview = await service.commands.preview_svg_bin.execute({
      svg: SAMPLE_SVG,
      options: { objectDepthMm: 8 },
      includeProject: true,
    }, new AbortController().signal);
    expect(preview).toMatchObject({
      summary: { gridX: 1, gridY: 1, heightUnits: 2 },
      project: { name: "SVG pocket" },
    });
    expect(await readdir(root)).toEqual([]);

    await expect(service.execute("preview_svg_bin", {
      svg: "<svg>bad-svg</svg>",
      options: { objectDepthMm: 8 },
    })).rejects.toMatchObject({ code: "validation", message: expect.stringContaining("Open path") });

    // Input size limit still rejects before spawning a worker.
    await expect(service.execute("preview_svg_bin", {
      svg: "x".repeat(MAX_SVG_BYTES + 1),
      options: { objectDepthMm: 8 },
    })).rejects.toMatchObject({ code: "validation" });
  });

  it("keeps answering ping while a next tool call waits for a cancelled folder read to finish cleanup", async () => {
    const readStarted = Promise.withResolvers<void>();
    const releaseRead = Promise.withResolvers<void>();
    const pausingFolder: LibraryFolder = {
      async *entries() {
        readStarted.resolve();
        await releaseRead.promise;
      },
      async read() { return null; },
      async publish() {},
    };
    const service = new AutomationService(
      new ConnectedLibrary(pausingFolder),
      {
        write: async () => { throw new Error("Unexpected write"); },
        model: async () => { throw new Error("Unexpected model export"); },
      },
      nodeProjectEditLocks(await NodeLibraryFolder.connect(root)),
    );
    const mcp = createMcpHarness(service);

    try {
      mcp.send({ id: 1, method: "initialize", params: { protocolVersion: MCP_VERSION, capabilities: {}, clientInfo: { name: "test", version: "1" } } });
      await mcp.nextReply(1);
      mcp.send({ method: "notifications/initialized" });

      // Hold a list_projects folder read open, cancel it, then send capabilities followed by ping.
      mcp.send({ id: 2, method: "tools/call", params: { name: "list_projects", arguments: {} } });
      await readStarted.promise;
      mcp.send({ method: "notifications/cancelled", params: { requestId: 2 } });
      mcp.send({ id: 3, method: "tools/call", params: { name: "capabilities", arguments: {} } });
      mcp.send({ id: 4, method: "ping" });

      // Ping must return BEFORE the cancelled folder read finishes cleanup.
      const pingReply = await mcp.nextReply(4);
      expect(pingReply).toEqual({ jsonrpc: "2.0", id: 4, result: {} });
      expect(mcp.received.some(msg => msg.id === 3)).toBe(false);

      // Once cleanup finishes, capabilities runs and replies cleanly; cancelled id=2 emits nothing.
      releaseRead.resolve();
      const capReply = await mcp.nextReply(3) as { result: { isError: boolean; structuredContent: { ok: boolean } } };
      expect(capReply.result.isError).toBe(false);
      expect(capReply.result.structuredContent.ok).toBe(true);
    } finally {
      releaseRead.resolve();
      mcp.input.end();
      await mcp.server;
      service.close();
    }

    expect(mcp.received.some(msg => msg.id === 2)).toBe(false);
  });
});
