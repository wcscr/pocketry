import { randomUUID } from "node:crypto";
import { constants } from "node:fs";
import { lstat, mkdir, open, opendir, realpath, rename, rm, stat, unlink, type FileHandle } from "node:fs/promises";
import { isAbsolute, join } from "node:path";
import { assertRevisionBasename, PublicationRejected, type FolderEntry, type LibraryFolder } from "../../shared/project-library/adapter";
import { digest, encode, LibraryError } from "../../shared/project-library/format";

export const SVG_IMPORTS_DIR = "imports";
export const STAGED_PLANS_DIR = ".pocketry-plans";
export const MAX_STAGED_PLANS = 32;
export const MAX_STAGED_PLANS_TOTAL_BYTES = 32 * 1024 * 1024;
export const MAX_IMPORT_ENTRIES = 500;
const SVG_IMPORT_NAME = /^[a-zA-Z0-9][a-zA-Z0-9 _.-]{0,120}\.svg$/i;
const STAGED_PLAN_ID = /^plan-[0-9a-f]{64}$/;

export function assertSvgImportName(name: string): void {
  if (!SVG_IMPORT_NAME.test(name) || name.includes("..")) {
    throw new LibraryError("validation", "SVG import reference must be a single .svg filename without paths.");
  }
}

export function assertStagedPlanId(planId: string): void {
  if (!STAGED_PLAN_ID.test(planId)) {
    throw new LibraryError("validation", "Invalid staged plan ID.");
  }
}

function hasCode(error: unknown, code: string): boolean {
  return error instanceof Error && "code" in error && error.code === code;
}

function storageError(error: unknown): Error {
  if (error instanceof LibraryError) return error;
  if (hasCode(error, "EACCES") || hasCode(error, "EPERM") || hasCode(error, "EROFS")) {
    return new LibraryError("permission", "Access to the configured library folder was denied.");
  }
  if (hasCode(error, "ELOOP")) return new LibraryError("corrupt", "A revision entry is a symbolic link.");
  return new LibraryError("storage", "The configured library folder could not be accessed.");
}

export class NodeLibraryFolder implements LibraryFolder {
  private constructor(readonly root: string, private readonly identity: { dev: bigint; ino: bigint }) {}

  /** The root is selected by the process operator, outside any tool arguments. */
  static async connect(root: string): Promise<NodeLibraryFolder> {
    if (!isAbsolute(root)) throw new LibraryError("validation", "Configure an absolute library folder path.");
    try {
      const canonical = await realpath(root);
      const identity = await stat(canonical, { bigint: true });
      if (!identity.isDirectory()) throw new LibraryError("validation", "The library root must be an existing directory.");
      return new NodeLibraryFolder(canonical, identity);
    } catch (error) { throw storageError(error); }
  }

  private async assertRoot(): Promise<void> {
    const current = await lstat(this.root, { bigint: true });
    if (!current.isDirectory() || current.dev !== this.identity.dev || current.ino !== this.identity.ino ||
        await realpath(this.root) !== this.root) {
      throw new LibraryError("permission", "The configured library directory changed. Reconnect before proceeding.");
    }
  }

  async *entries(): AsyncIterable<FolderEntry> {
    try {
      await this.assertRoot();
      const directory = await opendir(this.root);
      for await (const entry of directory) yield { name: entry.name, kind: entry.isFile() ? "file" : "other" };
    } catch (error) { throw storageError(error); }
  }

  private async readEntry(name: string, maxBytes: number) {
    await this.assertRoot();
    return this.readConfinedFile(this.root, this.root, name, maxBytes, () => this.assertRoot());
  }

  async read(name: string, maxBytes: number) {
    assertRevisionBasename(name);
    try { return await this.readEntry(name, maxBytes); }
    catch (error) { throw storageError(error); }
  }

  async publish(name: string, bytes: Uint8Array): Promise<void> {
    assertRevisionBasename(name);
    await this.publishEntry(name, bytes);
  }

