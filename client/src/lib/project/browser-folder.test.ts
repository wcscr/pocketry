import { describe, expect, it, vi } from "vitest";
import { assertSvgImportName } from "../../../../server/project-library/node-folder";
import { planSvgBin } from "../../../../shared/gridfinity/svg-bin";
import { generateOutlineSVG } from "../export/svg";
import { importSvgShape } from "../geometry/svg-import";
import { BrowserLibraryFolder, MAX_SVG_IMPORT_BYTES, sanitizeSvgImportStem } from "./browser-folder";

interface MemoryDirectoryHandle {
  kind: "directory";
  name: string;
  entries(): AsyncIterable<[string, FileSystemHandle]>;
  queryPermission(): Promise<"granted">;
  requestPermission(): Promise<"granted">;
  isSameEntry(other: unknown): Promise<boolean>;
  getDirectoryHandle(name: string, options?: { create?: boolean }): Promise<MemoryDirectoryHandle>;
  getFileHandle(name: string, options?: { create?: boolean }): Promise<{
    kind: "file";
    name: string;
    getFile(): Promise<{ size: number; lastModified: number; arrayBuffer(): Promise<ArrayBuffer> }>;
    createWritable(): Promise<{ write(chunk: Uint8Array): Promise<void>; close(): Promise<void>; abort(): Promise<void> }>;
  }>;
  _dirs: Map<string, MemoryDirectoryHandle>;
  _files: Map<string, Uint8Array>;
}

function memoryDirectoryHandle(): MemoryDirectoryHandle {
  const dirs = new Map<string, MemoryDirectoryHandle>();
  const files = new Map<string, Uint8Array>();
  const handle: MemoryDirectoryHandle = {
    kind: "directory" as const,
    name: "pocketry-library",
    async *entries() {
      for (const name of files.keys()) yield [name, { kind: "file", name }] as [string, FileSystemHandle];
      for (const name of dirs.keys()) yield [name, { kind: "directory", name }] as [string, FileSystemHandle];
    },
    async queryPermission() { return "granted" as const; },
    async requestPermission() { return "granted" as const; },
    async isSameEntry(other: unknown) { return other === handle; },
    async getDirectoryHandle(name: string, options?: { create?: boolean }) {
      let child = dirs.get(name);
      if (!child) {
        if (!options?.create) throw new DOMException("Missing", "NotFoundError");
        child = memoryDirectoryHandle();
        dirs.set(name, child);
      }
      return child;
    },
    async getFileHandle(name: string, options?: { create?: boolean }) {
      if (dirs.has(name)) throw new DOMException("Directory exists with same name", "TypeMismatchError");
      if (!files.has(name)) {
        if (!options?.create) throw new DOMException("Missing", "NotFoundError");
        files.set(name, new Uint8Array());
      }
      return {
        kind: "file" as const,
        name,
        async getFile() {
          const data = files.get(name)!;
          return { size: data.byteLength, lastModified: 0, async arrayBuffer() { return data.buffer.slice(data.byteOffset, data.byteOffset + data.byteLength); } };
        },
        async createWritable() {
          let pending: Uint8Array = new Uint8Array();
          return {
            async write(chunk: Uint8Array) { pending = new Uint8Array(chunk); },
            async close() { files.set(name, pending); },
            async abort() {},
          };
        },
      };
    },
    _dirs: dirs,
    _files: files,
  };
  return handle;
}

