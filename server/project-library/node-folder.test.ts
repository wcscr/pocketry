import { mkdtemp, readdir, readFile, rm, stat, utimes, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { digest, encode } from "../../shared/project-library/format";
import { ConnectedLibrary } from "../../shared/project-library/library";
import { AutomationService } from "../automation/service";
import { nodeProjectEditLocks } from "../automation/project-locks";
import {
  MAX_STAGED_PLANS,
  MAX_STAGED_PLANS_TOTAL_BYTES,
  NodeLibraryFolder,
  stagedPlanFilename,
} from "./node-folder";

const SAMPLE_SVG = '<svg xmlns="http://www.w3.org/2000/svg" width="30mm" height="16mm" viewBox="0 0 30 16"><rect x="2" y="2" width="26" height="12"/></svg>';

let root: string;

beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), "pocketry-node-folder-"));
});

afterEach(async () => {
  await rm(root, { recursive: true, force: true });
});

function makeService(folder: NodeLibraryFolder) {
  const library = new ConnectedLibrary(folder);
  const service = new AutomationService(
    library,
    {
      write: (extension, bytes) => folder.publishArtifact(extension, bytes),
      model: async () => { throw new Error("Unexpected geometry export"); },
    },
    nodeProjectEditLocks(folder),
    folder,
  );
  return { library, service };
}

async function listStagedPlans(dir: string): Promise<{ name: string; size: number }[]> {
  const names = (await readdir(dir)).filter(name => /^pocketry-plan-[0-9a-f]{64}\.json$/.test(name)).sort();
  return Promise.all(names.map(async name => ({ name, size: (await stat(join(dir, name))).size })));
}

