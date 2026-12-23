import { POCKETRY_APPLICATION } from "@shared/export-metadata";
import "@/lib/project/mock-storage";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { set, setMany } from "idb-keyval";

import { parseProjectDoc, PROJECT_SCHEMA_VERSION, serializeProjectDoc, type ProjectDoc } from "@shared/gridfinity/project";
import { withinImportLimits } from "@shared/gridfinity/import-limits";
import { parseBinSpec } from "@shared/gridfinity/types";
import { DEFAULT_BIN_MATERIALS } from "@shared/gridfinity/materials";
import airdusterV9 from "@shared/gridfinity/fixtures/airduster-v9.pocketry.json";
import ryobiReloadFixture from "@shared/gridfinity/fixtures/ryobi-split-reload.pocketry.json";
import { prepareProjectExport } from "./export";
import { createBasicPocket } from "@/lib/gridfinity/basic-shape";

const memory = new Map<string, unknown>();
vi.mock("idb-keyval", () => ({
  get: vi.fn(async (key: string) => memory.get(key)),
  set: vi.fn(async (key: string, value: unknown) => {
    memory.set(key, value);
  }),
  setMany: vi.fn(async (entries: [IDBValidKey, unknown][]) => {
    for (const [key, value] of entries) memory.set(String(key), value);
  }),
}));

import {
  createDebouncedProjectSaver,
  advanceFolderDraft,
  deleteProjectFromLibrary,
  duplicateProjectInLibrary,
  exportProjectLibrary,
  importProjectToLibrary,
  keepBothProjects,
  saveRetainedProject,
  openLinkedProjectCopy,
  loadProjectDoc,
  readProjectOverview,
  loadProjectLibrary,
  openProjectFromLibrary,
  prepareFolderSave,
  readSavedProject,
  ProjectNameConflictError,
  renameProjectInLibrary,
  saveFolderDraft,
  saveProjectDoc,
  saveProjectToLibrary,
  startNewProject,
} from "./persist";

const DOC: ProjectDoc = {
  schemaVersion: PROJECT_SCHEMA_VERSION,
  shapes: [],
  spec: parseBinSpec({ gridX: 2, gridY: 2, heightUnits: 6 }),
  cutouts: [],
  fingerHoles: [],
};

const WIDE_DOC: ProjectDoc = {
  ...DOC,
  spec: parseBinSpec({ gridX: 4, gridY: 2, heightUnits: 6 }),
};

beforeEach(async () => {
  memory.clear(); await loadProjectDoc();
  vi.clearAllMocks();
});

afterEach(() => {
  vi.useRealTimers();
});

