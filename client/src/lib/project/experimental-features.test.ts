import { expect, it } from "vitest";
import { parseCutoutPlacement, fingerHoleSchema } from "@shared/gridfinity/cutout";
import { PROJECT_SCHEMA_VERSION, type ProjectDoc } from "@shared/gridfinity/project";
import { parseBinSpec } from "@shared/gridfinity/types";
import { surfaceTextSchema } from "@shared/gridfinity/surface-text";
import { projectUsesExperimentalFeatures } from "./experimental-features";

const ordinary: ProjectDoc = {
  schemaVersion: PROJECT_SCHEMA_VERSION, shapes: [], spec: parseBinSpec({ gridX: 2, gridY: 2, heightUnits: 6 }),
  cutouts: [parseCutoutPlacement({ id: "pocket", shapeId: "shape", position: { x: 12, y: -5 }, rotationDeg: 45 })],
  fingerHoles: [],
};

it("does not enable experimental tools for ordinary positions, heading or zero tilt", () => {
  expect(projectUsesExperimentalFeatures(ordinary)).toBe(false);
  expect(projectUsesExperimentalFeatures({ ...ordinary, cutouts: [
    { ...ordinary.cutouts[0], tilt: { xDeg: 0, yDeg: 0 }, zOffsetMm: 0 },
  ] })).toBe(false);
});

it.each([7.5, 8, 15.5, 16, 60])("keeps automatic %sU wall thickness available without experimental tools", heightUnits => {
  const spec = parseBinSpec({ ...ordinary.spec, fill: "none", heightUnits, wallThicknessMm: null });
  expect(projectUsesExperimentalFeatures({ ...ordinary, spec })).toBe(false);
  expect(projectUsesExperimentalFeatures({ ...ordinary, history: { index: 0, stack: [
    { label: "Tall bin", doc: { spec, cutouts: [], fingerHoles: [] } },
  ] } })).toBe(false);
});

it("treats surface text as standard in the current design and in saved undo/redo history", () => {
  const label = surfaceTextSchema.parse({ id: "label", text: "METRIC", position: { x: 0, y: 0 } });
  const spec = { ...ordinary.spec, surfaceTexts: [label] };
  expect(projectUsesExperimentalFeatures({ ...ordinary, spec })).toBe(false);
  expect(projectUsesExperimentalFeatures({ ...ordinary, history: { index: 1, stack: [
    { label: "Text", doc: { spec, cutouts: [], fingerHoles: [] } },
    { label: "Removed", doc: { spec: ordinary.spec, cutouts: [], fingerHoles: [] } },
  ] } })).toBe(false);
  expect(projectUsesExperimentalFeatures({ ...ordinary, spec: { ...ordinary.spec, textColor: "#ff8800" } })).toBe(false);
});

it.each(["none", "solid"] as const)("treats custom wall thickness as standard with %s fill, including history", fill => {
  const spec = { ...ordinary.spec, fill, wallThicknessMm: 2.4 };
  expect(projectUsesExperimentalFeatures({ ...ordinary, spec })).toBe(false);
  expect(projectUsesExperimentalFeatures({ ...ordinary, history: { index: 1, stack: [
    { label: "Thicker walls", doc: { spec, cutouts: [], fingerHoles: [] } },
    { label: "Default walls", doc: { spec: ordinary.spec, cutouts: [], fingerHoles: [] } },
  ] } })).toBe(false);
  expect(projectUsesExperimentalFeatures({ ...ordinary, spec: { ...ordinary.spec, fill } })).toBe(false);
});

it.each(["x", "y"] as const)("detects slanted walls along %s in the current design and saved history", axis => {
  const spec = { ...ordinary.spec, wallSlant: { axis, angleDeg: 30 } };
  expect(projectUsesExperimentalFeatures({ ...ordinary, spec })).toBe(true);
  expect(projectUsesExperimentalFeatures({ ...ordinary, history: { index: 1, stack: [
    { label: "Slanted walls", doc: { spec, cutouts: [], fingerHoles: [] } },
    { label: "Upright walls", doc: { spec: ordinary.spec, cutouts: [], fingerHoles: [] } },
  ] } })).toBe(true);
});

