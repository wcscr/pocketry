import { defineConfig, type Plugin } from "vite";
import react from "@vitejs/plugin-react";
import path, { dirname } from "path";
import { fileURLToPath } from "url";
import { legalFilesPlugins } from "./server/bundled-notices";
import { publicSampleCatalogPlugin } from "./server/sample-catalog";
import { EDITOR_METADATA } from "./shared/editor-metadata";

const __filename = fileURLToPath(import.meta.url);
const __dirname = dirname(__filename);

const legalFiles = legalFilesPlugins(__dirname);

/** Give /bin its own initial HTML while reusing the built editor and hashed assets. */
function binPagePlugin(): Plugin {
  const { bin } = EDITOR_METADATA;
  const escape = (text: string) => text.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll('"', "&quot;");
  const binPage = (html: string) => html
    .replace(/<title>.*?<\/title>/, () => `<title>${escape(bin.title)}</title>`)
    .replace(/<meta name="description" content="[^"]*"/, () => `<meta name="description" content="${escape(bin.description)}"`);
  return {
    name: "pocketry-bin-page",
    enforce: "post",
    transformIndexHtml(html, context) {
      if (/^\/bin\/?$/.test(context.path.split("?")[0])) return binPage(html);
    },
    generateBundle(_options, bundle) {
      const index = bundle["index.html"];
      if (index?.type !== "asset" || typeof index.source !== "string") this.error("Missing editor HTML");
      this.emitFile({ type: "asset", fileName: "bin.html", source: binPage(index.source) });
    },
  };
}

/** Disable Vite's desktop-editor shortcut; Pocketry's browser editors are unaffected. */
function disableEditorLaunchPlugin(): Plugin {
  return {
    name: "pocketry-disable-editor-launch",
    configureServer(server) {
      // Mount before Vite's launcher using the same Connect path matching. Parsing
      // with new URL would normalize dot segments that Connect still routes here.
      server.middlewares.use("/__open-in-editor", (_req, res) => {
        res.statusCode = 404;
        res.end("Not Found");
      });
    },
  };
}

export default defineConfig({
  plugins: [react(), legalFiles.main, disableEditorLaunchPlugin(), publicSampleCatalogPlugin(__dirname), binPagePlugin()],
  resolve: {
    alias: {
      "@": path.resolve(__dirname, "client", "src"),
      "@shared": path.resolve(__dirname, "shared"),
    },
  },
  root: path.resolve(__dirname, "client"),
  build: {
    outDir: path.resolve(__dirname, "dist/public"),
    emptyOutDir: true,
  },
  optimizeDeps: {
    // Emscripten glue does not survive esbuild's dependency pre-bundling.
    exclude: ["@techstark/opencv-js", "manifold-3d"],
    esbuildOptions: {
      loader: {
        ".js": "jsx",
      },
    },
  },
  // Geometry runs in a module worker so the main thread stays responsive.
  worker: {
    format: "es",
    plugins: () => [legalFiles.worker()],
  },
  server: {
    host: "127.0.0.1",
    allowedHosts: [],
    fs: {
      strict: true,
      // Shared source and dependencies are imported by the client and its workers.
      // Other repository files are denied unless explicitly imported by client code.
      allow: ["client", "shared", "node_modules"].map(directory => path.resolve(__dirname, directory)),
    },
  },
  assetsInclude: ["**/*.wasm"],
});
