import { expect, it } from "vitest";
import { createBasicPocket } from "@/lib/gridfinity/basic-shape";
import { binReducer, commitBinDoc, INITIAL_BIN_STATE } from "./bin-reducer";
import { surfaceTextSchema } from "@shared/gridfinity/surface-text";
import { parseBinSpec } from "@shared/gridfinity/types";
import { PROJECT_SCHEMA_VERSION, parseProjectDoc, serializeProjectDoc } from "@shared/gridfinity/project";

it("rotates anchors, pins the chosen angle, copies artwork and restores history", () => {
  const { cutout, shape } = createBasicPocket("rectangle", { x: -15, y: -10 }, { x: 15, y: 10 }, "example")!;
  const artwork = { name: "Rectangle", data: JSON.stringify(shape.outlineMm) };
  const marks = [false, true].map((upright) =>
    surfaceTextSchema.parse({
      id: String(upright),
      text: "",
      artwork,
      widthMm: 4,
      position: { x: 6, y: 0 },
      pocket: { id: cutout.id, section: 0, upright },
      ink: "#123456",
      rotationDeg: 5,
    }),
  );
  const spec = parseBinSpec({ ...INITIAL_BIN_STATE.spec, fill: "solid", surfaceTexts: marks });
  const start = commitBinDoc(INITIAL_BIN_STATE, { spec, cutouts: [cutout], fingerHoles: [] }, "Start");
  const rotated = commitBinDoc(
    start,
    { spec, cutouts: [{ ...cutout, position: { x: 9, y: 5 }, rotationDeg: 90 }], fingerHoles: [] },
    "Rotate",
  );
  expect(rotated.spec.surfaceTexts.map((l) => l.rotationDeg)).toEqual([95, 5]);
  expect(rotated.spec.surfaceTexts[1].position).toEqual({ x: 9, y: 11 });
  const duplicate = { type: "DUPLICATE_CUTOUT", id: cutout.id, newId: "copy" } as const;
  expect(binReducer(rotated, duplicate).editError).toContain("Enable experimental features");
  const enabled = binReducer(rotated, { type: "SET_EDITING_CAPABILITY", enabled: true });
  const copied = binReducer(enabled, duplicate);
  expect(copied.spec.surfaceTexts.slice(2).map((l) => l.pocket?.id)).toEqual(["copy", "copy"]);
  expect(binReducer(copied, { type: "UNDO" }).spec).toEqual(rotated.spec);
  const file = serializeProjectDoc({
    schemaVersion: PROJECT_SCHEMA_VERSION,
    shapes: [shape],
    spec: copied.spec,
    cutouts: copied.cutouts,
    fingerHoles: [],
    history: copied.history,
  });
  expect(Object.keys(file.artworkSources!)).toHaveLength(1);
  expect(parseProjectDoc(file)?.spec.surfaceTexts).toEqual(copied.spec.surfaceTexts);
  expect(parseProjectDoc({ ...file, artworkSources: {} })).toBeNull();
});

it("guards direct artwork edits and still allows ordinary lettering and history with Experimental off", () => {
  const label = surfaceTextSchema.parse({ id: "simple", text: "Size", position: { x: 0, y: 1 } });
  const etched = { ...label, id: "saved", style: "deboss" as const };
  const start = commitBinDoc(INITIAL_BIN_STATE, {
    spec: parseBinSpec({ ...INITIAL_BIN_STATE.spec, surfaceTexts: [etched, label] }),
    cutouts: [], fingerHoles: [],
  }, "Restored");
  for (const surfaceTexts of [[label], [{ ...etched, heightMm: 1 }, label], [etched, { ...label, ink: "surface" as const }]]) {
    const result = binReducer(start, { type: "PATCH_SPEC", patch: { surfaceTexts } });
    expect(result.history).toBe(start.history);
    expect(result.editError).toContain("Enable experimental features");
  }
  const changed = binReducer(start, { type: "PATCH_SPEC", patch: { surfaceTexts: [etched, { ...label, text: "New" }] } });
  expect(changed.spec.surfaceTexts[1].text).toBe("New");
  expect(changed.spec.surfaceTexts[0]).toEqual(etched);
  const before = binReducer(start, { type: "UNDO" });
  expect(before.spec.surfaceTexts).toEqual([]);
  expect(binReducer(before, { type: "REDO" }).spec).toEqual(start.spec);
});

it("mirrors the local anchor of a rotated pocket without flipping either lettering angle", () => {
  const { cutout } = createBasicPocket("rectangle", { x: -15, y: -10 }, { x: 15, y: 10 }, "rotated")!;
  const host = { ...cutout, position: { x: 4, y: 3 }, rotationDeg: 90 };
  const marks = [false, true].map(upright => surfaceTextSchema.parse({
    id: String(upright), text: "P", position: { x: 2, y: 10 }, rotationDeg: 15,
    pocket: { id: host.id, section: 0, upright },
  }));
  const spec = parseBinSpec({ ...INITIAL_BIN_STATE.spec, fill: "solid", surfaceTexts: marks });
  const start = commitBinDoc(INITIAL_BIN_STATE, { spec, cutouts: [host], fingerHoles: [] }, "Start");
  const next = binReducer(start, { type: "UPDATE_CUTOUT", id: host.id, patch: { mirrored: true } });
  for (const mark of next.spec.surfaceTexts) {
    expect(mark.position.x).toBeCloseTo(2);
    expect(mark.position.y).toBeCloseTo(-4);
    expect(mark.rotationDeg).toBe(15);
  }
  const undone = binReducer(next, { type: "UNDO" });
  expect(undone.spec.surfaceTexts).toEqual(marks);
  expect(binReducer(undone, { type: "REDO" }).spec.surfaceTexts).toEqual(next.spec.surfaceTexts);
});
