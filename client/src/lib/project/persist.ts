import { withinImportLimits, IMPORT_LIMIT_ERROR, PROJECT_FILE_MAX_BYTES } from "@shared/gridfinity/import-limits";
import {
  CURRENT_PROJECT_KEY, PROJECT_LIBRARY_KEY, commitProjectStorage, readProjectStorage,
  sameProjectStorage, ProjectStorageConflictError, type ProjectStorageSnapshot,
} from "./storage";
import {
  libraryBackupSchema,
  projectLibrarySchema,
  PROJECT_LIBRARY_VERSION,
  PROJECT_NAME_MAX_LENGTH,
  type LibraryBackup,
  type LibraryBackupOptions,
  type LibraryImportMode,
  type StoredProject,
  type StoredProjectLibrary,
} from "@shared/gridfinity/library";

import {
  parseProjectDoc,
  PROJECT_SCHEMA_VERSION,
  projectDocSchema,
  serializeProjectDoc,
  serializeProjectFile,
  withoutProjectHistory,
  type ProjectDoc,
} from "@shared/gridfinity/project";
import { DEFAULT_BIN_MATERIALS } from "@shared/gridfinity/materials";
import { folderDraftSchema, type FolderDraft, type FolderDraftMatch } from "./browser-folder";
import { isSavedTrace } from "./destination";

/**
 * Project persistence over IndexedDB (`idb-keyval`, Apache-2.0).
 *
 * `CURRENT_PROJECT_KEY` deliberately retains the original key: it is the
 * crash-safe working copy that resumes whenever the user returns to Bin. The
 * separate library stores named snapshots and identifies which named project
 * receives subsequent autosaves. This gives every browser the same Save/Open
 * workflow without pretending that websites control the OS download folder.
 */

/** Compact every durable write, including library operations and working-copy
 * recovery. Unknown future-version library documents stay byte-for-byte data. */
function compactDocument(value: unknown): unknown {
  const doc = parseProjectDoc(value);
  return doc ? serializeProjectDoc(doc) : value;
}
function compactStoredValue(key: string, value: unknown): unknown {
  if (key === CURRENT_PROJECT_KEY) return compactDocument(value);
  if (key === PROJECT_LIBRARY_KEY) {
    const library = value as StoredProjectLibrary;
    return { ...library, projects: library.projects.map(project => ({ ...project, doc: compactDocument(project.doc) })) };
  }
  return value;
}

// Keep the folder base and pending save identity in the same durable record as
// the edits they belong to. The metadata never enters an exported document.
function workingCopy(value: unknown): { doc: unknown; folderDraft?: FolderDraft; folderSaveRequest?: string } {
  if (!value || typeof value !== "object" || (!("folderDraft" in value) && !("folderSaveRequest" in value))) return { doc: value };
  const { folderDraft, folderSaveRequest, ...doc } = value as { folderDraft?: unknown; folderSaveRequest?: unknown };
  const parsed = folderDraftSchema.safeParse(folderDraft);
  return { doc, folderDraft: parsed.success ? parsed.data : undefined,
    folderSaveRequest: typeof folderSaveRequest === "string" ? folderSaveRequest : undefined };
}

/** Stage all changes before the atomic compare-and-write. */
class ProjectMutation {
  readonly entries = new Map<string, unknown>();
  constructor(readonly snapshot: ProjectStorageSnapshot) {}
  get current(): unknown { return workingCopy(this.snapshot.current).doc; }
  get folderDraft(): FolderDraft | undefined { return workingCopy(this.snapshot.current).folderDraft; }
  get folderSaveRequest(): string | undefined { return workingCopy(this.snapshot.current).folderSaveRequest; }
  set(key: string, value: unknown): void { this.entries.set(key, compactStoredValue(key, value)); }
  setMany(entries: [string, unknown][]): void { for (const [key, value] of entries) this.set(key, value); }
  setWorkingCopy(doc: ProjectDoc, target?: FolderDraft, requestId?: string): void {
    this.entries.set(CURRENT_PROJECT_KEY, {
      ...serializeProjectDoc(target ? { ...doc, name: undefined } : doc),
      ...(target ? { folderDraft: target } : {}),
      ...(requestId ? { folderSaveRequest: requestId } : {}),
    });
  }
  nextSnapshot(): ProjectStorageSnapshot {
    return {
      current: this.entries.has(CURRENT_PROJECT_KEY) ? this.entries.get(CURRENT_PROJECT_KEY) : this.snapshot.current,
      library: this.entries.has(PROJECT_LIBRARY_KEY) ? this.entries.get(PROJECT_LIBRARY_KEY) : this.snapshot.library,
    };
  }
}
// This tab may write only over the snapshot it restored or last committed.
let expectedStorage: ProjectStorageSnapshot | undefined;
// Recovery may rename a restored working copy. Repeated restore effects for
// that exact copy can reuse its recovered identity without creating duplicates.
let recoveredWorkingCopy: { originalKey: string; recoveredKey: string } | undefined;

