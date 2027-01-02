import { readFileSync } from "node:fs";
import { createHash } from "node:crypto";
import { describe, expect, it } from "vitest";
import audit from "../../samples/editor-audit.json";
import catalog from "../../samples/catalog.json";
import manifest from "../../samples/source-files.json";
import { compartmentLayout } from "./compartments";
import { libraryBackupSchema } from "./library";
import { parseProjectDoc } from "./project";
import { validateBinSpec, validateLayout } from "./validate";

const readSample = (path: string) => readFileSync(new URL(`../../samples/${path}`, import.meta.url), "utf8");
const library = libraryBackupSchema.parse(JSON.parse(readSample("pocketry-sample-library.json")));
const slugs = ["bessey-utility-knife", "gerber-multitool", "bessey-gerber"];
const docs = slugs.map(slug => parseProjectDoc(JSON.parse(readSample(`bessey-gerber/${slug}.pocketry.json`)))!);

// Check the raw downloads before migrations can hide a stale or modified copy.
it("bundles exactly the current GitHub sample projects, including variants, once each", () => {
  const projectLinks = (path: string) =>
    [...readSample(path).matchAll(/\]\(([^)]+\.pocketry\.json)\)/g)].map(match => match[1]).sort();
  const primary = manifest.samples.map(sample => `${sample.directory}/${sample.project.file}`);
  expect(projectLinks("README.md")).toEqual(primary.sort());

  const ids: string[] = [];
  for (const sample of manifest.samples) {
    // Archived revisions stay available on the example page as separate downloads.
    const current = [sample, ...sample.variants ?? []];
    const archived = Object.values(sample.revisions ?? {});
    expect(projectLinks(`${sample.directory}/README.md`))
      .toEqual([...current, ...archived].map(design => design.project.file).sort());
    for (const { project } of current) {
      const id = `pocketry-sample-${project.file.replace(/\.pocketry\.json$/, "")}`;
      const path = `${sample.directory}/${project.file}`;
      const file = readSample(path);
      expect(createHash("sha256").update(file).digest("hex"), path).toBe(project.sha256);
      expect(library.projects.find(item => item.id === id)?.doc, path).toStrictEqual(JSON.parse(file));
      ids.push(id);
    }
  }

  expect(ids.sort()).toEqual(Object.keys(catalog).map(slug => `pocketry-sample-${slug}`).sort());
  expect(library.projects.map(item => item.id).sort()).toEqual(ids);
  expect(manifest.library.projectCount).toBe(ids.length);
  expect(createHash("sha256").update(readSample(manifest.library.file)).digest("hex")).toBe(manifest.library.sha256);
});

it.each(["plain-bin", "six-compartment-bin"])("matches the compartment tutorial and verified assets for %s", slug => {
  const sample = manifest.samples.find(entry => entry.directory === slug)!;
  const doc = parseProjectDoc(JSON.parse(readSample(`${slug}/${sample.project.file}`)))!;
  expect(doc.spec).toMatchObject({ gridX: 2, gridY: 3, gridPitch: "full", heightUnits: 4, fill: "none", lip: "standard" });
  expect(validateBinSpec(doc.spec).issues).toEqual([]);
  expect(doc.cutouts).toHaveLength(0);
  expect(doc.materials?.colorStackingRim).toBe(false);
  expect(sample.photos).toHaveLength(0);
  expect(sample.previews).toHaveLength(1);
  for (const asset of [sample.model, ...sample.previews!]) {
    const bytes = readFileSync(new URL(`../../samples/${slug}/${asset.file}`, import.meta.url));
    expect(createHash("sha256").update(bytes).digest("hex")).toBe(asset.sha256);
  }
  if (slug === "plain-bin") {
    expect(doc.spec.compartments).toMatchObject({ rows: 1, columns: 1, scoop: false });
    expect(doc.spec.labelTab).toBeNull();
    expect(doc.spec.surfaceTexts).toHaveLength(0);
  } else {
    expect(doc.spec.compartments).toMatchObject({ enabled: true, rows: 2, columns: 3, dividerThicknessMm: 1.2, scoop: true });
    const layout = compartmentLayout(doc.spec);
    expect(layout.cellWidth).toBeCloseTo(26.4);
    expect(layout.cellLength).toBeCloseTo(61.2);
    expect(doc.spec.labelTab).toMatchObject({ scope: "compartments", width: "full", recessMm: 0.5, frontRim: true });
    expect(doc.spec.surfaceTexts).toHaveLength(6);
    for (const text of doc.spec.surfaceTexts) {
      expect(text).toMatchObject({ surface: "label-tab", font: "helvetiker-bold", sizeMm: 5, heightMm: 0.5 });
    }
  }
});

