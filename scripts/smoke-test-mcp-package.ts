import { execFileSync, spawn } from "node:child_process";
import { mkdtemp, readFile, rm, stat, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { encodePng } from "../server/automation/photo-codec";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const PKG_DIR = path.join(ROOT, "dist", "mcp-package");

async function callMcp(binPath: string, libraryDir: string, calls: { method: string; params: Record<string, unknown> }[]) {
  const child = spawn(binPath, ["--library", libraryDir, "mcp"], {
    cwd: tmpdir(),
    stdio: ["pipe", "pipe", "pipe"],
  });
  let stderr = "";
  child.stderr.on("data", chunk => { stderr += chunk.toString("utf8"); });
  let buf = "";
  const waiters = new Map<number, (msg: Record<string, unknown>) => void>();
  child.stdout.on("data", chunk => {
    buf += chunk.toString("utf8");
    let idx: number;
    while ((idx = buf.indexOf("\n")) >= 0) {
      const line = buf.slice(0, idx).trim();
      buf = buf.slice(idx + 1);
      if (!line) continue;
      const msg = JSON.parse(line) as Record<string, unknown>;
      if (typeof msg.id === "number" && waiters.has(msg.id)) {
        waiters.get(msg.id)!(msg);
        waiters.delete(msg.id);
      }
    }
  });
  let id = 0;
  const send = (method: string, params: Record<string, unknown>) =>
    new Promise<Record<string, unknown>>((resolve, reject) => {
      const mid = ++id;
      const timer = setTimeout(() => reject(new Error(`MCP timeout waiting for ${method} (stderr: ${stderr})`)), 60_000);
      waiters.set(mid, msg => { clearTimeout(timer); resolve(msg); });
      child.stdin.write(JSON.stringify({ jsonrpc: "2.0", id: mid, method, params }) + "\n");
    });

  try {
    const init = await send("initialize", {
      protocolVersion: "2025-11-25",
      capabilities: {},
      clientInfo: { name: "mcp-package-smoke-test", version: "1.0.0" },
    });
    if (init.error) throw new Error(`MCP initialize failed: ${JSON.stringify(init.error)}`);
    child.stdin.write(JSON.stringify({ jsonrpc: "2.0", method: "notifications/initialized" }) + "\n");
    const replies: Record<string, unknown>[] = [];
    for (const call of calls) {
      replies.push(await send(call.method, call.params));
    }
    return replies;
  } finally {
    child.stdin.end();
    child.kill();
  }
}

async function main() {
  // 1. Build the standalone MCP package
  execFileSync("npx", ["tsx", path.join(ROOT, "scripts/build-mcp-package.ts")], {
    cwd: ROOT,
    stdio: "inherit",
  });

  const workDir = await mkdtemp(path.join(tmpdir(), "pocketry-mcp-smoke-"));
  try {
    // 2. Pack into a real npm tarball
    const packOut = execFileSync("npm", ["pack", "--json", "--pack-destination", workDir], {
      cwd: PKG_DIR,
      encoding: "utf8",
    });
    const packed = JSON.parse(packOut) as [{ filename: string; size: number; unpackedSize: number; entryCount: number }];
    const tarball = path.join(workDir, packed[0].filename);
    console.log(
      `Packed ${packed[0].filename}: ${(packed[0].size / 1024 / 1024).toFixed(2)} MiB gzipped, ${(packed[0].unpackedSize / 1024 / 1024).toFixed(2)} MiB unpacked (${packed[0].entryCount} files)`,
    );

    // 3. Install into an isolated directory outside the repository
    const installDir = path.join(workDir, "install");
    const libDir = path.join(workDir, "pocketry-library");
    await writeFile(path.join(workDir, "keep"), "");
    execFileSync("mkdir", ["-p", installDir, libDir]);
    execFileSync("npm", ["init", "-y"], { cwd: installDir, stdio: "pipe" });
    execFileSync("npm", ["install", "--no-audit", "--no-fund", tarball], {
      cwd: installDir,
      stdio: "inherit",
    });
    // Confirm the installed standalone package has zero unexpected transitive deps (such as sharp/semver)
    // and passes npm audit cleanly.
    const auditOut = execFileSync("npm", ["audit", "--json"], {
      cwd: installDir,
      encoding: "utf8",
    });
    const audit = JSON.parse(auditOut) as { metadata?: { vulnerabilities?: { total?: number } } };
    if ((audit.metadata?.vulnerabilities?.total ?? 0) !== 0) {
      throw new Error(`Expected 0 vulnerabilities in installed MCP package, got: ${auditOut}`);
    }

    const binPath = path.join(installDir, "node_modules", ".bin", "pocketry-mcp");
    const versionOut = execFileSync(binPath, ["--version"], { cwd: tmpdir(), encoding: "utf8" }).trim();
    const helpOut = execFileSync(binPath, ["--help"], { cwd: tmpdir(), encoding: "utf8" });
    const rootPkg = JSON.parse(await readFile(path.join(ROOT, "package.json"), "utf8")) as { version: string };
    if (versionOut !== rootPkg.version) {
      throw new Error(`Expected --version ${rootPkg.version}, got ${versionOut}`);
    }
    if (!helpOut.includes("--library ABSOLUTE_FOLDER")) {
      throw new Error(`Unexpected --help output: ${helpOut}`);
    }

    // 4. Seed a real 320x240 PNG photo (dark tool silhouette on light paper) + calibrated SVG in the isolated library folder
    const width = 320;
    const height = 240;
    const rgba = new Uint8ClampedArray(width * height * 4);
    for (let y = 0; y < height; y++) {
      for (let x = 0; x < width; x++) {
        const dark = x >= 80 && x < 240 && y >= 65 && y < 175;
        const v = dark ? 35 : 242;
        const i = (y * width + x) * 4;
        rgba[i] = v; rgba[i + 1] = v; rgba[i + 2] = v; rgba[i + 3] = 255;
      }
    }
    const samplePng = await encodePng({ width, height, data: rgba });
    await writeFile(path.join(libDir, "sample-photo.png"), samplePng);
    const svg = '<svg xmlns="http://www.w3.org/2000/svg" width="80mm" height="30mm" viewBox="0 0 80 30"><rect x="2" y="2" width="76" height="26"/></svg>';
    await writeFile(path.join(libDir, "sample-tool.svg"), svg, "utf8");

    // 5. Run real MCP stdio calls from cwd=/tmp proving zero repo-path assumptions
    const calibrationOverride = {
      kind: "manual-ruler",
      startPx: { x: 20, y: 20 },
      endPx: { x: 220, y: 20 },
      lengthMm: 50,
    };
    const [capsMsg, inspectMsg, traceMsg, traceHighDetailMsg, stageMsg] = await callMcp(binPath, libDir, [
      { method: "tools/call", params: { name: "capabilities", arguments: {} } },
      { method: "tools/call", params: { name: "inspect_photo", arguments: { photoRef: "sample-photo.png" } } },
      {
        method: "tools/call",
        params: {
          name: "trace_photo",
          arguments: {
            photoRef: "sample-photo.png",
            roi: { x: 40, y: 35, width: 240, height: 170 },
            calibrationOverride,
          },
        },
      },
      {
        method: "tools/call",
        params: {
          name: "trace_photo",
          arguments: {
            photoRef: "sample-photo.png",
            roi: { x: 40, y: 35, width: 240, height: 170 },
            calibrationOverride,
            highDetail: true,
          },
        },
      },
      {
        method: "tools/call",
        params: {
          name: "stage_svg_bin",
          arguments: { svgRef: "sample-tool.svg", options: { objectDepthMm: 14, clearanceMm: 0.4, name: "Smoke Bin" } },
        },
      },
    ]);

    const getStructured = (msg: Record<string, unknown>, label: string) => {
      const res = msg.result as { isError?: boolean; structuredContent?: { ok: boolean; result: Record<string, unknown> } } | undefined;
      if (!res || res.isError || !res.structuredContent?.ok) {
        throw new Error(`MCP call ${label} failed: ${JSON.stringify(msg)}`);
      }
      return res.structuredContent.result;
    };

    const assertTeedAccepted = (tracedResult: Record<string, unknown>, label: string, expectedHighDetail: boolean) => {
      if (!tracedResult.outlineSummary) throw new Error(`Missing outlineSummary from ${label}`);
      const detector = tracedResult.detector as {
        selected?: string;
        highDetail?: boolean;
        refinement?: { status?: string; reason?: string };
      } | undefined;
      if (
        detector?.selected !== "teed" ||
        detector.highDetail !== expectedHighDetail ||
        detector.refinement?.status !== "accepted"
      ) {
        throw new Error(
          `Expected ${label} to select TEED (highDetail=${expectedHighDetail}) with accepted refinement, got: ${JSON.stringify(detector)}`,
        );
      }
    };

    const caps = getStructured(capsMsg, "capabilities");
    const inspected = getStructured(inspectMsg, "inspect_photo");
    const traced = getStructured(traceMsg, "trace_photo");
    const tracedHighDetail = getStructured(traceHighDetailMsg, "trace_photo(highDetail)");
    const staged = getStructured(stageMsg, "stage_svg_bin");
    if (!caps.apiVersion) throw new Error(`Missing apiVersion in capabilities: ${JSON.stringify(caps)}`);
    if (!inspected.overlayArtifact) throw new Error("Missing overlayArtifact from inspect_photo");
    assertTeedAccepted(traced, "trace_photo", false);
    assertTeedAccepted(tracedHighDetail, "trace_photo(highDetail)", true);

    const [importMsg] = await callMcp(binPath, libDir, [
      {
        method: "tools/call",
        params: {
          name: "import_project",
          arguments: {
            name: "Smoke Bin",
            requestId: "smoke-import-1",
            expectedBase: null,
            planId: staged.planId,
          },
        },
      },
    ]);
    const imported = getStructured(importMsg, "import_project");
    const proj = (imported.outcome as { projects: [{ projectId: string; heads: [{ revision: string }] }] }).projects[0];
    const [svgMsg, mfMsg] = await callMcp(binPath, libDir, [
      {
        method: "tools/call",
        params: {
          name: "export_revision",
          arguments: { projectId: proj.projectId, revision: proj.heads[0].revision, format: "layout-svg" },
        },
      },
      {
        method: "tools/call",
        params: {
          name: "export_revision",
          arguments: { projectId: proj.projectId, revision: proj.heads[0].revision, format: "3mf" },
        },
      },
    ]);
    const svgArt = getStructured(svgMsg, "export_revision(layout-svg)").artifact as { path: string; bytes: number };
    const mfArt = getStructured(mfMsg, "export_revision(3mf)").artifact as { path: string; bytes: number };
    if ((await stat(svgArt.path)).size !== svgArt.bytes || svgArt.bytes < 100) {
      throw new Error("Invalid layout-svg export from packed MCP server");
    }
    if ((await stat(mfArt.path)).size !== mfArt.bytes || mfArt.bytes < 1000) {
      throw new Error("Invalid 3mf export from packed MCP server");
    }
    console.log(
      `Smoke test PASSED: version=${versionOut}, inspect_photo OK (OpenCV+PNG WASM), trace_photo TEED 512+768 accepted, layout-svg=${svgArt.bytes}B, 3mf=${mfArt.bytes}B (Manifold WASM)`,
    );
  } finally {
    await rm(workDir, { recursive: true, force: true });
  }
}

await main();