export interface ProjectLibraryItem {
  id: string;
  name: string;
  updatedAt: string;
  /** Keep unsupported documents visible and backed up without editing them. */
  unavailable?: "newer-version" | "unreadable";
}

export interface ProjectLibrarySnapshot {
  activeProjectId: string | null;
  projects: ProjectLibraryItem[];
  folderDraft?: FolderDraft;
}

export interface OpenedLibraryProject {
  doc: ProjectDoc;
  project: ProjectLibraryItem;
  library: ProjectLibrarySnapshot;
}

export class ProjectNameConflictError extends Error {
  constructor(name: string) {
    super(`A project named “${name}” already exists.`);
    this.name = "ProjectNameConflictError";
  }
}

const EMPTY_LIBRARY: StoredProjectLibrary = {
  schemaVersion: PROJECT_LIBRARY_VERSION,
  activeProjectId: null,
  projects: [],
};

let libraryMutationQueue: Promise<void> = Promise.resolve();

function cleanProjectName(name: string): string {
  const cleaned = name.trim().replace(/\s+/g, " ");
  if (!cleaned) throw new Error("Enter a project name.");
  if (cleaned.length > PROJECT_NAME_MAX_LENGTH) {
    throw new Error(`Project names must be ${PROJECT_NAME_MAX_LENGTH} characters or fewer.`);
  }
  return cleaned;
}

function makeProjectId(): string {
  if (typeof globalThis.crypto?.randomUUID === "function") {
    return globalThis.crypto.randomUUID();
  }
  return `project-${Date.now()}-${Math.random().toString(36).slice(2)}`;
}

function parseStoredLibrary(input: unknown): StoredProjectLibrary {
  const result = projectLibrarySchema.safeParse(input);
  if (!result.success) return EMPTY_LIBRARY;
  const projects = result.data.projects.map((project) => {
    const doc = parseProjectDoc(project.doc);
    return doc ? { ...project, doc } : project;
  });
  const activeProjectId = projects.some(
    (project) =>
      project.id === result.data.activeProjectId && parseProjectDoc(project.doc) !== null,
  )
    ? result.data.activeProjectId
    : null;
  return { ...result.data, activeProjectId, projects };
}

function readStoredLibrary(raw: unknown): StoredProjectLibrary {
  if (raw != null && !projectLibrarySchema.safeParse(raw).success) {
    throw new Error("The saved library is unreadable. It has been kept intact; download your current work before recovering it.");
  }
  return parseStoredLibrary(raw);
}

function toSnapshot(library: StoredProjectLibrary): ProjectLibrarySnapshot {
  return {
    activeProjectId: library.activeProjectId,
    projects: library.projects.map(({ id, name, updatedAt, doc }) => ({
      id,
      name,
      updatedAt,
      ...(parseProjectDoc(doc) ? {} : {
        unavailable: typeof doc.schemaVersion === "number" && doc.schemaVersion > PROJECT_SCHEMA_VERSION
          ? "newer-version" as const : "unreadable" as const,
      }),
    })),
  };
}

function mutateLibrary<T>(
  mutation: (library: StoredProjectLibrary, tx: ProjectMutation) => Promise<T>,
  mode: "write" | "read" | "keep-both" | "append-recovery" = "write",
  condition?: { matches: (tx: ProjectMutation) => boolean; otherwise: T },
): Promise<T> {
  const result = libraryMutationQueue.then(async () => {
    const snapshot = await readProjectStorage();
    const library = readStoredLibrary(snapshot.library);
    const tx = new ProjectMutation(snapshot);
    // A completion for a superseded draft is a no-op. It also must not adopt
    // the other tab's snapshot as this tab's autosave baseline.
    if (condition && !condition.matches(tx)) return condition.otherwise;
    // Only explicit recovery can build a write from a newer snapshot. It still
    // has to win the same atomic comparison against that exact snapshot.
    const stale = mode !== "read" && expectedStorage && !sameProjectStorage(expectedStorage, snapshot);
    if (mode === "write" && stale) {
      throw new ProjectStorageConflictError();
    }
    const result = await mutation(library, tx);
    if (tx.entries.size) await commitProjectStorage(snapshot, [...tx.entries]);
    // Appending a past visit must not authorize an unrelated stale editor
    // to overwrite the current working copy on its next autosave.
    if (mode !== "read" && !(mode === "append-recovery" && stale)) expectedStorage = tx.nextSnapshot();
    return result;
  });
  libraryMutationQueue = result.then(
    () => undefined,
    () => undefined,
  );
  return result;
}

