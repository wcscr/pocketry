import express from "express";
import { createServer, request, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import { writeFile, rm } from "node:fs/promises";
import path from "node:path";
import type { ViteDevServer } from "vite";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { EDITOR_METADATA } from "../shared/editor-metadata";
import { setupVite } from "./vite";

let server: Server;
let vite: ViteDevServer;
let baseUrl: string;
const root = path.resolve(import.meta.dirname, "..");
const canary = path.join(root, `.security-canary-${process.pid}.txt`);
const deniedName = `.env.security-canary-${process.pid}`;
const deniedCanary = path.join(root, "client", deniedName);
const publicName = `security-public-${process.pid}.txt`;
const publicCanary = path.join(root, "client", publicName);
const secret = "not-a-public-pocketry-asset";
const publicControl = "public-pocketry-asset-control";
// Record entry without opening a desktop editor if the guard regresses.
const viteEditorLauncher = vi.fn((_req: IncomingMessage, res: ServerResponse) => {
  res.end("Vite editor launcher reached");
});

beforeAll(async () => {
  await writeFile(canary, secret);
  await writeFile(deniedCanary, secret);
  await writeFile(publicCanary, publicControl);
  const app = express();
  server = createServer(app);
  vite = await setupVite(app, server);
  const launchers = vite.middlewares.stack.filter(layer =>
    layer.route === "/__open-in-editor" &&
    typeof layer.handle === "function" && layer.handle.name === "launchEditorMiddleware",
  );
  if (launchers.length !== 1) throw new Error("Expected one Vite editor-launch middleware");
  launchers[0].handle = viteEditorLauncher;
  // Exercise explicit requests without pre-transforming the entire editor import graph.
  vite.config.server.preTransformRequests = false;
  server.listen(0, "127.0.0.1");
  await new Promise<void>((resolve, reject) => {
    server.once("listening", resolve);
    server.once("error", reject);
  });
  const address = server.address();
  if (!address || typeof address === "string") throw new Error("Missing test port");
  baseUrl = `http://127.0.0.1:${address.port}`;
}, 30_000);

afterAll(async () => {
  await vite?.waitForRequestsIdle();
  server?.closeAllConnections();
  await vite?.close();
  if (server?.listening) {
    await new Promise<void>((resolve, reject) => {
      server.close(error => error ? reject(error) : resolve());
    });
  }
  await rm(canary, { force: true });
  await rm(deniedCanary, { force: true });
  await rm(publicCanary, { force: true });
}, 30_000);

it.each([
  ["/gridfinity-bin-generator/", "Gridfinity bin generator"],
  ["/guides/gridfinity-compartment-bins/", "Make a Gridfinity compartment bin"],
  ["/quick-start/", "Turn a tool photo into a Gridfinity bin"],
  ["/samples/", "Sample designs"],
  ["/samples/wiha-60mm-drivers/", "Wiha 60 mm drivers"],
])("serves the static guide at %s before the development app fallback", async (route, heading) => {
  const response = await fetch(`${baseUrl}${route}`);
  expect(response.status).toBe(200);
  expect(response.headers.get("content-type")).toContain("text/html");
  expect(await response.text()).toContain(`<h1>${heading}</h1>`);
});

it.each(["/bin", "/bin/", "/bin?sample=pocketry-sample-wiha-drivers"])(
  "serves Bin metadata before JavaScript runs at %s", async route => {
    const html = await (await fetch(baseUrl + route)).text();
    expect(html).toContain(`<title>${EDITOR_METADATA.bin.title.replaceAll("&", "&amp;")}</title>`);
    expect(html).toContain(`<meta name="description" content="${EDITOR_METADATA.bin.description}"`);
    expect(html).toContain('<link rel="canonical" href="https://pocketry.xyz/bin" />');
    expect(html.match(/rel="canonical"/g)).toHaveLength(1);
    expect(html).toContain("/src/main.tsx");
  },
);

it.each([
  ["/", "/"],
  ["/?from=printables", "/"],
  ["/ultim8/", "/ultim8"],
  ["/help/ultim8", "/help/ultim8"],
  ["/feedback", "/feedback"],
  ["/about", "/about"],
])("serves a stable canonical before JavaScript at %s", async (route, canonical) => {
  const html = await (await fetch(baseUrl + route)).text();
  expect(html).toContain(`<link rel="canonical" href="https://pocketry.xyz${canonical}" />`);
  expect(html.match(/rel="canonical"/g)).toHaveLength(1);
});

it("serves the generated sitemap as XML in development", async () => {
  const response = await fetch(`${baseUrl}/sitemap.xml`);
  expect(response.status).toBe(200);
  expect(response.headers.get("content-type")).toContain("application/xml");
  expect(await response.text()).toContain("<loc>https://pocketry.xyz/samples/wiha-60mm-drivers/</loc>");
});

it("serves catalog footprint drawings as SVG in development", async () => {
  const response = await fetch(`${baseUrl}/samples/horl-3-v1-gridfinity/footprint.svg`);
  expect(response.status).toBe(200);
  expect(response.headers.get("content-type")).toContain("image/svg+xml");
  expect(await response.text()).toContain("70 half-pitch feet");
});

describe("development security boundary", () => {
  it.each(["?raw", "?import&raw", "?import&url&inline"])(
    "keeps fs.deny effective inside an allowed directory with %s", async query => {
      // A reachable control distinguishes file denial from a broken server.
      const control = await fetch(`${baseUrl}/${publicName}${query}`);
      expect(control.status).toBe(200);
      const controlBody = await control.text();
      expect(controlBody.includes(publicControl) || controlBody.includes(Buffer.from(publicControl).toString("base64"))).toBe(true);
      for (const route of [`/${deniedName}`, `/@fs/${deniedCanary}`]) {
        const response = await fetch(`${baseUrl}${route}${query}`);
        expect(response.status).toBe(403);
        const body = await response.text();
        expect(body).not.toContain(secret);
        expect(body).not.toContain(Buffer.from(secret).toString("base64"));
      }
    },
  );

  it.each(["attacker.example", "localhost.attacker.example"])(
    "rejects untrusted Host %s, including with forged forwarding headers", async host => {
      const response = await new Promise<{status: number | undefined; body: string}>((resolve, reject) => {
        const req = request(`${baseUrl}/src/main.tsx`, {
          headers: { Host: host, "X-Forwarded-Host": "localhost" },
        }, res => {
          let body = "";
          res.setEncoding("utf8");
          res.on("data", chunk => { body += chunk; });
          res.on("end", () => resolve({ status: res.statusCode, body }));
        });
        req.on("error", reject);
        req.end();
      });
      expect(response.status).toBe(403);
      expect(response.body).not.toContain("createRoot");
    },
  );

  it("rejects an untrusted Host on the HMR upgrade path", async () => {
    const status = await new Promise<number | undefined>((resolve, reject) => {
      const req = request(baseUrl, {
        headers: {
          Host: "attacker.example",
          Connection: "Upgrade",
          Upgrade: "websocket",
          "Sec-WebSocket-Key": "dGhlIHNhbXBsZSBub25jZQ==",
          "Sec-WebSocket-Version": "13",
          "Sec-WebSocket-Protocol": "vite-hmr",
        },
      });
      req.on("response", res => { res.resume(); resolve(res.statusCode); });
      req.on("upgrade", (_res, socket) => { socket.destroy(); reject(new Error("Untrusted upgrade accepted")); });
      req.on("error", reject);
      req.setTimeout(5000, () => req.destroy(new Error("Upgrade timed out")));
      req.end();
    });
    expect([400, 403]).toContain(status);
  });

  describe.each([
    ["origin", "GET"], ["absolute", "GET"],
    ["origin", "POST"], ["absolute", "POST"],
  ])("Vite launcher denial (%s-form %s)", (form, method) => {
    it.each([
      "/__open-in-editor",
      "/__OPEN-IN-EDITOR/",
      "/__open-in-editor.json",
      "/__open-in-editor/../",
      "/__open-in-editor/%2e%2e/",
      "/__open-in-editor/.%2E/",
      "/__open-in-editor/%2e./",
      "/__OPEN-IN-EDITOR/../../bin",
      "/__open-in-editor.json/../",
    ])("rejects %s before reaching Vite's desktop editor launcher", async route => {
      viteEditorLauncher.mockClear();
      // Pass the raw target: fetch/new URL would remove the regression's dot segments.
      const target = `${form === "absolute" ? baseUrl : ""}${route}?file=${encodeURIComponent(canary)}`;
      const response = await new Promise<{status: number | undefined; body: string}>((resolve, reject) => {
        const req = request(baseUrl, { path: target, method }, res => {
          let body = "";
          res.setEncoding("utf8");
          res.on("data", chunk => { body += chunk; });
          res.on("end", () => resolve({ status: res.statusCode, body }));
        });
        req.on("error", reject);
        req.setTimeout(5000, () => req.destroy(new Error("Vite route request timed out")));
        req.end();
      });
      expect(response.status).toBe(404);
      expect(response.body).toBe("Not Found");
      expect(viteEditorLauncher).not.toHaveBeenCalled();
    });
  });

  it.each(["", "?raw", "?url"])(
    "does not serve repository-root files through /@fs/ with %s", async query => {
      const response = await fetch(`${baseUrl}/@fs/${canary}${query}`);
      expect(response.status).toBe(403);
      expect(await response.text()).not.toContain(secret);
    },
  );

  it("does not disclose contents through an asset import wrapper", async () => {
    const response = await fetch(`${baseUrl}/@fs/${canary}?import`);
    const body = await response.text();
    expect(body).not.toContain(secret);
    if (response.status === 200) {
      // Vite may return a module exporting the URL, but that URL must still be denied.
      const assetUrl = body.match(/export default "([^";]+)"/)?.[1];
      expect(assetUrl).toBeDefined();
      const asset = await fetch(new URL(assetUrl!, baseUrl));
      expect(asset.status).toBe(403);
      expect(await asset.text()).not.toContain(secret);
    } else {
      expect(response.status).toBe(403);
    }
  });

  it("serves the geometry kernel WASM", async () => {
    const response = await fetch(`${baseUrl}/@fs/${root}/node_modules/manifold-3d/manifold.wasm`);
    expect(response.status).toBe(200);
    expect([...new Uint8Array(await response.arrayBuffer()).slice(0, 4)]).toEqual([0, 97, 115, 109]);
  });

  it("retains the allowlist in Express middleware mode", () => {
    expect(vite.config.server.allowedHosts).not.toBe(true);
    expect(vite.config.server.fs.strict).toBe(true);
    expect(vite.config.server.fs.allow).not.toContain(root);
    for (const dir of ["client", "shared", "node_modules"]) {
      expect(vite.config.server.fs.allow).toContain(path.join(root, dir));
    }
  });

  it.each([
    ["/", "<html"],
    ["/bin", "<html"],
    ["/src/main.tsx", "createRoot"],
    ["/src/pages/about.tsx", "package.json"],
    [`/@fs/${root}/package.json?import`, "pocketry"],
    ["/@vite/client", "WebSocket"],
    [`/@fs/${root}/shared/gridfinity/types.ts`, "binSpecSchema"],
    ["/src/lib/gridfinity/bin.worker.ts?worker_file&type=module", "createBinWorkerHandlers"],
    ["/src/lib/manifold/runtime.ts", "manifold"],
    ["/LICENSE.txt", "GNU AFFERO"],
    ["/NOTICE.txt", "Sugarcreek Research"],
  ])("preserves legitimate development resource %s", async (route, content) => {
    const response = await fetch(baseUrl + route);
    expect(response.status).toBe(200);
    expect(await response.text()).toContain(content);
  });
});
