import { link, mkdir, mkdtemp, readdir, readFile, rm, stat, symlink, utimes, writeFile } from "node:fs/promises";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { digest, encode } from "../../shared/project-library/format";
import { ConnectedLibrary } from "../../shared/project-library/library";
import { AutomationService } from "../automation/service";
import { nodeProjectEditLocks } from "../automation/project-locks";
import {
  MAX_CACHED_OVERLAYS,
  MAX_CACHED_OVERLAYS_TOTAL_BYTES,
  MAX_STAGED_PLANS,
  MAX_STAGED_PLANS_TOTAL_BYTES,
  NodeLibraryFolder,
  OVERLAY_CACHE_DIR,
  OVERLAY_CACHE_SUBDIR,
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

  it("retries an existing stage_svg_bin at the exact entry limit without creating .pocketry-locks and leaves the library readable", async () => {
    const maxScanEntries = 8;
    const folder = await NodeLibraryFolder.connect(root, {
      stagedPlanLimits: { maxPlans: 4, maxTotalBytes: 1_000_000, maxScanEntries },
    });
    const { service } = makeService(folder);

    const created = await service.commands.create_project.execute({
      name: "Full Library Bin",
      requestId: "seed-full-library",
      expectedBase: null,
      gridX: 1,
      gridY: 1,
      heightUnits: 3,
      fill: "solid",
    }, new AbortController().signal);
    if (!("publications" in created.outcome)) throw new Error("Missing seed publication");

    // Stage once, then remove .pocketry-locks and pad up to the exact entry limit to mirror
    // a readable library at the supported entry cap with an existing staged plan and no lock dir.
    const first = await service.commands.stage_svg_bin.execute({
      svg: SAMPLE_SVG,
      options: { objectDepthMm: 8, fingerAccess: { placement: "none" } },
    }, new AbortController().signal);
    await rm(join(root, ".pocketry-locks"), { recursive: true, force: true });

    let current = await readdir(root);
    for (let i = 0; current.length < maxScanEntries; i++) {
      await writeFile(join(root, `pad-${i}.txt`), `pad-${i}`);
      current = await readdir(root);
    }
    const beforeFiles = current.sort();
    expect(beforeFiles).toHaveLength(maxScanEntries);
    expect(beforeFiles).not.toContain(".pocketry-locks");

    // Retrying the exact same stage_svg_bin request must succeed without creating .pocketry-locks.
    const retried = await service.commands.stage_svg_bin.execute({
      svg: SAMPLE_SVG,
      options: { objectDepthMm: 8, fingerAccess: { placement: "none" } },
    }, new AbortController().signal);
    expect(retried.planId).toBe(first.planId);
    expect((await readdir(root)).sort()).toEqual(beforeFiles);

    // Library remains readable.
    const listed = await service.commands.list_projects.execute({}, new AbortController().signal);
    expect(listed.projects).toHaveLength(1);
    expect(listed.projects[0].heads[0].name).toBe("Full Library Bin");
  });

  it("accounts for .pocketry-locks before creating it so rejected stages never push a library past the entry limit", async () => {
    const maxScanEntries = 8;
    const folder = await NodeLibraryFolder.connect(root, {
      stagedPlanLimits: { maxPlans: 2, maxTotalBytes: 1_000_000, maxScanEntries },
    });
    const { service } = makeService(folder);

    // Case 1: At exact maxScanEntries with 2 staged plans (1 victim available) and no .pocketry-locks.
    // Creating .pocketry-locks would push the folder to maxScanEntries + 1, so reject before mkdir.
    for (let i = 0; i < 2; i++) {
      await writeFile(join(root, `pocketry-plan-0000${i.toString(16).padStart(60, "0")}.json`), JSON.stringify({ i }));
    }
    for (let i = 0; i < maxScanEntries - 2; i++) {
      await writeFile(join(root, `keep-${i}.txt`), `data-${i}`);
    }
    const atLimitBefore = (await readdir(root)).sort();
    expect(atLimitBefore).toHaveLength(maxScanEntries);

    await expect(service.execute("stage_svg_bin", {
      svg: SAMPLE_SVG,
      options: { objectDepthMm: 8, fingerAccess: { placement: "none" } },
    })).rejects.toMatchObject({ code: "resource-limit" });
    expect((await readdir(root)).sort()).toEqual(atLimitBefore);
    expect(await service.commands.list_projects.execute({}, new AbortController().signal)).toMatchObject({ projects: [] });

    // Case 2: At maxScanEntries - 1 with 0 staged plans (no victim) and no .pocketry-locks.
    // Creating .pocketry-locks + writing a new plan would exceed maxScanEntries, so reject before mkdir.
    for (const file of await readdir(root)) await rm(join(root, file), { recursive: true, force: true });
    for (let i = 0; i < maxScanEntries - 1; i++) {
      await writeFile(join(root, `keep-${i}.txt`), `data-${i}`);
    }
    const oneBelowBefore = (await readdir(root)).sort();
    expect(oneBelowBefore).toHaveLength(maxScanEntries - 1);

    await expect(service.execute("stage_svg_bin", {
      svg: SAMPLE_SVG,
      options: { objectDepthMm: 8, fingerAccess: { placement: "none" } },
    })).rejects.toMatchObject({ code: "resource-limit" });
    expect((await readdir(root)).sort()).toEqual(oneBelowBefore);

    // Case 3: At maxScanEntries - 1 with 2 staged plans (1 victim available) and no .pocketry-locks.
    // Creating .pocketry-locks (+1), writing the new plan (+1), and evicting 1 victim (-1) stays at maxScanEntries.
    await rm(join(root, "keep-0.txt"));
    await rm(join(root, "keep-1.txt"));
    for (let i = 0; i < 2; i++) {
      await writeFile(join(root, `pocketry-plan-0000${i.toString(16).padStart(60, "0")}.json`), JSON.stringify({ i }));
    }
    expect(await readdir(root)).toHaveLength(maxScanEntries - 1);

    const staged = await service.commands.stage_svg_bin.execute({
      svg: SAMPLE_SVG,
      options: { objectDepthMm: 8, fingerAccess: { placement: "none" } },
    }, new AbortController().signal);
    const afterStage = await readdir(root);
    expect(afterStage).toHaveLength(maxScanEntries);
    expect(afterStage).toContain(".pocketry-locks");
    expect(afterStage).toContain(stagedPlanFilename(staged.planId));

    // Retrying that staged plan while .pocketry-locks is already present at maxScanEntries also succeeds.
    const retried = await service.commands.stage_svg_bin.execute({
      svg: SAMPLE_SVG,
      options: { objectDepthMm: 8, fingerAccess: { placement: "none" } },
    }, new AbortController().signal);
    expect(retried.planId).toBe(staged.planId);
    expect(await readdir(root)).toHaveLength(maxScanEntries);
  });

  it("aborts savePlan while waiting for the folder lock without writing or evicting plans after lock release", async () => {
    const folder = await NodeLibraryFolder.connect(root);
    const olderTime = new Date(Date.now() - 5_000);
    const seededNames: string[] = [];
    for (let i = 0; i < MAX_STAGED_PLANS; i++) {
      const name = `pocketry-plan-0000${i.toString(16).padStart(60, "0")}.json`;
      await writeFile(join(root, name), JSON.stringify({ seeded: i }));
      await utimes(join(root, name), olderTime, olderTime);
      seededNames.push(name);
    }

    // Hold `.pocketry-locks/staged-plans.sqlite` locked like a competing process.
    const sqlite = createRequire(import.meta.url)("node:sqlite") as {
      Database?: new (path: string, options: { timeout: number }) => { exec(sql: string): void; close(): void };
      DatabaseSync: new (path: string, options: { timeout: number }) => { exec(sql: string): void; close(): void };
    };
    const LockDatabase = sqlite.Database ?? sqlite.DatabaseSync;
    const lockDir = join(root, ".pocketry-locks");
    await mkdir(lockDir, { mode: 0o700 });
    const holder = new LockDatabase(join(lockDir, "staged-plans.sqlite"), { timeout: 0 });
    holder.exec("PRAGMA journal_mode=MEMORY; PRAGMA cache_spill=OFF; BEGIN IMMEDIATE");
    holder.exec("CREATE TABLE staged_plan_lock (held INTEGER)");

    const bytes = encode(JSON.stringify({ cancelled: true }));
    const planId = `plan-${await digest(bytes)}`;
    const controller = new AbortController();
    let savePromise: Promise<void>;
    try {
      savePromise = folder.savePlan(planId, bytes, controller.signal);
      await new Promise(resolve => setTimeout(resolve, 30));
      controller.abort();
      await expect(savePromise).rejects.toMatchObject({ name: "AbortError" });
    } finally {
      holder.close();
    }

    // Wait briefly after releasing the lock and verify zero writes and zero evictions occurred.
    await new Promise(resolve => setTimeout(resolve, 30));
    const remaining = (await listStagedPlans(root)).map(entry => entry.name);
    expect(remaining).toEqual(seededNames.sort());
  });

  it("enforces root confinement, pre-decode bomb/animation guards, overlay filtering, and non-overwriting SVG saves", async () => {
    const folder = await NodeLibraryFolder.connect(root);
    const validPng = Buffer.from(
      "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=",
      "base64",
    );
    await writeFile(join(root, "tool.png"), validPng);

    // Publish PNG & JPG overlay artifacts and confirm they are excluded from listPhotos and blocked from readPhoto.
    const pngArtifactPath = await folder.publishArtifact("png", validPng);
    const jpgArtifactPath = await folder.publishArtifact("jpg", Buffer.from([0xff, 0xd8, 0xff, 0xd9]));
    const labeledSvgArtifactPath = await folder.publishArtifact("svg", encode("<svg/>"), { name: "Folding Pocket Knife", formatTag: "Layout!" });
    const labeledPngArtifactPath = await folder.publishArtifact("png", validPng, { name: "Knife Overlay" });
    const pngArtifactName = pngArtifactPath.split("/").pop()!;
    const jpgArtifactName = jpgArtifactPath.split("/").pop()!;
    const labeledSvgArtifactName = labeledSvgArtifactPath.split("/").pop()!;
    const labeledPngArtifactName = labeledPngArtifactPath.split("/").pop()!;
    expect(pngArtifactName).toMatch(/^pocketry-export-[0-9a-f-]+\.png$/);
    expect(jpgArtifactName).toMatch(/^pocketry-export-[0-9a-f-]+\.jpg$/);
    expect(labeledSvgArtifactName).toMatch(/^pocketry-export-folding-pocket-knife-layout-[0-9a-f-]+\.svg$/);
    expect(labeledPngArtifactName).toMatch(/^pocketry-export-knife-overlay-[0-9a-f-]+\.png$/);
    expect((await folder.listSvgImports()).imports.map(i => i.name)).not.toContain(labeledSvgArtifactName);
    await expect(folder.readPhoto(labeledPngArtifactName)).rejects.toMatchObject({ code: "validation" });
    await folder.removeArtifact(labeledSvgArtifactPath);
    await folder.removeArtifact(labeledPngArtifactPath);

    for (const tag of ["layout", "fit-check", "multicolor", "bambu", "prusa"]) {
      const path = await folder.publishArtifact("svg", encode("<svg/>"), { name: "É".repeat(80), formatTag: tag });
      const filename = path.split("/").pop()!;
      expect(filename.startsWith(`pocketry-export-${"e".repeat(47 - tag.length)}-${tag}-`)).toBe(true);
      expect((await folder.listSvgImports()).imports.map(i => i.name)).not.toContain(filename);
      await folder.removeArtifact(path);
    }
    const tagOnly = await folder.publishArtifact("svg", encode("<svg/>"), { name: "工具", formatTag: "layout" });
    expect(tagOnly.split("/").pop()).toMatch(/^pocketry-export-layout-[0-9a-f-]+\.svg$/);
    await folder.removeArtifact(tagOnly);

    // Symlinked and hardlinked photos must be skipped by listPhotos and rejected by readPhoto.
    const outsideDir = await mkdtemp(join(tmpdir(), "pocketry-outside-photo-"));
    try {
      const outsidePhoto = join(outsideDir, "secret.png");
      await writeFile(outsidePhoto, validPng);
      await symlink(outsidePhoto, join(root, "linked.png"));
      const hardlinkTarget = join(root, "hard-target.png");
      await writeFile(hardlinkTarget, validPng);
      await link(hardlinkTarget, join(root, "hard-copy.png"));

      const listed = await folder.listPhotos();
      expect(listed.photos.map(p => p.filename)).toEqual(["tool.png"]);

      await expect(folder.readPhoto("linked.png")).rejects.toMatchObject({ code: "corrupt" });
      await expect(folder.readPhoto("hard-copy.png")).rejects.toMatchObject({ code: "corrupt" });
      await expect(folder.readPhoto("../secret.png")).rejects.toMatchObject({ code: "validation" });
      await expect(folder.readPhoto(pngArtifactName)).rejects.toMatchObject({ code: "validation" });

      const read = await folder.readPhoto("tool.png");
      expect(read.header).toEqual({ format: "png", mimeType: "image/png", width: 1, height: 1 });
      expect(read.bytes.byteLength).toBe(validPng.byteLength);

      // Decompression bomb (> 50 MP) is rejected before decoding.
      const bombPng = Buffer.from(validPng);
      bombPng.writeUInt32BE(8000, 16);
      bombPng.writeUInt32BE(8000, 20);
      await writeFile(join(root, "bomb.png"), bombPng);
      await expect(folder.readPhoto("bomb.png")).rejects.toMatchObject({ code: "resource-limit" });

      // Non-overwriting writeSvgImport refuses reserved prefixes, Windows device names, and existing files.
      const svgBytes = encode(SAMPLE_SVG);
      await expect(folder.writeSvgImport("pocketry-bad.svg", svgBytes)).rejects.toMatchObject({ code: "validation" });
      await expect(folder.writeSvgImport("CON.svg", svgBytes)).rejects.toMatchObject({ code: "validation" });
      await expect(folder.readPhoto("NUL.png")).rejects.toMatchObject({ code: "validation" });
      await expect(folder.readPhoto("COM1.jpg")).rejects.toMatchObject({ code: "validation" });
      expect(await folder.svgImportExists("traced-wrench.svg")).toBe(false);
      const writtenPath = await folder.writeSvgImport("traced-wrench.svg", svgBytes);
      expect(await folder.svgImportExists("traced-wrench.svg")).toBe(true);
      expect(await readFile(writtenPath, "utf8")).toBe(SAMPLE_SVG);
      await expect(folder.writeSvgImport("traced-wrench.svg", svgBytes)).rejects.toMatchObject({ code: "conflict" });

      // Compare-and-swap replaceSvgImport verifies expectedSha256 and rejects stale digests, missing files, and symlinks.
      const originalDigest = await digest(svgBytes);
      const updatedSvg = `${SAMPLE_SVG}<!-- revised -->\n`;
      const updatedBytes = encode(updatedSvg);
      await expect(folder.replaceSvgImport("traced-wrench.svg", "0".repeat(64), updatedBytes)).rejects.toMatchObject({ code: "conflict" });
      await expect(folder.replaceSvgImport("missing.svg", originalDigest, updatedBytes)).rejects.toMatchObject({ code: "not-found" });
      await expect(folder.replaceSvgImport("pocketry-bad.svg", originalDigest, updatedBytes)).rejects.toMatchObject({ code: "validation" });
      const replacedPath = await folder.replaceSvgImport("traced-wrench.svg", originalDigest, updatedBytes);
      expect(replacedPath).toBe(writtenPath);
      expect(await readFile(replacedPath, "utf8")).toBe(updatedSvg);
      // Re-using the stale original digest now fails with conflict.
      await expect(folder.replaceSvgImport("traced-wrench.svg", originalDigest, svgBytes)).rejects.toMatchObject({ code: "conflict" });

      const remainingEntries = await readdir(root);
      expect(remainingEntries.some(name => name.startsWith(".pocketry-svg-incomplete-"))).toBe(false);
    } finally {
      await rm(outsideDir, { recursive: true, force: true });
    }
  });

  it("serializes concurrent replaceSvgImport calls under a cross-process folder lock so one writer receives conflict", async () => {
    const folderA = await NodeLibraryFolder.connect(root);
    const folderB = await NodeLibraryFolder.connect(root);
    const initialBytes = encode(SAMPLE_SVG);
    const path = await folderA.writeSvgImport("race.svg", initialBytes);
    const initialDigest = await digest(initialBytes);
    const writerASvg = `${SAMPLE_SVG}<!-- writer A -->\n`;
    const writerBSvg = `${SAMPLE_SVG}<!-- writer B -->\n`;

    // Repeat several concurrent races to ensure no TOCTOU window lets both writers succeed.
    let currentDigest = initialDigest;
    for (let round = 0; round < 6; round++) {
      const aText = `${SAMPLE_SVG}<!-- round ${round} A -->\n`;
      const bText = `${SAMPLE_SVG}<!-- round ${round} B -->\n`;
      const results = await Promise.allSettled([
        folderA.replaceSvgImport("race.svg", currentDigest, encode(aText)),
        folderB.replaceSvgImport("race.svg", currentDigest, encode(bText)),
      ]);
      const fulfilled = results.filter((r): r is PromiseFulfilledResult<string> => r.status === "fulfilled");
      const rejected = results.filter((r): r is PromiseRejectedResult => r.status === "rejected");
      expect(fulfilled).toHaveLength(1);
      expect(rejected).toHaveLength(1);
      expect(rejected[0].reason).toMatchObject({ code: "conflict" });
      const surviving = await readFile(path, "utf8");
      expect([aText, bText]).toContain(surviving);
      currentDigest = await digest(encode(surviving));
    }

    // Holding `.pocketry-locks/svg-imports.sqlite` from a separate lock connection blocks replacement until released,
    // and updating the file before releasing makes the waiting writer fail with conflict instead of overwriting.
    const sqlite = createRequire(import.meta.url)("node:sqlite") as {
      Database?: new (p: string, options: { timeout: number }) => { exec(sql: string): void; close(): void };
      DatabaseSync: new (p: string, options: { timeout: number }) => { exec(sql: string): void; close(): void };
    };
    const LockDatabase = sqlite.Database ?? sqlite.DatabaseSync;
    const holder = new LockDatabase(join(root, ".pocketry-locks", "svg-imports.sqlite"), { timeout: 0 });
    holder.exec("PRAGMA journal_mode=MEMORY; PRAGMA cache_spill=OFF; BEGIN IMMEDIATE");
    holder.exec("CREATE TABLE svg_import_lock (held INTEGER)");
    let waitingReplace: Promise<string>;
    try {
      waitingReplace = folderA.replaceSvgImport("race.svg", currentDigest, encode(writerASvg));
      await new Promise(resolve => setTimeout(resolve, 40));
      // Simulate the lock holder committing writer B's revision before releasing the lock.
      await writeFile(path, writerBSvg);
    } finally {
      holder.close();
    }
    await expect(waitingReplace!).rejects.toMatchObject({ code: "conflict" });
    expect(await readFile(path, "utf8")).toBe(writerBSvg);
  });

  it("stores diagnostic overlays under .pocketry-cache/overlays/ with count and byte pruning and safe removal", async () => {
    expect(MAX_CACHED_OVERLAYS).toBe(32);
    expect(MAX_CACHED_OVERLAYS_TOTAL_BYTES).toBe(32 * 1024 * 1024);

    const folder = await NodeLibraryFolder.connect(root, {
      overlayCacheLimits: { maxOverlays: 3, maxTotalBytes: 256 },
    });
    const overlayDir = join(root, OVERLAY_CACHE_DIR, OVERLAY_CACHE_SUBDIR);

    // Count-cap pruning: 4th overlay evicts the oldest so at most 3 remain, and root stays free of overlay PNGs.
    const paths: string[] = [];
    for (let i = 0; i < 4; i++) {
      const p = await folder.publishOverlay("png", new Uint8Array(40).fill(i + 1));
      const t = new Date(1_700_000_000_000 + i * 10_000);
      await utimes(p, t, t);
      paths.push(p);
    }
    const rootFiles = (await readdir(root)).filter(n => n.endsWith(".png"));
    expect(rootFiles).toEqual([]);
    const cachedAfterCount = await readdir(overlayDir);
    expect(cachedAfterCount).toHaveLength(3);
    expect(cachedAfterCount).not.toContain(paths[0].split("/").pop());
    expect(cachedAfterCount).toContain(paths[3].split("/").pop());

    // Byte-cap pruning: adding a 200-byte overlay (cap 256) retains only newest 1 existing 40-byte file + new file.
    const bigPath = await folder.publishOverlay("png", new Uint8Array(200).fill(9));
    const cachedAfterBytes = await readdir(overlayDir);
    expect(cachedAfterBytes).toHaveLength(2);
    expect(cachedAfterBytes).toContain(bigPath.split("/").pop());

    // Oversized overlay fails cleanly without deleting existing cached overlays.
    await expect(folder.publishOverlay("png", new Uint8Array(300))).rejects.toMatchObject({ code: "resource-limit" });
    expect(await readdir(overlayDir)).toHaveLength(2);

    // removeArtifact removes a cached overlay and refuses arbitrary non-artifact paths.
    await folder.removeArtifact(bigPath);
    expect(await readdir(overlayDir)).toHaveLength(1);
    await expect(folder.removeArtifact(join(overlayDir, "not-an-overlay.png"))).rejects.toMatchObject({ code: "validation" });

    // Symlinked cache directory is rejected.
    await rm(join(root, OVERLAY_CACHE_DIR), { recursive: true, force: true });
    const outside = await mkdtemp(join(tmpdir(), "pocketry-overlay-escape-"));
    try {
      await symlink(outside, join(root, OVERLAY_CACHE_DIR));
      await expect(folder.publishOverlay("png", new Uint8Array(16))).rejects.toMatchObject({ code: "corrupt" });
    } finally {
      await rm(outside, { recursive: true, force: true });
    }
  });
});
