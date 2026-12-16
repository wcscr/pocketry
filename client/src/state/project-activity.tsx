import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import type { ProjectDoc } from "@shared/gridfinity/project";
import { readProjectOverview, saveRetainedProject, type OpenedLibraryProject } from "@/lib/project/persist";
import { ProjectStorageConflictError } from "@/lib/project/storage";
import { prepareProjectExport } from "@/lib/project/export";
import { downloadBlob } from "@/lib/download";
import { projectDestinationKey } from "@/lib/project/destination";

export type FolderStatus = { name?: string; confirmed: boolean };

export interface ProjectActivity {
  folder?: FolderStatus;
  name: string | null;
  activeProjectId: string | null;
  status: "loading" | "saving" | "saved" | "error";
  error: string | null;
  hasDocument: boolean;
  destinationKey?: string;
  conflict?: boolean;
  recoveryBackups?: { id: number; name: string; canKeep: boolean; current: boolean }[];
}
const INITIAL: ProjectActivity = { name: null, activeProjectId: null, status: "loading", error: null, hasDocument: false };
type RecoveryAttempt = { submitted: ProjectDoc; recovered?: OpenedLibraryProject };
interface ProjectActivityActions {
  publish: (activity: ProjectActivity, doc: ProjectDoc | null, visit?: symbol) => void;
  saved: (success: boolean, error?: Error, visit?: symbol, attempt?: RecoveryAttempt) => void;
  saveRecovery: (id: number) => Promise<string | undefined>;
  downloadBackup: () => void;
  downloadRecovery: (id: number) => void;
}
const DEFAULT_VISIT = Symbol("default visit");
const ActivityContext = createContext<ProjectActivity | null>(null);
const ActionsContext = createContext<ProjectActivityActions | null>(null);

/** Keep the Bin identity, save result and backup available when its route unmounts.
 * Recovery outside the editor can only append a separate library entry. */
