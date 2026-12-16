import { randomUUID } from "node:crypto";
import { constants } from "node:fs";
import { link, lstat, mkdir, open, opendir, realpath, rename, rm, stat, unlink } from "node:fs/promises";
import { createRequire } from "node:module";
import { basename, dirname, isAbsolute, join } from "node:path";
import { assertRevisionBasename, PublicationRejected, type FolderEntry, type LibraryFolder } from "../../shared/project-library/adapter";
import { digest, encode, FOLDER_LIMITS, LibraryError } from "../../shared/project-library/format";
import {
  inspectPhotoDimensions,
  TRACE_PHOTO_MAX_BYTES,
  type PhotoHeaderInfo,
} from "../automation/photo-codec";

type LockDatabase = { exec(sql: string): void; close(): void };
type OpenLockDatabase = new (path: string, options: { timeout: number }) => LockDatabase;
const sqlite = createRequire(import.meta.url)("node:sqlite") as {
  Database?: OpenLockDatabase;
  DatabaseSync: OpenLockDatabase;
};
const LockDatabaseCtor = sqlite.Database ?? sqlite.DatabaseSync;
const SQLITE_BUSY = 5;
const SQLITE_READONLY = 8;
const STAGED_PLAN_LOCK_WAIT_MS = 5_000;

export const STAGED_PLAN_PREFIX = "pocketry-";
export const MAX_STAGED_PLANS = 32;
export const MAX_STAGED_PLANS_TOTAL_BYTES = 32 * 1024 * 1024;
export const OVERLAY_CACHE_DIR = ".pocketry-cache";
export const OVERLAY_CACHE_SUBDIR = "overlays";
export const MAX_CACHED_OVERLAYS = 32;
export const MAX_CACHED_OVERLAYS_TOTAL_BYTES = 32 * 1024 * 1024;
export const MAX_IMPORT_ENTRIES = 500;
const MAX_EXPORT_SLUG = 48;
const OPTIONAL_EXPORT_SLUG = `(?:[a-z0-9](?:[a-z0-9-]{0,${MAX_EXPORT_SLUG - 2}}[a-z0-9])?-)?`;
const SVG_IMPORT_NAME = /^[a-zA-Z0-9][a-zA-Z0-9 _.-]{0,120}\.[sS][vV][gG]$/;
const EXPORTED_SVG_ARTIFACT = new RegExp(
  `^pocketry-export-${OPTIONAL_EXPORT_SLUG}[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\\.svg$`,
  "i",
);
const PHOTO_IMPORT_NAME = /^[a-zA-Z0-9][a-zA-Z0-9 _.-]{0,120}\.(?:jpe?g|png|webp)$/i;
const EXPORTED_PHOTO_ARTIFACT = new RegExp(
  `^pocketry-export-${OPTIONAL_EXPORT_SLUG}[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\\.(?:png|jpe?g)$`,
  "i",
);
const EXPORTED_ANY_ARTIFACT = new RegExp(
  `^pocketry-export-${OPTIONAL_EXPORT_SLUG}[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\\.(?:stl|3mf|svg|pocketry\\.json|png|jpe?g)$`,
  "i",
);

export interface ArtifactLabel {
  name?: string;
  formatTag?: string;
}

function slugPart(label: string | undefined, limit: number): string {
  if (!label) return "";
  return label
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, limit)
    .replace(/-+$/g, "");
}

/** Keep the format visible even when the project name fills the filename budget. */
function artifactSlug(label?: ArtifactLabel): string {
  const tag = slugPart(label?.formatTag, MAX_EXPORT_SLUG);
  const available = MAX_EXPORT_SLUG - (tag ? tag.length + 1 : 0);
  const name = available > 0 ? slugPart(label?.name, available) : "";
  return [name, tag].filter(Boolean).join("-");
}

