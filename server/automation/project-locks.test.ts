import { spawn, spawnSync } from "node:child_process";
import { chmod, mkdtemp, readdir, readFile, rm, stat, utimes, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createInterface } from "node:readline";
import { fileURLToPath } from "node:url";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { ConnectedLibrary } from "../../shared/project-library/library";
import { digest, encode } from "../../shared/project-library/format";
import { folderFixture } from "../project-library/folder.test-support";
import { MAX_STAGED_PLANS, NodeLibraryFolder, stagedPlanFilename } from "../project-library/node-folder";
import { MCP_VERSION } from "./stdio";

const repo = fileURLToPath(new URL("../../", import.meta.url));
const cli = ["--import", "tsx", "server/automation/cli.ts"];
const edits = [{ type: "set_compartments", settings: { columns: 2 } }];

function startWorker(root: string) {
  const child = spawn(process.execPath, [...cli, "--library", root, "mcp"], { cwd: repo, stdio: "pipe" });
  let stderr = "";
  child.stderr.setEncoding("utf8").on("data", (chunk: string) => { stderr += chunk; });
  child.stdin.on("error", () => {}); // A worker can die before its next request.
  const exited = new Promise<number | null>((resolve, reject) => {
    child.once("error", reject);
    child.once("close", resolve);
  });
  const output = createInterface({ input: child.stdout })[Symbol.asyncIterator]();
  let sequence = 0;

  const send = (message: object) => child.stdin.write(JSON.stringify({ jsonrpc: "2.0", ...message }) + "\n");
  const request = async (method: string, params: object) => {
    const id = ++sequence;
    send({ id, method, params });
    const reply = await output.next();
    if (reply.done) throw new Error(`Worker closed before replying to ${method}. ${stderr}`);
    const frame = JSON.parse(reply.value);
    expect(frame.id).toBe(id);
    expect(frame.error).toBeUndefined();
    return frame.result;
  };

  return {
    async initialize() {
      const reply = await request("initialize", { protocolVersion: MCP_VERSION, capabilities: {}, clientInfo: { name: "test", version: "1" } });
      expect(reply.protocolVersion).toBe(MCP_VERSION);
      send({ method: "notifications/initialized" });
    },
    async call(name: string, args: object) { return (await request("tools/call", { name, arguments: args })).structuredContent; },
    async stop(crash = false) {
      if (crash) child.kill("SIGKILL");
      else child.stdin.end();
      return exited;
    },
  };
}