describe("current project persistence", () => {
  it.each([false, true])("retires a trace undone before autosave only once its redo is durable (named=%s)", async named => {
    const projectId = named ? (await saveProjectToLibrary(DOC, "Tools", null)).activeProjectId : null;
    const { shape, cutout } = createBasicPocket("rectangle", { x: -55, y: -10 }, { x: 55, y: 10 }, "trace")!;
    const before = { spec: DOC.spec, cutouts: [], fingerHoles: [] };
    const after = { ...before, spec: WIDE_DOC.spec, cutouts: [cutout] };
    const stack = [{ doc: before, label: "Start" }, { doc: after, label: "Add tool pocket" }];
    const doc = { ...DOC, ...(named && { name: "Tools" }), shapes: [shape] };
    const queued = { ...shape, pendingDestination: { key: projectId ? `project:${projectId}` : "draft:before", name: "Tools" } };
    const waiting = { ...shape, id: "waiting", pendingDestination: { key: "project:other", name: "Other" } };
    const storage = new Map([["pocketry:queued-tools", JSON.stringify([queued, waiting])]]);
    vi.stubGlobal("sessionStorage", { getItem: storage.get.bind(storage), setItem: storage.set.bind(storage) });
    try {
      const save = createDebouncedProjectSaver();
      save({ ...doc, ...after, history: { index: 1, stack } }, projectId);
      save({ ...doc, history: { index: 0, stack } }, projectId);
      expect(JSON.parse(storage.get("pocketry:queued-tools")!)).toEqual([queued, waiting]);
      expect(await save.flush()).toBe(true);
      expect(JSON.parse(storage.get("pocketry:queued-tools")!)).toEqual([waiting]);
      expect(await loadProjectDoc()).toMatchObject({ cutouts: [], shapes: [shape], history: { index: 0, stack } });
    } finally { vi.unstubAllGlobals(); }
  });

  it("opens a linked design as a draft without changing saved library entries", async () => {
    const saved = await saveProjectToLibrary(DOC, "Saved tray", null);
    const original = await exportProjectLibrary();
    const opened = await openLinkedProjectCopy({ ...WIDE_DOC, name: "Shared tray" });
    expect(opened.doc).toEqual({ ...WIDE_DOC, name: undefined });
    expect(opened.library.activeProjectId).toBeNull();
    expect(opened.library.projects).toEqual(saved.projects);
    expect(await loadProjectDoc()).toEqual({ ...WIDE_DOC, name: undefined });
    expect(await exportProjectLibrary()).toEqual(original);
    expect((await loadProjectLibrary(opened.doc)).activeProjectId).toBeNull();
    await expect(openLinkedProjectCopy({ schemaVersion: 999 })).rejects.toThrow("linked design is invalid");
    expect(await loadProjectDoc()).toEqual(opened.doc);
    expect(await exportProjectLibrary()).toEqual(original);
  });

  it("reads one project and exports a compact library without replacing the working copy or deleting its undo and redo", async () => {
    const bin = { spec: DOC.spec, cutouts: DOC.cutouts, fingerHoles: DOC.fingerHoles };
    const history = { index: 1, stack: [
      { doc: bin, label: "Original" }, { doc: { ...bin, spec: WIDE_DOC.spec }, label: "Widen" }, { doc: bin, label: "Narrow again" },
    ] };
    const saved = await saveProjectToLibrary({ ...WIDE_DOC, history }, "Socket tray", null);
    const id = saved.activeProjectId!;
    await startNewProject(DOC);
    const stored = await readSavedProject(id);
    const normal = await exportProjectLibrary();
    const compact = await exportProjectLibrary(undefined, { omitHistory: true });
    expect(stored).toMatchObject({ name: "Socket tray", doc: { history, spec: { gridX: 4 } } });
    expect(compact.projects).toHaveLength(1);
    const [project] = compact.projects;
    const { history: _history, ...snapshot } = stored.doc;
    expect(parseProjectDoc(project.doc)).toEqual(snapshot);
    expect(project).toMatchObject({ id, name: stored.name });
    expect(JSON.stringify(compact).length).toBeLessThan(JSON.stringify(normal).length);
    expect(await exportProjectLibrary()).toEqual(normal);
    expect(await loadProjectDoc()).toEqual(DOC);
    expect((await loadProjectLibrary()).activeProjectId).toBeNull();
  });

  it("reports unreadable projects when a compact library cannot omit every history", async () => {
    const future = { schemaVersion: PROJECT_SCHEMA_VERSION + 1, history: { stack: ["unknown"] } };
    memory.set("tooltrace:project-library:v1", { schemaVersion: 1, activeProjectId: null,
      projects: [{ id: "future", name: "Newer bin", updatedAt: new Date(0).toISOString(), doc: future }] });
    await loadProjectDoc();
    await expect(exportProjectLibrary(undefined, { omitHistory: true })).rejects.toThrow("Could not compact “Newer bin”");
    expect((await exportProjectLibrary()).projects[0].doc).toEqual(future);
  });

  it("rejects a live compact draft that fits the library limits but could not be restored", async () => {
    await saveProjectToLibrary(DOC, "Large tray", null);
    const source = parseProjectDoc(ryobiReloadFixture)!.shapes[0];
    const outer = Array.from({ length: 4096 }, (_, index) => ({
      x: 25 * Math.cos(index * 2 * Math.PI / 4096),
      y: 25 * Math.sin(index * 2 * Math.PI / 4096),
    }));
    const draft = { ...DOC, shapes: Array.from({ length: 25 }, (_, index) => ({
      ...source, id: `shape-${index}`, outlineMm: [{ outer, holes: [] }], pointCount: outer.length,
    })) };
    const full = await exportProjectLibrary(draft);
    expect(withinImportLimits(full, true)).toBe(true);
    expect(parseProjectDoc(serializeProjectDoc(draft))).toBeNull();
    await expect(exportProjectLibrary(draft, { omitHistory: true })).rejects.toThrow("“Large tray” exceeds the project import limits");
    const saved = await exportProjectLibrary(undefined, { omitHistory: true });
    expect(parseProjectDoc(saved.projects[0].doc)?.shapes).toEqual([]);
  });

  it("retains the first folder save identity with later edits across reload, and clears it on project switches", async () => {
    const target = { connectionId: "c4ccffa3-afc6-4590-b914-3325d870774e", projectId: "workshop-bin",
      revision: "a".repeat(64), name: "Workshop bin" };
    await prepareFolderSave(DOC, "first-save");
    expect(await saveProjectDoc(WIDE_DOC, null)).toBe(true);

    vi.resetModules();
    const reloaded = await import("./persist");
    expect(await reloaded.loadProjectDoc()).toEqual(WIDE_DOC);
    expect(await reloaded.advanceFolderDraft(target, { requestId: "different-save" })).toBeUndefined();
    expect(await reloaded.loadProjectDoc()).toEqual(WIDE_DOC);
    await reloaded.advanceFolderDraft(target, { requestId: "first-save" });
    expect(await reloaded.readProjectOverview()).toMatchObject({ doc: WIDE_DOC, folderDraft: target });
    expect(await reloaded.advanceFolderDraft(target, { requestId: "first-save" })).toBeUndefined();

    await reloaded.prepareFolderSave(WIDE_DOC, "make-copy");
    await reloaded.startNewProject(DOC);
    expect(await reloaded.advanceFolderDraft(target, { requestId: "make-copy" })).toBeUndefined();
    expect(await reloaded.readProjectOverview()).toMatchObject({ doc: DOC });
  });

  it("advances a renamed folder project's base without replacing current draft edits", async () => {
    const base = { connectionId: "c4ccffa3-afc6-4590-b914-3325d870774e", projectId: "tray",
      revision: "a".repeat(64), name: "Tray" };
    const renamed = { ...base, revision: "b".repeat(64), name: "Renamed tray" };
    await saveFolderDraft(DOC, base);
    expect(await saveProjectDoc(WIDE_DOC, null)).toBe(true);
    expect(await advanceFolderDraft(renamed, { base })).toBeDefined();
    expect(await advanceFolderDraft(base, { base })).toBeUndefined();
    vi.resetModules();
    const reloaded = await import("./persist");
    expect(await reloaded.readProjectOverview()).toMatchObject({ doc: WIDE_DOC, folderDraft: renamed });
  });

  it("leaves another tab's working copy and autosave ownership intact after a folder save", async () => {
    const target = { connectionId: "c4ccffa3-afc6-4590-b914-3325d870774e", projectId: "tray",
      revision: "a".repeat(64), name: "Tray" };
    await prepareFolderSave(DOC, "older-save");
    // An independent tab writes a new working draft during the folder write.
    await set("tooltrace:project:v1", WIDE_DOC);
    expect(await advanceFolderDraft(target, { requestId: "older-save" })).toBeUndefined();
    expect(await saveProjectDoc(DOC, null)).toBe(false);
    expect(await readProjectOverview()).toEqual({ doc: WIDE_DOC, activeProjectId: null });
  });

  it("restores a folder draft and its pinned revision together, then clears the link on a new project", async () => {
    const target = { connectionId: "c4ccffa3-afc6-4590-b914-3325d870774e", projectId: "workshop-bin",
      revision: "a".repeat(64), name: "Workshop bin" };
    const original = await saveProjectToLibrary(DOC, "Browser bin", null);
    await saveFolderDraft({ ...DOC, name: target.name }, target);
    expect(await saveProjectDoc(WIDE_DOC, null)).toBe(true);

    vi.resetModules();
    const reloaded = await import("./persist");
    const draft = await reloaded.loadProjectDoc();
    expect(draft).toEqual(WIDE_DOC);
    expect(await reloaded.loadProjectLibrary(draft)).toEqual({ activeProjectId: null,
      projects: original.projects, folderDraft: target });
    expect((await reloaded.readProjectOverview()).folderDraft).toEqual(target);

    const newer = { ...target, revision: "b".repeat(64) };
    await reloaded.saveFolderDraft(WIDE_DOC, newer);
    // The stale editor's original snapshot must fail even with identical design data.
    expect(await saveProjectDoc(DOC, null)).toBe(false);
    expect((await reloaded.loadProjectLibrary(await reloaded.loadProjectDoc())).folderDraft).toEqual(newer);

    await reloaded.startNewProject(DOC);
    expect((await reloaded.loadProjectLibrary(await reloaded.loadProjectDoc())).folderDraft).toBeUndefined();
    expect((await reloaded.openProjectFromLibrary(original.activeProjectId!)).doc.spec.gridX).toBe(2);
  });

  it("reads the project overview without accepting another tab's write as our baseline", async () => {
    const library = await saveProjectToLibrary({ ...DOC, name: "Original" }, "Original", null);
    const external = { ...DOC, name: "External", spec: { ...DOC.spec, gridX: 7 } };
    memory.set("tooltrace:project:v1", external);
    vi.clearAllMocks();
    const overview = await readProjectOverview();
    expect(overview.activeProjectId).toBe(library.activeProjectId);
    expect(overview.doc?.spec.gridX).toBe(7);
    expect(set).not.toHaveBeenCalled();
    expect(setMany).not.toHaveBeenCalled();
    expect(await saveProjectDoc(DOC, library.activeProjectId)).toBe(false);
    expect(memory.get("tooltrace:project:v1")).toEqual(external);
  });

  it("keeps unreadable working copies intact when reading the global overview", async () => {
    const future = { ...DOC, schemaVersion: 999 };
    memory.set("tooltrace:project:v1", future);
    await expect(readProjectOverview()).rejects.toThrow("newer Pocketry version");
    expect(memory.get("tooltrace:project:v1")).toEqual(future);
  });
  it("saves an unnamed draft and starts an empty project atomically, preserving history and materials", async () => {
    const initial = { spec: DOC.spec, cutouts: [], fingerHoles: [] };
    const edited = { spec: WIDE_DOC.spec, cutouts: [], fingerHoles: [] };
    const draft = { ...WIDE_DOC, materials: { ...DEFAULT_BIN_MATERIALS, binColor: "#123456" },
      history: { stack: [{ doc: initial, label: "Start" }, { doc: edited, label: "Resize" }], index: 1 } };
    await startNewProject(draft);
    vi.mocked(setMany).mockClear();
    const library = await startNewProject(DOC, { doc: draft, name: "  Saved draft  " });
    expect(setMany).toHaveBeenCalledOnce();
    expect(library.activeProjectId).toBeNull();
    expect(await loadProjectDoc()).toEqual(DOC);
    expect((await openProjectFromLibrary(library.projects[0].id)).doc).toEqual({ ...draft, name: "Saved draft" });
  });

  it("keeps the draft and library intact when save-and-new fails, then retries without duplicates", async () => {
    await startNewProject(WIDE_DOC);
    const before = structuredClone([...memory]);
    vi.mocked(setMany).mockRejectedValueOnce(new Error("Storage is full"));
    await expect(startNewProject(DOC, { doc: WIDE_DOC, name: "Draft" })).rejects.toThrow("Storage is full");
    expect([...memory]).toEqual(before);
    const saved = await startNewProject(DOC, { doc: WIDE_DOC, name: "Draft" });
    expect(saved.projects).toHaveLength(1);
  });

  it("never overwrites a same-name library entry when saving a draft before starting new", async () => {
    await saveProjectToLibrary(DOC, "Tools", null);
    await startNewProject(WIDE_DOC);
    const before = structuredClone([...memory]);
    await expect(startNewProject(DOC, { doc: WIDE_DOC, name: "tools" })).rejects.toThrow("already exists");
    expect([...memory]).toEqual(before);
  });

  it("shows unsupported library entries without changing or opening them", async () => {
    const entries = [
      { id: "future", name: "Future", updatedAt: "2026-10-08T00:00:00Z", doc: { schemaVersion: 999, valuable: [1, 2] } },
      { id: "broken", name: "Unreadable", updatedAt: "2026-10-08T00:00:00Z", doc: { schemaVersion: PROJECT_SCHEMA_VERSION } },
    ];
    memory.set("tooltrace:project-library:v1", { schemaVersion: 1, activeProjectId: "future", projects: entries });
    await loadProjectDoc();
    const before = structuredClone([...memory]);
    expect(await loadProjectLibrary()).toEqual({ activeProjectId: null, projects: [
      { id: "future", name: "Future", updatedAt: entries[0].updatedAt, unavailable: "newer-version" },
      { id: "broken", name: "Unreadable", updatedAt: entries[1].updatedAt, unavailable: "unreadable" },
    ] });
    await expect(openProjectFromLibrary("future")).rejects.toThrow("unsupported");
    await expect(openProjectFromLibrary("broken")).rejects.toThrow("unsupported");
    expect([...memory]).toEqual(before);
  });

  it.each([false, true])("rejects a stale tab's autosave and project actions (named: %s)", async named => {
    const saved = named ? await saveProjectToLibrary(DOC, "Tools", null) : await startNewProject(DOC);
    vi.resetModules();
    const otherTab = await import("./persist");
    const otherDoc = (await otherTab.loadProjectDoc())!;
    const newer = { ...otherDoc, spec: WIDE_DOC.spec };
    expect(await otherTab.saveProjectDoc(newer, saved.activeProjectId)).toBe(true);
    const durable = structuredClone([...memory]);
    const result = await saveProjectDoc({ ...DOC, keepBinSize: true }, saved.activeProjectId);
    expect(result).toBe(false);
    // Refreshing the list must not authorize this stale editor to overwrite it.
    await loadProjectLibrary();
    await expect(saveProjectToLibrary(DOC, "Old tab", saved.activeProjectId)).rejects.toThrow("another tab");
    await expect(startNewProject(DOC)).rejects.toThrow("another tab");
    await expect(importProjectToLibrary(DOC)).rejects.toThrow("another tab");
    expect([...memory]).toEqual(durable);
    expect((await otherTab.loadProjectDoc())!.spec.gridX).toBe(4);
  });

  it.each([false, true])("keeps both histories and resumes saves on a separate ID (named: %s)", async named => {
    const name = named ? "Tray" : "Untitled project";
    const initial = named ? await saveProjectToLibrary(DOC, name, null) : await startNewProject(DOC);
    vi.resetModules();
    const other = await import("./persist");
    await other.loadProjectDoc();
    const narrow = { spec: DOC.spec, cutouts: [], fingerHoles: [] };
    const stack = [{ doc: narrow, label: "Start" }, { doc: { ...narrow, spec: WIDE_DOC.spec }, label: "Widen" }];
    const remote = { ...WIDE_DOC, ...(named && { name }), history: { stack, index: 1 } };
    expect(await other.saveProjectDoc(remote, initial.activeProjectId)).toBe(true);
    const local = { ...DOC, ...(named && { name }), history: { stack, index: 0 } };
    expect(await saveProjectDoc(local, initial.activeProjectId)).toBe(false);
    const copy = await keepBothProjects(local);
    const [original, recovered] = copy.library.projects;
    expect(copy.library.projects).toHaveLength(2);
    if (named) expect(original.id).toBe(initial.activeProjectId);
    expect(copy.library.activeProjectId).toBe(recovered.id);
    expect(recovered.id).not.toBe(original.id);
    expect(copy.doc).toEqual({ ...local, name: name + " (recovered)" });
    expect(await saveProjectDoc(DOC, initial.activeProjectId)).toBe(false);
    expect(await other.saveProjectDoc(DOC, initial.activeProjectId)).toBe(false);
    const edited = { ...copy.doc, keepBinSize: true };
    expect(await saveProjectDoc(edited, recovered.id)).toBe(true);
    await startNewProject(DOC);
    expect((await openProjectFromLibrary(original.id)).doc).toEqual({ ...remote, name });
    await importProjectToLibrary({ ...DOC, name: "Sample" });
    expect((await openProjectFromLibrary(recovered.id)).doc).toEqual(edited);
    expect(await loadProjectDoc()).toEqual(edited);
  });

  it.each([false, true])("appends a retained visit without changing autosave ownership (stale: %s)", async stale => {
    const { activeProjectId } = await saveProjectToLibrary(DOC, "Tray", null);
    if (stale) {
      vi.resetModules();
      const other = await import("./persist");
      await other.loadProjectDoc();
      expect(await other.saveProjectDoc({ ...WIDE_DOC, name: "Tray" }, activeProjectId)).toBe(true);
    }
    const before = structuredClone([...memory]);
    const overview = await readProjectOverview();
    const retained = { ...DOC, name: "Tray", keepBinSize: true };
    vi.mocked(set).mockRejectedValueOnce(new DOMException("Full", "QuotaExceededError"));
    await expect(saveRetainedProject(retained)).rejects.toMatchObject({ name: "QuotaExceededError" });
    expect([...memory]).toEqual(before);
    expect(await saveRetainedProject(retained)).toBe("Tray (recovered)");
    expect(await readProjectOverview()).toEqual(overview);
    expect(await saveProjectDoc({ ...DOC, name: "Tray", keepBinSize: true }, activeProjectId)).toBe(!stale);
    if (stale) expect(await readProjectOverview()).toEqual(overview);
    const saved = await loadProjectLibrary();
    expect(saved.activeProjectId).toBe(activeProjectId);
    expect((await readSavedProject(saved.projects[1].id)).doc).toEqual({ ...retained, name: "Tray (recovered)" });
  });

  it("keeps the folder draft and its pending save when recovering a past visit", async () => {
    const target = { connectionId: "c4ccffa3-afc6-4590-b914-3325d870774e", projectId: "tray",
      revision: "a".repeat(64), name: "Tray" };
    await saveFolderDraft(WIDE_DOC, target);
    await prepareFolderSave(WIDE_DOC, "pending");
    await saveRetainedProject({ ...DOC, name: "Tray" });
    expect(await readProjectOverview()).toMatchObject({ doc: WIDE_DOC, activeProjectId: null, folderDraft: target });
    expect(await advanceFolderDraft({ ...target, revision: "b".repeat(64) }, { requestId: "pending" })).toBeDefined();
  });

  it("keeps the stale baseline after a failed recovery and retries against the newest library", async () => {
    const original = await saveProjectToLibrary(DOC, "Tray", null);
    vi.resetModules();
    const other = await import("./persist");
    await other.loadProjectDoc();
    const second = await other.saveProjectToLibrary(WIDE_DOC, "Tray (recovered)", null);
    const before = structuredClone([...memory]);
    vi.mocked(setMany).mockRejectedValueOnce(new DOMException("Full", "QuotaExceededError"));
    const local = { ...DOC, name: "Tray", keepBinSize: true };
    await expect(keepBothProjects(local)).rejects.toMatchObject({ name: "QuotaExceededError" });
    expect([...memory]).toEqual(before);
    await expect(startNewProject(DOC)).rejects.toThrow("another tab");
    await other.startNewProject(WIDE_DOC);
    const recovered = await keepBothProjects(local);
    expect(recovered.project.name).toBe("Tray (recovered 2)");
    expect(recovered.library.projects.slice(0, 2)).toEqual(second.projects);
    expect((await readSavedProject(original.activeProjectId!)).doc.spec).toEqual(DOC.spec);
    expect((await readSavedProject(recovered.library.projects[2].id)).doc.spec).toEqual(WIDE_DOC.spec);
  });

  it("rejects a competing write during recovery without adopting its snapshot", async () => {
    await startNewProject(DOC);
    vi.resetModules();
    const other = await import("./persist");
    await other.loadProjectDoc();
    await other.startNewProject(WIDE_DOC);
    const outcomes = await Promise.allSettled([other.startNewProject({ ...WIDE_DOC, keepBinSize: true }), keepBothProjects(DOC)]);
    expect(outcomes[0].status).toBe("fulfilled");
    expect(outcomes[1]).toMatchObject({ status: "rejected", reason: { name: "ProjectStorageConflictError" } });
    expect(await readProjectOverview()).toMatchObject({ doc: { ...WIDE_DOC, keepBinSize: true } });
    expect(await saveProjectDoc(DOC, null)).toBe(false);
    expect((await loadProjectLibrary()).projects).toHaveLength(0);
  });

  it("keeps a divergent working copy as well as its named project and the open edits", async () => {
    const named = await saveProjectToLibrary(DOC, "Tray", null);
    memory.set("tooltrace:project:v1", { ...WIDE_DOC, name: "Tray" });
    const local = { ...DOC, name: "Tray", keepBinSize: true };
    const recovered = await keepBothProjects(local);
    const [original, draft, copy] = recovered.library.projects;
    expect(original).toEqual(named.projects[0]);
    expect((await readSavedProject(original.id)).doc).toEqual({ ...DOC, name: "Tray" });
    expect((await readSavedProject(draft.id)).doc).toEqual({ ...WIDE_DOC, name: "Tray (recovered)" });
    expect((await readSavedProject(copy.id)).doc).toEqual({ ...local, name: "Tray (recovered 2)" });
    expect(recovered.library.activeProjectId).toBe(copy.id);
  });

  it("leaves unreadable working copies intact during recovery", async () => {
    memory.set("tooltrace:project:v1", { schemaVersion: 999 });
    await expect(keepBothProjects(DOC)).rejects.toThrow("could not be read");
    expect([...memory]).toEqual([["tooltrace:project:v1", { schemaVersion: 999 }]]);
  });

  it("allows exactly one concurrent tab to commit over a shared snapshot", async () => {
    const saved = await saveProjectToLibrary(DOC, "Tools", null);
    vi.resetModules();
    const otherTab = await import("./persist");
    await otherTab.loadProjectDoc();
    const outcomes = await Promise.all([
      saveProjectDoc({ ...DOC, name: "Tools", keepBinSize: true }, saved.activeProjectId),
      otherTab.saveProjectDoc({ ...WIDE_DOC, name: "Tools" }, saved.activeProjectId),
    ]);
    expect(outcomes.filter(Boolean)).toHaveLength(1);
    const current = await loadProjectDoc();
    const library = memory.get("tooltrace:project-library:v1") as { projects: { doc: ProjectDoc }[] };
    expect(current).toEqual(library.projects[0].doc);
    expect(current).toEqual(outcomes[0] ? { ...DOC, name: "Tools", keepBinSize: true } : { ...WIDE_DOC, name: "Tools" });
  });

  it("detects writes from older tabs that do not have a revision counter", async () => {
    await saveProjectToLibrary(DOC, "Tools", null);
    memory.set("tooltrace:project:v1", { ...WIDE_DOC, name: "Tools" });
    expect(await saveProjectDoc(DOC)).toBe(false);
    expect(memory.get("tooltrace:project:v1")).toEqual({ ...WIDE_DOC, name: "Tools" });
  });

  it("does not update a saved project's timestamp or write storage for an unchanged document", async () => {
    const saved = await saveProjectToLibrary(DOC, "Tools", null);
    const opened = await openProjectFromLibrary(saved.activeProjectId!);
    vi.mocked(setMany).mockClear();
    expect(await saveProjectDoc(opened.doc, saved.activeProjectId)).toBe(true);
    expect(setMany).not.toHaveBeenCalled();
    expect((await loadProjectLibrary()).projects[0].updatedAt).toBe(saved.projects[0].updatedAt);
  });

  it("does not save a second tab's hydration defaults or reordered document as an edit", async () => {
    const saved = await saveProjectToLibrary(DOC, "Tools", null);
    vi.resetModules();
    const otherTab = await import("./persist");
    const restored = (await otherTab.loadProjectDoc())!;
    const { name, ...rest } = restored;
    const hydrated = { name, keepBinSize: false, materials: DEFAULT_BIN_MATERIALS,
      transformOrigins: { pockets: [], fingerHoles: [] }, ...rest,
      history: { stack: [{ doc: { spec: rest.spec, cutouts: rest.cutouts, fingerHoles: rest.fingerHoles }, label: "Project opened" }], index: 0 },
    };
    vi.mocked(setMany).mockClear();
    expect(await otherTab.saveProjectDoc(hydrated, saved.activeProjectId)).toBe(true);
    expect(setMany).not.toHaveBeenCalled();
    expect((await otherTab.loadProjectLibrary()).projects[0].updatedAt).toBe(saved.projects[0].updatedAt);
    expect(await saveProjectDoc({ ...WIDE_DOC, name }, saved.activeProjectId)).toBe(true);
  });

  it("does not report an older save as completion of newer pending edits", async () => {
    let release!: () => void;
    const blocked = new Promise<void>(resolve => { release = resolve; });
    vi.mocked(set).mockImplementationOnce(async (key, value) => {
      await blocked;
      memory.set(String(key), value);
    });
    const onSaved = vi.fn();
    const saver = createDebouncedProjectSaver(500, onSaved);
    saver(DOC);
    const first = saver.flush();
    await vi.waitFor(() => expect(set).toHaveBeenCalledOnce());
    saver(WIDE_DOC);
    release();
    expect(await first).toBe(true);
    expect(onSaved).not.toHaveBeenCalled();
    expect(await saver.flush()).toBe(true);
    expect(onSaved).toHaveBeenCalledExactlyOnceWith(true, undefined);
    expect((await loadProjectDoc())!.spec.gridX).toBe(4);
  });

  it("recovers a named working copy with newer edits as a saved project without overwriting the older library version", async () => {
    const saved = await saveProjectToLibrary(DOC, "Tools", null);
    const working = { ...WIDE_DOC, name: "Tools", history: {
      stack: [
        { doc: { spec: DOC.spec, cutouts: [], fingerHoles: [] }, label: "Project opened" },
        { doc: { spec: WIDE_DOC.spec, cutouts: [], fingerHoles: [] }, label: "Resize bin" },
      ], index: 1,
    } };
    // Legacy file imports could leave a named working copy detached, and later
    // autosaves changed its document while the older library copy stayed put.
    await startNewProject(working);
    const restored = await loadProjectLibrary(await loadProjectDoc());
    expect(restored.activeProjectId).not.toBeNull();
    expect(restored.activeProjectId).not.toBe(saved.activeProjectId);
    expect(restored.projects.map(project => project.name)).toEqual(["Tools", "Tools (recovered)"]);
    expect(await loadProjectDoc()).toEqual({ ...working, name: "Tools (recovered)" });
    expect(await loadProjectLibrary(await loadProjectDoc())).toEqual(restored);
    expect((await openProjectFromLibrary(saved.activeProjectId!)).doc).toEqual({ ...DOC, name: "Tools" });
    expect((await openProjectFromLibrary(restored.activeProjectId!)).doc).toEqual({ ...working, name: "Tools (recovered)" });
  });

  it("restores a detached Ryobi project to its matching library entry without replacing its working copy", async () => {
    memory.set("tooltrace:project:v1", structuredClone(ryobiReloadFixture));
    const doc = (await loadProjectDoc())!;
    const saved = await saveProjectToLibrary(doc, "Ryobi Cutter", null);
    await startNewProject({ ...doc, name: "Ryobi Cutter" });
    const working = (await loadProjectDoc())!;
    const restored = await loadProjectLibrary(working);
    expect(restored.activeProjectId).toBe(saved.activeProjectId);
    expect(restored.projects).toEqual(saved.projects);
    expect(await loadProjectDoc()).toEqual(working);
    expect(await loadProjectLibrary()).toEqual(restored);
    expect(await saveProjectDoc({ ...working, keepBinSize: true }, restored.activeProjectId)).toBe(true);
    expect((await openProjectFromLibrary(saved.activeProjectId!)).doc.keepBinSize).toBe(true);
  });

  it("recovers a legacy saved document after hydration adds defaults and a history baseline", async () => {
    const saved = await saveProjectToLibrary(DOC, "Tools", null);
    const history = { stack: [{ doc: { spec: DOC.spec, cutouts: [], fingerHoles: [] }, label: "Project opened" }], index: 0 };
    const working = { ...DOC, name: "Tools", keepBinSize: false, history };
    await startNewProject(working);
    expect(await loadProjectLibrary(await loadProjectDoc())).toEqual(saved);
    expect(await loadProjectDoc()).toEqual(working);
  });

  it.each(["edited", "unnamed", "different name", "ambiguous", "unsupported", "different history"])(
    "preserves both versions of a %s detached working copy during restore", async (kind) => {
      const doc = { ...DOC, name: "Tools" };
      const entry = { id: "tools", name: "Tools", updatedAt: "2026-09-23T12:00:00.000Z", doc };
      memory.set("tooltrace:project-library:v1", { schemaVersion: 1, activeProjectId: null,
        projects: kind === "ambiguous" ? [entry, { ...entry, id: "other" }]
          : [{ ...entry, doc: kind === "unsupported" ? { schemaVersion: 999 } : doc }],
      });
      const working = kind === "different history" ? { ...doc, history: {
        stack: [
          { doc: { spec: WIDE_DOC.spec, cutouts: [], fingerHoles: [] }, label: "Project opened" },
          { doc: { spec: DOC.spec, cutouts: [], fingerHoles: [] }, label: "Resize bin" },
        ], index: 1,
      } } : kind === "edited" ? { ...WIDE_DOC, name: "Tools" }
        : kind === "unnamed" ? DOC : kind === "different name" ? { ...doc, name: "Other" } : doc;
      memory.set("tooltrace:project:v1", working);
      await loadProjectDoc();
      const originalLibrary = structuredClone(memory.get("tooltrace:project-library:v1")) as { projects: unknown[] };
      const restored = await loadProjectLibrary(working);
      if (kind === "unnamed" || kind === "different name") {
        expect(restored.activeProjectId).toBeNull();
        expect(await loadProjectDoc()).toEqual(working);
        expect(memory.get("tooltrace:project-library:v1")).toEqual(originalLibrary);
      } else {
        expect(restored.activeProjectId).not.toBeNull();
        expect(restored.activeProjectId).not.toBe(entry.id);
        expect(await loadProjectDoc()).toEqual({ ...working, name: "Tools (recovered)" });
        const stored = memory.get("tooltrace:project-library:v1") as { projects: unknown[] };
        expect(stored.projects.slice(0, -1)).toEqual(originalLibrary.projects);
        expect(await loadProjectLibrary(await loadProjectDoc())).toEqual(restored);
      }
    },
  );

  it("does not steal an existing active project when a restored name matches another entry", async () => {
    await saveProjectToLibrary(DOC, "First", null);
    const active = await saveProjectToLibrary(WIDE_DOC, "Second", null);
    await expect(loadProjectLibrary({ ...DOC, name: "First" })).rejects.toThrow("another tab");
    expect(await loadProjectLibrary()).toEqual(active);
    expect((await loadProjectDoc())!.name).toBe("Second");
  });

  it("does not reattach a newer draft when an earlier workspace restore finishes late", async () => {
    const saved = await saveProjectToLibrary(DOC, "Tools", null);
    const outgoing = (await loadProjectDoc())!;
    await startNewProject(WIDE_DOC);
    await expect(loadProjectLibrary(outgoing)).rejects.toThrow("another tab");
    expect(await loadProjectLibrary()).toEqual({ ...saved, activeProjectId: null });
    expect(await loadProjectDoc()).toEqual(WIDE_DOC);
  });

  it("preserves the draft and visible library when restoring its link fails, and allows retry", async () => {
    const saved = await saveProjectToLibrary(DOC, "Tools", null);
    const draft = { ...DOC, name: "Tools" };
    await startNewProject(draft);
    vi.mocked(set).mockRejectedValueOnce(new Error("Storage is full"));
    await expect(loadProjectLibrary(draft)).rejects.toThrow("Storage is full");
    expect(await loadProjectLibrary()).toEqual({ ...saved, activeProjectId: null });
    expect(await loadProjectDoc()).toEqual(draft);
    expect(await loadProjectLibrary(draft)).toEqual(saved);
  });

  it("preserves both versions if writing a recovered copy fails, and recovers only once on retry", async () => {
    const saved = await saveProjectToLibrary(DOC, "Tools", null);
    const working = { ...WIDE_DOC, name: "Tools" };
    await startNewProject(working);
    const before = structuredClone([...memory]);
    vi.mocked(setMany).mockRejectedValueOnce(new Error("Storage is full"));
    await expect(loadProjectLibrary(working)).rejects.toThrow("Storage is full");
    expect([...memory]).toEqual(before);
    expect(await loadProjectLibrary()).toEqual({ ...saved, activeProjectId: null });
    const [first, second] = await Promise.all([loadProjectLibrary(working), loadProjectLibrary(working)]);
    expect(first.activeProjectId).not.toBeNull();
    expect(second).toEqual(first);
    expect(second.projects).toHaveLength(2);
    await saveProjectDoc({ ...(await loadProjectDoc())!, spec: DOC.spec }, second.activeProjectId);
    await expect(loadProjectLibrary(working)).rejects.toThrow("another tab");
  });

  it("keeps recovered names unique within the length limit, including case-insensitive collisions", async () => {
    const name = "A".repeat(80);
    await saveProjectToLibrary(DOC, name, null);
    await saveProjectToLibrary(DOC, `${"a".repeat(68)} (recovered)`, null);
    await startNewProject({ ...WIDE_DOC, name });
    const restored = await loadProjectLibrary(await loadProjectDoc());
    const active = restored.projects.find(project => project.id === restored.activeProjectId)!;
    expect(active.name).toHaveLength(80);
    expect(active.name.endsWith(" (recovered 2)")).toBe(true);
    expect(restored.projects).toHaveLength(3);
  });

  it.each(["save", "rename", "open", "new", "autosave"])(
    "keeps the document and active project together when %s fails", async (action) => {
      const first = await saveProjectToLibrary(DOC, "First", null);
      const active = await saveProjectToLibrary(WIDE_DOC, "Second", null);
      const before = structuredClone([...memory]);
      vi.mocked(setMany).mockRejectedValueOnce(new Error("Storage is full"));
      const attempt = () => action === "save" ? saveProjectToLibrary(DOC, "Third", null)
        : action === "rename" ? saveProjectToLibrary(WIDE_DOC, "Renamed", active.activeProjectId)
          : action === "open" ? openProjectFromLibrary(first.activeProjectId!)
            : action === "new" ? startNewProject(DOC) : saveProjectDoc(DOC, active.activeProjectId);
      if (action === "autosave") expect(await attempt()).toBe(false);
      else await expect(attempt()).rejects.toThrow("Storage is full");
      expect([...memory]).toEqual(before);
      expect(await loadProjectLibrary(await loadProjectDoc())).toEqual(active);
      await expect(attempt()).resolves.toBeTruthy();
    },
  );

  it("opens, saves, reloads and exports every item in the v9 Airduster project", async () => {
    memory.set("tooltrace:project:v1", structuredClone(airdusterV9));
    const migrated = (await loadProjectDoc())!;
    const { liteBase: _removed, ...spec } = airdusterV9.spec;
    expect(migrated).toEqual({ ...airdusterV9, spec: { ...spec, bottomFilletRadiusMm: 0, compartments: { rows: 1, columns: 1, dividerThicknessMm: 1.2, scoop: false }, flatBottom: false, autoFlatBottom: false, arbitrarySizeMm: null, pegBottom: null, fillHeightPercent: 100, adjustFixedPocketDepths: false, surfaceTexts: [], textColor: null, wallThicknessMm: null, wallSlant: null }, schemaVersion: PROJECT_SCHEMA_VERSION });
    await saveProjectToLibrary(migrated, "New Airduster Layout", null);
    const reloaded = (await loadProjectDoc())!;
    const exported = JSON.parse(await prepareProjectExport(reloaded, reloaded.name!).backup.text());
    expect(exported).toEqual({ ...airdusterV9, designedWith: POCKETRY_APPLICATION, spec: { ...spec, bottomFilletRadiusMm: 0, compartments: { rows: 1, columns: 1, dividerThicknessMm: 1.2, scoop: false }, flatBottom: false, autoFlatBottom: false, arbitrarySizeMm: null, pegBottom: null, fillHeightPercent: 100, adjustFixedPocketDepths: false, surfaceTexts: [], textColor: null, wallThicknessMm: null, wallSlant: null }, schemaVersion: PROJECT_SCHEMA_VERSION, name: "New Airduster Layout" });
  });
  it("never overwrites an unsupported working copy during autosave", async () => {
    const future = { schemaVersion: 999, valuable: { outlines: [1, 2, 3] } };
    memory.set("tooltrace:project:v1", future);
    expect(await saveProjectDoc(DOC)).toBe(false);
    expect(memory.get("tooltrace:project:v1")).toEqual(future);
  });

  it("preserves an unreadable library envelope instead of replacing it with an empty library", async () => {
    const unknownLibrary = { schemaVersion: 99, projects: [{ important: true }] };
    memory.set("tooltrace:project-library:v1", unknownLibrary);
    expect(await saveProjectDoc(DOC)).toBe(false);
    await expect(saveProjectToLibrary(DOC, "New", null)).rejects.toThrow("kept intact");
    expect(memory.get("tooltrace:project-library:v1")).toEqual(unknownLibrary);
  });
  it("round-trips the crash-safe working copy", async () => {
    await saveProjectDoc(DOC);
    const loaded = await loadProjectDoc();
    expect(loaded).not.toBeNull();
    expect(loaded!.spec.gridX).toBe(2);
  });

  it("distinguishes an empty store from an unreadable saved project", async () => {
    expect(await loadProjectDoc()).toBeNull();
    memory.set("tooltrace:project:v1", { schemaVersion: 99 });
    await expect(loadProjectDoc()).rejects.toThrow("kept intact");
  });

  it("debounces saves to the trailing edge and can cancel a pending write", async () => {
    vi.useFakeTimers();
    const save = createDebouncedProjectSaver(500);
    save(DOC);
    save({ ...DOC, spec: parseBinSpec({ gridX: 3, gridY: 2, heightUnits: 6 }) });
    save(WIDE_DOC);

    expect(memory.size).toBe(0);
    await vi.advanceTimersByTimeAsync(600);
    expect(memory.size).toBe(1);
    expect((memory.get("tooltrace:project:v1") as ProjectDoc).spec.gridX).toBe(4);

    save(DOC);
    save.cancel();
    await vi.advanceTimersByTimeAsync(600);
    expect((memory.get("tooltrace:project:v1") as ProjectDoc).spec.gridX).toBe(4);
  });
});