describe("NodeLibraryFolder staged-plan retention", () => {
  it("enforces the 32-plan count cap on tied timestamps, keeps the new plan importable, and preserves unrelated files", async () => {
    const folder = await NodeLibraryFolder.connect(root);
    const { library, service } = makeService(folder);

    // Seed unrelated library files: a published project revision, an SVG import, an export artifact, and a user note.
    const created = await service.commands.create_project.execute({
      name: "Existing Bin",
      requestId: "seed-existing-project",
      expectedBase: null,
      gridX: 1,
      gridY: 1,
      heightUnits: 3,
      fill: "solid",
    }, new AbortController().signal);
    if (!("publications" in created.outcome)) throw new Error("Missing seed publication");
    await writeFile(join(root, "tool.svg"), SAMPLE_SVG);
    const exportedPath = await folder.publishArtifact("stl", encode("solid mock"));
    await writeFile(join(root, "notes.txt"), "keep me");

    // Seed MAX_STAGED_PLANS older staged plans whose lexicographic names sort BEFORE any hash starting with >= "1"
    // and pin every mtime to a future tied timestamp so naive sorting would fill the quota before the new plan.
    const tiedTime = new Date(Date.now() + 60_000);
    const seededNames: string[] = [];
    for (let i = 0; i < MAX_STAGED_PLANS; i++) {
      const hex = `0000${i.toString(16).padStart(60, "0")}`;
      const name = `pocketry-plan-${hex}.json`;
      const fullPath = join(root, name);
      await writeFile(fullPath, JSON.stringify({ seeded: i }));
      await utimes(fullPath, tiedTime, tiedTime);
      seededNames.push(name);
    }

    const staged = await service.commands.stage_svg_bin.execute({
      svgRef: "tool.svg",
      options: { objectDepthMm: 8, fingerAccess: { placement: "none" } },
    }, new AbortController().signal);

    const newFilename = stagedPlanFilename(staged.planId);
    const remaining = await listStagedPlans(root);
    expect(remaining).toHaveLength(MAX_STAGED_PLANS);
    expect(remaining.reduce((sum, entry) => sum + entry.size, 0)).toBeLessThanOrEqual(MAX_STAGED_PLANS_TOTAL_BYTES);
    expect(remaining.some(entry => entry.name === newFilename)).toBe(true);
    // The lexicographically last tied older plan is evicted to make room for the new plan.
    expect(remaining.some(entry => entry.name === seededNames.at(-1))).toBe(false);

    // The newly staged planId works end-to-end with import_project.
    const imported = await service.commands.import_project.execute({
      name: "Imported From Cap",
      requestId: "import-after-count-cap",
      expectedBase: null,
      planId: staged.planId,
    }, new AbortController().signal);
    if (!("publications" in imported.outcome)) throw new Error("Missing import publication");
    expect((await library.read(imported.outcome.publications[0].projectIds[0])).doc.name).toBe("Imported From Cap");

    // Unrelated library files and revisions remain intact.
    expect(await readFile(join(root, "tool.svg"), "utf8")).toBe(SAMPLE_SVG);
    expect(await readFile(exportedPath, "utf8")).toBe("solid mock");
    expect(await readFile(join(root, "notes.txt"), "utf8")).toBe("keep me");
    expect((await library.read(created.outcome.publications[0].projectIds[0])).doc.name).toBe("Existing Bin");
  });

  it("reserves byte capacity for the new plan on tied timestamps and keeps both caps satisfied", async () => {
    const maxTotalBytes = 10_000;
    const folder = await NodeLibraryFolder.connect(root, {
      stagedPlanLimits: { maxPlans: MAX_STAGED_PLANS, maxTotalBytes },
    });
    const { library, service } = makeService(folder);
    await writeFile(join(root, "tool.svg"), SAMPLE_SVG);
    await writeFile(join(root, "notes.txt"), "unrelated");

    // Seed 4 plans of 2,500 B each (= 10,000 B total) with tied future timestamps and early lexicographic names.
    const tiedTime = new Date(Date.now() + 60_000);
    const payload = "x".repeat(2_500);
    for (let i = 0; i < 4; i++) {
      const name = `pocketry-plan-0000${i.toString(16).padStart(60, "0")}.json`;
      const fullPath = join(root, name);
      await writeFile(fullPath, payload);
      await utimes(fullPath, tiedTime, tiedTime);
    }

    const staged = await service.commands.stage_svg_bin.execute({
      svgRef: "tool.svg",
      options: { objectDepthMm: 8, fingerAccess: { placement: "none" } },
    }, new AbortController().signal);

    const newFilename = stagedPlanFilename(staged.planId);
    const remaining = await listStagedPlans(root);
    const totalBytes = remaining.reduce((sum, entry) => sum + entry.size, 0);
    expect(remaining.length).toBeLessThanOrEqual(MAX_STAGED_PLANS);
    expect(totalBytes).toBeLessThanOrEqual(maxTotalBytes);
    expect(remaining.some(entry => entry.name === newFilename)).toBe(true);

    const imported = await service.commands.import_project.execute({
      name: "Imported From Byte Cap",
      requestId: "import-after-byte-cap",
      expectedBase: null,
      planId: staged.planId,
    }, new AbortController().signal);
    if (!("publications" in imported.outcome)) throw new Error("Missing import publication");
    expect((await library.read(imported.outcome.publications[0].projectIds[0])).doc.name).toBe("Imported From Byte Cap");
    expect(await readFile(join(root, "notes.txt"), "utf8")).toBe("unrelated");
  });

  it("evicts older staged plans consistently across disk and AutomationService (no stale RAM resurrection)", async () => {
    const folder = await NodeLibraryFolder.connect(root, {
      stagedPlanLimits: { maxPlans: 2, maxTotalBytes: MAX_STAGED_PLANS_TOTAL_BYTES },
    });
    const { service } = makeService(folder);

    const stageWithDepth = (depth: number) => service.commands.stage_svg_bin.execute({
      svg: SAMPLE_SVG,
      options: { objectDepthMm: depth, fingerAccess: { placement: "none" } },
    }, new AbortController().signal);

    const first = await stageWithDepth(6);
    await new Promise(resolve => setTimeout(resolve, 15));
    const second = await stageWithDepth(8);
    await new Promise(resolve => setTimeout(resolve, 15));
    const third = await stageWithDepth(10);

    expect(await listStagedPlans(root)).toHaveLength(2);
    // First plan was evicted on disk and must not resurrect from an in-memory cache.
    await expect(service.execute("import_project", {
      name: "Stale Plan",
      requestId: "import-evicted-plan",
      expectedBase: null,
      planId: first.planId,
    })).rejects.toMatchObject({ code: "not-found" });

    // Second and third plans remain importable.
    const importedThird = await service.commands.import_project.execute({
      name: "Fresh Plan",
      requestId: "import-fresh-plan",
      expectedBase: null,
      planId: third.planId,
    }, new AbortController().signal);
    expect("publications" in importedThird.outcome).toBe(true);
    expect(await folder.readPlan(second.planId, 1024 * 1024)).not.toBeNull();
  });

  it("fails closed with resource-limit on a truncated scan without creating or deleting any files", async () => {
    const folder = await NodeLibraryFolder.connect(root, {
      stagedPlanLimits: { maxPlans: 3, maxTotalBytes: 1_000_000, maxScanEntries: 10 },
    });
    const { service } = makeService(folder);

    // Seed 5 staged plans (> maxPlans) + 6 unrelated files = 11 entries (> maxScanEntries: 10).
    for (let i = 0; i < 5; i++) {
      await writeFile(join(root, `pocketry-plan-0000${i.toString(16).padStart(60, "0")}.json`), JSON.stringify({ i }));
    }
    for (let i = 0; i < 6; i++) {
      await writeFile(join(root, `unrelated-${i}.txt`), `keep-${i}`);
    }
    const beforeFiles = (await readdir(root)).sort();

    await expect(service.execute("stage_svg_bin", {
      svg: SAMPLE_SVG,
      options: { objectDepthMm: 8, fingerAccess: { placement: "none" } },
    })).rejects.toMatchObject({ code: "resource-limit" });

    // Neither a new staged/temp plan nor any deletion of existing staged or unrelated files occurred.
    const afterFiles = (await readdir(root)).sort();
    expect(afterFiles).toEqual(beforeFiles);
  });

  it("fails closed before writing when a full directory has no staged plans to evict", async () => {
    const folder = await NodeLibraryFolder.connect(root, {
      stagedPlanLimits: { maxPlans: 4, maxTotalBytes: 1_000_000, maxScanEntries: 5 },
    });
    for (let i = 0; i < 5; i++) {
      await writeFile(join(root, `keep-${i}.txt`), `data-${i}`);
    }
    const beforeFiles = (await readdir(root)).sort();
    const bytes = encode(JSON.stringify({ ok: true }));
    const planId = `plan-${await digest(bytes)}`;

    await expect(folder.savePlan(planId, bytes)).rejects.toMatchObject({ code: "resource-limit" });
    expect((await readdir(root)).sort()).toEqual(beforeFiles);
  });
});