export async function loadProjectDoc(): Promise<ProjectDoc | null> {
  await libraryMutationQueue;
  const snapshot = await readProjectStorage();
  expectedStorage = snapshot;
  if (snapshot.current == null) return null;
  const doc = parseProjectDoc(workingCopy(snapshot.current).doc);
  if (!doc) throw new Error("The saved project is unreadable or was saved by a newer Pocketry version. It has been kept intact. Reload with an up-to-date version to recover it.");
  return doc;
}

/** Read the header/destination without taking ownership of the autosave snapshot.
 * Only the Bin workspace may restore, recover, or establish a write baseline. */
export async function readProjectOverview(): Promise<{ doc: ProjectDoc | null; activeProjectId: string | null; folderDraft?: FolderDraft }> {
  await libraryMutationQueue;
  const snapshot = await readProjectStorage();
  const copy = workingCopy(snapshot.current);
  const doc = copy.doc == null ? null : parseProjectDoc(copy.doc);
  if (snapshot.current != null && !doc) throw new Error("The saved project could not be opened. It may need a newer Pocketry version. Stored work has been kept intact.");
  const library = readStoredLibrary(snapshot.library);
  const active = library.projects.find(project => project.id === library.activeProjectId);
  return { doc: doc && active ? { ...doc, name: active.name } : doc, activeProjectId: library.activeProjectId,
    ...(!active && doc && copy.folderDraft ? { folderDraft: copy.folderDraft } : {}) };
}

/** Normalize only defaults that hydration adds without an edit. A single
 * history baseline has no undo/redo steps; longer histories must match in full.
 */
function restoredDocumentKey(doc: ProjectDoc): string {
  // Schema parsing also gives editor-built and restored objects the same key
  // order; object insertion order must not turn an unchanged restore into an edit.
  return JSON.stringify(serializeProjectDoc(projectDocSchema.parse({
    ...doc,
    keepBinSize: doc.keepBinSize ?? false,
    materials: doc.materials ?? DEFAULT_BIN_MATERIALS,
    transformOrigins: doc.transformOrigins ?? { pockets: [], fingerHoles: [] },
    history: doc.history?.stack.length === 1 ? undefined : doc.history,
  })));
}

/** On restore, reconnect an identical named copy. If a same-name saved project
 * differs, preserve the working copy as a new library entry instead of leaving
 * it stranded as a draft or overwriting either version. Recovery failures reject
 * so the UI can keep the document open and pause autosave until it is saved.
 */
export async function loadProjectLibrary(restoredDoc?: ProjectDoc | null, { recover = true } = {}): Promise<ProjectLibrarySnapshot> {
  return mutateLibrary(async (library, tx) => {
    if (restoredDoc !== undefined) {
      const current = parseProjectDoc(tx.current);
      const currentKey = current && restoredDocumentKey(current);
      const restoredKey = restoredDoc && restoredDocumentKey(restoredDoc);
      const alreadyRecovered = recoveredWorkingCopy && restoredKey === recoveredWorkingCopy.originalKey &&
        currentKey === recoveredWorkingCopy.recoveredKey;
      if ((current === null) !== (restoredDoc === null) ||
        (currentKey !== restoredKey && !alreadyRecovered)) {
        throw new ProjectStorageConflictError();
      }
    }
    if (recover && !library.activeProjectId && restoredDoc?.name) {
      const doc = parseProjectDoc(restoredDoc);
      if (!doc?.name) return toSnapshot(library);
      const sourceName = doc.name;
      const key = restoredDocumentKey(doc);
      const current = parseProjectDoc(tx.current);
      if (!current) return toSnapshot(library);
      const namedProjects = library.projects.filter((project) =>
        project.name.localeCompare(sourceName, undefined, { sensitivity: "accent" }) === 0,
      );
      const matches = namedProjects.filter((project) => {
        const saved = parseProjectDoc({ ...project.doc, name: project.name });
        return saved !== null && restoredDocumentKey(saved) === key;
      });
      if (matches.length === 1) {
        const next = { ...library, activeProjectId: matches[0].id };
        // Commit the recovered identity before autosave can use it. Keep the
        // working document (including undo/redo history) untouched.
        tx.set(PROJECT_LIBRARY_KEY, next);
        return toSnapshot(next);
      }
      if (namedProjects.length > 0) {
        const name = availableProjectName(sourceName, library.projects, "recovered");
        let id = makeProjectId();
        while (library.projects.some((project) => project.id === id)) id = makeProjectId();
        const recoveredDoc = { ...doc, name };
        recoveredWorkingCopy = { originalKey: key, recoveredKey: restoredDocumentKey(recoveredDoc) };
        const recovered = { id, name, doc: recoveredDoc, updatedAt: new Date().toISOString() };
        const next = { ...library, activeProjectId: id, projects: [...library.projects, recovered] };
        tx.setMany([[CURRENT_PROJECT_KEY, recoveredDoc], [PROJECT_LIBRARY_KEY, next]]);
        return toSnapshot(next);
      }
    }
    const result = toSnapshot(library);
    if (restoredDoc && !library.activeProjectId && tx.folderDraft) result.folderDraft = tx.folderDraft;
    return result;
  }, restoredDoc === undefined ? "read" : "write");
}

