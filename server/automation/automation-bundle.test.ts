import { execFileSync } from "node:child_process";
import { readFile } from "node:fs/promises";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";

const ROOT = resolve(import.meta.dirname, "../..");

describe("dist/automation bundle hygiene", () => {
  it("keeps CLI and workers free of React/router imports and emits an executable cli.js shebang", async () => {
    execFileSync(process.execPath, [resolve(ROOT, "scripts/build-automation.mjs")], {
      cwd: ROOT,
      stdio: "pipe",
    });

    const bundles = ["cli.js", "export-worker.js", "svg-worker.js", "trace-worker.js"];
    for (const file of bundles) {
      const text = await readFile(resolve(ROOT, "dist/automation", file), "utf8");
      const topImports = [...text.matchAll(/^import\s+[^\n]+from\s+["']([^"']+)["']/gm)].map(m => m[1]);
      expect(topImports).not.toContain("react");
      expect(topImports).not.toContain("react-dom");
      expect(topImports).not.toContain("wouter");
      if (file === "cli.js") {
        expect(text.startsWith("#!/usr/bin/env node\n")).toBe(true);
      }
    }
  }, 30_000);
});
