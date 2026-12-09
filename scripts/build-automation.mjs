import { build } from "esbuild";
import { copyFile, cp } from "node:fs/promises";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
await build({
  entryPoints: ["server/automation/cli.ts", "server/automation/export-worker.ts", "server/automation/svg-worker.ts"],
  outdir: "dist/automation",
  bundle: true,
  format: "esm",
  platform: "node",
  packages: "external",
  plugins: [{
    name: "pocketry-typeface-json",
    setup(builder) {
      // Browser and Node use the same bundled Three typefaces. Node otherwise
      // expects import attributes on an external JSON module.
      builder.onResolve({ filter: /^three\/examples\/fonts\// }, args => ({ path: require.resolve(args.path) }));
    },
  }],
});

// The standalone worker embeds geometry and font data used by the browser.
await Promise.all([
  copyFile("LICENSE", "dist/automation/LICENSE.txt"),
  copyFile("NOTICE", "dist/automation/NOTICE.txt"),
  cp("client/public/licenses", "dist/automation/licenses", { recursive: true }),
]);