  /** Stable files for native edit locks, outside the revision namespace. */
  async projectLockPath(projectId: string): Promise<string> {
    const key = await digest(encode(projectId));
    const directory = join(this.root, ".pocketry-locks");
    const path = join(directory, `${key}.sqlite`);
    try {
      await this.assertRoot();
      await mkdir(directory, { mode: 0o700 }).catch(error => {
        if (!hasCode(error, "EEXIST")) throw error;
      });
      if (!(await lstat(directory)).isDirectory()) {
        throw new LibraryError("corrupt", "The project lock directory must be a regular directory.");
      }
      const entry = await lstat(path).catch(error => {
        if (!hasCode(error, "ENOENT")) throw error;
        return null;
      });
      if (entry && (!entry.isFile() || entry.nlink !== 1 || entry.size !== 0)) {
        throw new LibraryError("corrupt", "A project lock file was replaced. It must be an empty regular file.", { projectId });
      }
      // Lock databases stay empty on disk. SQLite should have no side files to recover.
      for (const suffix of ["-journal", "-wal", "-shm"]) {
        const extra = await lstat(path + suffix).catch(error => {
          if (!hasCode(error, "ENOENT")) throw error;
          return null;
        });
        if (extra) throw new LibraryError("corrupt", "Unexpected project lock database files.", { projectId });
      }
      return path;
    } catch (error) { throw storageError(error); }
  }

  /** Artifact IDs are generated by the service. The same namespace and root
   * confinement apply even though artifacts never participate in the journal. */
  async publishArtifact(extension: "stl" | "3mf" | "pocketry.json", bytes: Uint8Array): Promise<string> {
    if (extension !== "stl" && extension !== "3mf" && extension !== "pocketry.json") throw new TypeError("Invalid artifact format.");
    const name = `pocketry-export-${randomUUID()}.${extension}`;
    await this.publishEntry(name, bytes).catch(error => {
      throw error instanceof PublicationRejected ? error.cause : error;
    });
    return join(this.root, name);
  }

  private async withVerifiedSubdir<T>(
    subdir: string,
    create: boolean,
    run: (dir: { path: string; basePath: string; assert(): Promise<void> } | null) => Promise<T>,
  ): Promise<T> {
    await this.assertRoot();
    const directory = join(this.root, subdir);
    if (create) {
      await mkdir(directory, { mode: 0o700 }).catch(error => {
        if (!hasCode(error, "EEXIST")) throw error;
      });
    }
    let handle: FileHandle | null = null;
    try {
      let identity: { dev: bigint; ino: bigint };
      if (process.platform !== "win32") {
        try {
          handle = await open(directory, constants.O_RDONLY | (constants.O_DIRECTORY ?? 0) | (constants.O_NOFOLLOW ?? 0));
        } catch (error) {
          if (!create && hasCode(error, "ENOENT")) return await run(null);
          if (hasCode(error, "ELOOP") || hasCode(error, "ENOTDIR")) {
            throw new LibraryError("corrupt", `The ${subdir} directory must be a regular directory inside the library root.`);
          }
          throw error;
        }
        const opened = await handle.stat({ bigint: true });
        if (!opened.isDirectory()) {
          throw new LibraryError("corrupt", `The ${subdir} directory must be a regular directory inside the library root.`);
        }
        identity = { dev: opened.dev, ino: opened.ino };
      } else {
        const info = await lstat(directory, { bigint: true }).catch(error => {
          if (!create && hasCode(error, "ENOENT")) return null;
          throw error;
        });
        if (!info) return await run(null);
        if (!info.isDirectory()) {
          throw new LibraryError("corrupt", `The ${subdir} directory must be a regular directory inside the library root.`);
        }
        identity = { dev: info.dev, ino: info.ino };
      }

      const assert = async () => {
        await this.assertRoot();
        const current = await lstat(directory, { bigint: true }).catch(error => {
          if (hasCode(error, "ENOENT")) {
            throw new LibraryError("permission", `The ${subdir} directory changed while being accessed.`);
          }
          throw error;
        });
        if (!current.isDirectory() || current.dev !== identity.dev || current.ino !== identity.ino ||
            await realpath(directory) !== directory) {
          throw new LibraryError("corrupt", `The ${subdir} directory must be a regular directory inside the library root.`);
        }
      };
      await assert();

      let basePath = directory;
      if (handle && process.platform === "linux") {
        const fdPath = `/proc/self/fd/${handle.fd}`;
        const fdStat = await stat(fdPath, { bigint: true }).catch(() => null);
        if (fdStat && fdStat.isDirectory() && fdStat.dev === identity.dev && fdStat.ino === identity.ino) {
          basePath = fdPath;
        }
      }
      return await run({ path: directory, basePath, assert });
    } finally {
      await handle?.close().catch(() => {});
    }
  }