describe("automation project locks across worker processes", () => {
  let root: string;
  let folder: NodeLibraryFolder;
  let library: ConnectedLibrary;
  let base: string;
  let workers: ReturnType<typeof startWorker>[];

  beforeEach(async () => {
    root = await mkdtemp(join(tmpdir(), "pocketry-edit-locks-"));
    workers = [];
    folder = await NodeLibraryFolder.connect(root);
    library = new ConnectedLibrary(folder);
    const seed = await library.commit({ requestId: "seed", changes: ["tray-a", "tray-b"].map(projectId => ({
      projectId, name: projectId, parents: [], doc: folderFixture(projectId, 1),
    })) });
    if (!("publications" in seed)) throw new Error("Missing fixture publication");
    base = seed.publications[0].revision;
  });

  afterEach(async () => {
    await Promise.all(workers.map(worker => worker.stop(true)));
    await rm(root, { recursive: true, force: true });
  });

  const pair = async () => {
    const owner = startWorker(root);
    const other = startWorker(root);
    workers.push(owner, other);
    await Promise.all([owner.initialize(), other.initialize()]);
    return { owner, other };
  };

  it("rejects unknown project IDs without leaving lock files or revisions", async () => {
    const { owner } = await pair();
    const before = await readdir(root);
    const otherRevision = "e".repeat(64);
    const attempts = [
      ["begin_edit", { projectId: "missing-session" }],
      ["commit_project", { projectId: "missing-commit", requestId: "missing-commit", expectedBase: base, edits }],
      ["keep_both", { projectId: "missing-conflict", requestId: "missing-conflict", expectedHeads: [base, otherRevision], keep: base }],
      ["copy_project", { projectId: "missing-source", requestId: "missing-copy", revision: base, expectedBase: null, name: "Missing" }],
    ] as const;
    for (const [command, args] of attempts) {
      expect(await owner.call(command, args)).toMatchObject({ ok: false, error: { code: "not-found" } });
    }
    expect(await readdir(root)).toEqual(before);
    expect(await library.list()).toHaveLength(2);
  }, 20_000);

  it("excludes competing MCP and CLI edits while permitting reads and edits to another project", async () => {
    const { owner, other } = await pair();
    const edit = { projectId: "tray-a", requestId: "edit-a", expectedBase: base, edits };
    expect(await owner.call("begin_edit", { projectId: "missing" })).toMatchObject({ ok: false, error: { code: "not-found" } });
    const checkedOut = await owner.call("begin_edit", { projectId: "tray-a" });
    expect(checkedOut).toMatchObject({ ok: true, result: { revision: base } });
    const { editToken } = checkedOut.result;
    expect(await owner.call("begin_edit", { projectId: "tray-a" })).toEqual(checkedOut);
    expect(await other.call("begin_edit", { projectId: "tray-a" })).toMatchObject({ ok: false, error: { code: "busy", details: { projectId: "tray-a" } } });
    expect(await other.call("commit_project", edit)).toMatchObject({ ok: false, error: { code: "busy" } });
    expect(await other.call("commit_project", { ...edit, editToken })).toMatchObject({ ok: false, error: { code: "validation" } });
    expect(await other.call("read_project", { projectId: "tray-a" })).toMatchObject({ ok: true, result: { revision: base } });

    const cliAttempt = spawnSync(process.execPath, [...cli, "--library", root, "commit_project"], {
      cwd: repo, input: JSON.stringify(edit), encoding: "utf8", timeout: 10_000,
    });
    expect(cliAttempt.error).toBeUndefined();
    expect(cliAttempt.status).toBe(1);
    expect(JSON.parse(cliAttempt.stdout)).toMatchObject({ ok: false, error: { code: "busy" } });
    expect(await library.inspect(edit.requestId)).toMatchObject({ status: "not-found" });
    expect(await other.call("commit_project", { ...edit, projectId: "tray-b", requestId: "edit-b" }))
      .toMatchObject({ ok: true, result: { outcome: { status: "published" } } });

    const committed = await owner.call("commit_project", { ...edit, editToken });
    expect(committed).toMatchObject({ ok: true, result: { outcome: { status: "published" } } });
    expect(await owner.call("end_edit", { projectId: "tray-a", editToken })).toMatchObject({ ok: true });
    const next = await other.call("begin_edit", { projectId: "tray-a" });
    const saved = await library.read("tray-a");
    expect(next).toMatchObject({ ok: true, result: { revision: saved.revision } });
    expect(saved.doc.spec.compartments.columns).toBe(2);
    expect(await other.call("commit_project", { ...edit, editToken: next.result.editToken }))
      .toMatchObject({ ok: true, result: { outcome: committed.result.outcome } });
    expect(await other.call("commit_project", { ...edit, requestId: "later", editToken: next.result.editToken }))
      .toMatchObject({ ok: false, error: { code: "stale-base" } });
    expect(await other.stop()).toBe(0);
    expect(await owner.call("begin_edit", { projectId: "tray-a" })).toMatchObject({ ok: true });
  }, 20_000);

  it("releases the lock after a killed worker without deleting the lock file or changing the saved project", async () => {
    const { owner, other } = await pair();
    const result = await owner.call("begin_edit", { projectId: "tray-a" });
    expect(result).toMatchObject({ ok: true });
    const path = await folder.projectLockPath("tray-a");
    const file = await stat(path, { bigint: true });
    expect(await other.call("begin_edit", { projectId: "tray-a" })).toMatchObject({ ok: false, error: { code: "busy" } });
    await owner.stop(true);

    const resumed = await other.call("begin_edit", { projectId: "tray-a" });
    expect(resumed).toMatchObject({ ok: true, result: { revision: base } });
    expect(resumed.result.editToken).not.toBe(result.result.editToken);
    expect(await stat(path, { bigint: true })).toMatchObject({ ino: file.ino, dev: file.dev, size: 0n });
    expect(await other.call("commit_project", { projectId: "tray-a", requestId: "after-crash", expectedBase: base,
      editToken: resumed.result.editToken, edits })).toMatchObject({ ok: true, result: { outcome: { status: "published" } } });
  }, 20_000);

  it.skipIf(process.platform === "win32" || process.getuid?.() === 0)("rejects a read-only SQLite file before claiming edit ownership", async () => {
    const { owner, other } = await pair();
    const projectId = "tray-a";
    const started = await owner.call("begin_edit", { projectId });
    expect(started).toMatchObject({ ok: true });
    expect(await owner.call("end_edit", { projectId, editToken: started.result.editToken })).toMatchObject({ ok: true });
    const lock = await folder.projectLockPath(projectId);
    await chmod(lock, 0o400);
    const edit = { projectId, requestId: "permission-retry", expectedBase: base, edits };
    try {
      const attempts = await Promise.all([owner.call("begin_edit", { projectId }), other.call("commit_project", edit)]);
      for (const attempt of attempts) {
        expect(attempt).toMatchObject({ ok: false, error: { code: "permission", details: { projectId } } });
      }
      expect(await library.inspect(edit.requestId)).toMatchObject({ status: "not-found" });
      expect((await library.read(projectId)).revision).toBe(base);
    } finally {
      await chmod(lock, 0o600);
    }
    expect(await other.call("commit_project", edit)).toMatchObject({ ok: true, result: { outcome: { status: "published" } } });
    expect((await stat(lock)).size).toBe(0);
  }, 20_000);

  it("serializes concurrent stage_svg_bin across two MCP processes so staged plans never exceed the 32-plan limit", async () => {
    const { owner, other } = await pair();
    const listPlans = async () => (await readdir(root)).filter(name => /^pocketry-plan-[0-9a-f]{64}\.json$/.test(name));

    for (let round = 0; round < 6; round++) {
      // Reset to exactly 31 staged plans before each round.
      for (const existing of await listPlans()) await rm(join(root, existing));
      const olderTime = new Date(Date.now() - 5_000);
      for (let i = 0; i < MAX_STAGED_PLANS - 1; i++) {
        const hex = `${round.toString(16).padStart(4, "0")}${i.toString(16).padStart(60, "0")}`;
        const fullPath = join(root, `pocketry-plan-${hex}.json`);
        await writeFile(fullPath, JSON.stringify({ round, i }));
        await utimes(fullPath, olderTime, olderTime);
      }
      expect(await listPlans()).toHaveLength(MAX_STAGED_PLANS - 1);

      const svgA = `<svg xmlns="http://www.w3.org/2000/svg" width="${24 + round}mm" height="14mm" viewBox="0 0 ${24 + round} 14"><rect x="1" y="1" width="${22 + round}" height="12"/></svg>`;
      const svgB = `<svg xmlns="http://www.w3.org/2000/svg" width="${24 + round}mm" height="18mm" viewBox="0 0 ${24 + round} 18"><rect x="1" y="1" width="${22 + round}" height="16"/></svg>`;
      const [resA, resB] = await Promise.all([
        owner.call("stage_svg_bin", { svg: svgA, options: { objectDepthMm: 8, fingerAccess: { placement: "none" } } }),
        other.call("stage_svg_bin", { svg: svgB, options: { objectDepthMm: 8, fingerAccess: { placement: "none" } } }),
      ]);
      expect(resA).toMatchObject({ ok: true, result: { planId: expect.stringMatching(/^plan-[0-9a-f]{64}$/) } });
      expect(resB).toMatchObject({ ok: true, result: { planId: expect.stringMatching(/^plan-[0-9a-f]{64}$/) } });

      const remaining = await listPlans();
      expect(remaining).toHaveLength(MAX_STAGED_PLANS);
      expect(remaining).toContain(stagedPlanFilename(resA.result.planId));
      expect(remaining).toContain(stagedPlanFilename(resB.result.planId));
    }
  }, 30_000);

  it("serializes concurrent replaceSvgImport across two OS processes so one writer receives conflict", async () => {
    const initial = '<svg xmlns="http://www.w3.org/2000/svg" width="20mm" height="10mm" viewBox="0 0 20 10"><rect x="1" y="1" width="18" height="8"/></svg>\n';
    const targetPath = await folder.writeSvgImport("race-cross-proc.svg", encode(initial));
    let expectedSha = await digest(encode(initial));
    const script = [
      'import { NodeLibraryFolder } from "./server/project-library/node-folder.ts";',
      'const [root, name, expected, payload] = process.argv.slice(1);',
      'const folder = await NodeLibraryFolder.connect(root);',
      'try {',
      '  await folder.replaceSvgImport(name, expected, new TextEncoder().encode(payload));',
      '  console.log(JSON.stringify({ ok: true }));',
      '} catch (err) {',
      '  console.log(JSON.stringify({ ok: false, code: err?.code ?? "unknown" }));',
      '}',
    ].join("\n");

    const runChild = (expected: string, payload: string) => new Promise<{ ok: boolean; code?: string }>((resolve, reject) => {
      const child = spawn(
        process.execPath,
        ["--import", "tsx", "--input-type=module", "-e", script, root, "race-cross-proc.svg", expected, payload],
        { cwd: repo, stdio: ["ignore", "pipe", "pipe"] },
      );
      let out = "";
      let err = "";
      child.stdout.setEncoding("utf8").on("data", (c: string) => { out += c; });
      child.stderr.setEncoding("utf8").on("data", (c: string) => { err += c; });
      child.once("error", reject);
      child.once("close", (code) => {
        if (code !== 0) return reject(new Error(`Child exited ${code}: ${err}`));
        resolve(JSON.parse(out.trim()));
      });
    });

    for (let round = 0; round < 3; round++) {
      const payloadA = `${initial}<!-- proc A round ${round} -->\n`;
      const payloadB = `${initial}<!-- proc B round ${round} -->\n`;
      const [resA, resB] = await Promise.all([
        runChild(expectedSha, payloadA),
        runChild(expectedSha, payloadB),
      ]);
      const winners = [resA, resB].filter(r => r.ok);
      const losers = [resA, resB].filter(r => !r.ok);
      expect(winners).toHaveLength(1);
      expect(losers).toHaveLength(1);
      expect(losers[0].code).toBe("conflict");
      const surviving = await readFile(targetPath, "utf8");
      expect(surviving).toBe(resA.ok ? payloadA : payloadB);
      expectedSha = await digest(encode(surviving));
    }
  }, 30_000);
});
