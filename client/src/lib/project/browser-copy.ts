import { PROJECT_NAME_MAX_LENGTH, type LibraryBackup } from "@shared/gridfinity/library";
import { serializeProjectDoc } from "@shared/gridfinity/project";
import { assignedProjectId, inputFingerprint, LibraryError, readFolderProject, type Change } from "@shared/project-library/format";
import type { ConnectedLibrary } from "@shared/project-library/library";
import type { FolderDraft } from "./browser-folder";

type CopyIssue = { name: string; reason: "different" | "deleted" | "conflicted" | "unreadable" };
export interface CopyReport {
  connectionId: string;
  matched: Map<string, FolderDraft>;
  issues: CopyIssue[];
}

/** No copy may replace an existing head. Use stable, content-specific IDs for
 * explicitly requested alternatives so retries find the same separate copy. */
export async function planBrowserCopy(backup: LibraryBackup, service: ConnectedLibrary, connectionId: string, separate = false) {
  const snapshot = await service.copySnapshot();
  const report: CopyReport = { connectionId, matched: new Map(), issues: [] };
  const changes: Change[] = [];
  const usedNames = new Set(backup.projects.map(p => p.name.toLowerCase()));
  for (const project of snapshot.projects.values()) {
    for (const head of project.heads) if (!head.deleted) usedNames.add(head.name.toLowerCase());
  }
  const reserved = new Set(backup.projects.map(p => p.id));
  if (reserved.size !== backup.projects.length) throw new LibraryError("validation", "Duplicate project IDs in Browser storage. Export a full backup before continuing.");
  for (const project of backup.projects) {
    const { id, name } = project;
    let doc;
    try { doc = readFolderProject(project.doc); }
    catch (error) {
      if (!(error instanceof LibraryError)) throw error;
      report.issues.push({ name, reason: "unreadable" });
      continue;
    }
    const fingerprint = await inputFingerprint(serializeProjectDoc({ ...doc, name }));
    let target = id;
    let copyName = name;
    let reason: CopyIssue["reason"] | undefined;
    for (let slot = 0; ; slot++) {
      const existing = snapshot.projects.get(target);
      if (!existing) {
        if (reason && !separate) report.issues.push({ name, reason });
        else {
          if (reason) {
            for (let index = 1; ; index++) {
              const suffix = index === 1 ? " (browser copy)" : ` (browser copy ${index})`;
              copyName = name.slice(0, PROJECT_NAME_MAX_LENGTH - suffix.length).trimEnd() + suffix;
              if (!usedNames.has(copyName.toLowerCase())) break;
            }
            usedNames.add(copyName.toLowerCase());
          }
          changes.push({ projectId: target, name: copyName, doc, parents: [] });
        }
        break;
      }
      const head = existing.heads[0];
      if (!existing.conflicted && !head.deleted && (target !== id || head.name === name)) {
        const saved = await snapshot.read(target, head);
        if (await inputFingerprint(serializeProjectDoc({ ...saved, name })) === fingerprint) {
          report.matched.set(id, { connectionId, projectId: target, revision: head.revision, name: head.name });
          break;
        }
      }
      reason ??= existing.conflicted ? "conflicted" : head.deleted ? "deleted" : "different";
      target = await assignedProjectId(`browser-copy:${id}:${fingerprint}`, slot);
      if (reserved.has(target)) throw new LibraryError("conflict", "Another project uses this copy ID. Export a full browser backup.");
    }
  }
  return { changes, report };
}