/** Include pending edits to the active named project without waiting for autosave.
 * Unsupported stored documents are included verbatim, never silently omitted.
 */
export async function exportProjectLibrary(currentDoc?: ProjectDoc, { omitHistory = false }: LibraryBackupOptions = {}): Promise<LibraryBackup> {
  return mutateLibrary(async (library) => ({
    format: "pocketry-library",
    schemaVersion: PROJECT_LIBRARY_VERSION,
    projects: library.projects.map(project => {
      const draft = currentDoc && project.id === library.activeProjectId ? { ...currentDoc, name: project.name } : undefined;
      const updated = draft ? { ...project, updatedAt: new Date().toISOString() } : project;
      const doc = draft ?? parseProjectDoc(project.doc);
      if (!omitHistory) return { ...updated, doc: doc ? serializeProjectFile(doc) : project.doc };
      if (!doc) throw new Error(`Could not compact “${project.name}”. Export a full library backup to include it.`);
      const compact = serializeProjectFile(withoutProjectHistory(doc));
      if (new TextEncoder().encode(JSON.stringify(compact)).byteLength > PROJECT_FILE_MAX_BYTES || !withinImportLimits(compact)) {
        throw new Error(`“${project.name}” exceeds the project import limits even after removing history. Simplify the design before exporting.`);
      }
      if (!parseProjectDoc(compact)) throw new Error(`The compact copy of “${project.name}” could not be reopened.`);
      return { ...updated, doc: compact };
    }),
  }));
}

export interface LibraryImportResult {
  library: ProjectLibrarySnapshot;
  imported: number;
  upgraded: number;
  renamed: number;
}

/** Imports and recovered working copies never overwrite a same-name project. */
function availableProjectName(name: string, projects: readonly StoredProject[], reason: "imported" | "recovered"): string {
  let candidate = name;
  let suffix = 1;
  while (projects.some((project) => project.name.localeCompare(candidate, undefined, { sensitivity: "accent" }) === 0)) {
    const ending = suffix === 1 ? ` (${reason})` : ` (${reason} ${suffix})`;
    candidate = `${name.slice(0, PROJECT_NAME_MAX_LENGTH - ending.length).trimEnd()}${ending}`;
    suffix++;
  }
  return candidate;
}

/** Save a project file as a new library entry and open it in one transaction. */
export async function importProjectToLibrary(input: ProjectDoc, outgoingDraft?: ProjectDoc): Promise<OpenedLibraryProject> {
  const doc = parseProjectDoc(input);
  if (!doc) throw new Error("Not a supported Pocketry project file.");
  const sourceName = cleanProjectName(doc.name ?? "Imported project");
  return mutateLibrary(async (library, tx) => {
    // One commit saves the outgoing draft and activates the incoming sample.
    // A conflict or a full disk must leave the working copy untouched.
    const projects = [...library.projects];
    if (outgoingDraft) {
      const draftName = cleanProjectName(outgoingDraft.name || "Untitled project");
      appendDraft(library, projects, outgoingDraft, availableProjectName(draftName, projects, "recovered"));
    }
    const name = availableProjectName(sourceName, projects, "imported");
    let id = makeProjectId();
    while (projects.some((project) => project.id === id)) id = makeProjectId();
    const project = { id, name, updatedAt: new Date().toISOString() };
    const namedDoc = { ...doc, name };
    const next = { ...library, activeProjectId: id, projects: [...projects, { ...project, doc: namedDoc }] };
    // A failed import must preserve both the outgoing working copy and its
    // autosave target; writing these keys separately can leave them mismatched.
    tx.setMany([[CURRENT_PROJECT_KEY, namedDoc], [PROJECT_LIBRARY_KEY, next]]);
    return { doc: namedDoc, project, library: toSnapshot(next) };
  });
}

/** Validate and migrate the entire backup before one atomic library write.
 * Merge keeps existing entries; replace detaches the working copy as an unnamed
 * draft in the same transaction so autosave cannot overwrite an imported entry.
 */