  private async readConfinedFile(
    basePath: string,
    logicalDirectory: string,
    name: string,
    maxBytes: number,
    assertDir: () => Promise<void>,
  ) {
    await assertDir();
    const path = join(basePath, name);
    const logicalPath = join(logicalDirectory, name);
    const entry = await lstat(path).catch(error => {
      if (hasCode(error, "ENOENT")) return null;
      throw error;
    });
    if (!entry) return null;
    if (!entry.isFile() || entry.nlink !== 1) {
      throw new LibraryError("corrupt", "Library entries must be regular files without links.", { file: name });
    }
    if (entry.size > maxBytes) throw new LibraryError("resource-limit", "A folder entry exceeds the byte limit.", { file: name });
    const file = await open(path, constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0) | (constants.O_NONBLOCK ?? 0));
    try {
      await assertDir();
      const actual = await file.stat();
      if (!actual.isFile() || actual.nlink !== 1 || actual.ino !== entry.ino || actual.dev !== entry.dev) {
        throw new LibraryError("storage", "A folder entry changed while being opened.", { file: name });
      }
      if (await realpath(logicalPath) !== logicalPath) {
        throw new LibraryError("corrupt", "Library entries must reside directly inside the verified directory.", { file: name });
      }
      if (actual.size > maxBytes) throw new LibraryError("resource-limit", "A folder entry exceeds the byte limit.", { file: name });
      const bytes = Buffer.alloc(actual.size);
      let offset = 0;
      while (offset < bytes.length) {
        const { bytesRead } = await file.read(bytes, offset, bytes.length - offset, offset);
        if (!bytesRead) throw new LibraryError("storage", "A folder entry changed while being read.", { file: name });
        offset += bytesRead;
      }
      return { bytes, modifiedAt: actual.mtimeMs };
    } finally { await file.close(); }
  }

  /** List single-segment .svg files inside `<root>/imports/`. */
  async listSvgImports(): Promise<{ imports: { name: string; bytes: number }[]; truncated: boolean }> {
    try {
      return await this.withVerifiedSubdir(SVG_IMPORTS_DIR, false, async dir => {
        if (!dir) return { imports: [], truncated: false };
        const found: { name: string; bytes: number }[] = [];
        let scanned = 0;
        let truncated = false;
        for await (const entry of await opendir(dir.basePath)) {
          if (++scanned > MAX_IMPORT_ENTRIES) { truncated = true; break; }
          if (!SVG_IMPORT_NAME.test(entry.name) || entry.name.includes("..")) continue;
          await dir.assert();
          const info = await lstat(join(dir.basePath, entry.name)).catch(() => null);
          if (!info || !info.isFile() || info.nlink !== 1) continue;
          found.push({ name: entry.name, bytes: info.size });
        }
        return { imports: found.sort((a, b) => a.name.localeCompare(b.name)), truncated };
      });
    } catch (error) { throw storageError(error); }
  }

  /** Read one confined .svg file from `<root>/imports/`. */
  async readSvgImport(name: string, maxBytes: number): Promise<string> {
    assertSvgImportName(name);
    try {
      return await this.withVerifiedSubdir(SVG_IMPORTS_DIR, false, async dir => {
        if (!dir) throw new LibraryError("not-found", "SVG import not found.", { svgRef: name });
        const loaded = await this.readConfinedFile(dir.basePath, dir.path, name, maxBytes, dir.assert);
        if (!loaded) throw new LibraryError("not-found", "SVG import not found.", { svgRef: name });
        return loaded.bytes.toString("utf8");
      });
    } catch (error) { throw storageError(error); }
  }

  /** Persist a content-addressed staged plan for zero-echo `import_project` handoff. */
  async savePlan(planId: string, bytes: Uint8Array): Promise<void> {
    assertStagedPlanId(planId);
    const filename = `${planId}.json`;
    try {
      await this.withVerifiedSubdir(STAGED_PLANS_DIR, true, async dir => {
        const verified = dir!;
        const destination = join(verified.basePath, filename);
        const existing = await this.readConfinedFile(verified.basePath, verified.path, filename, bytes.byteLength, verified.assert);
        if (existing) {
          if (existing.bytes.equals(bytes)) return;
          throw new LibraryError("corrupt", "The staged plan destination already contains different bytes.", { planId });
        }
        const stagingName = `.incomplete-${randomUUID()}`;
        const staging = join(verified.basePath, stagingName);
        let staged = false;
        try {
          await verified.assert();
          const file = await open(staging, "wx", 0o600);
          staged = true;
          try { await file.writeFile(bytes); }
          finally { await file.close(); }
          await verified.assert();
          await rename(staging, destination);
          staged = false;
        } finally {
          if (staged) await verified.assert().then(() => unlink(staging)).catch(() => {});
        }
        await this.pruneStagedPlans(verified, filename);
      });
    } catch (error) { throw storageError(error); }
  }

  /** Read and integrity-check a previously staged plan by content-addressed `planId`. */
  async readPlan(planId: string, maxBytes: number): Promise<Uint8Array | null> {
    assertStagedPlanId(planId);
    try {
      return await this.withVerifiedSubdir(STAGED_PLANS_DIR, false, async dir => {
        if (!dir) return null;
        const loaded = await this.readConfinedFile(dir.basePath, dir.path, `${planId}.json`, maxBytes, dir.assert);
        if (!loaded) return null;
        const bytes = new Uint8Array(loaded.bytes);
        if (`plan-${await digest(bytes)}` !== planId) {
          throw new LibraryError("corrupt", "Staged plan content does not match its planId.", { planId });
        }
        return bytes;
      });
    } catch (error) { throw storageError(error); }
  }

  private async pruneStagedPlans(
    dir: { path: string; basePath: string; assert(): Promise<void> },
    keepFilename: string,
  ): Promise<void> {
    await dir.assert();
    const entries: { name: string; mtimeMs: number; size: number }[] = [];
    for await (const entry of await opendir(dir.basePath)) {
      if (!entry.name.endsWith(".json") || !STAGED_PLAN_ID.test(entry.name.slice(0, -5))) continue;
      await dir.assert();
      const info = await lstat(join(dir.basePath, entry.name)).catch(() => null);
      if (!info || !info.isFile() || info.nlink !== 1) continue;
      entries.push({ name: entry.name, mtimeMs: info.mtimeMs, size: info.size });
    }
    entries.sort((a, b) => b.mtimeMs - a.mtimeMs || a.name.localeCompare(b.name));
    let retainedCount = 0;
    let retainedBytes = 0;
    const victims: string[] = [];
    for (const entry of entries) {
      const mustKeep = entry.name === keepFilename;
      if (mustKeep || (retainedCount < MAX_STAGED_PLANS && retainedBytes + entry.size <= MAX_STAGED_PLANS_TOTAL_BYTES)) {
        retainedCount++;
        retainedBytes += entry.size;
      } else {
        victims.push(entry.name);
      }
    }
    for (const name of victims) {
      await dir.assert();
      const victimPath = join(dir.basePath, name);
      const info = await lstat(victimPath).catch(() => null);
      if (!info || !info.isFile() || info.nlink !== 1) continue;
      await unlink(victimPath).catch(error => {
        if (!hasCode(error, "ENOENT")) throw error;
      });
    }
  }

  private async publishEntry(name: string, bytes: Uint8Array): Promise<void> {
    const staging = join(this.root, `.pocketry-incomplete-${randomUUID()}`);
    let staged = false;
    let publishing = false;
    try {
      const existing = await this.readEntry(name, bytes.byteLength);
      if (existing?.bytes.byteLength) {
        if (existing.bytes.equals(bytes)) return;
        throw new LibraryError("corrupt", "The publication destination already contains different bytes.", { file: name });
      }
      const file = await open(staging, "wx", 0o600);
      staged = true;
      try {
        await file.writeFile(bytes);
        await file.sync();
      } finally { await file.close(); }
      await this.assertRoot();
      // An equivalent concurrent publication may already have filled the
      // destination. Its bytes are identical under the journal's naming rule.
      publishing = true;
      await rename(staging, join(this.root, name));
      staged = false;
      // Windows does not expose portable directory fsync through Node.
      if (process.platform !== "win32") {
        const directory = await open(this.root, constants.O_RDONLY | constants.O_DIRECTORY | (constants.O_NOFOLLOW ?? 0));
        try { await directory.sync(); }
        finally { await directory.close(); }
      }
    } catch (error) {
      const cause = storageError(error);
      throw publishing ? cause : new PublicationRejected(cause);
    }
    finally {
      if (staged) await this.assertRoot().then(() => rm(staging, { force: true })).catch(() => {});
    }
  }
}