const CACHED_OVERLAY_ARTIFACT = /^pocketry-overlay-[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\.(?:png|jpe?g)$/i;
const RESERVED_PREFIX = /^pocketry-/i;
const WINDOWS_RESERVED_DEVICE_NAME = /^(?:CON|PRN|AUX|NUL|COM[1-9]|LPT[1-9])$/i;
const STAGED_PLAN_ID = /^plan-[0-9a-f]{64}$/;
const STAGED_PLAN_FILE = /^pocketry-plan-[0-9a-f]{64}\.json$/;

function isWindowsReservedName(name: string): boolean {
  const dot = name.indexOf(".");
  const base = (dot >= 0 ? name.slice(0, dot) : name).replace(/ +$/, "");
  return WINDOWS_RESERVED_DEVICE_NAME.test(base);
}

function safeIsoTimestamp(mtimeMs: number): string {
  return Number.isFinite(mtimeMs) ? new Date(mtimeMs).toISOString() : new Date(0).toISOString();
}

export function stagedPlanFilename(planId: string): string {
  assertStagedPlanId(planId);
  return `${STAGED_PLAN_PREFIX}${planId}.json`;
}

export function assertSvgImportName(name: string): void {
  if (!SVG_IMPORT_NAME.test(name) || name.includes("..") || isWindowsReservedName(name)) {
    throw new LibraryError("validation", "SVG import reference must be a single .svg filename without paths or reserved device names.");
  }
}

export function assertPhotoImportName(name: string): void {
  if (!PHOTO_IMPORT_NAME.test(name) || name.includes("..") || isWindowsReservedName(name)) {
    throw new LibraryError("validation", "Photo reference must be a single .jpg, .jpeg, .png, or .webp filename without paths or reserved device names.");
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

function isAbortError(error: unknown): boolean {
  return error instanceof Error && error.name === "AbortError";
}

function createAbortError(): Error {
  const error = new Error("The staged plan save was cancelled.");
  error.name = "AbortError";
  return error;
}

function throwIfAborted(signal?: AbortSignal): void {
  if (signal?.aborted) throw createAbortError();
}

function sleepWithSignal(ms: number, signal?: AbortSignal): Promise<void> {
  throwIfAborted(signal);
  return new Promise((resolve, reject) => {
    const onAbort = () => {
      clearTimeout(timer);
      reject(createAbortError());
    };
    const timer = setTimeout(() => {
      signal?.removeEventListener("abort", onAbort);
      resolve();
    }, ms);
    signal?.addEventListener("abort", onAbort, { once: true });
  });
}

function storageError(error: unknown): Error {
  if (error instanceof LibraryError) return error;
  if (hasCode(error, "EACCES") || hasCode(error, "EPERM") || hasCode(error, "EROFS")) {
    return new LibraryError("permission", "Access to the configured library folder was denied.");
  }
  if (hasCode(error, "ELOOP")) return new LibraryError("corrupt", "A revision entry is a symbolic link.");
  return new LibraryError("storage", "The configured library folder could not be accessed.");
}

export interface StagedPlanLimits {
  maxPlans?: number;
  maxTotalBytes?: number;
  maxScanEntries?: number;
}

export interface OverlayCacheLimits {
  maxOverlays?: number;
  maxTotalBytes?: number;
  maxScanEntries?: number;
}

interface ResolvedStagedPlanLimits {
  maxPlans: number;
  maxTotalBytes: number;
  maxScanEntries: number;
}

interface ResolvedOverlayCacheLimits {
  maxOverlays: number;
  maxTotalBytes: number;
  maxScanEntries: number;
}

function resolveStagedPlanLimits(limits?: StagedPlanLimits): ResolvedStagedPlanLimits {
  const maxPlans = limits?.maxPlans ?? MAX_STAGED_PLANS;
  const maxTotalBytes = limits?.maxTotalBytes ?? MAX_STAGED_PLANS_TOTAL_BYTES;
  const maxScanEntries = limits?.maxScanEntries ?? FOLDER_LIMITS.entries;
  if (!Number.isInteger(maxPlans) || maxPlans < 1) {
    throw new LibraryError("validation", "Staged plan count limit must be a positive integer.");
  }
  if (!Number.isInteger(maxTotalBytes) || maxTotalBytes < 1) {
    throw new LibraryError("validation", "Staged plan byte limit must be a positive integer.");
  }
  if (!Number.isInteger(maxScanEntries) || maxScanEntries < 1) {
    throw new LibraryError("validation", "Staged plan scan limit must be a positive integer.");
  }
  return { maxPlans, maxTotalBytes, maxScanEntries };
}

function resolveOverlayCacheLimits(limits?: OverlayCacheLimits): ResolvedOverlayCacheLimits {
  const maxOverlays = limits?.maxOverlays ?? MAX_CACHED_OVERLAYS;
  const maxTotalBytes = limits?.maxTotalBytes ?? MAX_CACHED_OVERLAYS_TOTAL_BYTES;
  const maxScanEntries = limits?.maxScanEntries ?? FOLDER_LIMITS.entries;
  if (!Number.isInteger(maxOverlays) || maxOverlays < 1) {
    throw new LibraryError("validation", "Overlay cache count limit must be a positive integer.");
  }
  if (!Number.isInteger(maxTotalBytes) || maxTotalBytes < 1) {
    throw new LibraryError("validation", "Overlay cache byte limit must be a positive integer.");
  }
  if (!Number.isInteger(maxScanEntries) || maxScanEntries < 1) {
    throw new LibraryError("validation", "Overlay cache scan limit must be a positive integer.");
  }
  return { maxOverlays, maxTotalBytes, maxScanEntries };
}

export class NodeLibraryFolder implements LibraryFolder {
  private constructor(
    readonly root: string,
    private readonly identity: { dev: bigint; ino: bigint },
    private readonly stagedPlanLimits: ResolvedStagedPlanLimits,
    private readonly overlayCacheLimits: ResolvedOverlayCacheLimits,
  ) {}

  /** The root is selected by the process operator, outside any tool arguments. */
  static async connect(
    root: string,
    options?: { stagedPlanLimits?: StagedPlanLimits; overlayCacheLimits?: OverlayCacheLimits },
  ): Promise<NodeLibraryFolder> {
    if (!isAbsolute(root)) throw new LibraryError("validation", "Configure an absolute library folder path.");
    const stagedPlanLimits = resolveStagedPlanLimits(options?.stagedPlanLimits);
    const overlayCacheLimits = resolveOverlayCacheLimits(options?.overlayCacheLimits);
    try {
      const canonical = await realpath(root);
      const identity = await stat(canonical, { bigint: true });
      if (!identity.isDirectory()) throw new LibraryError("validation", "The library root must be an existing directory.");
      return new NodeLibraryFolder(canonical, identity, stagedPlanLimits, overlayCacheLimits);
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
    return this.readRootFile(name, maxBytes);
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
  async publishArtifact(
    extension: "stl" | "3mf" | "svg" | "pocketry.json" | "png" | "jpg",
    bytes: Uint8Array,
    label?: ArtifactLabel,
  ): Promise<string> {
    if (
      extension !== "stl" &&
      extension !== "3mf" &&
      extension !== "svg" &&
      extension !== "pocketry.json" &&
      extension !== "png" &&
      extension !== "jpg"
    ) {
      throw new TypeError("Invalid artifact format.");
    }
    const slug = artifactSlug(label);
    const name = slug
      ? `pocketry-export-${slug}-${randomUUID()}.${extension}`
      : `pocketry-export-${randomUUID()}.${extension}`;
    await this.publishEntry(name, bytes).catch(error => {
      throw error instanceof PublicationRejected ? error.cause : error;
    });
    return join(this.root, name);
  }

  /** Persist a diagnostic overlay image in `.pocketry-cache/overlays/` with bounded retention. */
  async publishOverlay(
    extension: "png" | "jpg",
    bytes: Uint8Array,
    signal?: AbortSignal,
  ): Promise<string> {
    if (extension !== "png" && extension !== "jpg") {
      throw new TypeError("Invalid overlay format.");
    }
    const name = `pocketry-overlay-${randomUUID()}.${extension}`;
    let stagingPath: string | null = null;
    try {
      throwIfAborted(signal);
      if (bytes.byteLength > this.overlayCacheLimits.maxTotalBytes) {
        throw new LibraryError("resource-limit", "The diagnostic overlay exceeds the overlay cache byte limit.");
      }
      return await this.withOverlayCacheLock(async () => {
        throwIfAborted(signal);
        const overlayDir = await this.ensureOverlayCacheDir();
        const existing = await this.scanOverlayCache(overlayDir);
        const destination = join(overlayDir, name);
        const staging = join(overlayDir, `.pocketry-overlay-incomplete-${randomUUID()}`);
        throwIfAborted(signal);
        const file = await open(
          staging,
          constants.O_WRONLY | constants.O_CREAT | constants.O_EXCL | (constants.O_NOFOLLOW ?? 0),
          0o600,
        );
        stagingPath = staging;
        try { await file.writeFile(bytes); }
        finally { await file.close(); }
        await this.assertOverlayCacheDir();
        throwIfAborted(signal);
        await rename(staging, destination);
        stagingPath = null;
        const victims = this.selectOverlayCacheVictims(existing, name, bytes.byteLength);
        await this.deleteCachedOverlays(overlayDir, victims);
        return destination;
      }, signal);
    } catch (error) {
      if (isAbortError(error)) throw error;
      throw storageError(error);
    } finally {
      if (stagingPath) {
        await this.assertOverlayCacheDir()
          .then(() => unlink(stagingPath!))
          .catch(() => {});
      }
    }
  }

  /** Remove one UUID-named generated artifact inside the verified library root or overlay cache (best-effort cleanup). */
  async removeArtifact(artifactPath: string): Promise<void> {
    const name = basename(artifactPath);
    const parent = dirname(artifactPath);
    const overlayDir = join(this.root, OVERLAY_CACHE_DIR, OVERLAY_CACHE_SUBDIR);
    const isRootArtifact = parent === this.root && EXPORTED_ANY_ARTIFACT.test(name);
    const isCachedOverlay = parent === overlayDir && CACHED_OVERLAY_ARTIFACT.test(name);
    if (!isRootArtifact && !isCachedOverlay) {
      throw new LibraryError("validation", "Refused to remove a non-artifact path.");
    }
    try {
      if (isCachedOverlay) {
        await this.assertOverlayCacheDir();
      } else {
        await this.assertRoot();
      }
      const target = join(parent, name);
      const info = await lstat(target, { bigint: true }).catch(error => {
        if (hasCode(error, "ENOENT")) return null;
        throw error;
      });
      if (!info || !info.isFile() || info.nlink !== 1n) return;
      await unlink(target).catch(error => {
        if (!hasCode(error, "ENOENT")) throw error;
      });
    } catch (error) { throw storageError(error); }
  }

  /** Read one single-segment regular file directly inside `this.root` with no intermediate subdirectory. */
  private async readRootFile(name: string, maxBytes: number) {
    await this.assertRoot();
    const path = join(this.root, name);
    const entry = await lstat(path, { bigint: true }).catch(error => {
      if (hasCode(error, "ENOENT")) return null;
      throw error;
    });
    if (!entry) return null;
    if (!entry.isFile() || entry.nlink !== 1n) {
      throw new LibraryError("corrupt", "Library entries must be regular files without links.", { file: name });
    }
    if (entry.size > BigInt(maxBytes)) throw new LibraryError("resource-limit", "A folder entry exceeds the byte limit.", { file: name });
    const file = await open(path, constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0) | (constants.O_NONBLOCK ?? 0));
    try {
      await this.assertRoot();
      const actual = await file.stat({ bigint: true });
      if (!actual.isFile() || actual.nlink !== 1n || actual.ino !== entry.ino || actual.dev !== entry.dev) {
        throw new LibraryError("storage", "A folder entry changed while being opened.", { file: name });
      }
      if (actual.size > BigInt(maxBytes)) throw new LibraryError("resource-limit", "A folder entry exceeds the byte limit.", { file: name });
      const bytes = Buffer.alloc(Number(actual.size));
      let offset = 0;
      while (offset < bytes.length) {
        const { bytesRead } = await file.read(bytes, offset, bytes.length - offset, offset);
        if (!bytesRead) throw new LibraryError("storage", "A folder entry changed while being read.", { file: name });
        offset += bytesRead;
      }
      return { bytes, modifiedAt: Number(actual.mtimeMs) };
    } finally { await file.close(); }
  }

  /** List single-segment `.svg` files directly inside the verified library root. */
  async listSvgImports(): Promise<{ imports: { name: string; bytes: number }[]; truncated: boolean }> {
    try {
      await this.assertRoot();
      const found: { name: string; bytes: number }[] = [];
      let scanned = 0;
      let truncated = false;
      for await (const entry of await opendir(this.root)) {
        if (++scanned > FOLDER_LIMITS.entries) { truncated = true; break; }
        if (
          !SVG_IMPORT_NAME.test(entry.name) ||
          entry.name.includes("..") ||
          isWindowsReservedName(entry.name) ||
          EXPORTED_SVG_ARTIFACT.test(entry.name)
        ) continue;
        if (found.length >= MAX_IMPORT_ENTRIES) { truncated = true; break; }
        await this.assertRoot();
        const info = await lstat(join(this.root, entry.name)).catch(() => null);
        if (!info || !info.isFile() || info.nlink !== 1) continue;
        found.push({ name: entry.name, bytes: info.size });
      }
      return { imports: found.sort((a, b) => a.name.localeCompare(b.name)), truncated };
    } catch (error) { throw storageError(error); }
  }

  /** Check whether a single-segment `.svg` filename already exists directly inside the verified library root. */
  async svgImportExists(name: string): Promise<boolean> {
    assertSvgImportName(name);
    if (RESERVED_PREFIX.test(name)) {
      throw new LibraryError("validation", "Saved SVG filename must not start with the reserved pocketry- prefix.");
    }
    try {
      await this.assertRoot();
      const existing = await lstat(join(this.root, name)).catch(error => {
        if (hasCode(error, "ENOENT")) return null;
        throw error;
      });
      return existing !== null;
    } catch (error) { throw storageError(error); }
  }

  /** Read one single-segment `.svg` file directly inside the verified library root as raw bytes. */
  async readSvgImport(name: string, maxBytes: number): Promise<Uint8Array> {
    assertSvgImportName(name);
    try {
      const loaded = await this.readRootFile(name, maxBytes);
      if (!loaded) throw new LibraryError("not-found", "SVG import not found.", { svgRef: name });
      return new Uint8Array(loaded.bytes);
    } catch (error) { throw storageError(error); }
  }

  /** Write a new single-segment `.svg` file directly inside the verified library root, refusing overwrites atomically. */
  async writeSvgImport(name: string, bytes: Uint8Array, maxBytes = 2 * 1024 * 1024): Promise<string> {
    assertSvgImportName(name);
    if (RESERVED_PREFIX.test(name)) {
      throw new LibraryError("validation", "Saved SVG filename must not start with the reserved pocketry- prefix.");
    }
    if (bytes.byteLength === 0 || bytes.byteLength > maxBytes) {
      throw new LibraryError("resource-limit", `Saved SVG exceeds the ${maxBytes} byte limit.`);
    }
    const destination = join(this.root, name);
    const staging = join(this.root, `.pocketry-svg-incomplete-${randomUUID()}`);
    let staged = false;
    try {
      await this.assertRoot();
      const stagingFile = await open(
        staging,
        constants.O_WRONLY | constants.O_CREAT | constants.O_EXCL | (constants.O_NOFOLLOW ?? 0),
        0o600,
      );
      staged = true;
      try {
        await stagingFile.writeFile(bytes);
        await stagingFile.sync();
      } finally {
        await stagingFile.close();
      }
      await this.assertRoot();
      try {
        await link(staging, destination);
      } catch (linkError) {
        if (hasCode(linkError, "EEXIST")) {
          throw new LibraryError(
            "conflict",
            `An SVG file named "${name}" already exists in the library folder. Choose a different saveSvgName.`,
            { svgRef: name },
          );
        }
        // Fallback for filesystems without hardlink support (e.g. FAT/exFAT): exclusive create + post-open root check.
        if (hasCode(linkError, "EPERM") || hasCode(linkError, "ENOTSUP") || hasCode(linkError, "EXDEV")) {
          let openedIno: bigint | null = null;
          let openedDev: bigint | null = null;
          try {
            const direct = await open(
              destination,
              constants.O_WRONLY | constants.O_CREAT | constants.O_EXCL | (constants.O_NOFOLLOW ?? 0),
              0o600,
            );
            try {
              const directStat = await direct.stat({ bigint: true });
              openedIno = directStat.ino;
              openedDev = directStat.dev;
              await this.assertRoot();
              await direct.writeFile(bytes);
              await direct.sync();
            } finally {
              await direct.close();
            }
          } catch (directError) {
            if (openedIno !== null && openedDev !== null) {
              await this.assertRoot().then(async () => {
                const current = await lstat(destination, { bigint: true }).catch(() => null);
                if (current && current.ino === openedIno && current.dev === openedDev) {
                  await unlink(destination);
                }
              }).catch(() => {});
            }
            if (hasCode(directError, "EEXIST")) {
              throw new LibraryError(
                "conflict",
                `An SVG file named "${name}" already exists in the library folder. Choose a different saveSvgName.`,
                { svgRef: name },
              );
            }
            throw directError;
          }
        } else {
          throw linkError;
        }
      }
      if (process.platform !== "win32") {
        const directory = await open(this.root, constants.O_RDONLY | constants.O_DIRECTORY | (constants.O_NOFOLLOW ?? 0));
        try { await directory.sync(); }
        finally { await directory.close(); }
      }
      return destination;
    } catch (error) {
      throw storageError(error);
    } finally {
      if (staged) {
        await this.assertRoot().then(() => unlink(staging)).catch(() => {});
      }
    }
  }

  /**
   * Atomically replace an existing single-segment `.svg` file directly inside the verified library root
   * only when its current SHA-256 digest matches `expectedSha256` (compare-and-swap), serialized across
   * Pocketry processes via a folder lock so concurrent replacements cannot overwrite one another.
   */
  async replaceSvgImport(
    name: string,
    expectedSha256: string,
    bytes: Uint8Array,
    maxBytes = 2 * 1024 * 1024,
    signal?: AbortSignal,
  ): Promise<string> {
    assertSvgImportName(name);
    if (RESERVED_PREFIX.test(name)) {
      throw new LibraryError("validation", "Saved SVG filename must not start with the reserved pocketry- prefix.");
    }
    if (!/^[0-9a-f]{64}$/i.test(expectedSha256)) {
      throw new LibraryError("validation", "expectedSha256 must be a 64-character hex SHA-256 digest.");
    }
    if (bytes.byteLength === 0 || bytes.byteLength > maxBytes) {
      throw new LibraryError("resource-limit", `Saved SVG exceeds the ${maxBytes} byte limit.`);
    }
    const destination = join(this.root, name);
    const staging = join(this.root, `.pocketry-svg-incomplete-${randomUUID()}`);
    let staged = false;
    try {
      return await this.withFolderLock("svg-imports.sqlite", "svg_import_lock", "SVG-import", async () => {
        await this.assertRoot();
        const before = await lstat(destination, { bigint: true }).catch(error => {
          if (hasCode(error, "ENOENT")) {
            throw new LibraryError("not-found", `SVG import "${name}" was not found.`, { svgRef: name });
          }
          throw error;
        });
        if (!before.isFile() || before.nlink !== 1n) {
          throw new LibraryError("storage", "Only regular non-hardlinked SVG files can be replaced.", { svgRef: name });
        }
        const existing = await this.readRootFile(name, maxBytes);
        if (!existing) {
          throw new LibraryError("not-found", `SVG import "${name}" was not found.`, { svgRef: name });
        }
        const actualSha256 = await digest(new Uint8Array(existing.bytes));
        if (actualSha256 !== expectedSha256.toLowerCase()) {
          throw new LibraryError(
            "conflict",
            `SVG file "${name}" changed since it was read (digest mismatch). Re-read before replacing.`,
            { svgRef: name, expectedSha256: expectedSha256.toLowerCase(), actualSha256 },
          );
        }
        const stagingFile = await open(
          staging,
          constants.O_WRONLY | constants.O_CREAT | constants.O_EXCL | (constants.O_NOFOLLOW ?? 0),
          0o600,
        );
        staged = true;
        try {
          await stagingFile.writeFile(bytes);
          await stagingFile.sync();
        } finally {
          await stagingFile.close();
        }
        await this.assertRoot();
        const check = await lstat(destination, { bigint: true }).catch(() => null);
        if (
          !check ||
          !check.isFile() ||
          check.nlink !== 1n ||
          check.ino !== before.ino ||
          check.dev !== before.dev ||
          check.mtimeNs !== before.mtimeNs ||
          check.size !== before.size
        ) {
          throw new LibraryError(
            "conflict",
            `SVG file "${name}" changed concurrently before replacement. Re-read before retrying.`,
            { svgRef: name },
          );
        }
        await rename(staging, destination);
        staged = false;
        if (process.platform !== "win32") {
          const directory = await open(this.root, constants.O_RDONLY | constants.O_DIRECTORY | (constants.O_NOFOLLOW ?? 0));
          try { await directory.sync(); }
          finally { await directory.close(); }
        }
        return destination;
      }, signal);
    } catch (error) {
      if (isAbortError(error)) throw error;
      throw storageError(error);
    } finally {
      if (staged) {
        await this.assertRoot().then(() => unlink(staging)).catch(() => {});
      }
    }
  }

  /** List single-segment still photo files directly inside the verified library root (excluding exported overlays). */
  async listPhotos(): Promise<{ photos: { filename: string; bytes: number; modifiedAt: string }[]; truncated: boolean }> {
    try {
      await this.assertRoot();
      const found: { filename: string; bytes: number; modifiedAt: string }[] = [];
      let scanned = 0;
      let truncated = false;
      for await (const entry of await opendir(this.root)) {
        if (++scanned > FOLDER_LIMITS.entries) { truncated = true; break; }
        if (
          !PHOTO_IMPORT_NAME.test(entry.name) ||
          entry.name.includes("..") ||
          isWindowsReservedName(entry.name) ||
          EXPORTED_PHOTO_ARTIFACT.test(entry.name)
        ) continue;
        if (found.length >= MAX_IMPORT_ENTRIES) { truncated = true; break; }
        await this.assertRoot();
        const info = await lstat(join(this.root, entry.name)).catch(() => null);
        if (!info || !info.isFile() || info.nlink !== 1) continue;
        found.push({
          filename: entry.name,
          bytes: info.size,
          modifiedAt: safeIsoTimestamp(info.mtimeMs),
        });
      }
      return { photos: found.sort((a, b) => a.filename.localeCompare(b.filename)), truncated };
    } catch (error) { throw storageError(error); }
  }

  /** Read and pre-decode-validate one single-segment photo directly inside the verified library root. */
  async readPhoto(
    name: string,
    maxBytes = TRACE_PHOTO_MAX_BYTES,
  ): Promise<{ bytes: Uint8Array; modifiedAt: string; header: PhotoHeaderInfo }> {
    assertPhotoImportName(name);
    if (EXPORTED_PHOTO_ARTIFACT.test(name)) {
      throw new LibraryError("validation", "Cannot trace a generated Pocketry export overlay; select a source photo instead.");
    }
    try {
      const loaded = await this.readRootFile(name, maxBytes);
      if (!loaded) throw new LibraryError("not-found", "Photo not found in the library folder.", { photoRef: name });
      const bytes = new Uint8Array(loaded.bytes);
      const header = inspectPhotoDimensions(bytes);
      return {
        bytes,
        modifiedAt: safeIsoTimestamp(loaded.modifiedAt),
        header,
      };
    } catch (error) { throw storageError(error); }
  }

  /** Persist a content-addressed staged plan directly in the verified library root (`pocketry-plan-<sha256>.json`). */
  async savePlan(planId: string, bytes: Uint8Array, signal?: AbortSignal): Promise<void> {
    const filename = stagedPlanFilename(planId);
    const destination = join(this.root, filename);
    const staging = join(this.root, `.pocketry-plan-incomplete-${randomUUID()}`);
    let staged = false;
    try {
      throwIfAborted(signal);
      if (bytes.byteLength > this.stagedPlanLimits.maxTotalBytes) {
        throw new LibraryError("resource-limit", "The staged plan exceeds the staged plan byte limit.", { planId });
      }
      // Fail closed on an already-over-limit directory before creating the lock directory.
      const preExisting = await this.readRootFile(filename, bytes.byteLength);
      if (preExisting && !preExisting.bytes.equals(bytes)) {
        throw new LibraryError("corrupt", "The staged plan destination already contains different bytes.", { planId });
      }
      const preScan = await this.scanStagedPlans();
      const preVictims = this.selectStagedPlanVictims(preScan.entries, filename, bytes.byteLength);
      // An idempotent retry of an already-persisted plan with nothing to prune does not need
      // to create `.pocketry-locks`, keeping a library at the entry limit readable and untouched.
      if (preExisting && preVictims.length === 0 && !preScan.hasLockDir) {
        throwIfAborted(signal);
        return;
      }
      const lockDirDelta = preScan.hasLockDir ? 0 : 1;
      const prePlanDelta = preExisting ? 0 : 1;
      // Account for `.pocketry-locks` before creating it so a rejected stage never adds an
      // extra entry that pushes a readable library past maxScanEntries.
      if (
        preScan.totalScanned + lockDirDelta > this.stagedPlanLimits.maxScanEntries
        || preScan.totalScanned + lockDirDelta + prePlanDelta - preVictims.length > this.stagedPlanLimits.maxScanEntries
      ) {
        throw new LibraryError(
          "resource-limit",
          "Too many entries in the library folder to safely manage staged plans.",
          { planId },
        );
      }
      throwIfAborted(signal);

      // Hold a folder-wide, cross-process lock from inventory through publication and pruning
      // so concurrent CLI/MCP processes cannot scan the same inventory or evict the same plan.
      await this.withStagedPlanLock(async () => {
        throwIfAborted(signal);
        const existing = await this.readRootFile(filename, bytes.byteLength);
        if (existing && !existing.bytes.equals(bytes)) {
          throw new LibraryError("corrupt", "The staged plan destination already contains different bytes.", { planId });
        }
        const { entries, totalScanned } = await this.scanStagedPlans();
        const victims = this.selectStagedPlanVictims(entries, filename, bytes.byteLength);
        const planDelta = existing ? 0 : 1;
        if (totalScanned + planDelta - victims.length > this.stagedPlanLimits.maxScanEntries) {
          throw new LibraryError(
            "resource-limit",
            "Too many entries in the library folder to safely manage staged plans.",
            { planId },
          );
        }
        // Re-check cancellation right before the first filesystem mutation so a cancelled
        // call never publishes a new plan or evicts another caller's plan.
        throwIfAborted(signal);
        if (!existing) {
          await this.assertRoot();
          throwIfAborted(signal);
          const file = await open(
            staging,
            constants.O_WRONLY | constants.O_CREAT | constants.O_EXCL | (constants.O_NOFOLLOW ?? 0),
            0o600,
          );
          staged = true;
          try { await file.writeFile(bytes); }
          finally { await file.close(); }
          await this.assertRoot();
          throwIfAborted(signal);
          await rename(staging, destination);
          staged = false;
        }
        await this.deleteStagedPlans(victims);
      }, signal);
    } catch (error) {
      if (isAbortError(error)) throw error;
      throw storageError(error);
    }
    finally {
      if (staged) await this.assertRoot().then(() => unlink(staging)).catch(() => {});
    }
  }

  private async folderLockPath(filename: string, label: string): Promise<string> {
    const directory = join(this.root, ".pocketry-locks");
    const path = join(directory, filename);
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
      throw new LibraryError("corrupt", `The ${label} lock file was replaced. It must be an empty regular file.`);
    }
    for (const suffix of ["-journal", "-wal", "-shm"]) {
      const extra = await lstat(path + suffix).catch(error => {
        if (!hasCode(error, "ENOENT")) throw error;
        return null;
      });
      if (extra) throw new LibraryError("corrupt", `Unexpected ${label} lock database files.`);
    }
    return path;
  }

  private async withFolderLock<T>(
    filename: string,
    tableName: string,
    label: string,
    operation: () => Promise<T>,
    signal?: AbortSignal,
  ): Promise<T> {
    const deadline = Date.now() + STAGED_PLAN_LOCK_WAIT_MS;
    let delayMs = 5;
    while (true) {
      throwIfAborted(signal);
      const path = await this.folderLockPath(filename, label);
      throwIfAborted(signal);
      let database: LockDatabase | undefined;
      let release: (() => void) | undefined;
      try {
        const connection = new LockDatabaseCtor(path, { timeout: 0 });
        database = connection;
        connection.exec("PRAGMA journal_mode=MEMORY; PRAGMA cache_spill=OFF; BEGIN IMMEDIATE");
        connection.exec(`CREATE TABLE ${tableName} (held INTEGER)`);
        release = () => connection.close();
      } catch (cause) {
        database?.close();
        const code = cause instanceof Error && "errcode" in cause && typeof cause.errcode === "number"
          ? cause.errcode & 0xff
          : undefined;
        if (code === SQLITE_BUSY) {
          throwIfAborted(signal);
          if (Date.now() < deadline) {
            await sleepWithSignal(delayMs, signal);
            delayMs = Math.min(delayMs * 2, 40);
            continue;
          }
          throw new LibraryError("storage", `Timed out waiting for the ${label} folder lock.`);
        }
        if (code === SQLITE_READONLY) {
          throw new LibraryError("permission", `The ${label} lock file is read-only.`);
        }
        throw new LibraryError("storage", `The ${label} lock could not be opened.`);
      }
      try {
        throwIfAborted(signal);
        return await operation();
      } finally {
        release();
      }
    }
  }

  private withStagedPlanLock<T>(operation: () => Promise<T>, signal?: AbortSignal): Promise<T> {
    return this.withFolderLock("staged-plans.sqlite", "staged_plan_lock", "staged-plan", operation, signal);
  }

  private withOverlayCacheLock<T>(operation: () => Promise<T>, signal?: AbortSignal): Promise<T> {
    return this.withFolderLock("overlay-cache.sqlite", "overlay_cache_lock", "overlay-cache", operation, signal);
  }

  private async assertOverlayCacheDir(): Promise<string> {
    await this.assertRoot();
    const cacheDir = join(this.root, OVERLAY_CACHE_DIR);
    const overlayDir = join(cacheDir, OVERLAY_CACHE_SUBDIR);
    const cacheInfo = await lstat(cacheDir);
    if (!cacheInfo.isDirectory()) {
      throw new LibraryError("corrupt", "The overlay cache directory must be a regular directory.");
    }
    const overlayInfo = await lstat(overlayDir);
    if (!overlayInfo.isDirectory()) {
      throw new LibraryError("corrupt", "The overlay cache directory must be a regular directory.");
    }
    return overlayDir;
  }

  private async ensureOverlayCacheDir(): Promise<string> {
    await this.assertRoot();
    const cacheDir = join(this.root, OVERLAY_CACHE_DIR);
    await mkdir(cacheDir, { mode: 0o700 }).catch(error => {
      if (!hasCode(error, "EEXIST")) throw error;
    });
    if (!(await lstat(cacheDir)).isDirectory()) {
      throw new LibraryError("corrupt", "The overlay cache directory must be a regular directory.");
    }
    const overlayDir = join(cacheDir, OVERLAY_CACHE_SUBDIR);
    await mkdir(overlayDir, { mode: 0o700 }).catch(error => {
      if (!hasCode(error, "EEXIST")) throw error;
    });
    if (!(await lstat(overlayDir)).isDirectory()) {
      throw new LibraryError("corrupt", "The overlay cache directory must be a regular directory.");
    }
    return overlayDir;
  }

  private async scanOverlayCache(overlayDir: string): Promise<{ name: string; mtimeMs: number; size: number }[]> {
    await this.assertOverlayCacheDir();
    const entries: { name: string; mtimeMs: number; size: number }[] = [];
    let totalScanned = 0;
    for await (const entry of await opendir(overlayDir)) {
      if (++totalScanned > this.overlayCacheLimits.maxScanEntries) {
        throw new LibraryError(
          "resource-limit",
          "Too many entries in the overlay cache directory to safely manage diagnostic overlays.",
        );
      }
      if (!CACHED_OVERLAY_ARTIFACT.test(entry.name)) continue;
      await this.assertOverlayCacheDir();
      const info = await lstat(join(overlayDir, entry.name)).catch(() => null);
      if (!info || !info.isFile() || info.nlink !== 1) continue;
      entries.push({ name: entry.name, mtimeMs: info.mtimeMs, size: info.size });
    }
    return entries;
  }

  private selectOverlayCacheVictims(
    entries: readonly { name: string; mtimeMs: number; size: number }[],
    keepFilename: string,
    keepSize: number,
  ): string[] {
    let retainedCount = 1;
    let retainedBytes = keepSize;
    const older = entries
      .filter(entry => entry.name !== keepFilename)
      .sort((a, b) => b.mtimeMs - a.mtimeMs || a.name.localeCompare(b.name));
    const victims: string[] = [];
    for (const entry of older) {
      if (
        retainedCount < this.overlayCacheLimits.maxOverlays
        && retainedBytes + entry.size <= this.overlayCacheLimits.maxTotalBytes
      ) {
        retainedCount++;
        retainedBytes += entry.size;
      } else {
        victims.push(entry.name);
      }
    }
    return victims;
  }

  private async deleteCachedOverlays(overlayDir: string, victims: readonly string[]): Promise<void> {
    for (const name of victims) {
      if (!CACHED_OVERLAY_ARTIFACT.test(name)) continue;
      await this.assertOverlayCacheDir();
      const victimPath = join(overlayDir, name);
      const info = await lstat(victimPath).catch(() => null);
      if (!info || !info.isFile() || info.nlink !== 1) continue;
      await unlink(victimPath).catch(error => {
        if (!hasCode(error, "ENOENT")) throw error;
      });
    }
  }

  /** Read and integrity-check a previously staged plan directly from the verified library root. */
  async readPlan(planId: string, maxBytes: number): Promise<Uint8Array | null> {
    const filename = stagedPlanFilename(planId);
    try {
      const loaded = await this.readRootFile(filename, maxBytes);
      if (!loaded) return null;
      const bytes = new Uint8Array(loaded.bytes);
      if (`plan-${await digest(bytes)}` !== planId) {
        throw new LibraryError("corrupt", "Staged plan content does not match its planId.", { planId });
      }
      return bytes;
    } catch (error) { throw storageError(error); }
  }

  private async scanStagedPlans(): Promise<{
    entries: { name: string; mtimeMs: number; size: number }[];
    totalScanned: number;
    hasLockDir: boolean;
  }> {
    await this.assertRoot();
    const entries: { name: string; mtimeMs: number; size: number }[] = [];
    let totalScanned = 0;
    let hasLockDir = false;
    for await (const entry of await opendir(this.root)) {
      if (++totalScanned > this.stagedPlanLimits.maxScanEntries) {
        throw new LibraryError(
          "resource-limit",
          "Too many entries in the library folder to safely manage staged plans.",
        );
      }
      if (entry.name === ".pocketry-locks") {
        hasLockDir = true;
        continue;
      }
      if (!STAGED_PLAN_FILE.test(entry.name)) continue;
      await this.assertRoot();
      const info = await lstat(join(this.root, entry.name)).catch(() => null);
      if (!info || !info.isFile() || info.nlink !== 1) continue;
      entries.push({ name: entry.name, mtimeMs: info.mtimeMs, size: info.size });
    }
    return { entries, totalScanned, hasLockDir };
  }

  private selectStagedPlanVictims(
    entries: readonly { name: string; mtimeMs: number; size: number }[],
    keepFilename: string,
    keepSize: number,
  ): string[] {
    // Reserve count and byte capacity for the newly staged plan before retaining older plans
    // so tied timestamps never let older plans fill the quota past either cap.
    let retainedCount = 1;
    let retainedBytes = keepSize;
    const older = entries
      .filter(entry => entry.name !== keepFilename)
      .sort((a, b) => b.mtimeMs - a.mtimeMs || a.name.localeCompare(b.name));
    const victims: string[] = [];
    for (const entry of older) {
      if (
        retainedCount < this.stagedPlanLimits.maxPlans
        && retainedBytes + entry.size <= this.stagedPlanLimits.maxTotalBytes
      ) {
        retainedCount++;
        retainedBytes += entry.size;
      } else {
        victims.push(entry.name);
      }
    }
    return victims;
  }

  private async deleteStagedPlans(victims: readonly string[]): Promise<void> {
    for (const name of victims) {
      if (!STAGED_PLAN_FILE.test(name)) continue;
      await this.assertRoot();
      const victimPath = join(this.root, name);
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