it("ships the editable HORL 3 flat bin with its artwork sources and separate lid settings", () => {
  const sample = manifest.samples.find(entry => entry.directory === "horl-3")!;
  const doc = parseProjectDoc(JSON.parse(readSample("horl-3/" + sample.project.file)))!;
  expect(doc.spec).toMatchObject({ gridX: 14, gridY: 5, gridPitch: "half", flatBottom: true, lip: "none",
    recessedBorder: { enabled: true, edgeWidthMm: 2, edgeRiseMm: 1.5, widthMm: 5, depthMm: 5, openingChamferMm: 0.4, floorChamferMm: 0.4,
      lid: { headroomMm: 27.5, contactRibs: true, ribInterferenceMm: 0, bandOnLid: true, engraving: { widthMm: 18, artwork: { name: "Pocketry-P" } } } } });
  expect(doc.materials).toMatchObject({ colorStackingRim: true, stackingRimThicknessMm: 1, borderWidthMm: 2,
    binColor: "#58585A", raisedTopColor: "#C3B38D", stackingRimColor: "#C3B38D" });
  expect(doc.spec.textColor).toBe(doc.materials!.binColor);
  expect(doc.cutouts).toHaveLength(19);
  // Both disc pairs share the roller axis and have 1.5 mm of axial room at each end.
  const pocket = (id: string) => {
    const cut = doc.cutouts.find(c => c.id === id)!;
    if (cut.depth.mode !== "mm") throw new Error(`Expected a fixed length for ${id}`);
    return { ...cut, depth: cut.depth };
  };
  const roller = pocket("roller");
  expect(roller.depth.value).toBeCloseTo(89.2 + 3);
  const center = roller.position.x - roller.depth.value / 2;
  for (const [side, sign, disc] of [["left", -1, "disc-3"], ["right", 1, "disc-4"]] as const) {
    for (const [part, source, span] of [["ring", disc, 89.2], ["stone", disc + "-stone", 98.5]] as const) {
      const end = pocket(`roller-${side}-${part}`);
      const profile = pocket(source);
      expect(end).toMatchObject({
        shapeId: profile.shapeId, depth: profile.depth, bottomFilletMm: profile.bottomFilletMm,
        rotationDeg: sign === 1 ? 270 : 90, position: { y: roller.position.y },
      });
      expect(sign * (end.position.x - center) + end.depth.value).toBeCloseTo(span / 2 + 1.5);
    }
  }
  expect(doc.history).toBeUndefined();
  expect(doc.spec.surfaceTexts.filter(label => label.pocket?.id === "guide" && label.style === "deboss")).toHaveLength(2);
  expect(doc.spec.surfaceTexts.every(label => typeof label.font === "string")).toBe(true);
  expect(sample.artwork).toHaveLength(2);
  expect(sample.license).toBe("CC-BY-SA-4.0");
  for (const asset of [sample.model, sample.lid!, sample.lidThreeMf!, sample.lidFitStrip!, ...sample.previews!, ...sample.artwork!]) {
    const bytes = readFileSync(new URL(`../../samples/horl-3/${asset.file}`, import.meta.url));
    expect(createHash("sha256").update(bytes).digest("hex")).toBe(asset.sha256);
  }
});