export async function importProjectLibrary(input: unknown, mode: LibraryImportMode = "merge", currentDoc?: ProjectDoc): Promise<LibraryImportResult> {
  if (!withinImportLimits(input, true)) throw new Error(IMPORT_LIMIT_ERROR);
  const backup = libraryBackupSchema.safeParse(input);
  if (!backup.success) {
    throw new Error("Not a supported Pocketry library JSON file. No designs were imported.");
  }
  let upgraded = 0;
  const importedProjects = backup.data.projects.map((project) => {
    const doc = parseProjectDoc(project.doc);
    if (!doc) {
      throw new Error(`“${project.name}” is invalid or uses a newer Pocketry version. No designs were imported.`);
    }
    if (project.doc.schemaVersion !== doc.schemaVersion) upgraded++;
    return { ...project, name: cleanProjectName(project.name), doc };
  });
  return mutateLibrary(async (library, tx) => {
    const projects = mode === "replace" ? [] : [...library.projects];
    const ids = new Set(projects.map((project) => project.id));
    let renamed = 0;
    for (const project of importedProjects) {
      const name = availableProjectName(project.name, projects, "imported");
      if (name !== project.name) renamed++;
      let id = project.id;
      while (ids.has(id)) id = makeProjectId();
      ids.add(id);
      projects.push({ ...project, id, name, doc: { ...project.doc, name } });
    }
    const next = { ...library, activeProjectId: mode === "replace" ? null : library.activeProjectId, projects };
    if (mode === "replace") {
      const raw: unknown = currentDoc ?? tx.current;
      const workingCopy = raw == null ? null : parseProjectDoc(raw);
      if (raw != null && !workingCopy) throw new Error("The current design is unreadable. The library has been kept intact.");
      if (workingCopy) {
        // Removing its saved name prevents restore from reconnecting this draft
        // to a same-name imported project or adding it back to the fresh library.
        delete workingCopy.name;
        tx.setMany([[CURRENT_PROJECT_KEY, workingCopy], [PROJECT_LIBRARY_KEY, next]]);
      } else {
        tx.set(PROJECT_LIBRARY_KEY, next);
      }
    } else if (importedProjects.length > 0) tx.set(PROJECT_LIBRARY_KEY, next);
    return { library: toSnapshot(next), imported: importedProjects.length, upgraded, renamed };
  });
}

export type ProjectSaveResult = { success: true } | { success: false; error: Error };

/** Preserve the original boolean API for callers that only need success. */
export async function saveProjectDoc(doc: ProjectDoc, expectedProjectId?: string | null): Promise<boolean> {
  return (await saveProjectDocResult(doc, expectedProjectId)).success;
}

/** Autosave with an actionable reason when durable storage rejects the write. */
export async function saveProjectDocResult(
  doc: ProjectDoc,
  expectedProjectId?: string | null,
): Promise<ProjectSaveResult> {
  try {
    const projectId = await mutateLibrary(async (library, tx) => {
      // A delayed write belongs to the project that scheduled it, even if a
      // different project has since become active. Check inside the queue.
      if (expectedProjectId !== undefined && library.activeProjectId !== expectedProjectId) {
        throw new ProjectStorageConflictError();
      }
      if (!parseProjectDoc(doc)) throw new Error("The project history is inconsistent.");
      const previous: unknown = tx.current;
      if (previous != null && parseProjectDoc(previous) === null) {
        throw new Error("The existing working copy is unreadable and has been preserved.");
      }
      const previousDoc = parseProjectDoc(previous);
      const unchanged = previousDoc && restoredDocumentKey(previousDoc) === restoredDocumentKey(doc);
      if (!library.activeProjectId) {
        if (!unchanged) tx.setWorkingCopy(doc, tx.folderDraft, tx.folderSaveRequest);
        return null;
      }
      const index = library.projects.findIndex(
        (project) => project.id === library.activeProjectId,
      );
      if (index < 0) throw new ProjectStorageConflictError();
      const savedDoc = parseProjectDoc(library.projects[index].doc);
      if (unchanged && savedDoc && restoredDocumentKey(savedDoc) === restoredDocumentKey(doc)) return library.activeProjectId;
      const projects = [...library.projects];
      projects[index] = {
        ...projects[index],
        doc,
        updatedAt: new Date().toISOString(),
      };
      tx.setWorkingCopy(doc, undefined, tx.folderSaveRequest);
      tx.set(PROJECT_LIBRARY_KEY, { ...library, projects });
      return library.activeProjectId;
    });
    // Pending arrivals are excluded from the project until placement. Keep
    // recovery intact until the save succeeds, including an Undo before save.
    try {
      const queued: unknown = JSON.parse(sessionStorage.getItem("pocketry:queued-tools") ?? "[]");
      if (Array.isArray(queued) && queued.length) {
        const ids = new Set(doc.shapes.map(shape => shape.id));
        const remaining = queued.filter((shape: unknown) =>
          typeof shape !== "object" || shape === null || !("id" in shape) ||
          typeof shape.id !== "string" || !isSavedTrace(ids, projectId, shape.id,
            "pendingDestination" in shape ? shape.pendingDestination : undefined),
        );
        sessionStorage.setItem("pocketry:queued-tools", JSON.stringify(remaining));
      }
    } catch { /* Session recovery may be unavailable. */ }
    return { success: true };
  } catch (cause) {
    // Keep the in-memory edits available for a portable backup.
    return { success: false, error: cause instanceof Error ? cause : new Error("Browser storage is unavailable.") };
  }
}

