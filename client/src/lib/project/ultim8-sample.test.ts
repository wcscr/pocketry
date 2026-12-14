import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { expect, it } from "vitest";
import { validateBinSpec, validateLayout } from "@shared/gridfinity/validate";
import provenance from "../../../../samples/source-files.json";
import { loadLabeledSample } from "./sample-labels.test-support";

const slug = "ultim8-accessory-bin";

it("opens the ULTIM8™ organizer as a Gridfinity bin with only a print-bed warning", () => {
  const { project } = loadLabeledSample(slug);
  expect(project.spec).toMatchObject({
    gridX: 14, gridY: 12, gridPitch: "half", heightUnits: 6, lip: "standard", pegBottom: null,
    textColor: "#a6d9c0",
  });
  expect(project.materials).toMatchObject({
    binColor: "#000000", pocketFloorColor: "#a6d9c0", stackingRimColor: "#a6d9c0",
    colorPocketFloors: true, colorStackingRim: true,
  });
  expect(project.cutouts.map(pocket => pocket.depth)).toEqual(
    [33.5, 28, 28, 28, 28, 25, 22, 22, 22, 22, 22, 22, 22].map(value => ({ mode: "mm", value })),
  );
  expect(project.fingerHoles).toHaveLength(10);
  expect(project.history).toBeUndefined();
  expect(project.transformOrigins).toBeUndefined();
  expect(validateBinSpec(project.spec).issues).toEqual([expect.objectContaining({ code: "large-footprint", severity: "warning" })]);
  const shapes = new Map(project.shapes.map(shape => [shape.id, shape]));
  expect(validateLayout(project.spec, project.cutouts, shapes, project.fingerHoles)).toEqual([]);
});

it("records the painted print model and four ULTIM8™ print photos", () => {
  const sample = provenance.samples.find(item => item.directory === slug)!;
  expect(sample.photos).toHaveLength(4);
  for (const asset of [sample.model, ...sample.photos]) {
    const bytes = readFileSync(new URL(`../../../../samples/${slug}/${asset.file}`, import.meta.url));
    expect(createHash("sha256").update(bytes).digest("hex")).toBe(asset.sha256);
  }
});
