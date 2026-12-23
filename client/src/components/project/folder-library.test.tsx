import { webcrypto } from "node:crypto";
import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, expect, it, vi } from "vitest";
import { BrowserLibraryFolder, type FolderIntent } from "@/lib/project/browser-folder";
import * as ProjectPersistence from "@/lib/project/persist";
import { FOLDER_LIMITS, LibraryError } from "@shared/project-library/format";
import { ConnectedLibrary, type RequestOutcome } from "@shared/project-library/library";
import { PROJECT_SCHEMA_VERSION } from "@shared/gridfinity/project";
import { parseBinSpec } from "@shared/gridfinity/types";
import { TooltipProvider } from "@/components/ui/tooltip";
import { FolderLibraryContent } from "./folder-library";
import { useFolderLibrary } from "@/hooks/use-folder-library";

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

it("keeps a published request recoverable when removing its browser metadata fails", async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.stubGlobal("crypto", webcrypto);
  const rootNode = document.createElement("div");
  document.body.append(rootNode);
  const root = createRoot(rootNode);
  const revision = "a".repeat(64);
  const doc = {
    schemaVersion: PROJECT_SCHEMA_VERSION, name: "Test tray",
    spec: parseBinSpec({ gridX: 2, gridY: 1, heightUnits: 3 }),
    cutouts: [], shapes: [], fingerHoles: [],
  };

  let pending: FolderIntent[] = [];
  const folder = new BrowserLibraryFolder({ name: "Test folder" } as ConstructorParameters<typeof BrowserLibraryFolder>[0]);
  vi.spyOn(BrowserLibraryFolder, "supported").mockReturnValue(true);
  vi.spyOn(BrowserLibraryFolder, "saved").mockResolvedValue(folder);
  vi.spyOn(folder, "canWrite").mockResolvedValue(true);
  vi.spyOn(folder, "pending").mockImplementation(async () => pending);
  vi.spyOn(folder, "remember").mockImplementation(async intent => { pending = [intent]; });
  vi.spyOn(folder, "forget").mockRejectedValueOnce(new Error("IDB unavailable"))
    .mockImplementation(async () => { pending = []; });
  vi.spyOn(ConnectedLibrary.prototype, "list").mockResolvedValue([]);
  vi.spyOn(ConnectedLibrary.prototype, "browse").mockResolvedValue({ projects: [], hasPublishedRevisions: false, canRecoverLegacy: false });
  const commit = vi.spyOn(ConnectedLibrary.prototype, "commit").mockImplementation(async input => ({
    status: "published", requestId: input.requestId, projects: [], requestCollision: false, pendingRevisions: [],
    publications: [{ revision, fingerprint: "b".repeat(64), projectIds: [input.changes[0].projectId] }],
  } satisfies RequestOutcome));

  const button = (text: string) => [...document.querySelectorAll("button")]
    .find(candidate => candidate.textContent?.trim() === text)!;
  try {
    function Harness() {
      const library = useFolderLibrary();
      return <FolderLibraryContent library={library} active={null} busy={false}
        hasDraft={false} onOpen={vi.fn()} onOpened={vi.fn()} onRenameDraft={vi.fn()} onExportDraft={vi.fn()} onExportCompact={vi.fn()}
        onResume={async intent => { await library.resume(intent, vi.fn()); }}
        onSave={() => void library.save(doc, doc.name)} />;
    }
    await act(async () => root.render(<Harness />));
    await act(async () => {
      button("Save current project").click();
      await vi.waitFor(() => expect(commit).toHaveBeenCalledOnce());
    });
    expect(document.querySelector('[role="status"]')?.textContent).toContain("Saved revision");
    expect(button("Save current project").disabled).toBe(true);
    await act(async () => button("Check and resume").click());
    expect(commit.mock.calls[1][0]).toEqual(commit.mock.calls[0][0]);
    expect(button("Check and resume")).toBeUndefined();
    expect(button("Save current project").disabled).toBe(false);
  } finally {
    await act(async () => { root.unmount(); await new Promise(resolve => setTimeout(resolve, 0)); });
    rootNode.remove();
  }
});

