import { build } from "esbuild";
import { chmod, copyFile, cp, mkdir, readFile, rm, stat, writeFile } from "node:fs/promises";
import { createRequire, isBuiltin } from "node:module";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { bundledNpmNotices } from "../server/bundled-notices";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const OUT_DIR = path.join(ROOT, "dist", "mcp-package");
const DIST_DIR = path.join(OUT_DIR, "dist");
const PUBLIC_DIR = path.join(OUT_DIR, "public");

// Only Node built-ins and the 3 zero-transitive WebAssembly photo codec packages remain external.
// Pure-JS deps (zod, fflate, fast-xml-parser, svgpath, tree-shaken three font/opentype helpers)
// and manifold-3d's ESM glue + manifold.wasm are bundled directly so installing @pocketry/mcp
// avoids manifold-3d's unused glTF/sharp/semver transitive tree while preserving full notices in NOTICE.txt.
const EXTERNAL_WASM_PACKAGES = [
  "@jsquash/jpeg",
  "@jsquash/png",
  "@dusrel/image-webp",
] as const;

function parsePackageName(argv: string[]): string {
  const idx = argv.indexOf("--name");
  if (idx >= 0 && argv[idx + 1]) return argv[idx + 1];
  return process.env.POCKETRY_MCP_PACKAGE_NAME || "@pocketry/mcp";
}