it("detects a recessed border in the current design and saved history, but not a disabled one", () => {
  const recessedBorder = { enabled: true, widthMm: 5, depthMm: 5, fullDepth: false };
  const spec = { ...ordinary.spec, recessedBorder };
  expect(projectUsesExperimentalFeatures({ ...ordinary, spec })).toBe(true);
  expect(projectUsesExperimentalFeatures({ ...ordinary, history: { index: 1, stack: [
    { label: "Recessed", doc: { spec, cutouts: [], fingerHoles: [] } },
    { label: "Removed", doc: { spec: ordinary.spec, cutouts: [], fingerHoles: [] } },
  ] } })).toBe(true);
  expect(projectUsesExperimentalFeatures({ ...ordinary, spec: { ...spec, recessedBorder: { ...recessedBorder, enabled: false } } })).toBe(false);
});

it.each([
  { tilt: { xDeg: 45, yDeg: 0 } },
  { tilt: { xDeg: 0, yDeg: -30 } },
  { zOffsetMm: -2 },
  { designLink: { id: "linked-pockets" } },
])("detects an experimental pocket design: %j", features => {
  expect(projectUsesExperimentalFeatures({ ...ordinary, cutouts: [
    parseCutoutPlacement({ ...ordinary.cutouts[0], ...features }),
  ] })).toBe(true);
});

it.each([0, 2])("detects linked thumb access only in undo/redo history at index %s", index => {
  const plain = { spec: ordinary.spec, cutouts: ordinary.cutouts, fingerHoles: [] };
  const experimental = { ...plain, fingerHoles: [fingerHoleSchema.parse({
    id: "access", center: { x: 0, y: 0 }, designLink: { id: "access-design" },
  })] };
  expect(projectUsesExperimentalFeatures({ ...ordinary, history: {
    index, stack: [
      { label: "Before", doc: plain }, { label: "Linked access", doc: experimental }, { label: "Removed", doc: plain },
    ],
  } })).toBe(true);
});

it.each([0, 1, 2])("does not require Experimental for ULTIM8 pegs in current or historical snapshots at index %s", index => {
  const plain = { spec: ordinary.spec, cutouts: ordinary.cutouts, fingerHoles: [] };
  const pegged = { ...plain, spec: parseBinSpec({ ...ordinary.spec, pegBottom: { underside: "flat", density: "corners" } }) };
  expect(projectUsesExperimentalFeatures({ ...ordinary, ...pegged })).toBe(false);
  expect(projectUsesExperimentalFeatures({ ...ordinary, history: { index, stack: [
    { label: "Before", doc: plain }, { label: "Add pegs", doc: pegged }, { label: "Remove pegs", doc: plain },
  ] } })).toBe(false);
});

it.each(["pocket", "finger"] as const)("detects grouped %s objects in the design and saved history", kind => {
  const placementGroup = { id: "group", pivot: { x: 0, y: 0, z: 10 }, origin: { x: 0, y: 0, z: 10 }, rotation: [0, 0, 0, 1] as [number, number, number, number] };
  const grouped = { spec: ordinary.spec,
    cutouts: kind === "pocket" ? [0, 1].map(i => ({ ...ordinary.cutouts[0], id: `p${i}`, placementGroup })) : [],
    fingerHoles: kind === "finger" ? [0, 1].map(i => fingerHoleSchema.parse({ id: `f${i}`, center: { x: i * 20, y: 0 }, placementGroup })) : [],
  };
  expect(projectUsesExperimentalFeatures({ ...ordinary, ...grouped })).toBe(true);
  expect(projectUsesExperimentalFeatures({ ...ordinary, history: { index: 1, stack: [
    { label: "Grouped", doc: grouped }, { label: "Removed", doc: ordinary },
  ] } })).toBe(true);
});

it.each([
  { style: "deboss" }, { pocket: { id: "pocket", section: 0, upright: false } },
  { ink: "surface" }, { ink: "#ccbbaa" },
  { text: "", widthMm: 4, artwork: { name: "Mark", data: JSON.stringify([
    { outer: [{ x: 0, y: 0 }, { x: 5, y: 0 }, { x: 0, y: 5 }], holes: [] },
  ]) } },
])("recognizes experimental artwork in the design and history: %j", fields => {
  const label = surfaceTextSchema.parse({ id: "mark", text: "Name", position: { x: 0, y: 0 }, ...fields });
  const doc = { ...ordinary, spec: { ...ordinary.spec, surfaceTexts: [label] } };
  expect(projectUsesExperimentalFeatures(doc)).toBe(true);
  expect(projectUsesExperimentalFeatures({ ...ordinary, history: { index: 1, stack: [
    { label: "Mark", doc }, { label: "Removed", doc: ordinary },
  ] } })).toBe(true);
});