it.each([
  { action: "import", interrupted: "before" },
  { action: "copy", interrupted: "after" },
  { action: "copy", interrupted: "connection" },
  { action: "import", interrupted: "capacity" },
] as const)("resumes a large $action after interruption ($interrupted)", async ({ action, interrupted }) => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.stubGlobal("crypto", webcrypto);
  const node = document.createElement("div");
  const root = createRoot(node);
  const count = action === "import" ? 500 : FOLDER_LIMITS.changes + 1;
  const backup = {
    format: "pocketry-library", schemaVersion: 1, projects: Array.from({ length: count }, (_, index) => ({
      id: `tray-${index}`, name: `Tray ${index}`, updatedAt: new Date(0).toISOString(),
      doc: { schemaVersion: PROJECT_SCHEMA_VERSION, spec: parseBinSpec({ gridX: 2, gridY: 1, heightUnits: 3 }),
        shapes: [], cutouts: [], fingerHoles: [] },
    })),
  } as const;
  vi.spyOn(ProjectPersistence, "exportProjectLibrary").mockResolvedValue(backup);
  const folder = new BrowserLibraryFolder({ name: "Test folder" } as ConstructorParameters<typeof BrowserLibraryFolder>[0]);
  const service = new ConnectedLibrary(folder);
  let pending: FolderIntent[] = [];
  const files = new Map<string, Uint8Array>();
  let unavailable = false;
  let selected = folder;
  vi.spyOn(BrowserLibraryFolder, "supported").mockReturnValue(true);
  vi.spyOn(BrowserLibraryFolder, "saved").mockImplementation(async () => selected);
  vi.spyOn(folder, "canWrite").mockResolvedValue(true);
  vi.spyOn(folder, "pending").mockImplementation(async () => structuredClone(pending));
  vi.spyOn(folder, "remember").mockImplementation(async intent => { pending = [structuredClone(intent)]; });
  vi.spyOn(folder, "forget").mockImplementation(async () => { pending = []; });
  vi.spyOn(folder, "entries").mockImplementation(async function* () {
    if (unavailable) throw new LibraryError("storage", "The folder became unavailable.");
    for (const name of files.keys()) yield { name, kind: "file" };
  });
  vi.spyOn(folder, "read").mockImplementation(async name => {
    if (unavailable) throw new LibraryError("storage", "The folder became unavailable.");
    const bytes = files.get(name);
    return bytes ? { bytes, modifiedAt: 0 } : null;
  });
  const lastBatch = Math.ceil(count / FOLDER_LIMITS.changes);
  const originalLimit = FOLDER_LIMITS.revisions;
  let writes = 0;
  vi.spyOn(folder, "publish").mockImplementation(async (name, bytes) => {
    writes++;
    if (interrupted === "connection") {
      if (writes === 1) selected = new BrowserLibraryFolder({ name: folder.name } as ConstructorParameters<typeof BrowserLibraryFolder>[0]);
    } else if (interrupted === "capacity") {
      if (writes === 1) Object.assign(FOLDER_LIMITS, { revisions: 1 });
    } else if (writes === lastBatch) {
      unavailable = true;
      if (interrupted === "before") throw new Error("Interrupted before writing.");
    }
    files.set(name, bytes);
  });
  let current!: ReturnType<typeof useFolderLibrary>;
  function Harness() { current = useFolderLibrary(false); return null; }

  try {
    await act(async () => root.render(<Harness key="original" />));
    await act(async () => { await current.refresh(); });
    if (action === "import") {
      const projects = backup.projects.map((project, index) => index === count - 1
        ? { ...project, doc: { ...project.doc, schemaVersion: PROJECT_SCHEMA_VERSION + 1 } } : project);
      await act(async () => { await current.importBackup({ ...backup, projects }); });
      expect(current.error).toContain("newer Pocketry version");
      expect(files.size).toBe(0);
      expect(current.pending).toHaveLength(0);
      Object.assign(FOLDER_LIMITS, { revisions: lastBatch - 1 });
      await act(async () => { await current.importBackup(backup); });
      expect(current.error).toContain("exceed the folder limits");
      expect(files.size).toBe(0);
      expect(current.pending).toHaveLength(0);
      Object.assign(FOLDER_LIMITS, { revisions: originalLimit });
    }
    await act(async () => {
      const result = await (action === "import" ? current.importBackup(backup) : current.copyBrowserProjects());
      expect(result).toBeUndefined();
    });
    expect(current.pending).toMatchObject([{ kind: "batch", action }]);
    expect(current.error).toContain("Check and resume in Library");
    expect(files.size).toBe(interrupted === "capacity" || interrupted === "connection" ? 1 : lastBatch - (interrupted === "before" ? 1 : 0));

    if (interrupted === "connection") {
      expect(current.connectionChanged).toBe(true);
      expect(current.error).toContain("changed in another tab");
      selected = folder;
    }
    unavailable = false;
    Object.assign(FOLDER_LIMITS, { revisions: originalLimit });
    await act(async () => root.render(<Harness key="reloaded" />));
    await act(async () => { await current.refresh(); });
    await act(async () => { await current.resume(current.pending[0], vi.fn()); });
    expect(current.error).toBe("");
    expect(current.pending).toHaveLength(0);
    expect(current.projects).toHaveLength(count);
    expect(current.message).toContain(`${count} projects`);
    expect(writes).toBe(lastBatch + (interrupted === "before" ? 1 : 0));
    const restored = await service.backup();
    expect(restored.projects.map(project => project.name).sort()).toEqual(backup.projects.map(project => project.name).sort());
    if (action === "copy") expect(restored.projects.map(project => project.id).sort()).toEqual(backup.projects.map(project => project.id).sort());
  } finally {
    Object.assign(FOLDER_LIMITS, { revisions: originalLimit });
    await act(async () => root.unmount());
  }
});