describe("BrowserLibraryFolder SVG imports handoff", () => {
  it("sanitizes photo and tool names into NodeLibraryFolder-compatible stems", () => {
    for (const [raw, expected] of [
      ["calipers.jpg", "calipers"],
      ["My Pliers (v2).png", "My Pliers -v2"],
      ["../weird/path..svg", "weird-path"],
      ["....png", "outline"],
      ["con.jpg", "outline-con"],
      ["COM1.tool.png", "outline-COM1.tool"],
    ]) {
      const stem = sanitizeSvgImportStem(raw);
      expect(stem).toBe(expected);
      expect(() => assertSvgImportName(`${stem}.svg`)).not.toThrow();
    }
  });

  it("writes calibrated SVGs with collision-resistant suffixes and retries past existing files or directories", async () => {
    const dir = memoryDirectoryHandle();
    const folder = new BrowserLibraryFolder(dir as unknown as ConstructorParameters<typeof BrowserLibraryFolder>[0], "MyBins");
    const svg = '<svg xmlns="http://www.w3.org/2000/svg" width="30mm" height="16mm" viewBox="0 0 30 16"><rect x="2" y="2" width="26" height="12"/></svg>';

    const first = await folder.saveSvgImport("calipers.jpg", svg);
    const second = await folder.saveSvgImport("calipers.jpg", svg.replace("26", "24"));
    expect(first.filename).toMatch(/^calipers-[0-9a-f]{16}\.svg$/);
    expect(second.filename).toMatch(/^calipers-[0-9a-f]{16}\.svg$/);
    expect(second.filename).not.toBe(first.filename);
    expect(() => assertSvgImportName(first.filename)).not.toThrow();
    expect(() => assertSvgImportName(second.filename)).not.toThrow();
    expect(new TextDecoder().decode(dir._files.get(first.filename))).toBe(svg);
    expect(new TextDecoder().decode(dir._files.get(second.filename))).toContain('width="24"');

    // Long stems remain within NodeLibraryFolder's SVG import filename length limit after adding the suffix.
    const longSaved = await folder.saveSvgImport(`${"a".repeat(120)}.jpg`, svg);
    expect(() => assertSvgImportName(longSaved.filename)).not.toThrow();

    // Advance past a colliding file or same-named subdirectory (TypeMismatchError) instead of overwriting or failing.
    const collidingDirSuffix = "1111111111111111";
    await dir.getDirectoryHandle(`calipers-${collidingDirSuffix}.svg`, { create: true });
    const existingBytes = Uint8Array.from({ length: 8 }, (_, index) => parseInt(first.filename.slice("calipers-".length + index * 2, "calipers-".length + index * 2 + 2), 16));
    const dirBytes = new Uint8Array(8).fill(0x11);
    const freshBytes = new Uint8Array(8).fill(0x22);
    const randomSpy = vi.spyOn(crypto, "getRandomValues")
      .mockImplementationOnce(arr => { (arr as Uint8Array).set(existingBytes); return arr; })
      .mockImplementationOnce(arr => { (arr as Uint8Array).set(dirBytes); return arr; })
      .mockImplementationOnce(arr => { (arr as Uint8Array).set(freshBytes); return arr; });
    try {
      const retried = await folder.saveSvgImport("calipers.jpg", svg.replace("26", "22"));
      expect(retried.filename).toBe("calipers-2222222222222222.svg");
      expect(new TextDecoder().decode(dir._files.get(retried.filename))).toContain('width="22"');
      expect(new TextDecoder().decode(dir._files.get(first.filename))).toBe(svg);
    } finally {
      randomSpy.mockRestore();
    }

    // Repeated collisions exhaust attempts and report a conflict rather than overwriting.
    const conflictSpy = vi.spyOn(crypto, "getRandomValues").mockImplementation(arr => {
      (arr as Uint8Array).set(existingBytes);
      return arr;
    });
    try {
      await expect(folder.saveSvgImport("calipers.jpg", svg)).rejects.toMatchObject({ code: "conflict" });
    } finally {
      conflictSpy.mockRestore();
    }

    await expect(folder.saveSvgImport("empty", "")).rejects.toThrow("empty");
    await expect(folder.saveSvgImport("huge", "x".repeat(MAX_SVG_IMPORT_BYTES + 1))).rejects.toThrow("2 MiB");
  });

  it("preserves both outlines when two tabs save the same stem concurrently", async () => {
    const dir = memoryDirectoryHandle();
    // Deterministically synchronize both saves at the { create: false } existence check so
    // any shared filename choice would race into getFileHandle({ create: true }) and lose a file.
    const baseGetFileHandle = dir.getFileHandle.bind(dir);
    let checksStarted = 0;
    let releaseChecks!: () => void;
    const bothChecked = new Promise<void>(resolve => { releaseChecks = resolve; });
    dir.getFileHandle = async (name, options) => {
      if (options?.create === false) {
        checksStarted++;
        if (checksStarted === 2) releaseChecks();
        await bothChecked;
      }
      return baseGetFileHandle(name, options);
    };

    const tabA = new BrowserLibraryFolder(dir as unknown as ConstructorParameters<typeof BrowserLibraryFolder>[0], "MyBins");
    const tabB = new BrowserLibraryFolder(dir as unknown as ConstructorParameters<typeof BrowserLibraryFolder>[0], "MyBins");
    const svgA = '<svg xmlns="http://www.w3.org/2000/svg" width="30mm" height="16mm" viewBox="0 0 30 16"><rect x="2" y="2" width="26" height="12"/></svg>';
    const svgB = '<svg xmlns="http://www.w3.org/2000/svg" width="45mm" height="22mm" viewBox="0 0 45 22"><rect x="3" y="3" width="39" height="16"/></svg>';

    const [savedA, savedB] = await Promise.all([
      tabA.saveSvgImport("calipers.jpg", svgA),
      tabB.saveSvgImport("calipers.jpg", svgB),
    ]);

    expect(checksStarted).toBe(2);
    expect(savedA.filename).toMatch(/^calipers-[0-9a-f]{16}\.svg$/);
    expect(savedB.filename).toMatch(/^calipers-[0-9a-f]{16}\.svg$/);
    expect(savedA.filename).not.toBe(savedB.filename);
    expect(() => assertSvgImportName(savedA.filename)).not.toThrow();
    expect(() => assertSvgImportName(savedB.filename)).not.toThrow();
    expect(dir._files.size).toBe(2);
    expect(new TextDecoder().decode(dir._files.get(savedA.filename))).toBe(svgA);
    expect(new TextDecoder().decode(dir._files.get(savedB.filename))).toBe(svgB);
  });

  it("round-trips calibrated Trace SVGs into importSvgShape and planSvgBin at exact millimeter scale", async () => {
    const dir = memoryDirectoryHandle();
    const folder = new BrowserLibraryFolder(dir as unknown as ConstructorParameters<typeof BrowserLibraryFolder>[0], "MyBins");
    // 200×100 px rectangle at 0.25 mm/px => 50×25 mm tool outline.
    const svg = generateOutlineSVG(
      [{ outer: [{ x: 50, y: 50 }, { x: 250, y: 50 }, { x: 250, y: 150 }, { x: 50, y: 150 }], holes: [] }],
      { width: 400, height: 300, mmPerPx: 0.25 },
    );
    const saved = await folder.saveSvgImport("wrench.jpg", svg);
    expect(saved.filename).toMatch(/^wrench-[0-9a-f]{16}\.svg$/);
    expect(() => assertSvgImportName(saved.filename)).not.toThrow();
    const roundTripped = new TextDecoder().decode(dir._files.get(saved.filename)!);
    const shape = importSvgShape(roundTripped, { name: "Wrench", id: "wrench-1" });
    expect(shape.bboxMm.maxX - shape.bboxMm.minX).toBeCloseTo(50, 2);
    expect(shape.bboxMm.maxY - shape.bboxMm.minY).toBeCloseTo(25, 2);
    const planned = planSvgBin(shape, { objectDepthMm: 10 });
    expect(planned.summary).toMatchObject({ gridX: 2, gridY: 1 });
  });
});
