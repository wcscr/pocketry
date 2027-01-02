import { expect, it } from "vitest";
import { parseProjectDoc, serializeProjectFile } from "@shared/gridfinity/project";
import { borderError, recessedBorder } from "@shared/gridfinity/recessed-border";
import { hasBorderConnection, validateLayout } from "@shared/gridfinity/validate";
import { applyProjectEditBatch } from "@/state/project-edit-batch";
import { binReducer, INITIAL_BIN_STATE } from "@/state/bin-reducer";
import { autoArrangeLayout, autoPlaceIncremental } from "./autoplace";
import { recessedExample } from "./recessed-border.test-support";

it("restores paused links, history, full depth and ordinary pockets after reopening", () => {
  const project = recessedExample();
  const full = { ...project.spec.recessedBorder!, fullDepth: true };
  let bin = binReducer(INITIAL_BIN_STATE, { type: "HYDRATE", ...project });
  bin = binReducer(bin, { type: "PATCH_SPEC", patch: { heightUnits: 3, recessedBorder: full } });
  expect(bin.cutouts[0].depth).toEqual({ mode: "mm", value: 12.8 });
  bin = binReducer(bin, { type: "PATCH_SPEC", patch: { recessedBorder: { ...full, enabled: false } } });
  const doc = parseProjectDoc(JSON.parse(JSON.stringify(serializeProjectFile({ ...project, spec: bin.spec,
    cutouts: bin.cutouts, history: bin.history }))))!;
  expect(doc.cutouts[0].matchBorderDepth).toBe(true);
  bin = binReducer(INITIAL_BIN_STATE, { type: "HYDRATE", ...doc });
  bin = binReducer(bin, { type: "PATCH_SPEC", patch: { heightUnits: 6 } });
  expect(bin.cutouts[0].depth).toEqual({ mode: "mm", value: 12.8 });
  bin = binReducer(bin, { type: "PATCH_SPEC", patch: { recessedBorder: full } });
  expect(bin.cutouts[0].depth).toEqual({ mode: "mm", value: 33.8 });
  expect(bin.cutouts[3]).toEqual(project.cutouts[3]);
  expect(binReducer(bin, { type: "UNDO" }).cutouts[0].depth).toEqual({ mode: "mm", value: 12.8 });
  const resized = binReducer(bin, { type: "PATCH_SPEC", patch: { fillHeightPercent: 50 } });
  expect(resized.cutouts[0].depth).toEqual({ mode: "mm", value: 16.9 });
});

it("keeps the requested depth when the fill temporarily limits it", () => {
  const { spec } = recessedExample();
  expect(recessedBorder({ ...spec, heightUnits: 2 })?.depth).toBeCloseTo(5.8);
  expect(recessedBorder({ ...spec, heightUnits: 3 })?.depth).toBe(8);
  expect(borderError({ ...spec, heightUnits: 1 })).toMatch(/height/);
  expect(borderError({ ...spec, wallSlant: { angleDeg: 5, axis: "x" } })).toMatch(/upright/);
  expect(recessedBorder({ ...spec, fill: "none" })).toBeNull();
  expect(parseProjectDoc({ ...recessedExample(), schemaVersion: 70, spec: { ...spec, recessedBorder: undefined },
    shapes: [], cutouts: [] })?.spec.recessedBorder).toBeUndefined();
});

it("pauses arrangement on contact, and suppresses only the matched border warning", () => {
  const { spec, shapes, cutouts } = recessedExample();
  const map = new Map(shapes.map(s => [s.id, s]));
  const ordinary = { ...cutouts[0], matchBorderDepth: undefined };
  expect(validateLayout(spec, [ordinary], map)).toContainEqual(expect.objectContaining({code:"border-overlap", severity:"warning"}));
  expect(validateLayout(spec, [cutouts[0]], map)).toEqual([]);
  expect(autoArrangeLayout(cutouts, map, spec.lip, spec.gridPitch, [], spec)).toBeNull();
  const central = { ...cutouts[3], matchBorderDepth: true, position: { x: 0, y: 0 } };
  expect(hasBorderConnection(spec, [central], map)).toBe(false);
  expect(autoArrangeLayout([central], map, spec.lip, spec.gridPitch, [], spec)).not.toBeNull();
  const placed = autoPlaceIncremental([shapes[0]], { ...spec, spec, shapesById: map, existing: [], keepBinSize: true });
  expect(placed.overflow).toBe(true);
  expect(validateLayout(spec, [{ ...cutouts[0], position:{x:15,y:0} }], map).some(i=>i.code==="wall-breach")).toBe(true);
});