describe("project file imports", () => {
  it("adds and activates a file, persists its history, and directs later autosaves to its new entry", async () => {
    const previous = await saveProjectToLibrary(DOC, "Existing tray", null);
    const history = { stack: [{ doc: { spec: WIDE_DOC.spec, cutouts: [], fingerHoles: [] }, label: "Project opened" }], index: 0 };
    const importedDoc = { ...WIDE_DOC, name: "Imported tray", keepBinSize: true, history };
    const imported = await importProjectToLibrary(importedDoc);
    expect(imported.project.id).not.toBe(previous.activeProjectId);
    expect(imported.library.activeProjectId).toBe(imported.project.id);
    expect(imported.library.projects.map(project => project.name)).toEqual(["Existing tray", "Imported tray"]);
    expect(await loadProjectLibrary()).toEqual(imported.library);
    expect(await loadProjectDoc()).toEqual(importedDoc);
    expect(await saveProjectDoc({ ...importedDoc, keepBinSize: false }, imported.project.id)).toBe(true);
    expect((await openProjectFromLibrary(previous.activeProjectId!)).doc).toEqual({ ...DOC, name: "Existing tray" });
    expect((await openProjectFromLibrary(imported.project.id)).doc).toEqual({ ...importedDoc, keepBinSize: false });
  });

  it("saves a draft and imports the sample atomically without overwriting same-name designs", async () => {
    await saveProjectToLibrary(DOC, "Untitled project", null);
    await startNewProject(WIDE_DOC);
    const previous = await loadProjectDoc();
    const sample = { ...DOC, name: "Untitled project" };
    vi.mocked(setMany).mockRejectedValueOnce(new Error("Storage is full"));
    await expect(importProjectToLibrary(sample, WIDE_DOC)).rejects.toThrow("Storage is full");
    expect(await loadProjectDoc()).toEqual(previous);
    expect((await loadProjectLibrary()).projects).toHaveLength(1);
    const result = await importProjectToLibrary(sample, { ...WIDE_DOC, name: undefined });
    const [original, draft, imported] = result.library.projects;
    expect([original.name, draft.name, imported.name]).toEqual(["Untitled project", "Untitled project (recovered)", "Untitled project (imported)"]);
    expect(result.library.activeProjectId).toBe(imported.id);
    expect((await openProjectFromLibrary(draft.id)).doc.spec).toEqual(WIDE_DOC.spec);
    expect((await openProjectFromLibrary(original.id)).doc.spec).toEqual(DOC.spec);
  });

  it("keeps same-name imports independent, including case-insensitive collisions and repeated imports", async () => {
    const original = await saveProjectToLibrary(DOC, "Tools", null);
    const first = await importProjectToLibrary({ ...WIDE_DOC, name: "tools" });
    const second = await importProjectToLibrary({ ...WIDE_DOC, name: "tools" });
    expect(first.project.name).toBe("tools (imported)");
    expect(second.project.name).toBe("tools (imported 2)");
    expect(new Set(second.library.projects.map(project => project.id)).size).toBe(3);
    expect((await openProjectFromLibrary(original.activeProjectId!)).doc).toEqual({ ...DOC, name: "Tools" });
  });

  it("reserves unique names for simultaneous imports and keeps names within the limit", async () => {
    const name = "A".repeat(80);
    await saveProjectToLibrary(DOC, name, null);
    const [first, second] = await Promise.all([
      importProjectToLibrary({ ...DOC, name }), importProjectToLibrary({ ...DOC, name }),
    ]);
    expect(first.project.name).toHaveLength(80);
    expect(first.project.name.endsWith(" (imported)")).toBe(true);
    expect(second.project.name).toHaveLength(80);
    expect(second.project.name.endsWith(" (imported 2)")).toBe(true);
    expect((await loadProjectLibrary()).projects).toHaveLength(3);
  });

  it("gives unnamed files a usable library name", async () => {
    const imported = await importProjectToLibrary(DOC);
    expect(imported.project.name).toBe("Imported project");
    expect((await loadProjectDoc())!.name).toBe("Imported project");
  });

  it("preserves the outgoing project and library if the import cannot be stored, and allows retry", async () => {
    const library = await saveProjectToLibrary(DOC, "Existing tray", null);
    const previous = await loadProjectDoc();
    vi.mocked(setMany).mockRejectedValueOnce(new Error("Storage is full"));
    await expect(importProjectToLibrary(WIDE_DOC)).rejects.toThrow("Storage is full");
    expect(await loadProjectLibrary()).toEqual(library);
    expect(await loadProjectDoc()).toEqual(previous);
    expect((await importProjectToLibrary(WIDE_DOC)).library.projects).toHaveLength(2);
  });

  it("rejects inconsistent history before changing the saved project", async () => {
    const library = await saveProjectToLibrary(DOC, "Existing tray", null);
    vi.mocked(setMany).mockClear();
    await expect(importProjectToLibrary({ ...WIDE_DOC, history: {
      stack: [{ doc: { spec: DOC.spec, cutouts: [], fingerHoles: [] }, label: "Project opened" }], index: 0,
    } })).rejects.toThrow("Not a supported Pocketry project file");
    expect(setMany).not.toHaveBeenCalled();
    expect(await loadProjectLibrary()).toEqual(library);
    expect(await loadProjectDoc()).toEqual({ ...DOC, name: "Existing tray" });
  });

  it("rejects a delayed outgoing autosave after a file becomes the active project", async () => {
    vi.useFakeTimers();
    const previous = await saveProjectToLibrary(DOC, "Existing tray", null);
    const saver = createDebouncedProjectSaver();
    saver({ ...DOC, keepBinSize: true }, previous.activeProjectId);
    const imported = await importProjectToLibrary({ ...WIDE_DOC, name: "Imported tray" });
    await vi.advanceTimersByTimeAsync(600);
    expect(await loadProjectDoc()).toEqual(imported.doc);
    expect(await loadProjectLibrary()).toEqual(imported.library);
    expect((await openProjectFromLibrary(previous.activeProjectId!)).doc).toEqual({ ...DOC, name: "Existing tray" });
  });
});

