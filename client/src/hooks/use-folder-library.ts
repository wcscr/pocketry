import { IMPORT_LIMIT_ERROR, withinImportLimits } from "@shared/gridfinity/import-limits";
import { libraryBackupSchema } from "@shared/gridfinity/library";
import { useCallback, useEffect, useRef, useState } from "react";
import { BrowserLibraryFolder, folderRequestId, type FolderBatchIntent, type FolderDraft, type FolderDraftMatch, type FolderIntent, type FolderSaveIntent } from "@/lib/project/browser-folder";
import { planBrowserCopy, type CopyReport } from "@/lib/project/browser-copy";
import { adoptBrowserCopy, exportProjectLibrary, type ProjectLibrarySnapshot } from "@/lib/project/persist";
import { EXPERIMENTAL_FEATURES_KEY } from "@/state/experimental-features";
import { ConnectedLibrary, partitionFolderChanges, type FolderProject, type RequestOutcome } from "@shared/project-library/library";
import { assignedProjectId, LegacyFolderError, LibraryError, projectNameSchema, type Change } from "@shared/project-library/format";
import { publishRecoveredLibrary, recoverLegacyBackup } from "@shared/project-library/legacy-recovery";
import type { ProjectDoc } from "@shared/gridfinity/project";

export type LibraryStorage = "browser" | "folder";
export interface FolderRefreshOptions { requestAccess?: boolean }
// The save destination can differ from the draft’s original folder connection.
type DraftSaveAttempt = { base: FolderDraft; connectionId: string };
type FolderDraftPublished = (target: FolderDraft, match: FolderDraftMatch) => Promise<void>;
const LEGACY_STORAGE_KEY = "pocketry:library-storage";
export const LIBRARY_STORAGE_KEY = "pocketry:library-storage:v2";

function legacyLibraryStorage(): LibraryStorage | null {
  if (localStorage.getItem(LEGACY_STORAGE_KEY) !== "folder") return null;
  return localStorage.getItem(EXPERIMENTAL_FEATURES_KEY) === "true" ? "folder" : "browser";
}

/** Before 1.44, opting out left a dormant folder choice behind. Keep the library
 * that was actually active, without touching the saved directory handle. */
export function migrateLibraryStorage(): void {
  try {
    if (localStorage.getItem(LIBRARY_STORAGE_KEY) !== null) return;
    const previous = legacyLibraryStorage();
    if (previous) localStorage.setItem(LIBRARY_STORAGE_KEY, previous);
  } catch { /* The provider can still read the old choice if only writes are blocked. */ }
}

export function useLibraryStorage() {
  const [storage, setStorage] = useState<LibraryStorage>(() => {
    try {
      const saved = localStorage.getItem(LIBRARY_STORAGE_KEY) ?? legacyLibraryStorage();
      return saved === "folder" ? "folder" : "browser";
    }
    catch { return "browser"; }
  });
  // A temporary loss of picker support must not erase the user's folder preference.
  const supported = BrowserLibraryFolder.supported();
  return [supported ? storage : "browser", (next: LibraryStorage) => {
    if (next === "folder" && !supported) return;
    setStorage(next);
    try { localStorage.setItem(LIBRARY_STORAGE_KEY, next); } catch { /* The choice still applies in this tab. */ }
  }] as const;
}