/** Creates or renames the active named project and makes this doc its baseline. */
export async function saveProjectToLibrary(
  doc: ProjectDoc,
  name: string,
  projectId: string | null,
): Promise<ProjectLibrarySnapshot> {
  const cleanName = cleanProjectName(name);
  return mutateLibrary(async (library, tx) => {
    const conflict = library.projects.some(
      (project) =>
        project.id !== projectId &&
        project.name.localeCompare(cleanName, undefined, { sensitivity: "accent" }) === 0,
    );
    if (conflict) throw new ProjectNameConflictError(cleanName);

    const id =
      projectId && library.projects.some((project) => project.id === projectId)
        ? projectId
        : makeProjectId();
    const now = new Date().toISOString();
    const namedDoc = { ...doc, name: cleanName };
    const replacement: StoredProject = { id, name: cleanName, updatedAt: now, doc: namedDoc };
    const projects = library.projects.some((project) => project.id === id)
      ? library.projects.map((project) => (project.id === id ? replacement : project))
      : [...library.projects, replacement];
    const next: StoredProjectLibrary = {
      schemaVersion: PROJECT_LIBRARY_VERSION,
      activeProjectId: id,
      projects,
    };
    tx.setMany([[CURRENT_PROJECT_KEY, namedDoc], [PROJECT_LIBRARY_KEY, next]]);
    return toSnapshot(next);
  });
}

/** Copy a saved project, including pending edits when copying the open project. */
export async function duplicateProjectInLibrary(
  projectId: string,
  currentDoc?: ProjectDoc,
): Promise<{ library: ProjectLibrarySnapshot; project: ProjectLibraryItem }> {
  return mutateLibrary(async (library, tx) => {
    const stored = library.projects.find((project) => project.id === projectId);
    if (!stored) throw new Error("That project is no longer in this browser's library.");
    const doc = parseProjectDoc(library.activeProjectId === projectId && currentDoc ? currentDoc : stored.doc);
    if (!doc) throw new Error("That project was saved by an unsupported Pocketry version.");
    let name: string;
    let suffix = 1;
    do {
      const ending = suffix === 1 ? " (copy)" : ` (copy ${suffix})`;
      name = `${stored.name.slice(0, PROJECT_NAME_MAX_LENGTH - ending.length).trimEnd()}${ending}`;
      suffix++;
    } while (library.projects.some((project) => project.name.localeCompare(name, undefined, { sensitivity: "accent" }) === 0));
    let id = makeProjectId();
    while (library.projects.some((project) => project.id === id)) id = makeProjectId();
    const project = { id, name, updatedAt: new Date().toISOString() };
    const projects = [...library.projects];
    projects.splice(projects.indexOf(stored) + 1, 0, { ...project, doc: { ...doc, name } });
    const next = { ...library, projects };
    tx.set(PROJECT_LIBRARY_KEY, next);
    return { library: toSnapshot(next), project };
  });
}

/** Rename a saved entry without opening it or replacing the working copy. */
export async function renameProjectInLibrary(
  projectId: string,
  name: string,
): Promise<ProjectLibrarySnapshot> {
  const cleanName = cleanProjectName(name);
  return mutateLibrary(async (library, tx) => {
    const stored = library.projects.find((project) => project.id === projectId);
    if (!stored) throw new Error("That project is no longer in this browser's library.");
    const doc = parseProjectDoc(stored.doc);
    if (!doc) throw new Error("That project was saved by an unsupported Pocketry version.");
    if (library.projects.some((project) => project.id !== projectId &&
      project.name.localeCompare(cleanName, undefined, { sensitivity: "accent" }) === 0)) {
      throw new ProjectNameConflictError(cleanName);
    }
    const renamed = { ...stored, name: cleanName, doc: { ...doc, name: cleanName }, updatedAt: new Date().toISOString() };
    const next = { ...library, projects: library.projects.map((project) => project.id === projectId ? renamed : project) };
    tx.set(PROJECT_LIBRARY_KEY, next);
    return toSnapshot(next);
  });
}

/** A backup uses the saved snapshot without opening it or taking ownership of the working copy. */
export async function readSavedProject(projectId: string): Promise<{ doc: ProjectDoc; name: string }> {
  return mutateLibrary(async library => {
    const stored = library.projects.find(project => project.id === projectId);
    if (!stored) throw new Error("That project is no longer in this browser's library.");
    const doc = parseProjectDoc(stored.doc);
    if (!doc) throw new Error("That project could not be read in this Pocketry version.");
    return { doc, name: stored.name };
  }, "read");
}