describe("named project library", () => {
  it("creates a named project, trims its name, and makes it active", async () => {
    const library = await saveProjectToLibrary(DOC, "  Wrench   tray  ", null);

    expect(library.projects).toHaveLength(1);
    expect(library.projects[0].name).toBe("Wrench tray");
    expect(library.activeProjectId).toBe(library.projects[0].id);
    expect(await loadProjectDoc()).toEqual({ ...DOC, name: "Wrench tray" });
  });

  it("renames and updates the active project instead of duplicating it", async () => {
    const created = await saveProjectToLibrary(DOC, "Wrench tray", null);
    const updated = await saveProjectToLibrary(
      WIDE_DOC,
      "Wide wrench tray",
      created.activeProjectId,
    );

    expect(updated.projects).toHaveLength(1);
    expect(updated.projects[0].name).toBe("Wide wrench tray");
    const opened = await openProjectFromLibrary(updated.projects[0].id);
    expect(opened.doc.spec.gridX).toBe(4);
  });

  it("copies pending edits from the current project without opening or changing the original", async () => {
    const saved = await saveProjectToLibrary(DOC, "Tools", null);
    const working = await loadProjectDoc();
    const copied = await duplicateProjectInLibrary(saved.activeProjectId!, WIDE_DOC);
    expect(copied.project.name).toBe("Tools (copy)");
    expect(copied.project.id).not.toBe(saved.activeProjectId);
    expect(copied.library.activeProjectId).toBe(saved.activeProjectId);
    expect(await loadProjectDoc()).toEqual(working);
    expect((await openProjectFromLibrary(copied.project.id)).doc).toEqual({ ...WIDE_DOC, name: "Tools (copy)" });
    await saveProjectDoc({ ...WIDE_DOC, keepBinSize: true });
    expect((await openProjectFromLibrary(saved.activeProjectId!)).doc).toEqual({ ...DOC, name: "Tools" });
  });

  it("copies the stored design of another project, not the current working design", async () => {
    const first = await saveProjectToLibrary(DOC, "Small tray", null);
    const second = await saveProjectToLibrary(WIDE_DOC, "Wide tray", null);
    const copied = await duplicateProjectInLibrary(first.activeProjectId!, WIDE_DOC);
    expect(copied.library.activeProjectId).toBe(second.activeProjectId);
    expect((await loadProjectDoc())!.spec.gridX).toBe(4);
    expect((await openProjectFromLibrary(copied.project.id)).doc).toEqual({ ...DOC, name: "Small tray (copy)" });
  });

  it("gives repeated copies unique names within the project name limit", async () => {
    const saved = await saveProjectToLibrary(DOC, "A".repeat(80), null);
    const first = await duplicateProjectInLibrary(saved.activeProjectId!);
    const second = await duplicateProjectInLibrary(saved.activeProjectId!);
    expect(first.project.name).toHaveLength(80);
    expect(second.project.name).toHaveLength(80);
    expect(first.project.name.endsWith(" (copy)")).toBe(true);
    expect(second.project.name.endsWith(" (copy 2)")).toBe(true);
    expect(new Set(second.library.projects.map(project => project.id)).size).toBe(3);
    expect(second.library.activeProjectId).toBe(saved.activeProjectId);
  });

  it("keeps each copy directly after its source through reloads, renames, and autosave", async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-09-12T12:00:00Z"));
    const first = await saveProjectToLibrary(DOC, "First", null);
    vi.setSystemTime(new Date("2026-09-12T13:00:00Z"));
    const source = await saveProjectToLibrary(WIDE_DOC, "Source", null);
    vi.setSystemTime(new Date("2026-09-12T14:00:00Z"));
    const last = await saveProjectToLibrary(DOC, "Last", null);
    const originalOrder = [first.activeProjectId, source.activeProjectId, last.activeProjectId];
    expect((await loadProjectLibrary()).projects.map(project => project.id)).toEqual(originalOrder);
    const copy = await duplicateProjectInLibrary(source.activeProjectId!);
    const nextCopy = await duplicateProjectInLibrary(source.activeProjectId!);
    const expectedOrder = [first.activeProjectId, source.activeProjectId, nextCopy.project.id, copy.project.id, last.activeProjectId];
    expect(nextCopy.library.projects.map(project => project.id)).toEqual(expectedOrder);
    await renameProjectInLibrary(copy.project.id, "Renamed copy");
    await saveProjectDoc({ ...DOC, keepBinSize: true });
    expect((await loadProjectLibrary()).projects.map(project => project.id)).toEqual(expectedOrder);
    expect((await loadProjectLibrary()).activeProjectId).toBe(last.activeProjectId);
  });

  it("rejects copying missing or unsupported projects without changing storage", async () => {
    const future = { id: "future", name: "Future project", updatedAt: "2026-09-12T12:00:00.000Z", doc: { schemaVersion: 999 } };
    memory.set("tooltrace:project-library:v1", { schemaVersion: 1, activeProjectId: null, projects: [future] });
    await loadProjectDoc();
    const before = structuredClone([...memory]);
    await expect(duplicateProjectInLibrary("missing")).rejects.toThrow("no longer");
    await expect(duplicateProjectInLibrary("future", DOC)).rejects.toThrow("unsupported");
    expect([...memory]).toEqual(before);
  });

  it("renames another saved project without changing the open project or either design", async () => {
    const first = await saveProjectToLibrary(DOC, "Small tray", null);
    const second = await saveProjectToLibrary(WIDE_DOC, "Wide tray", null);
    const working = await loadProjectDoc();
    const renamed = await renameProjectInLibrary(first.activeProjectId!, "  Socket   tray  ");
    expect(renamed.activeProjectId).toBe(second.activeProjectId);
    expect(renamed.projects).toHaveLength(2);
    expect(renamed.projects.find(project => project.id === first.activeProjectId)?.name).toBe("Socket tray");
    expect(await loadProjectDoc()).toEqual(working);
    expect((await openProjectFromLibrary(first.activeProjectId!)).doc).toEqual({ ...DOC, name: "Socket tray" });
    expect((await openProjectFromLibrary(second.activeProjectId!)).doc).toEqual({ ...WIDE_DOC, name: "Wide tray" });
  });

  it("rejects conflicting library renames without writing any project", async () => {
    const first = await saveProjectToLibrary(DOC, "Small tray", null);
    await saveProjectToLibrary(WIDE_DOC, "Wide tray", null);
    const before = structuredClone([...memory]);
    await expect(renameProjectInLibrary(first.activeProjectId!, "wide TRAY")).rejects.toBeInstanceOf(ProjectNameConflictError);
    expect([...memory]).toEqual(before);
  });

  it.each(["", "x".repeat(81)])("rejects invalid library rename %j without changing storage", async (name) => {
    const saved = await saveProjectToLibrary(DOC, "Tools", null);
    const before = structuredClone([...memory]);
    await expect(renameProjectInLibrary(saved.activeProjectId!, name)).rejects.toThrow();
    expect([...memory]).toEqual(before);
  });

  it("preserves unsupported entries and rejects renaming missing or unsupported projects", async () => {
    const future = { id: "future", name: "Future project", updatedAt: "2026-09-12T12:00:00.000Z", doc: { schemaVersion: 999 } };
    memory.set("tooltrace:project-library:v1", { schemaVersion: 1, activeProjectId: null, projects: [future] });
    await loadProjectDoc();
    const saved = await saveProjectToLibrary(DOC, "Tools", null);
    await renameProjectInLibrary(saved.activeProjectId!, "Renamed tools");
    const before = structuredClone([...memory]);
    await expect(renameProjectInLibrary("missing", "Missing")).rejects.toThrow("no longer");
    await expect(renameProjectInLibrary("future", "Future renamed")).rejects.toThrow("unsupported");
    expect([...memory]).toEqual(before);
    expect((memory.get("tooltrace:project-library:v1") as { projects: unknown[] }).projects).toContainEqual(future);
  });

  it("rejects ambiguous duplicate names", async () => {
    await saveProjectToLibrary(DOC, "Wrench Tray", null);
    await startNewProject(DOC);

    await expect(saveProjectToLibrary(DOC, "wrench tray", null)).rejects.toBeInstanceOf(
      ProjectNameConflictError,
    );
  });

  it("autosaves material changes into the active named project", async () => {
    const created = await saveProjectToLibrary(DOC, "Wrench tray", null);
    await saveProjectDoc(WIDE_DOC);

    const opened = await openProjectFromLibrary(created.projects[0].id);
    expect(opened.doc.spec.gridX).toBe(4);
  });

  it("opens a selected project and uses it as the resumable working copy", async () => {
    const first = await saveProjectToLibrary(DOC, "Small tray", null);
    await startNewProject(WIDE_DOC);
    const second = await saveProjectToLibrary(WIDE_DOC, "Wide tray", null);

    const opened = await openProjectFromLibrary(first.projects[0].id);
    expect(opened.project.name).toBe("Small tray");
    expect(opened.library.activeProjectId).toBe(first.projects[0].id);
    expect((await loadProjectDoc())!.spec.gridX).toBe(2);
    expect(second.projects).toHaveLength(2);
  });

  it("migrates older documents inside the named project library", async () => {
    const version8 = JSON.parse(JSON.stringify(WIDE_DOC)) as Record<string, unknown>;
    version8.schemaVersion = 8;
    memory.set("tooltrace:project-library:v1", {
      schemaVersion: 1,
      activeProjectId: "legacy-project",
      projects: [
        {
          id: "legacy-project",
          name: "Layout 2",
          updatedAt: "2026-09-04T18:30:17.089Z",
          doc: version8,
        },
      ],
    });

    expect(await loadProjectLibrary()).toEqual({
      activeProjectId: "legacy-project",
      projects: [
        {
          id: "legacy-project",
          name: "Layout 2",
          updatedAt: "2026-09-04T18:30:17.089Z",
        },
      ],
    });
    await loadProjectDoc();
    const opened = await openProjectFromLibrary("legacy-project");
    expect(opened.doc.schemaVersion).toBe(PROJECT_SCHEMA_VERSION);
    expect(opened.doc.spec.gridX).toBe(4);
  });

  it("preserves unreadable project records when saving a readable project", async () => {
    memory.set("tooltrace:project-library:v1", {
      schemaVersion: 1,
      activeProjectId: null,
      projects: [
        {
          id: "future-project",
          name: "Future project",
          updatedAt: "2026-09-04T18:30:17.089Z",
          doc: { schemaVersion: 999 },
        },
      ],
    });

    expect((await loadProjectLibrary()).projects).toEqual([{ id: "future-project", name: "Future project",
      updatedAt: "2026-09-04T18:30:17.089Z", unavailable: "newer-version" }]);
    await loadProjectDoc();
    await saveProjectToLibrary(DOC, "Current project", null);
    const stored = memory.get("tooltrace:project-library:v1") as {
      projects: Array<{ id: string; doc: unknown }>;
    };
    expect(stored.projects.find((project) => project.id === "future-project")?.doc).toEqual({
      schemaVersion: 999,
    });
  });

  it("deleting the active named project keeps the working copy as an unnamed draft", async () => {
    const created = await saveProjectToLibrary(WIDE_DOC, "Wide tray", null);
    const deleted = await deleteProjectFromLibrary(created.projects[0].id);

    expect(deleted.projects).toEqual([]);
    expect(deleted.activeProjectId).toBeNull();
    expect((await loadProjectDoc())!.spec.gridX).toBe(4);
  });

  it("detaches a new project without deleting saved library entries", async () => {
    await saveProjectToLibrary(WIDE_DOC, "Wide tray", null);
    const library = await startNewProject(DOC);

    expect(library.activeProjectId).toBeNull();
    expect(library.projects.map((project) => project.name)).toEqual(["Wide tray"]);
    expect((await loadProjectDoc())!.spec.gridX).toBe(2);
    expect((await loadProjectLibrary()).projects).toHaveLength(1);
  });

  it("reports corrupt library data without presenting an empty library", async () => {
    memory.set("tooltrace:project-library:v1", {
      schemaVersion: 1,
      activeProjectId: "missing",
      projects: [{ id: "broken" }],
    });

    await expect(loadProjectLibrary()).rejects.toThrow("kept intact");
  });

  it("keeps named v4 projects while removing their legacy lite base choice", async () => {
    const legacyDoc = JSON.parse(JSON.stringify(DOC)) as Record<string, unknown>;
    legacyDoc.schemaVersion = 4;
    delete legacyDoc.fingerHoles;
    (legacyDoc.spec as Record<string, unknown>).liteBase = true;
    memory.set("tooltrace:project-library:v1", {
      schemaVersion: 1,
      activeProjectId: "legacy-project",
      projects: [
        {
          id: "legacy-project",
          name: "Legacy tray",
          updatedAt: "2026-09-03T12:00:00.000Z",
          doc: legacyDoc,
        },
      ],
    });

    const library = await loadProjectLibrary();
    expect(library.projects).toHaveLength(1);
    expect(library.activeProjectId).toBe("legacy-project");
    await loadProjectDoc();
    const opened = await openProjectFromLibrary("legacy-project");
    expect(opened.doc.schemaVersion).toBe(PROJECT_SCHEMA_VERSION);
    expect(opened.doc.spec).not.toHaveProperty("liteBase");
  });
});