it.each([true, false])("only explicit automation depth edits release matching (border enabled %s)", async enabled => {
  const project = recessedExample();
  project.spec.recessedBorder!.enabled = enabled;
  const [fixed, through, remaining, renamed] = project.cutouts;
  renamed.matchBorderDepth = true;
  renamed.depth = { mode: "mm", value: 8 };
  const result = await applyProjectEditBatch(project, [
    { type: "update_pocket", pocketId: fixed.id, settings: { name: "Deeper channel", depth: { mode: "mm", value: 10 } } },
    { type: "update_pocket", pocketId: through.id, settings: { depth: { mode: "through" } } },
    { type: "update_pocket", pocketId: remaining.id, settings: { depth: { mode: "remaining", floorThicknessMm: 9 } } },
    { type: "update_pocket", pocketId: renamed.id, settings: { name: "Still matched" } },
  ]);
  if (result.error) throw new Error(result.error.message);
  const reopened = parseProjectDoc(JSON.parse(JSON.stringify(serializeProjectFile(result.project))))!;
  const bin = binReducer(INITIAL_BIN_STATE, { type: "HYDRATE", ...reopened });
  const changed = binReducer(bin, { type: "PATCH_SPEC", patch: {
    recessedBorder: { ...bin.spec.recessedBorder!, enabled: true, depthMm: 12 },
  } });
  expect(changed.cutouts.slice(0, 3).every(c => !c.matchBorderDepth)).toBe(true);
  expect(changed.cutouts.slice(0, 4).map(c => c.depth)).toEqual([
    { mode: "mm", value: 10 }, { mode: "through" }, { mode: "remaining", floorThicknessMm: 9 }, { mode: "mm", value: 12 },
  ]);
  expect(changed.cutouts[0].name).toBe("Deeper channel");
  expect(changed.cutouts[3].name).toBe("Still matched");
});

it("preserves square legacy channels and checks width, depth and seating before export", async () => {
  const { insetLidError, newInsetLid } = await import("@shared/gridfinity/recessed-border");
  const doc = recessedExample();
  const border = { ...doc.spec.recessedBorder!, edgeWidthMm: 3, depthMm: 5 };
  const spec = { ...doc.spec, lip: "none" as const, recessedBorder: border };
  expect(recessedBorder(spec)).toMatchObject({ opening: 0, floor: 0, rise: 0, bandOnLid: false });
  border.openingChamferMm = 0.4;
  border.floorChamferMm = 0.4;
  border.lid = newInsetLid(spec);
  expect(insetLidError(spec)).toBeNull();
  const saved = serializeProjectFile({ ...doc, spec });
  expect(parseProjectDoc(saved)?.spec.recessedBorder).toEqual(border);
  border.depthMm = 0.75;
  expect(borderError(spec)).toMatch(/straight section/);
  border.depthMm = 5;
  border.widthMm = 1.8;
  expect(borderError(spec)).toMatch(/flat floor/);
  border.widthMm = 5;
  border.floorChamferMm = 1.1;
  expect(insetLidError(spec)).toMatch(/tapered guide/);
  border.lid = { clearanceMm: 0.35, headroomMm: 29 };
  expect(insetLidError(spec)).toMatch(/plain lid clearance/);
  border.floorChamferMm = 0;
  expect(insetLidError(spec)).toBeNull();
});

it("keeps the deck and matched pockets fixed when changing rim and channel dimensions", () => {
  const doc = recessedExample();
  let bin = binReducer(INITIAL_BIN_STATE, { type: "HYDRATE", ...doc });
  const original = bin.cutouts.map(c => c.depth);
  for (const [edgeWidthMm, widthMm, edgeRiseMm] of [[2, 5, 1.5], [2.25, 5.5, 0], [2, 6, 2]]) {
    const band = { ...doc.spec.recessedBorder!, edgeWidthMm, widthMm, edgeRiseMm,
      lid: { headroomMm: 27.5, clearanceMm: 0.45, contactRibs: true, bandOnLid: true } };
    bin = binReducer(bin, { type: "PATCH_SPEC", patch: { lip: "none", recessedBorder: band } });
    expect(bin.cutouts.map(c => c.depth)).toEqual(original);
    const saved = parseProjectDoc(serializeProjectFile({ ...doc, spec: bin.spec }))!;
    expect(recessedBorder(saved.spec)).toMatchObject({
      edge: edgeWidthMm, width: widthMm, rise: edgeRiseMm, bandOnLid: true, channelDepth: 8 + edgeRiseMm, depth: 8,
    });
    expect(recessedBorder({ ...saved.spec, fillHeightPercent: 80 })).toMatchObject({ rise: 0, bandOnLid: false });
  }
});