export async function openProjectFromLibrary(
  projectId: string,
): Promise<OpenedLibraryProject> {
  return mutateLibrary(async (library, tx) => {
    const stored = library.projects.find((project) => project.id === projectId);
    if (!stored) throw new Error("That project is no longer in this browser's library.");
    const doc = parseProjectDoc(stored.doc);
    if (!doc) throw new Error("That project was saved by an unsupported Pocketry version.");
    const next = { ...library, activeProjectId: stored.id };
    tx.setMany([[CURRENT_PROJECT_KEY, doc], [PROJECT_LIBRARY_KEY, next]]);
    return {
      doc,
      project: { id: stored.id, name: stored.name, updatedAt: stored.updatedAt },
      library: toSnapshot(next),
    };
  });
}

export async function deleteProjectFromLibrary(
  projectId: string,
): Promise<ProjectLibrarySnapshot> {
  return mutateLibrary(async (library, tx) => {
    const next: StoredProjectLibrary = {
      ...library,
      activeProjectId:
        library.activeProjectId === projectId ? null : library.activeProjectId,
      projects: library.projects.filter((project) => project.id !== projectId),
    };
    tx.set(PROJECT_LIBRARY_KEY, next);
    return toSnapshot(next);
  });
}

function appendDraft(library: StoredProjectLibrary, projects: StoredProject[], doc: ProjectDoc, name: string) {
  if (library.activeProjectId) throw new Error("The current project changed. Keep it open and try again.");
  appendProject(projects, doc, name);
}

function appendProject(projects: StoredProject[], doc: ProjectDoc, name: string) {
  if (projects.some(project => project.name.localeCompare(name, undefined, { sensitivity: "accent" }) === 0)) {
    throw new ProjectNameConflictError(name);
  }
  const draft = parseProjectDoc(doc);
  if (!draft) throw new Error("The draft could not be saved. Keep it open and download a backup.");
  let id = makeProjectId();
  while (projects.some(project => project.id === id)) id = makeProjectId();
  const project = { id, name, updatedAt: new Date().toISOString(), doc: { ...draft, name } };
  projects.push(project);
  return project;
}

/** A retained visit has no live editor. Only append its named copy, leaving
 * the working document, folder metadata and active autosave target alone. */
export async function saveRetainedProject(doc: ProjectDoc): Promise<string> {
  return mutateLibrary(async (library, tx) => {
    const projects = [...library.projects];
    const name = availableProjectName(cleanProjectName(doc.name ?? "Untitled project"), projects, "recovered");
    appendProject(projects, doc, name);
    tx.set(PROJECT_LIBRARY_KEY, { ...library, projects });
    return name;
  }, "append-recovery");
}

/** Resolve a stale editor without ever targeting an existing entry. The other
 * tab may have left only a working draft, or its working copy may differ from
 * the named version. Preserve that document too before moving the autosave ID. */
export async function keepBothProjects(local: ProjectDoc): Promise<OpenedLibraryProject> {
  return mutateLibrary(async (library, tx) => {
    const projects = [...library.projects];
    if (tx.current != null) {
      const current = parseProjectDoc(tx.current);
      if (!current) throw new Error("The other working copy could not be read. Download a backup of your edits.");
      const active = projects.find(project => project.id === library.activeProjectId);
      const saved = active && parseProjectDoc(active.doc);
      if (!saved || restoredDocumentKey(saved) !== restoredDocumentKey(current)) {
        const name = tx.folderDraft?.name ?? current.name ?? "Untitled project";
        appendProject(projects, current, availableProjectName(cleanProjectName(name), projects, "recovered"));
      }
    }
    const source = cleanProjectName(local.name ?? "Untitled project");
    const name = availableProjectName(source, projects, "recovered");
    const { doc, ...project } = appendProject(projects, local, name);
    const next = { ...library, projects, activeProjectId: project.id };
    tx.setMany([[CURRENT_PROJECT_KEY, doc], [PROJECT_LIBRARY_KEY, next]]);
    return { doc, project, library: toSnapshot(next) };
  }, "keep-both");
}

/** Replaces the working copy. Optionally save an unnamed draft to the library
 * in the same transaction: failure must leave the draft open and intact. */
export async function startNewProject(doc: ProjectDoc, saveDraft?: { doc: ProjectDoc; name: string }): Promise<ProjectLibrarySnapshot> {
  return mutateLibrary(async (library, tx) => {
    const projects = [...library.projects];
    if (saveDraft) appendDraft(library, projects, saveDraft.doc, cleanProjectName(saveDraft.name));
    const next = { ...library, activeProjectId: null, projects };
    tx.setMany([[CURRENT_PROJECT_KEY, doc], [PROJECT_LIBRARY_KEY, next]]);
    return toSnapshot(next);
  });
}

/** Open a shared design as an unnamed working copy. Saved library entries stay
 * intact, and detaching the active ID prevents autosave from editing one. */