describe("bundled Bessey and Gerber samples", () => {
  it("has unique library entries and the same editable documents as the downloads", () => {
    expect(new Set(library.projects.map(project => project.id)).size).toBe(library.projects.length);
    expect(new Set(library.projects.map(project => project.name)).size).toBe(library.projects.length);
    slugs.forEach((slug, index) => {
      const entries = library.projects.filter(project => project.id === `pocketry-sample-${slug}`);
      expect(entries).toHaveLength(1);
      expect(entries[0].name).toBe(docs[index].name);
      expect(parseProjectDoc(entries[0].doc)).toEqual(docs[index]);
    });
    expect(docs[0].name).toBe("Bessey Utility Knife");
  });

  it.each(slugs)("opens %s without missing shapes, history, or layout warnings", slug => {
    const doc = docs[slugs.indexOf(slug)];
    expect(doc).not.toBeNull();
    expect(parseProjectDoc(JSON.parse(JSON.stringify(doc)))).toEqual(doc);
    expect(validateBinSpec(doc.spec).issues).toEqual([]);
    expect(validateLayout(doc.spec, doc.cutouts, new Map(doc.shapes.map(shape => [shape.id, shape])), doc.fingerHoles)).toEqual([]);
    expect(doc.fingerHoles).toHaveLength(1);
    expect(doc.history).toBeUndefined();
  });

  it("preserves the tool outlines, scaling, depths, and rounding in both individual layouts", () => {
    const combined = docs[2];
    for (const doc of docs.slice(0, 2)) {
      expect(doc.cutouts).toHaveLength(1);
      expect(doc.shapes).toHaveLength(1);
      const pocket = doc.cutouts[0];
      const original = combined.cutouts.find(candidate => candidate.shapeId === pocket.shapeId)!;
      expect(doc.shapes[0]).toEqual(combined.shapes.find(shape => shape.id === pocket.shapeId));
      for (const field of ["scaleX", "scaleY", "depth", "clearanceMm", "cornerRoundMm", "topFilletMm", "bottomFilletMm"] as const) {
        expect(pocket[field]).toEqual(original[field]);
      }
      expect(doc.spec.heightUnits).toBe(combined.spec.heightUnits);
      expect(doc.spec.fillHeightPercent).toBe(combined.spec.fillHeightPercent);
    }
  });

  it("records hashes for every supplied model, project, preview, and photo", () => {
    type Asset = { file: string; sha256: string };
    type Design = { model: Asset; project: Asset; previews?: Asset[] };
    const sample = manifest.samples.find(candidate => candidate.directory === "bessey-gerber")!;
    expect(sample).toBeDefined();
    const designs: Design[] = [sample, ...sample.variants ?? []];
    expect(designs.map(design => design.project.file).sort()).toEqual(slugs.map(slug => `${slug}.pocketry.json`).sort());
    const assets = [...designs.flatMap(design => [design.model, design.project, ...design.previews ?? []]), ...sample.photos];
    for (const file of assets) {
      const bytes = readFileSync(new URL(`../../samples/bessey-gerber/${file.file}`, import.meta.url));
      expect(createHash("sha256").update(bytes).digest("hex")).toBe(file.sha256);
    }
  });
});

it("tracks editor evidence for each current and archived download", () => {
  expect(audit.editor).toMatch(/^\d+\.\d+\.\d+$/);
  expect(audit.workflow).toBe("public-roundtrip");
  const paths = manifest.samples.flatMap(sample =>
    [sample, ...sample.variants ?? [], ...Object.values(sample.revisions ?? {})]
      .map(({ project }) => sample.directory + "/" + project.file));
  expect(audit.designs.map(row => row.path).sort()).toEqual(paths.sort());
  for (const row of audit.designs) {
    expect(createHash("sha256").update(readSample(row.path)).digest("hex"), row.path).toBe(row.sha256);
    expect(row.check.length).toBeGreaterThan(0);
    expect(row.controls.length).toBeGreaterThan(0);
    expect(row.stlMm).toHaveLength(3);
    expect(row.stlMm.every(mm => mm > 0)).toBe(true);
    expect(["unverified", "gap", "pass"]).toContain(row.status);
  }
});

it("preserves both black and copper HORL 3 V1 bases with a stacking lip and native artwork", () => {
  const sample = manifest.samples.find(entry => entry.directory === "horl-3-v1")!;
  const variants = [sample, ...sample.variants!];
  expect(variants.map(v => v.project.file)).toEqual(["horl-3-v1-flat.pocketry.json", "horl-3-v1-gridfinity.pocketry.json"]);
  const docs = variants.map(({ project }) => parseProjectDoc(JSON.parse(readSample(`${sample.directory}/${project.file}`)))!);
  expect(docs[1].cutouts).toEqual(docs[0].cutouts);
  expect(docs[1].shapes).toEqual(docs[0].shapes);
  for (const [i, doc] of docs.entries()) {
    expect(doc.spec).toMatchObject({ gridX: 14, gridY: 5, gridPitch: "half", heightUnits: 5.5, flatBottom: i === 0,
      lip: "standard", recessedBorder: { enabled: true, widthMm: 5, depthMm: 5 }, textColor: "#000000" });
    expect(doc.spec.recessedBorder?.lid).toBeFalsy();
    expect(doc.materials).toMatchObject({ binColor: "#000000", stackingRimColor: "#B87333", raisedTopColor: "#B87333" });
    expect(doc.spec.surfaceTexts.filter(label => !label.artwork).map(label => label.text)).toEqual(["D", "C", "F", "XF"]);
    expect(doc.spec.surfaceTexts.filter(label => label.artwork)).toMatchObject([
      { heightMm: 0.5 }, { style: "deboss", pocket: { id: "guide" }, heightMm: 0.6 },
    ]);
    expect(doc.cutouts).toHaveLength(15);
    expect(doc.intentionalOverlaps).toHaveLength(10);
  }
  for (const asset of [...variants.map(v => v.model), ...sample.photos, ...sample.artwork!, ...sample.variants![0].previews]) {
    const bytes = readFileSync(new URL(`../../samples/${sample.directory}/${asset.file}`, import.meta.url));
    expect(createHash("sha256").update(bytes).digest("hex")).toBe(asset.sha256);
  }
});