it("offers direct Refresh and shows timestamps and copy semantics for competing revisions", async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  const rootNode = document.createElement("div");
  document.body.append(rootNode);
  const root = createRoot(rootNode);
  const folder = new BrowserLibraryFolder({ name: "Workshop" } as ConstructorParameters<typeof BrowserLibraryFolder>[0]);
  vi.spyOn(BrowserLibraryFolder, "supported").mockReturnValue(true);
  vi.spyOn(BrowserLibraryFolder, "saved").mockResolvedValue(folder);
  vi.spyOn(folder, "canWrite").mockResolvedValue(true);
  vi.spyOn(folder, "pending").mockResolvedValue([]);
  vi.spyOn(folder, "remember").mockResolvedValue(undefined);
  vi.spyOn(folder, "forget").mockResolvedValue(undefined);
  const firstTime = "2026-12-01T14:30:00Z";
  const secondTime = "2026-12-02T16:45:00Z";
  const conflictedProject = {
    projectId: "proj-1",
    conflicted: true,
    heads: [
      { revision: "a".repeat(64), name: "Socket tray", updatedAt: firstTime, deleted: false },
      { revision: "b".repeat(64), name: "Socket tray", updatedAt: secondTime, deleted: false },
    ],
  };
  const browse = vi.spyOn(ConnectedLibrary.prototype, "browse").mockResolvedValue({
    projects: [conflictedProject],
    hasPublishedRevisions: true,
    canRecoverLegacy: false,
  });
  const keepBoth = vi.spyOn(ConnectedLibrary.prototype, "keepBoth").mockResolvedValue({
    status: "published", requestId: "req-1", projects: [], requestCollision: false, pendingRevisions: [],
    publications: [{ revision: "c".repeat(64), fingerprint: "d".repeat(64), projectIds: ["proj-1"] }],
  } satisfies RequestOutcome);
  vi.spyOn(ConnectedLibrary.prototype, "list").mockResolvedValue([]);

  try {
    function Harness() {
      const library = useFolderLibrary();
      return <FolderLibraryContent library={library} active={null} busy={false}
        hasDraft={false} onOpen={vi.fn()} onOpened={vi.fn()} onRenameDraft={vi.fn()} onExportDraft={vi.fn()} onExportCompact={vi.fn()}
        onResume={vi.fn()} onSave={vi.fn()} />;
    }
    await act(async () => root.render(<TooltipProvider><Harness /></TooltipProvider>));
    await vi.waitFor(() => expect(browse).toHaveBeenCalledOnce());

    const refreshButton = rootNode.querySelector<HTMLButtonElement>('[data-testid="button-refresh-folder-library"]')!;
    expect(refreshButton).not.toBeNull();
    expect(refreshButton.textContent).toBe("Refresh");
    await act(async () => refreshButton.click());
    expect(browse).toHaveBeenCalledTimes(2);

    expect(rootNode.textContent).toContain("Competing revisions");
    expect(rootNode.textContent).toContain("Other live versions are kept as separate copies.");
    expect(rootNode.textContent).toContain("aaaaaaaaaaaa");
    expect(rootNode.textContent).toContain("bbbbbbbbbbbb");
    expect(rootNode.textContent).toContain("Saved ");
    const keepButtons = [...rootNode.querySelectorAll("button")].filter(btn => btn.textContent?.includes("Keep this as original"));
    expect(keepButtons).toHaveLength(2);
    expect(keepButtons[0].textContent).toBe("Keep this as original (copy others)");
    await act(async () => {
      keepButtons[0].click();
      await vi.waitFor(() => expect(keepBoth).toHaveBeenCalledOnce());
    });
  } finally {
    await act(async () => root.unmount());
    rootNode.remove();
  }
});