/** One folder connection and mutation journal for every editor entry point. */
export function useFolderLibrary(enabled = true) {
  const [folder, setFolder] = useState<BrowserLibraryFolder | null>(null);
  const [projects, setProjects] = useState<FolderProject[]>([]);
  const [pending, setPending] = useState<FolderIntent[]>([]);
  const [canWrite, setCanWrite] = useState(false);
  const [legacyFolder, setLegacyFolder] = useState(false);
  const [mixedFolder, setMixedFolder] = useState(false);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");
  const [errorDetail, setErrorDetail] = useState("");
  const [staleDraftSave, setStaleDraftSave] = useState<DraftSaveAttempt | null>(null);
  const [copyReport, setCopyReport] = useState<CopyReport>();
  const [connectionChanged, setConnectionChanged] = useState(false);
  const connection = useRef<string | null>();
  const running = useRef(false);
  const refreshing = useRef<{ requestAccess: boolean } | null>(null);
  const supported = BrowserLibraryFolder.supported();

  const clearFeedback = useCallback(() => {
    setError("");
    setErrorDetail("");
    setStaleDraftSave(null);
    setCopyReport(undefined);
    setMessage("");
  }, []);

  const formatFolderError = (cause: unknown, draftSave?: DraftSaveAttempt): { summary: string; detail: string } => {
    if (cause instanceof LibraryError) {
      if (cause.code === "stale-base" && cause.message.includes("expected project heads")) {
        return {
          summary: draftSave
            ? "A newer version of this project was saved outside Pocketry. Review the latest version in Library, or save your edits as a new project."
            : "A newer version of this project was saved outside Pocketry. Refresh Library and review the latest version before trying again.",
          detail: cause.message,
        };
      }
      const extraDetail = cause.details ? JSON.stringify(cause.details) : "";
      if (cause.code === "permission") {
        return {
          summary: cause.message || "Folder access is needed. Choose Restore folder access or choose the folder again in Library.",
          detail: extraDetail,
        };
      }
      if (cause.code === "storage") {
        return {
          summary: cause.message || "Could not read or write the local folder. Check that the folder is still available, refresh it, and try again.",
          detail: extraDetail,
        };
      }
      return { summary: cause.message, detail: extraDetail };
    }
    if (cause instanceof Error) {
      const msg = cause.message.trim();
      if (!msg) {
        return {
          summary: "Could not complete the local folder action. Refresh the folder or restore access in Library, then try again.",
          detail: cause.name,
        };
      }
      return { summary: msg, detail: "" };
    }
    return {
      summary: "Could not complete the local folder action. Refresh the folder or restore access in Library, then try again.",
      detail: cause ? String(cause) : "",
    };
  };

  const run = useCallback(async <Result,>(operation: () => Promise<Result>, draftSave?: DraftSaveAttempt) => {
    if (running.current) return;
    running.current = true;
    setBusy(true);
    clearFeedback();
    try { return await operation(); }
    catch (cause) {
      if (cause instanceof LibraryError) {
        if (cause.code === "stale-base" && draftSave) setStaleDraftSave(draftSave);
        if (cause.code === "permission") setCanWrite(false);
      }
      if (cause instanceof LegacyFolderError) setLegacyFolder(true);
      if (!(cause instanceof DOMException && cause.name === "AbortError")) {
        const formatted = formatFolderError(cause, draftSave);
        setError(formatted.summary);
        setErrorDetail(formatted.detail);
      }
    } finally {
      running.current = false;
      setBusy(false);
    }
  }, [clearFeedback]);

  // A refresh in this tab must never adopt a different tab’s picker result.
  const checkConnection = useCallback((saved: BrowserLibraryFolder | null, expected = connection.current) => {
    if (expected !== undefined && (saved?.id ?? null) !== expected) {
      setCanWrite(false);
      setConnectionChanged(true);
      throw new LibraryError("storage", "The connected folder changed in another tab. Choose the intended folder again before continuing.");
    }
  }, []);
  const assertConnected = async (selected: BrowserLibraryFolder) => {
    checkConnection(await BrowserLibraryFolder.saved(), selected.id);
  };

  const load = useCallback(async (selected: BrowserLibraryFolder | null, shouldRequestAccess?: () => boolean) => {
    connection.current = selected?.id ?? null;
    setConnectionChanged(false);
    setFolder(selected);
    setCanWrite(false);
    setLegacyFolder(false);
    setMixedFolder(false);
    setProjects([]);
    setPending([]);
    if (!selected) return;
    const hasAccess = await selected.canWrite();
    if (!hasAccess && (!shouldRequestAccess?.() || !navigator.userActivation?.isActive || !await selected.renew())) return;
    setCanWrite(true);
    setPending(await selected.pending());
    try {
      const view = await new ConnectedLibrary(selected).browse();
      setProjects(view.projects);
      setMixedFolder(view.canRecoverLegacy);
    }
    catch (cause) {
      if (!(cause instanceof LegacyFolderError)) throw cause;
      setLegacyFolder(true);
    }
  }, []);
  const refresh = useCallback(({ requestAccess = false }: FolderRefreshOptions = {}) => {
    if (refreshing.current) {
      // A Library click can arrive while startup is still reading the handle.
      if (requestAccess) refreshing.current.requestAccess = true;
      return;
    }
    return run(async () => {
      const attempt = { requestAccess };
      refreshing.current = attempt;
      try {
        const saved = await BrowserLibraryFolder.saved();
        checkConnection(saved);
        await load(saved, () => attempt.requestAccess);
      }
      finally { refreshing.current = null; }
    });
  }, [run, load, checkConnection]);
  useEffect(() => { if (enabled && supported) void refresh(); }, [enabled, refresh, supported]);

  const apply = async (selected: BrowserLibraryFolder, intent: FolderSaveIntent,
    finish?: (revision: string) => Promise<void>,
  ): Promise<RequestOutcome> => {
    const service = new ConnectedLibrary(selected);
    const requestId = folderRequestId(intent);
    await assertConnected(selected);
    await selected.remember(intent);
    let outcome;
    try {
      const observed = intent.candidateRevision ? await service.inspect(requestId, intent.candidateRevision) : null;
      if (observed?.status === "published-unverified" ||
          (observed && "publications" in observed && observed.publications.some(item => item.revision === intent.candidateRevision))) {
        outcome = observed;
      } else {
        outcome = intent.kind === "commit" ? await service.commit(intent.mutation)
          : await service.keepBoth(requestId, intent.projectId, intent.expected, intent.keep);
      }
    } catch (cause) {
      if (cause instanceof LibraryError && ["stale-base", "conflict", "validation", "resource-limit", "request-reused"].includes(cause.code)) {
        await selected.forget(requestId).catch(() => {});
      }
      if (!await selected.canWrite().catch(() => false)) setCanWrite(false);
      throw cause;
    } finally {
      setPending(await selected.pending().catch(() => []));
    }
    if ("publications" in outcome) {
      if (outcome.status === "published") await finish?.(outcome.publications[0].revision);
      setMessage(outcome.status === "published"
        ? `Saved revision ${outcome.publications[0].revision.slice(0, 12)}.`
        : "The revision was published. Review the competing versions in the Library.");
      await selected.forget(requestId).catch(() => {});
    } else if ("revision" in outcome) {
      await selected.remember({ ...intent, candidateRevision: outcome.revision }).catch(() => {});
      if (outcome.status === "published-unverified") {
        setMessage("The project was written, but Pocketry could not verify the folder. Choose Check and resume in Library to confirm.");
        setErrorDetail(`Request ID: ${requestId}\nRevision: ${outcome.revision}`);
      } else {
        setError("The save outcome is uncertain. Choose Check and resume in Library before starting another save.");
        setErrorDetail(`Request ID: ${requestId}\nRevision: ${outcome.revision}`);
      }
    }
    setPending(await selected.pending().catch(() => []));
    setProjects(await service.list().catch(() => projects));
    return outcome;
  };

  const applyBatches = async (selected: BrowserLibraryFolder, intent: FolderBatchIntent) => {
    const service = new ConnectedLibrary(selected);
    const total = intent.batches.reduce((count, batch) => count + batch.length, 0);
    let added = 0;
    try {
      // Every retry uses the same request and project IDs. Confirmed revisions
      // are durable receipts, even if their projects have since been edited.
      for (const [index, changes] of intent.batches.entries()) {
        await assertConnected(selected);
        const outcome = await service.commit({ requestId: `${intent.requestId}:${index + 1}`, changes });
        if (!("publications" in outcome) || outcome.requestCollision) {
          if ("publications" in outcome) {
            throw new LibraryError("request-reused", "Multiple revisions used the same request ID.");
          }
          setError(`Added ${added} of ${total} projects. Check and resume in Library.`);
          return;
        }
        added += changes.length;
      }
      await selected.forget(intent.requestId);
      setMessage(`${intent.action === "copy" ? "Copied" : "Imported"} ${added} projects to the folder.`);
      return added;
    } catch (cause) {
      const stopped = cause instanceof LibraryError &&
        ["stale-base", "conflict", "validation", "request-reused"].includes(cause.code);
      if (stopped) await selected.forget(intent.requestId);
      if (!await selected.canWrite().catch(() => false)) setCanWrite(false);
      if (!added && stopped) throw cause;
      const detail = cause instanceof Error ? cause.message : "The folder operation failed.";
      throw new LibraryError(cause instanceof LibraryError ? cause.code : "storage",
        `Added ${added} of ${total} projects. ${stopped ? "" : "Check and resume in Library. "}${detail}`);
    } finally {
      setPending(await selected.pending().catch(() => []));
      setProjects(await service.list().catch(() => projects));
    }
  };

  const startBatches = async (selected: BrowserLibraryFolder, requestId: string, action: FolderBatchIntent["action"], changes: Change[]) => {
    const intent: FolderBatchIntent = { kind: "batch", requestId, action, batches: partitionFolderChanges(changes) };
    await new ConnectedLibrary(selected).checkTransferCapacity(requestId, intent.batches);
    await assertConnected(selected);
    await selected.remember(intent);
    return applyBatches(selected, intent);
  };

  const writableFolder = async () => {
    if (legacyFolder) throw new LegacyFolderError();
    if (!folder || !await folder.canWrite()) {
      throw new LibraryError("permission", "Connect a local folder or restore folder access in Library.");
    }
    await assertConnected(folder);
    if ((await folder.pending()).length) {
      throw new LibraryError("conflict", "Check the pending folder save in Library before saving again.");
    }
    return folder;
  };

  const save = (doc: ProjectDoc, name: string, active: FolderDraft | null = null,
    onPublished?: FolderDraftPublished,
    prepareDraft?: (requestId: string) => Promise<void>,
  ) => run(async () => {
    const selected = await writableFolder();
    const projectName = projectNameSchema.safeParse(name.trim().replace(/\s+/g, " "));
    if (!projectName.success) throw new LibraryError("validation", "Enter a project name up to 80 characters.");
    if (active && selected.id !== active.connectionId) {
      throw new LibraryError("stale-base", "This draft is linked to a previous folder connection. Save it as a new project here, or export a backup to keep your changes.");
    }
    const requestId = crypto.randomUUID();
    const projectId = active?.projectId ?? await assignedProjectId(requestId);
    const target = (revision: string) => ({ connectionId: selected.id, projectId, revision, name: projectName.data });
    await prepareDraft?.(requestId);
    const outcome = await apply(selected, { kind: "commit", draftBase: active ?? undefined,
      workingDraft: prepareDraft ? true : undefined, mutation: { requestId, changes: [{
      projectId, parents: active ? [active.revision] : [], name: projectName.data, doc,
    }] } }, async revision => { await onPublished?.(target(revision), { requestId }); });
    if (outcome.status !== "published") return;
    return target(outcome.publications[0].revision);
  }, active && folder ? { base: active, connectionId: folder.id } : undefined);

  const copyBrowserProjects = (separate = false) => run(async () => {
    const selected = await writableFolder();
    const backup = await exportProjectLibrary();
    const service = new ConnectedLibrary(selected);
    const plan = await planBrowserCopy(backup, service, selected.id, separate);
    const added = plan.changes.length ? await startBatches(selected, crypto.randomUUID(), "copy", plan.changes) : 0;
    if (added === undefined) return;
    const checked = added ? await planBrowserCopy(backup, service, selected.id) : plan;
    if (checked.changes.length) throw new LibraryError("storage", "Some copies could not be verified. Check the folder and retry.");
    await assertConnected(selected);
    setCopyReport(checked.report);
    const identical = checked.report.matched.size - added;
    const summary = added === 1 ? "Copied 1 project." : `Copied ${added} projects.`;
    setMessage(!backup.projects.length ? "No named browser projects to copy." :
      identical > 0 ? `${summary} ${identical} already match the folder.` : summary);
    return added;
  });

  const confirmBrowserCopy = (activeId: string | null,
    open: (target: FolderDraft, doc: ProjectDoc, saved: ProjectLibrarySnapshot) => void,
  ) => run(async () => {
    const selected = await writableFolder();
    const changed = () => new LibraryError("stale-base", "The library changed. Check the projects and copy again before switching.");
    if (!copyReport || copyReport.connectionId !== selected.id || copyReport.issues.length) throw changed();
    const service = new ConnectedLibrary(selected);
    const { changes, report } = await planBrowserCopy(await exportProjectLibrary(), service, selected.id);
    if (changes.length || report.issues.length || report.matched.size !== copyReport.matched.size) throw changed();
    for (const [id, target] of report.matched) {
      const expected = copyReport.matched.get(id);
      if (target.projectId !== expected?.projectId || target.revision !== expected.revision) throw changed();
    }
    if (activeId) {
      const target = report.matched.get(activeId);
      if (!target) throw changed();
      const current = await service.read(target.projectId);
      if (current.revision !== target.revision) throw changed();
      await assertConnected(selected);
      open(target, current.doc, await adoptBrowserCopy(activeId, target, current.doc));
    } else await assertConnected(selected);
    return true;
  });

  const importBackup = (input: unknown) => run(async () => {
    const selected = await writableFolder();
    if (!withinImportLimits(input, true)) throw new LibraryError("resource-limit", IMPORT_LIMIT_ERROR);
    const parsed = libraryBackupSchema.safeParse(input);
    if (!parsed.success) throw new LibraryError("validation", "This is not a supported Pocketry library backup.");
    const requestId = crypto.randomUUID();
    if (!parsed.data.projects.length) return 0;
    const changes = await Promise.all(parsed.data.projects.map(async (project, index) => ({
      projectId: await assignedProjectId(requestId, index), parents: [], name: project.name,
      doc: project.doc,
    })));
    return startBatches(selected, requestId, "import", changes);
  });

  const withProject = (projectId: string, revision: string, useProject: (doc: ProjectDoc, target: FolderDraft) => void | Promise<void>) => run(async () => {
    if (!folder) return;
    const value = await new ConnectedLibrary(folder).read(projectId, revision);
    await useProject(value.doc, { connectionId: folder.id, projectId, revision: value.revision, name: value.name });
    return true;
  });

  const changeProject = (projectId: string, revision: string, change: { kind: "copy" } | { kind: "rename"; name: string } | { kind: "remove" },
    renameDraft?: { base: FolderDraft; onPublished: FolderDraftPublished },
  ) => run(async () => {
    const selected = await writableFolder();
    const value = await new ConnectedLibrary(selected).read(projectId, revision);
    const requestId = crypto.randomUUID();
    const name = change.kind === "rename" ? projectNameSchema.safeParse(change.name) : undefined;
    if (name && !name.success) throw new LibraryError("validation", "Enter a project name up to 80 characters.");
    const mutation: Change = change.kind === "copy"
      ? { projectId: await assignedProjectId(requestId), parents: [], name: `${value.name.slice(0, 73).trimEnd()} (copy)`, doc: value.doc }
      : { projectId, parents: [revision], name: name?.data ?? value.name, doc: change.kind === "remove" ? null : value.doc };
    const draft = change.kind === "rename" && renameDraft?.base.connectionId === selected.id &&
      renameDraft.base.projectId === projectId && renameDraft.base.revision === revision ? renameDraft : undefined;
    const outcome = await apply(selected, { kind: "commit", draftBase: draft?.base, mutation: { requestId, changes: [mutation] } },
      draft ? async renamedRevision => draft.onPublished(
        { connectionId: selected.id, projectId, revision: renamedRevision, name: mutation.name }, { base: draft.base },
      ) : undefined);
    if (outcome.status !== "published") return;
    setMessage(change.kind === "remove" ? "Project removed from the folder library."
      : change.kind === "copy" ? "Project copied in the folder." : "Project renamed in the folder.");
    return true;
  });

  const checkProjectHeads = useCallback(async (projectId: string): Promise<FolderProject | null> => {
    if (!folder || !canWrite || legacyFolder || running.current) return null;
    try {
      const listed = await new ConnectedLibrary(folder).list({ includeDeleted: true });
      return listed.find(project => project.projectId === projectId) ?? null;
    } catch {
      return null;
    }
  }, [folder, canWrite, legacyFolder]);

  return {
    supported, folder, projects, pending, canWrite, connectionChanged, copyReport, confirmBrowserCopy, legacyFolder, canRecoverLegacy: legacyFolder || mixedFolder,
    busy, message, error, errorDetail, staleDraftSave, clearFeedback, refresh, checkProjectHeads, save, copyBrowserProjects, withProject, changeProject,
    importBackup,
    recoverLegacy: () => run(async () => {
      if (!folder || (!legacyFolder && !mixedFolder)) return;
      await assertConnected(folder);
      if (mixedFolder) {
        const selected = await writableFolder();
        await publishRecoveredLibrary(await recoverLegacyBackup(selected), selected);
        await load(selected);
        setMessage("Projects recovered to your local folder.");
        return true;
      }
      let destination = await folder.findCompletedRecovery();
      if (!destination) {
        const backup = await recoverLegacyBackup(folder);
        if (!backup.projects.length) throw new LibraryError("not-found", "No saved projects to recover.");
        destination = await folder.createRecoveryFolder();
        await publishRecoveredLibrary(backup, destination);
      }
      await load(await folder.activateRecovery(destination));
      setMessage("Projects recovered to your local folder.");
      return true;
    }),
    exportBackup: (omitHistory = false) => run(async () => {
      if (!folder || !await folder.canWrite()) throw new LibraryError("permission", "Restore folder access in Library before exporting.");
      return new ConnectedLibrary(folder).backup({ omitHistory });
    }),
    disconnect: () => run(async () => {
      if (folder) await assertConnected(folder);
      await BrowserLibraryFolder.disconnect();
      await load(null);
      return true;
    }),
    connect: () => run(async () => { const selected = await BrowserLibraryFolder.choose(); await load(selected); return selected; }),
    renew: () => run(async () => {
      if (folder) await assertConnected(folder);
      if (!folder || !await folder.renew()) throw new LibraryError("permission", "Folder access wasn’t granted.");
      await load(folder);
    }),
    resume: (intent: FolderIntent, onPublished: FolderDraftPublished) => run(async () => {
      if (!folder) return;
      if (intent.kind === "batch") { await applyBatches(folder, intent); return; }
      await apply(folder, intent, async revision => {
        if (intent.kind !== "commit") return;
        const [change] = intent.mutation.changes;
        const target = { connectionId: folder.id, projectId: change.projectId, revision, name: change.name };
        if (intent.workingDraft) await onPublished(target, { requestId: intent.mutation.requestId });
        else if (intent.draftBase?.connectionId === folder.id) await onPublished(target, { base: intent.draftBase });
      });
    }),
    keepBoth: (project: FolderProject, keep: string) => run(async () => {
      const selected = await writableFolder();
      await apply(selected, { kind: "keep-both", requestId: crypto.randomUUID(), projectId: project.projectId,
        expected: project.heads.map(head => head.revision), keep });
    }),
    saveSvgImport: async (
      stem: string,
      svgTextOrProducer: string | (() => string | Promise<string>),
    ): Promise<{ ok: true; filename: string; folderName: string } | { ok: false; error: string }> => {
      let failure = "";
      const saved = await run(async () => {
        try {
          if (!folder) throw new LibraryError("permission", "Connect a local folder in Library first.");
          if (legacyFolder) throw new LegacyFolderError();
          // Renew folder permission first while the click's transient user activation is still active.
          const hadAccess = await folder.canWrite();
          const hasAccess = hadAccess || (await folder.renew());
          if (!hasAccess) throw new LibraryError("permission", "Folder write access was not granted.");
          if (!canWrite) await new ConnectedLibrary(folder).browse();
          setCanWrite(true);
          const svgText = typeof svgTextOrProducer === "function" ? await svgTextOrProducer() : svgTextOrProducer;
          await assertConnected(folder);
          const result = await folder.saveSvgImport(stem, svgText);
          setMessage(`Saved ${result.filename} to ${folder.name}.`);
          return { filename: result.filename, folderName: folder.name };
        } catch (cause) {
          failure = cause instanceof Error && cause.message.trim()
            ? cause.message
            : "Could not save the SVG to your local folder. Check folder access in Library and try again.";
          throw cause;
        }
      });
      if (saved) return { ok: true, ...saved };
      return { ok: false, error: failure || "Another folder operation is already in progress." };
    },
  };
}

export type FolderLibrary = ReturnType<typeof useFolderLibrary>;
