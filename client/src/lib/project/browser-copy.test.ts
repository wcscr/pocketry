import { webcrypto } from "node:crypto";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { LibraryBackup } from "@shared/gridfinity/library";
import { PROJECT_SCHEMA_VERSION } from "@shared/gridfinity/project";
import { parseBinSpec } from "@shared/gridfinity/types";
import { ConnectedLibrary } from "@shared/project-library/library";
import { planBrowserCopy } from "./browser-copy";

beforeEach(() => { vi.stubGlobal("crypto", webcrypto); });
afterEach(() => { vi.unstubAllGlobals(); });

const backup = (gridX: number, schemaVersion: number = PROJECT_SCHEMA_VERSION): LibraryBackup => ({
  format: "pocketry-library", schemaVersion: 1, projects: [{
    id: "tray", name: "Tray", updatedAt: new Date(0).toISOString(),
    doc: { schemaVersion, spec: parseBinSpec({ gridX, gridY: 1, heightUnits: 3 }), shapes: [], cutouts: [], fingerHoles: [] },
  }],
});

function library(files = new Map<string, Uint8Array>()) {
  return new ConnectedLibrary({
    async *entries() { for (const name of files.keys()) yield { name, kind: "file" as const }; },
    async read(name) {
      const bytes = files.get(name);
      return bytes ? { bytes, modifiedAt: 0 } : null;
    },
    async publish(name, bytes) { files.set(name, bytes); },
  });
}

it("reuses identical copies, requires consent for changes and preserves every version on retry", async () => {
  const service = library();
  const plan = (width: number, separate = false) => planBrowserCopy(backup(width), service, "folder", separate);
  const initial = await plan(2);
  await service.commit({ requestId: crypto.randomUUID(), changes: initial.changes });
  expect((await plan(2)).changes).toEqual([]);
  for (const width of [3, 4]) {
    const stale = await plan(width);
    expect(stale.changes).toEqual([]);
    expect(stale.report.issues).toEqual([{ name: "Tray", reason: "different" }]);
    const next = await plan(width, true);
    expect(next.changes).toHaveLength(1);
    await service.commit({ requestId: crypto.randomUUID(), changes: next.changes });
    const retry = await plan(width);
    expect(retry.changes).toEqual([]);
    expect(retry.report.issues).toEqual([]);
    expect(retry.report.matched.get("tray")?.projectId).toBe(next.changes[0].projectId);
  }
  expect((await service.backup()).projects.map(p => p.name).sort()).toEqual(
    ["Tray", "Tray (browser copy 2)", "Tray (browser copy)"]);
});

it("never treats a deleted or conflicted copy as verified, even when a live head matches", async () => {
  const files = new Map<string, Uint8Array>();
  const service = library(files);
  const plan = (separate = false) => planBrowserCopy(backup(2), service, "folder", separate);
  const original = (await plan()).changes[0];
  await service.commit({ requestId: crypto.randomUUID(), changes: [original] });
  const parents = [(await plan()).report.matched.get("tray")!.revision];
  const otherFiles = new Map(files);
  await service.commit({ requestId: crypto.randomUUID(), changes: [{ ...original, parents, doc: null }] });
  expect((await plan()).report.issues[0].reason).toBe("deleted");
  expect((await plan(true)).changes[0].projectId).not.toBe("tray");
  await library(otherFiles).commit({ requestId: crypto.randomUUID(), changes: [{ ...original, parents }] });
  for (const [key, bytes] of otherFiles) files.set(key, bytes);
  const conflicted = await plan();
  expect(conflicted.report.issues[0].reason).toBe("conflicted");
  expect(conflicted.report.matched.size).toBe(0);
  expect(conflicted.changes).toEqual([]);
  expect((await plan(true)).changes[0].projectId).not.toBe("tray");
});

it("keeps an unreadable browser document visible as an unresolved issue", async () => {
  const result = await planBrowserCopy(backup(2, PROJECT_SCHEMA_VERSION + 1), library(), "folder", true);
  expect(result.changes).toEqual([]);
  expect(result.report.issues).toEqual([{ name: "Tray", reason: "unreadable" }]);
});