export function ProjectActivityProvider({ children }: { children: ReactNode }) {
  const [activity, setActivity] = useState(INITIAL);
  const backup = useRef<ProjectDoc | null>(null);
  const published = useRef(false);
  const currentVisit = useRef<symbol>(DEFAULT_VISIT);
  const visits = useRef(new Map<symbol, { doc: ProjectDoc; saved: boolean }>());
  const [recoveries, setRecoveries] = useState<{ id: number; visit: symbol; doc: ProjectDoc; canKeep: boolean }[]>([]);
  // These copies exist only in this tab, including after leaving Bin. Ask the
  // browser to warn before a reload or close would throw them away.
  useEffect(() => {
    if (!recoveries.length) return;
    const warn = (event: BeforeUnloadEvent) => {
      event.preventDefault();
      event.returnValue = true;
    };
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [recoveries.length]);
  const nextRecoveryId = useRef(0);
  const retainRecovery = useCallback((visit: symbol, doc: ProjectDoc, canKeep: boolean) => {
    const id = ++nextRecoveryId.current;
    setRecoveries(previous => [...previous.filter(copy => copy.visit !== visit), { id, visit, doc, canKeep }]);
  }, []);
  const publish = useCallback((next: ProjectActivity, doc: ProjectDoc | null, visit = DEFAULT_VISIT) => {
    published.current = true;
    if (currentVisit.current !== visit && visits.current.get(currentVisit.current)?.saved) visits.current.delete(currentVisit.current);
    currentVisit.current = visit;
    backup.current = doc;
    if (doc) visits.current.set(visit, { doc, saved: next.status === "saved" });
    // Edits remain possible while Keep both waits for IndexedDB.
    if (doc && (next.status === "error" || next.conflict)) retainRecovery(visit, doc, !!next.conflict && next.status !== "saving");
    setActivity(previous => Object.keys(next).every(key => previous[key as keyof ProjectActivity] === next[key as keyof ProjectActivity]) ? previous : next);
  }, [retainRecovery]);
  const saved = useCallback((success: boolean, error?: Error, visit = DEFAULT_VISIT, attempt?: RecoveryAttempt) => {
    const doc = visits.current.get(visit)?.doc;
    // A completed transaction covers only the immutable document it received.
    // A mounted editor will autosave newer edits to the new ID. If it has
    // already closed, those edits still need an explicit recovery action.
    const complete = success && (!attempt || attempt.submitted === doc);
    const conflict = !!attempt || error instanceof ProjectStorageConflictError;
    if (!complete && doc) retainRecovery(visit, doc, conflict);
    if (complete) setRecoveries(previous => previous.filter(copy => copy.visit !== visit));
    // A flush may finish after a different Bin visit has opened. It must not
    // label that new document saved or replace its backup/error state.
    if (currentVisit.current !== visit) {
      visits.current.delete(visit);
      return;
    }
    if (complete && attempt?.recovered) {
      const { doc, project } = attempt.recovered;
      backup.current = doc;
      setActivity({ name: project.name, activeProjectId: project.id, status: "saved", error: null, hasDocument: true, destinationKey: projectDestinationKey(doc, project.id) });
    } else {
      const message = success ? "Newer edits still need saving. Choose Keep both or download unsaved work."
        : error?.message ?? "Could not save in this browser. Download a backup to keep your work.";
      setActivity(previous => ({ ...previous, status: complete ? "saved" : "error", error: complete ? null : message, conflict: !complete && conflict }));
    }
  }, [retainRecovery]);
  const downloadBackup = useCallback(() => {
    const doc = backup.current;
    if (!doc) return;
    const project = prepareProjectExport(doc, doc.name ?? null);
    downloadBlob(project.backup, `${project.baseName}.pocketry.json`);
  }, []);
  const recoveriesRef = useRef(recoveries);
  recoveriesRef.current = recoveries;
  const downloadRecovery = useCallback((id: number) => {
    const doc = recoveriesRef.current.find(copy => copy.id === id)?.doc;
    if (!doc) return;
    const project = prepareProjectExport(doc, doc.name ?? null);
    downloadBlob(project.backup, `${project.baseName}-unsaved.pocketry.json`);
  }, []);
  const refreshOverview = useCallback((isCurrent: () => boolean) => {
    void readProjectOverview().then(({ doc, activeProjectId, folderDraft }) => {
      if (!isCurrent()) return;
      backup.current = doc;
      setActivity({ folder: folderDraft ? { confirmed: false } : undefined, name: folderDraft?.name ?? doc?.name ?? null, activeProjectId, status: "saved", error: null, hasDocument: !!doc, destinationKey: projectDestinationKey(doc, activeProjectId) });
    }).catch(cause => {
      if (!isCurrent()) return;
      backup.current = null;
      setActivity({ ...INITIAL, status: "error", error: cause instanceof Error ? cause.message : "Could not read projects in this browser. Open the browser library to recover your work." });
    });
  }, []);
  useEffect(() => {
    let cancelled = false;
    refreshOverview(() => !cancelled && !published.current);
    return () => { cancelled = true; };
  }, [refreshOverview]);
  const saveRecovery = useCallback(async (id: number) => {
    const copy = recoveriesRef.current.find(item => item.id === id && item.canKeep);
    if (!copy) return;
    const name = await saveRetainedProject(copy.doc);
    setRecoveries(previous => previous.filter(item => item.id !== id));
    if (currentVisit.current === copy.visit && backup.current === copy.doc) {
      visits.current.delete(copy.visit);
      refreshOverview(() => currentVisit.current === copy.visit && backup.current === copy.doc);
    }
    return name;
  }, [refreshOverview]);
  const actions = useMemo(() => ({ publish, saved, downloadBackup, downloadRecovery, saveRecovery }), [publish, saved, downloadBackup, downloadRecovery, saveRecovery]);
  const value = useMemo(() => ({ ...activity, recoveryBackups: recoveries.map(copy => ({
    id: copy.id, name: copy.doc.name ?? "Untitled project", canKeep: copy.canKeep, current: copy.visit === currentVisit.current,
  })) }), [activity, recoveries]);
  return <ActionsContext.Provider value={actions}><ActivityContext.Provider value={value}>{children}</ActivityContext.Provider></ActionsContext.Provider>;
}

export const useProjectActivity = () => useContext(ActivityContext);
export const useProjectActivityActions = () => useContext(ActionsContext);

type SaveState = Pick<ProjectActivity, "status" | "activeProjectId" | "hasDocument" | "folder">;

/** Only a successful folder operation can confirm the current revision. */
export function projectActivityLabel({ status, activeProjectId, hasDocument, folder }: SaveState): string {
  if (status === "loading") return "Opening project…";
  if (status === "error") return hasDocument ? "Could not save. Download unsaved work." : "Project storage needs attention";
  if (status === "saving") return "Saving…";
  if (!hasDocument) return "No bin project yet";
  if (folder && activeProjectId) return "Editing browser original · Open its folder copy in Library to edit it";
  if (folder) return folder.confirmed
    ? `Saved to folder${folder.name ? " · " + folder.name : ""}`
    : "Draft in this browser · Folder update pending";
  return activeProjectId ? "Saved to Library in this browser" : "Draft autosaved in this browser · not in Library";
}

export function projectActionLabel(folder: boolean, active: boolean): string {
  return folder ? "Save to local folder" : active ? "Rename" : "Save to Library";
}
