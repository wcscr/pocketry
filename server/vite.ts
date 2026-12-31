import express, { type Express } from "express";
import fs from "fs";
import path, { dirname } from "path";
import { fileURLToPath } from "url";
import {
  createServer as createViteServer,
  createLogger,
  type ServerOptions,
} from "vite";
const __filename = fileURLToPath(import.meta.url);
const __dirname = dirname(__filename);
import { type Server } from "http";
import viteConfig from "../vite.config";
import { nanoid } from "nanoid";
import { EDITOR_CANONICAL_PATHS } from "../shared/editor-metadata";

const viteLogger = createLogger();

const legalFiles = [
  { route: "/LICENSE.txt", source: "LICENSE" },
  { route: "/NOTICE.txt", source: "NOTICE" },
] as const;

export function log(message: string, source = "express") {
  const formattedTime = new Date().toLocaleTimeString("en-US", {
    hour: "numeric",
    minute: "2-digit",
    second: "2-digit",
    hour12: true,
  });

  console.log(`${formattedTime} [${source}] ${message}`);
}

/** Serve repository legal files before Vite's SPA fallback in development. */
export function serveLegalFiles(app: Express) {
  for (const legalFile of legalFiles) {
    app.get(legalFile.route, (_req, res, next) => {
      res.type("text/plain").sendFile(
        path.resolve(__dirname, "..", legalFile.source),
        (error) => {
          if (error) next(error);
        },
      );
    });
  }
}

export async function setupVite(app: Express, server: Server) {
  const serverOptions: ServerOptions = {
    ...viteConfig.server,
    middlewareMode: true,
    hmr: { server },
  };

  const vite = await createViteServer({
    ...viteConfig,
    configFile: false,
    customLogger: viteLogger,
    server: serverOptions,
    appType: "custom",
  });

  serveLegalFiles(app);
  app.use(vite.middlewares);
  // Serve static guide directories before the editor fallback, as production hosts do.
  for (const guide of ["gridfinity-bin-generator", "guides/gridfinity-compartment-bins", "quick-start"]) {
    app.get(`/${guide}/`, (_req, res) => {
      res.sendFile(path.resolve(__dirname, "..", "client", "public", guide, "index.html"));
    });
  }
  app.use("*", async (req, res, next) => {
    const url = req.originalUrl;

    try {
      const clientTemplate = path.resolve(
        __dirname,
        "..",
        "client",
        "index.html",
      );

      // always reload the index.html file from disk incase it changes
      let template = await fs.promises.readFile(clientTemplate, "utf-8");
      template = template.replace(
        `src="/src/main.tsx"`,
        `src="/src/main.tsx?v=${nanoid()}"`,
      );
      const page = await vite.transformIndexHtml(url, template);
      res.status(200).set({ "Content-Type": "text/html" }).end(page);
    } catch (e) {
      vite.ssrFixStacktrace(e as Error);
      next(e);
    }
  });
  return vite;
}

export function serveStatic(app: Express) {
  const distPath = path.resolve(__dirname, "public");

  if (!fs.existsSync(distPath)) {
    throw new Error(
      `Could not find the build directory: ${distPath}, make sure to build the client first`,
    );
  }

  app.use(express.static(distPath));
  // Serve route-specific canonical tags at the same clean URLs as static hosts.
  for (const route of Object.values(EDITOR_CANONICAL_PATHS)) {
    if (route !== "/") app.get([route, `${route}/`], (_req, res) => res.sendFile(path.join(distPath, `${route.slice(1)}.html`)));
  }

  // fall through to index.html if the file doesn't exist
  app.use("*", (_req, res) => {
    res.sendFile(path.resolve(distPath, "index.html"));
  });
}