it("shows actionable error copy and keeps raw error details in a collapsible block", async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  const rootNode = document.createElement("div");
  document.body.append(rootNode);
  const root = createRoot(rootNode);
  const folder = new BrowserLibraryFolder({ name: "Workshop" } as ConstructorParameters<typeof BrowserLibraryFolder>[0]);
  vi.spyOn(BrowserLibraryFolder, "supported").mockReturnValue(true);
  vi.spyOn(BrowserLibraryFolder, "saved").mockResolvedValue(folder);
  vi.spyOn(folder, "canWrite").mockResolvedValue(true);
  vi.spyOn(folder, "pending").mockResolvedValue([]);
  vi.spyOn(ConnectedLibrary.prototype, "browse").mockRejectedValue(
    new LibraryError("storage", "", { rawId: "deadbeef1234" }),
  );
  try {
    function Harness() {
      const library = useFolderLibrary();
      return <FolderLibraryContent library={library} active={null} busy={false}
        hasDraft={false} onOpen={vi.fn()} onOpened={vi.fn()} onRenameDraft={vi.fn()} onExportDraft={vi.fn()} onExportCompact={vi.fn()}
        onResume={vi.fn()} onSave={vi.fn()} />;
    }
    await act(async () => root.render(<TooltipProvider><Harness /></TooltipProvider>));
    await vi.waitFor(() => expect(rootNode.querySelector('[role="alert"]')).not.toBeNull());
    expect(rootNode.querySelector('[role="alert"]')?.textContent).toContain("Check that the folder is still available");
    const details = rootNode.querySelector("details")!;
    expect(details).not.toBeNull();
    expect(details.open).toBe(false);
    expect(details.textContent).toContain("deadbeef1234");
  } finally {
    await act(async () => root.unmount());
    rootNode.remove();
  }
});

it("requires an explicit choice after a different tab connects a folder with the same name", async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.stubGlobal("crypto", webcrypto);
  const root = createRoot(document.createElement("div"));
  const makeFolder = () => new BrowserLibraryFolder({ name: "Workshop" } as ConstructorParameters<typeof BrowserLibraryFolder>[0]);
  const first = makeFolder();
  const second = makeFolder();
  let selected = first;
  vi.spyOn(BrowserLibraryFolder, "supported").mockReturnValue(true);
  vi.spyOn(BrowserLibraryFolder, "saved").mockImplementation(async () => selected);
  vi.spyOn(BrowserLibraryFolder, "choose").mockResolvedValue(second);
  vi.spyOn(BrowserLibraryFolder.prototype, "canWrite").mockResolvedValue(true);
  vi.spyOn(BrowserLibraryFolder.prototype, "pending").mockResolvedValue([]);
  vi.spyOn(BrowserLibraryFolder.prototype, "entries").mockImplementation(async function* () {});
  vi.spyOn(ProjectPersistence, "exportProjectLibrary").mockResolvedValue({
    format: "pocketry-library", schemaVersion: 1, projects: [],
  });
  const prepare = vi.fn();
  const write = vi.spyOn(BrowserLibraryFolder.prototype, "publish");
  let current!: ReturnType<typeof useFolderLibrary>;
  function Harness() { current = useFolderLibrary(); return null; }
  try {
    await act(async () => root.render(<Harness />));
    await act(async () => { await current.copyBrowserProjects(); });
    expect(current.copyReport?.connectionId).toBe(first.id);
    selected = second;
    await act(async () => { expect(await current.confirmBrowserCopy(null, vi.fn())).toBeUndefined(); });
    expect(current.error).toContain("changed in another tab");
    await act(async () => { await current.refresh(); });
    expect(current.folder?.id).toBe(first.id);
    expect(current.canWrite).toBe(false);
    await act(async () => {
      await current.save({ schemaVersion: PROJECT_SCHEMA_VERSION, spec: parseBinSpec({ gridX: 2, gridY: 1, heightUnits: 3 }),
        shapes: [], cutouts: [], fingerHoles: [] }, "Tray", null, undefined, prepare);
    });
    expect(prepare).not.toHaveBeenCalled();
    expect(write).not.toHaveBeenCalled();
    await act(async () => { await current.connect(); });
    expect(current.folder?.id).toBe(second.id);
    expect(current.canWrite).toBe(true);
    expect(current.connectionChanged).toBe(false);
  } finally {
    await act(async () => root.unmount());
  }
});