async function main() {
  const packageName = parsePackageName(process.argv.slice(2));
  const rootPkg = JSON.parse(await readFile(path.join(ROOT, "package.json"), "utf8")) as {
    version: string;
    license: string;
    engines?: Record<string, string>;
    dependencies?: Record<string, string>;
  };

  await rm(OUT_DIR, { recursive: true, force: true });
  await mkdir(DIST_DIR, { recursive: true });
  await mkdir(PUBLIC_DIR, { recursive: true });

  const require = createRequire(import.meta.url);
  const result = await build({
    absWorkingDir: ROOT,
    entryPoints: [
      "server/automation/cli.ts",
      "server/automation/export-worker.ts",
      "server/automation/svg-worker.ts",
      "server/automation/trace-worker.ts",
    ],
    outdir: DIST_DIR,
    bundle: true,
    format: "esm",
    platform: "node",
    metafile: true,
    external: [
      "node:*",
      ...EXTERNAL_WASM_PACKAGES.flatMap(pkg => [pkg, `${pkg}/*`]),
    ],
    plugins: [{
      name: "pocketry-mcp-assets",
      setup(builder) {
        builder.onResolve({ filter: /^three\/examples\/fonts\// }, args => ({ path: require.resolve(args.path) }));
        builder.onResolve({ filter: /\?url$/ }, args => ({ path: args.path, namespace: "pocketry-node-url" }));
        builder.onLoad({ filter: /.*/, namespace: "pocketry-node-url" }, () => ({ contents: 'export default "";', loader: "js" }));
      },
    }],
  });

  // Collect every bundled node_modules input so NOTICE.txt includes complete upstream licenses.
  const bundledModules = Object.keys(result.metafile.inputs).map(input => path.resolve(ROOT, input));
  const baseNotice = (await readFile(path.join(ROOT, "NOTICE"), "utf8")).trimEnd();
  const fullNotice = `${baseNotice}\n\n${bundledNpmNotices(ROOT, bundledModules)}`;

  const mcpDependencies: Record<string, string> = {};
  for (const dep of EXTERNAL_WASM_PACKAGES) {
    const version = rootPkg.dependencies?.[dep];
    if (!version) throw new Error(`Missing required runtime dependency "${dep}" in root package.json.`);
    mcpDependencies[dep] = version;
  }

  const mcpPkg = {
    name: packageName,
    version: rootPkg.version,
    description: "Local MCP server and CLI for Pocketry Gridfinity bin design and calibrated tool photo tracing.",
    license: rootPkg.license,
    type: "module",
    engines: rootPkg.engines ?? { node: "^26" },
    bin: {
      "pocketry-mcp": "./dist/cli.js",
    },
    files: [
      "dist/",
      "public/",
      "LICENSE",
      "NOTICE.txt",
      "README.md",
    ],
    keywords: [
      "mcp",
      "model-context-protocol",
      "gridfinity",
      "3d-printing",
      "cad",
      "pocketry",
    ],
    homepage: "https://pocketry.xyz",
    repository: {
      type: "git",
      url: "https://github.com/wcscr/pocketry.git",
    },
    bugs: {
      url: "https://github.com/wcscr/pocketry/issues",
    },
    dependencies: mcpDependencies,
  };

  const readme = [
    `# ${packageName}`,
    "",
    "Local Model Context Protocol (MCP) stdio server and CLI for [Pocketry](https://pocketry.xyz) Gridfinity bin design, calibrated tool photo tracing, contour editing, and 3MF/STL export.",
    "",
    "## Prerequisites",
    "",
    "- **Node.js 26** (`^26`)",
    "- A connected `pocketry-library` folder created from **Library → Settings → Local folder** in Pocketry (Chrome or Edge).",
    "",
    "## Quick Start (MCP stdio)",
    "",
    "Configure your MCP host (Claude Desktop, Claude Code, Codex, Cursor, Gemini CLI, or Antigravity) to launch:",
    "",
    "```json",
    "{",
    '  "mcpServers": {',
    '    "pocketry": {',
    '      "command": "npx",',
    `      "args": ["-y", "${packageName}", "--library", "/ABSOLUTE/PATH/TO/pocketry-library", "mcp"]`,
    "    }",
    "  }",
    "}",
    "```",
    "",
    "Or install globally:",
    "",
    "```sh",
    `npm install -g ${packageName}`,
    "pocketry-mcp --library /ABSOLUTE/PATH/TO/pocketry-library mcp",
    "```",
    "",
    "## Direct CLI Usage",
    "",
    "```sh",
    `echo '{}' | npx -y ${packageName} --library /ABSOLUTE/PATH/TO/pocketry-library capabilities`,
    "```",
    "",
    "## Documentation & License",
    "",
    "- Full command reference and assistant skills: https://github.com/wcscr/pocketry/blob/main/docs/local-automation.md",
    "- License: AGPL-3.0-only (see `LICENSE`, `NOTICE.txt`, and `public/licenses/`).",
    "",
  ].join("\n");

  await Promise.all([
    chmod(path.join(DIST_DIR, "cli.js"), 0o755),
    copyFile(path.join(ROOT, "LICENSE"), path.join(OUT_DIR, "LICENSE")),
    writeFile(path.join(OUT_DIR, "NOTICE.txt"), fullNotice, "utf8"),
    writeFile(path.join(OUT_DIR, "package.json"), JSON.stringify(mcpPkg, null, 2) + "\n", "utf8"),
    writeFile(path.join(OUT_DIR, "README.md"), readme, "utf8"),
    mkdir(path.join(PUBLIC_DIR, "manifold"), { recursive: true }).then(() =>
      copyFile(require.resolve("manifold-3d/manifold.wasm"), path.join(PUBLIC_DIR, "manifold", "manifold.wasm")),
    ),
    cp(path.join(ROOT, "client/public/opencv"), path.join(PUBLIC_DIR, "opencv"), { recursive: true }),
    cp(path.join(ROOT, "client/public/models/teed"), path.join(PUBLIC_DIR, "models/teed"), { recursive: true }),
    cp(path.join(ROOT, "client/public/licenses"), path.join(PUBLIC_DIR, "licenses"), { recursive: true }),
  ]);

  // Verify no bundled JS file leaks React/router or unexpected external imports.
  const allowedExternals = new Set<string>(EXTERNAL_WASM_PACKAGES);
  for (const file of ["cli.js", "export-worker.js", "svg-worker.js", "trace-worker.js"]) {
    const text = await readFile(path.join(DIST_DIR, file), "utf8");
    const imports = [...text.matchAll(/^import\s+[^\n]+from\s+["']([^"']+)["']/gm)].map(m => m[1]);
    for (const spec of imports) {
      if (isBuiltin(spec) || spec.startsWith("./") || spec.startsWith("../")) continue;
      const pkg = spec.startsWith("@") ? spec.split("/").slice(0, 2).join("/") : spec.split("/")[0];
      if (!allowedExternals.has(pkg)) {
        throw new Error(`Unexpected external import "${spec}" in dist/mcp-package/dist/${file}`);
      }
    }
    const bytes = (await stat(path.join(DIST_DIR, file))).size;
    console.log(`  dist/${file}: ${(bytes / 1024).toFixed(1)} KiB`);
  }
  console.log(`Built standalone MCP package ${packageName}@${rootPkg.version} at ${path.relative(ROOT, OUT_DIR)}`);
}

await main();
