import "@/lib/project/mock-storage";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { beforeEach, expect, it, vi } from "vitest";
import { hasCompartments } from "@shared/gridfinity/compartments";
import { parseProjectDoc, PROJECT_SCHEMA_VERSION } from "@shared/gridfinity/project";
import provenance from "../../../../samples/source-files.json";
import { loadSampleLibrary, parseSampleLibrary } from "./samples";
import { exportProjectLibrary, importProjectLibrary, loadProjectDoc, saveProjectToLibrary } from "./persist";

const memory = new Map<string, unknown>();
vi.mock("idb-keyval", () => ({
  get: vi.fn(async (key: string) => memory.get(key)),
  set: vi.fn(async (key: string, value: unknown) => { memory.set(key, value); }),
  setMany: vi.fn(async (entries: [IDBValidKey, unknown][]) => {
    for (const [key, value] of entries) memory.set(String(key), value);
  }),
}));
beforeEach(async () => { memory.clear(); await loadProjectDoc(); });

it("loads and migrates every bundled sample without writing to the browser library", async () => {
  const before = new Map(memory);
  const samples = await loadSampleLibrary();
  expect(samples.projects).toHaveLength(18);
  expect(new Set(samples.projects.map(project => project.id)).size).toBe(18);
  for (const project of samples.projects) {
    expect(project.doc.schemaVersion).toBe(PROJECT_SCHEMA_VERSION);
    expect(project.doc.name).toBe(project.name);
    expect(project.doc.cutouts.length > 0 || hasCompartments(project.doc.spec)).toBe(true);
  }
  expect(memory).toEqual(before);
});

it("adds the full collection without replacing an existing project or its active document", async () => {
  const samples = await loadSampleLibrary();
  const first = samples.projects[0];
  const existing = await saveProjectToLibrary({ ...first.doc, keepBinSize: true }, first.name, null);
  const before = await exportProjectLibrary();
  const active = await loadProjectDoc();
  const result = await importProjectLibrary(samples, "merge");
  expect(result.imported).toBe(18);
  expect(result.renamed).toBe(1);
  expect(result.library.activeProjectId).toBe(existing.activeProjectId);
  expect(result.library.projects).toHaveLength(19);
  expect(await loadProjectDoc()).toEqual(active);
  const exported = await exportProjectLibrary();
  expect(exported.projects.find(project => project.id === existing.activeProjectId)).toEqual(before.projects[0]);
  for (const sample of samples.projects) {
    const imported = exported.projects.find(project => project.id === sample.id)!;
    expect(imported.doc.shapes).toEqual(sample.doc.shapes);
    expect(imported.doc.cutouts).toEqual(sample.doc.cutouts);
    expect(imported.doc.materials).toEqual(sample.doc.materials);
  }
});

it("ships the same experimental metric screw bin in the library and as a download", async () => {
  const slug = "metric-screw-bin";
  const read = (file: string) => readFileSync(new URL(`../../../../samples/${slug}/${file}`, import.meta.url));
  const download = parseProjectDoc(JSON.parse(read(`${slug}.pocketry.json`).toString("utf8")))!;
  const { projects } = await loadSampleLibrary();
  expect(projects.find(sample => sample.id === `pocketry-sample-${slug}`)?.doc).toEqual(download);
  expect(download.name).toBe("Metric Screw Bin (Experimental)");
  expect(download.spec).toMatchObject({
    heightUnits: 4.5, compartments: { rows: 2, columns: 3 }, textColor: "#000000",
  });
  const snap = download.spec.labelTab!.snap!;
  expect(snap).toMatchObject({ enabled: true, textStyle: "inset", face: { enabled: true, mode: "auto" } });
  expect(snap.labels).toEqual(["M1.4x8", "M1.4x6", "M1.4x4", "M1.7x6", "M1.7x5", "M1.7x4", "", "", "", "", "", ""]);
  expect(new Set(snap.tabKeys!.slice(0, 6)).size).toBe(6);
  expect(snap.tabKeys!.slice(6)).toEqual(snap.tabKeys!.slice(0, 6));
  expect(snap.lettering?.map(label => label.symbol)).toEqual(Array(6).fill("countersunk-screw"));

  const assets = provenance.samples.find(sample => sample.directory === slug)!;
  for (const asset of [assets.model, assets.project, ...assets.previews ?? []]) {
    expect(createHash("sha256").update(read(asset.file)).digest("hex")).toBe(asset.sha256);
  }
});

it("rejects malformed and unsupported samples before any import", async () => {
  expect(() => parseSampleLibrary({})).toThrow("could not be read");
  const samples = await loadSampleLibrary();
  expect(() => parseSampleLibrary({ ...samples, projects: [{ ...samples.projects[0], doc: { schemaVersion: 999 } }] })).toThrow("could not be opened");
});