export async function openLinkedProjectCopy(input: unknown): Promise<{ doc: ProjectDoc; library: ProjectLibrarySnapshot }> {
  const parsed = parseProjectDoc(input);
  if (!parsed) throw new Error("The linked design is invalid or uses a newer Pocketry version.");
  // A named draft could reconnect to or recover into the library on reload.
  const doc = { ...parsed, name: undefined };
  const library = await startNewProject(doc);
  return { doc, library };
}

/** Record the draft before the folder write can publish. */
export async function prepareFolderSave(doc: ProjectDoc, requestId: string): Promise<void> {
  return mutateLibrary(async (_library, tx) => {
    if (!parseProjectDoc(doc)) throw new Error("The project history is inconsistent.");
    tx.setWorkingCopy(doc, tx.folderDraft, requestId);
  });
}

/** Rebind only an unchanged, named browser project. The original remains a
 * separate library entry. Never replace a new draft or a pending folder save. */
export function adoptBrowserCopy(sourceId: string, target: FolderDraft, copied: ProjectDoc): Promise<ProjectLibrarySnapshot> {
  return mutateLibrary(async (library, tx) => {
    const current = parseProjectDoc(tx.current);
    const original = library.projects.find(project => project.id === sourceId);
    const source = original && parseProjectDoc(original.doc);
    if (!current || !original || !source || library.activeProjectId !== sourceId || tx.folderDraft || tx.folderSaveRequest ||
        restoredDocumentKey({ ...current, name: original.name }) !== restoredDocumentKey({ ...copied, name: original.name }) ||
        restoredDocumentKey({ ...source, name: original.name }) !== restoredDocumentKey({ ...copied, name: original.name })) {
      throw new ProjectStorageConflictError();
    }
    const next = { ...library, activeProjectId: null };
    tx.setWorkingCopy(current, target);
    tx.set(PROJECT_LIBRARY_KEY, next);
    return toSnapshot(next);
  });
}

/** Open a folder revision as the working copy. */
export async function saveFolderDraft(doc: ProjectDoc, target: FolderDraft): Promise<ProjectLibrarySnapshot> {
  return mutateLibrary(async (library, tx) => {
    if (!parseProjectDoc(doc)) throw new Error("The project history is inconsistent.");
    const next = { ...library, activeProjectId: null };
    tx.setWorkingCopy(doc, target);
    if (library.activeProjectId) tx.set(PROJECT_LIBRARY_KEY, next);
    return toSnapshot(next);
  });
}

/** Advance only the matching draft's base. Keep edits saved during publication. */
export async function advanceFolderDraft(target: FolderDraft, match: FolderDraftMatch): Promise<ProjectLibrarySnapshot | undefined> {
  return mutateLibrary<ProjectLibrarySnapshot | undefined>(async (library, tx) => {
    const doc = parseProjectDoc(tx.current);
    if (!doc) throw new Error("The working draft is unreadable and has been preserved.");
    const next = { ...library, activeProjectId: null };
    tx.setWorkingCopy(doc, target);
    if (library.activeProjectId) tx.set(PROJECT_LIBRARY_KEY, next);
    return toSnapshot(next);
  }, "write", {
    otherwise: undefined,
    matches: tx => {
      if ("requestId" in match) return tx.folderSaveRequest === match.requestId;
      const base = tx.folderDraft;
      return base?.connectionId === match.base.connectionId && base.projectId === match.base.projectId && base.revision === match.base.revision;
    },
  });
}

export interface DebouncedProjectSaver {
  (doc: ProjectDoc, projectId?: string | null): void;
  cancel(): void;
  /** Persist the latest committed edit before leaving the workspace. */
  flush(): Promise<boolean>;
}

/** A trailing-edge saver carrying the identity of the project being edited. */
export function createDebouncedProjectSaver(delayMs = 500, onSaved?: (success: boolean, error?: Error) => void): DebouncedProjectSaver {
  let generation = 0;
  let timer: ReturnType<typeof setTimeout> | null = null;
  let pending: { doc: ProjectDoc; projectId?: string | null } | null = null;
  let writing: Promise<boolean> = Promise.resolve(true);
  const clearPending = () => {
    if (timer !== null) clearTimeout(timer);
    timer = null;
    pending = null;
  };
  const cancel = () => { generation++; clearPending(); };
  const flush = (): Promise<boolean> => {
    const next = pending;
    const savingGeneration = generation;
    clearPending();
    if (next) {
      writing = saveProjectDocResult(next.doc, next.projectId).then((result) => {
        if (generation === savingGeneration) onSaved?.(result.success, result.success ? undefined : result.error);
        return result.success;
      });
    }
    return writing;
  };
  return Object.assign((doc: ProjectDoc, projectId?: string | null) => {
    cancel();
    pending = { doc, projectId };
    timer = setTimeout(() => { void flush(); }, delayMs);
  }, { cancel, flush });
}
