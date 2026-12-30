import { version } from "../../package.json";
import { describe, expect, it } from "vitest";
import { curvesFromOutline, editCurves, sampleCurves } from "../geometry/curves";

import { parseProjectDoc, serializeProjectDoc, serializeProjectFile, withoutProjectHistory, PROJECT_SCHEMA_VERSION } from "./project";
import { MAX_HEIGHT_UNITS, parseBinSpec } from "./types";
import { rigidPocket } from "./rigid-pocket";
import { DEFAULT_PEG_BOTTOM } from "./peg-bottom";
import { DEFAULT_BIN_MATERIALS } from "./materials";
import { binWallThicknessMm } from "./standard";
import { arbitrarySizePatch, gridSizeFromArbitrary } from "./bin-size";
import airdusterV9 from "./fixtures/airduster-v9.pocketry.json";
import { labelledTabGrid } from "./label-tab.test-support";
import { textsAfterLabelTabEdit } from "./label-tab-surfaces";

const VALID = {
  schemaVersion: PROJECT_SCHEMA_VERSION,
  shapes: [
    {
      id: "s1",
      name: "tool",
      outlineMm: [
        {
          outer: [
            { x: 0, y: 0 },
            { x: 10, y: 0 },
            { x: 0, y: 10 },
          ],
          holes: [],
        },
      ],
      bboxMm: { minX: 0, minY: 0, maxX: 10, maxY: 10 },
      pointCount: 3,
      sourceMmPerPx: 0.5,
    },
  ],
  spec: parseBinSpec({ gridX: 2, gridY: 2, heightUnits: 6 }),
  cutouts: [
    {
      id: "c1",
      shapeId: "s1",
      position: { x: 0, y: 0 },
      rotationDeg: 0,
      mirrored: false,
      depth: { mode: "remaining", floorThicknessMm: 7 },
      clearanceMm: 0,
      cornerRoundMm: 1,
      topFilletMm: 0,
      bottomFilletMm: 2.8,
    },
  ],
  fingerHoles: [],
};

describe("parseProjectDoc", () => {
  it("upgrades schema 72 and keeps only distinct live intentional pocket pairs in portable copies", () => {
    const legacy = { ...VALID, schemaVersion: 72, cutouts: [...VALID.cutouts, { ...VALID.cutouts[0], id: "c2" }] };
    const original = parseProjectDoc(legacy)!;
    expect(original.schemaVersion).toBe(PROJECT_SCHEMA_VERSION);
    expect(original.intentionalOverlaps).toBeUndefined();
    const marked = parseProjectDoc({ ...original, intentionalOverlaps: [
      ["c2", "c1"], ["c1", "c2"], ["c1", "c1"], ["c2", "deleted"],
    ] })!;
    expect(marked.intentionalOverlaps).toEqual([["c1", "c2"]]);
    for (const project of [marked, withoutProjectHistory(marked)]) {
      expect(parseProjectDoc(JSON.parse(JSON.stringify(serializeProjectFile(project))))).toEqual(marked);
    }
    expect(parseProjectDoc({ ...marked, cutouts: VALID.cutouts })?.intentionalOverlaps).toBeUndefined();
    expect(parseProjectDoc({ ...marked, intentionalOverlaps: [["c1"]] })).toBeNull();
    expect(parseProjectDoc({ ...marked, intentionalOverlaps: true })).toBeNull();
  });

  it("upgrades unstamped schema 69 projects and round-trips their history in stamped backups", () => {
    const { spec, cutouts, fingerHoles } = VALID;
    const history = { index: 1, stack: [
      { label: "Before", doc: { spec, cutouts: [], fingerHoles } },
      { label: "After", doc: { spec, cutouts, fingerHoles } },
    ] };
    const legacy = { ...VALID, schemaVersion: 69, history };
    const migrated = parseProjectDoc(legacy)!;
    expect(migrated).toEqual(parseProjectDoc({ ...VALID, history }));
    expect(migrated.schemaVersion).toBe(PROJECT_SCHEMA_VERSION);
    expect(legacy.schemaVersion).toBe(69);
    const file = serializeProjectFile(migrated);
    expect(file).toMatchObject({ schemaVersion: PROJECT_SCHEMA_VERSION, designedWith: { name: "Pocketry", version } });
    expect(parseProjectDoc(JSON.parse(JSON.stringify(file)))).toEqual(migrated);
  });

  it("refreshes the exporting version without changing stored design data", () => {
    const original = parseProjectDoc(VALID)!;
    const reopened = parseProjectDoc({ ...VALID, designedWith: { name: "Pocketry", version: "1.0.0" } })!;
    expect(reopened).toEqual(original);
    expect(serializeProjectDoc(reopened)).not.toHaveProperty("designedWith");
    expect(serializeProjectFile(reopened).designedWith).toEqual({ name: "Pocketry", version });
    expect(parseProjectDoc({ ...VALID, designedWith: { name: "Pocketry", version, extra: true } })).toBeNull();
    expect(parseProjectDoc({ ...VALID, unknown: "unexpected" })).toBeNull();
  });

  it.each([false, true])("upgrades v60 with stranded labels and optional curve preview data (%s)", withCurves => {
    const before = labelledTabGrid();
    const spec = parseBinSpec({ ...before, compartments: { ...before.compartments, columns: 2 } });
    spec.surfaceTexts = textsAfterLabelTabEdit(before, before, spec);
    const curves = editCurves(curvesFromOutline(VALID.shapes[0].outlineMm),
      { shapeIndex: 0, ringIndex: -1 }, { kind: "bend", index: 0, t: 0.5, delta: { x: 0, y: -1 } });
    const legacy = { ...VALID, schemaVersion: 60, spec,
      shapes: withCurves ? [{ ...VALID.shapes[0], curvesMm: curves }] : VALID.shapes };
    const restored = parseProjectDoc(legacy)!;
    expect(restored.schemaVersion).toBe(PROJECT_SCHEMA_VERSION);
    expect(restored.spec.surfaceTexts[0].orphanedTab).toEqual(spec.surfaceTexts[0].orphanedTab);
    expect(restored.shapes[0].curvesMm).toEqual(withCurves ? curves : undefined);
    expect(restored.shapes[0].outlineMm).toEqual(withCurves ? sampleCurves(curves) : VALID.shapes[0].outlineMm);
    expect(parseProjectDoc(JSON.parse(JSON.stringify(serializeProjectDoc(restored))))).toEqual(restored);
  });
  it("migrates point-only v37 projects without inventing curves or moving vertices", () => {
    const legacy = { ...VALID, schemaVersion: 37 };
    const restored = parseProjectDoc(legacy)!;
    expect(restored.schemaVersion).toBe(PROJECT_SCHEMA_VERSION);
    expect(restored.shapes).toEqual(VALID.shapes);
    expect(restored.shapes[0].curvesMm).toBeUndefined();
  });
  it("upgrades v59 labels and preserves stranded-tab ownership in projects and history", () => {
    const before = labelledTabGrid();
    const legacy = parseProjectDoc({ ...VALID, schemaVersion: 59, spec: before, shapes: [], cutouts: [] })!;
    expect(legacy.schemaVersion).toBe(PROJECT_SCHEMA_VERSION);
    expect(legacy.spec).toEqual(before);
    const after = parseBinSpec({ ...before, compartments: { ...before.compartments, columns: 2 } });
    after.surfaceTexts = textsAfterLabelTabEdit(before, before, after);
    const doc = { ...legacy, spec: after, history: { index: 1, stack: [before, after].map(spec => ({
      label: "Change columns", doc: { spec, cutouts: [], fingerHoles: [] },
    })) } };
    const restored = parseProjectDoc(JSON.parse(JSON.stringify(serializeProjectDoc(doc))))!;
    expect(restored).toEqual(doc);
    expect(restored.spec.surfaceTexts[0].orphanedTab?.key).toBe("r0c2");
    expect(restored.history!.stack[1].doc.spec.surfaceTexts[0].orphanedTab).toEqual(after.surfaceTexts[0].orphanedTab);
    expect(parseProjectDoc({ ...doc, history: undefined, spec: { ...after, surfaceTexts: [{ ...after.surfaceTexts[0],
      orphanedTab: { ...after.surfaceTexts[0].orphanedTab!, offset: { x: Infinity, y: 0 } } }] } })).toBeNull();
    // A finite but out-of-range imported offset stays flagged instead of corrupting the next edit.
    const imported = parseProjectDoc({ ...doc, history: undefined, spec: { ...after, surfaceTexts: [{ ...after.surfaceTexts[0],
      orphanedTab: { ...after.surfaceTexts[0].orphanedTab!, offset: { x: 1e6, y: 0 } } }] } })!;
    const expanded = parseBinSpec({ ...imported.spec, compartments: before.compartments });
    expanded.surfaceTexts = textsAfterLabelTabEdit(imported.spec, imported.spec, expanded);
    expect(expanded.surfaceTexts[0]).toEqual(imported.spec.surfaceTexts[0]);
    expect(parseBinSpec(expanded)).toEqual(expanded);
  });
  it("migrates omitted tab sizes and round-trips requested sizes in every history snapshot", () => {
    const before = parseBinSpec({ ...VALID.spec, labelTab: { width: "center", recessMm: 0.5, frontRim: true } });
    const old = parseProjectDoc({ ...VALID, schemaVersion: 57, spec: before, cutouts: [],
      history: { index: 0, stack: [{ label: "Original", doc: { spec: before, cutouts: [], fingerHoles: [] } }] } })!;
    expect(old).not.toBeNull();
    expect(old.schemaVersion).toBe(PROJECT_SCHEMA_VERSION);
    expect(old.spec.labelTab).toEqual(before.labelTab);
    expect(old.history!.stack[0].doc.spec.labelTab).toEqual(before.labelTab);
    const small = parseBinSpec({ ...before, labelTab: { ...before.labelTab, width: "full", depthMm: 5, widthMm: 12 } });
    const explicit = parseBinSpec({ ...before, labelTab: { ...before.labelTab, depthMm: 15.85, widthMm: 42 } });
    const doc = parseProjectDoc({ ...old, spec: small, cutouts: VALID.cutouts,
      transformOrigins: { pockets: [{ cutout: VALID.cutouts[0], spec: small }], fingerHoles: [] },
      history: { index: 1,
        stack: [before, small, explicit].map(spec => ({ label: "Tab size", doc: { spec, cutouts: VALID.cutouts, fingerHoles: [] } })) } })!;
    expect(doc).not.toBeNull();
    const reloaded = parseProjectDoc(JSON.parse(JSON.stringify(serializeProjectDoc(doc))))!;
    expect(reloaded).toEqual(doc);
    expect(reloaded.history!.stack.map(entry => entry.doc.spec.labelTab)).toEqual([before.labelTab, small.labelTab, explicit.labelTab]);
    expect(reloaded.history!.index).toBe(1);
    expect(reloaded.transformOrigins!.pockets[0].spec.labelTab).toEqual(small.labelTab);
  });
  it.each([undefined, false, true])("preserves front rims (%s) through migration, saving and undo history", frontRim => {
    const spec = { ...VALID.spec, labelTab: { wall: "north", width: "full", recessMm: 0.5, frontRim } };
    const parsed = parseProjectDoc({ ...VALID, schemaVersion: frontRim === undefined ? 56 : PROJECT_SCHEMA_VERSION,
      spec, cutouts: [], history: { index: 0, stack: [{ label: "Front rim", doc: { spec, cutouts: [], fingerHoles: [] } }] } })!;
    expect(parsed).not.toBeNull();
    expect(parsed.spec.labelTab!.frontRim).toBe(frontRim);
    expect(parsed.history!.stack[0].doc.spec.labelTab!.frontRim).toBe(frontRim);
    expect(parseProjectDoc(JSON.parse(JSON.stringify(serializeProjectDoc(parsed))))).toEqual(parsed);
  });
  it.each([undefined, 0, 0.4, 1.2])("preserves label-tab recess (%s) through saving and undo history", recessMm => {
    const spec = { ...VALID.spec, labelTab: { wall: "north", width: "full", recessMm } };
    const doc = { ...VALID, schemaVersion: recessMm === undefined ? 55 : PROJECT_SCHEMA_VERSION, spec, cutouts: [],
      history: { index: 0, stack: [{ label: "Recess", doc: { spec, cutouts: [], fingerHoles: [] } }] } };
    const parsed = parseProjectDoc(doc)!;
    expect(parsed).not.toBeNull();
    expect(parsed.schemaVersion).toBe(PROJECT_SCHEMA_VERSION);
    expect(parsed.spec.labelTab!.recessMm).toBe(recessMm);
    expect(parsed.history!.stack[0].doc.spec.labelTab!.recessMm).toBe(recessMm);
    expect(parseProjectDoc(JSON.parse(JSON.stringify(serializeProjectDoc(parsed))))).toEqual(parsed);
  });
  it.each([undefined, false, true])("round-trips automatic label placement (%s) and history", autoWall => {
    const spec = { ...VALID.spec, lip: "none", wallSlant: { axis: "x", angleDeg: 20 }, labelTab: { wall: "west", autoWall, width: "full" } };
    const parsed = parseProjectDoc({ ...VALID, spec, cutouts: [], history: { index: 0, stack: [
      { label: "Label placement", doc: { spec, cutouts: [], fingerHoles: [] } },
    ] } });
    expect(parsed).not.toBeNull();
    expect(parsed!.spec.labelTab!.autoWall).toBe(autoWall);
    expect(parseProjectDoc(JSON.parse(JSON.stringify(serializeProjectDoc(parsed!))))).toEqual(parsed);
  });

  it.each([12, 42, 50.5, 51, MAX_HEIGHT_UNITS])("round-trips a %sU bin and its saved history", heightUnits => {
    const parsed = parseProjectDoc({
      ...VALID, cutouts: [], spec: { ...VALID.spec, heightUnits },
      history: { index: 1, stack: [
        { label: "Before", doc: { spec: VALID.spec, cutouts: [], fingerHoles: [] } },
        { label: "Change bin height", doc: { spec: { ...VALID.spec, heightUnits }, cutouts: [], fingerHoles: [] } },
      ] },
    });
    expect(parsed).not.toBeNull();
    expect(parsed!.spec.heightUnits).toBe(heightUnits);
    expect(parseProjectDoc(JSON.parse(JSON.stringify(serializeProjectDoc(parsed!))))).toEqual(parsed);
  });

  it("rejects heights above the design ceiling and preserves half-unit grid increments", () => {
    for (const heightUnits of [MAX_HEIGHT_UNITS + 0.5, 50.25]) {
      expect(parseProjectDoc({ ...VALID, spec: { ...VALID.spec, heightUnits } })).toBeNull();
    }
  });

  it.each([37, 38, 39, 40, 44, 45, 46])("migrates v%s projects and saves a slanted wall through history", schemaVersion => {
    const old = { ...VALID, schemaVersion };
    const migrated = parseProjectDoc(old)!;
    expect(migrated.spec.wallSlant).toBeNull();
    const slanted = { ...migrated.spec, lip: "none" as const, wallSlant: { axis: "y" as const, angleDeg: -75, side: "positive" as const } };
    const saved = { ...migrated, spec: slanted, history: { index: 1, stack: [
      { doc: { spec: migrated.spec, cutouts: migrated.cutouts, fingerHoles: migrated.fingerHoles }, label: "Before" },
      { doc: { spec: slanted, cutouts: migrated.cutouts, fingerHoles: migrated.fingerHoles }, label: "Slant walls" },
    ] } };
    expect(parseProjectDoc(JSON.parse(JSON.stringify(saved)))).toEqual(saved);
  });
  it.each([40, 45])("keeps v%s slanted projects tilting both walls", schemaVersion => {
    const doc = parseProjectDoc({ ...VALID, schemaVersion,
      spec: { ...VALID.spec, lip: "none", wallSlant: { axis: "x", angleDeg: 20 } } })!;
    expect(doc.spec.wallSlant).toEqual({ axis: "x", angleDeg: 20 });
  });
  it.each([31, 47, 48])("migrates v%s wall defaults through the design, history, and transform references", schemaVersion => {
    const { wallThicknessMm: _removed, ...spec } = VALID.spec;
    const cutouts = [parseProjectDoc(VALID)!.cutouts[0]];
    const legacySpec = { ...spec, fill: "none", heightUnits: 20, ...(schemaVersion >= 32 ? { wallThicknessMm: 0.95 } : {}) };
    const doc = { spec: legacySpec, cutouts, fingerHoles: [] };
    const legacy = { ...VALID, ...doc, schemaVersion,
      history: { stack: [{ doc, label: "Opened" }], index: 0 },
      transformOrigins: { pockets: [{ cutout: cutouts[0], spec: legacySpec }], fingerHoles: [] } };
    const original = JSON.stringify(legacy);
    const migrated = parseProjectDoc(legacy)!;
    expect(migrated.schemaVersion).toBe(PROJECT_SCHEMA_VERSION);
    expect(migrated.spec.wallThicknessMm).toBeNull();
    expect(migrated.history!.stack[0].doc.spec.wallThicknessMm).toBeNull();
    expect(migrated.transformOrigins!.pockets[0].spec.wallThicknessMm).toBeNull();
    expect(binWallThicknessMm(migrated.spec)).toBe(1.6);
    expect(binWallThicknessMm({ ...migrated.spec, heightUnits: 8 })).toBe(1.2);
    expect(JSON.stringify(legacy)).toBe(original);
    const thick = { ...migrated.spec, wallThicknessMm: 2.4 };
    const saved = { ...migrated, spec: thick, history: { index: 1, stack: [
      migrated.history!.stack[0],
      { doc: { ...migrated.history!.stack[0].doc, spec: thick }, label: "Change wall thickness" },
    ] } };
    expect(parseProjectDoc(JSON.parse(JSON.stringify(saved)))).toEqual(saved);
  });
  it.each([null, 0.95, 1.2, 1.6, 2.4])("round-trips automatic or fixed %s mm walls through history and transform origins", wallThicknessMm => {
    const source = parseProjectDoc(VALID)!;
    const spec = parseBinSpec({ ...source.spec, fill: "none", heightUnits: 20, wallThicknessMm });
    const doc = { spec, cutouts: source.cutouts, fingerHoles: [] };
    const saved = { ...source, ...doc,
      history: { index: 1, stack: [
        { label: "Before", doc: { ...doc, spec: { ...spec, heightUnits: 7.5 } } },
        { label: "Change bin height", doc },
      ] },
      transformOrigins: { pockets: [{ spec, cutout: source.cutouts[0] }], fingerHoles: [] },
    };
    const restored = parseProjectDoc(JSON.parse(JSON.stringify(serializeProjectDoc(saved))));
    expect(restored).toEqual(saved);
    expect(parseProjectDoc({ ...saved, schemaVersion: 49 })).toEqual(saved);
    expect(parseProjectDoc({ ...saved, schemaVersion: 50 })).toEqual(saved);
    if (wallThicknessMm !== 0.95) {
      expect(parseProjectDoc({ ...saved, schemaVersion: 47 })).toEqual(saved);
      expect(parseProjectDoc({ ...saved, schemaVersion: 48 })).toEqual(saved);
    }
  });
  it.each([true, false])("preserves automatic flat-bottom provenance=%s through saving, history and transform references", autoFlatBottom => {
    const source = parseProjectDoc(VALID)!;
    const spec = parseBinSpec({ ...source.spec, ...arbitrarySizePatch(source.spec), autoFlatBottom });
    const doc = { spec, cutouts: source.cutouts, fingerHoles: [] };
    const saved = { ...source, ...doc,
      history: { index: 1, stack: [
        { label: "Before", doc: { ...doc, spec: source.spec } },
        { label: "Arbitrary", doc },
      ] },
      transformOrigins: { pockets: [{ spec, cutout: source.cutouts[0] }], fingerHoles: [] },
    };
    const restored = parseProjectDoc(JSON.parse(JSON.stringify(serializeProjectDoc(saved))))!;
    expect(restored).toEqual(saved);
    expect(gridSizeFromArbitrary(restored.spec, "full")?.flatBottom).toBe(!autoFlatBottom);
    expect(gridSizeFromArbitrary(restored.history!.stack[1].doc.spec, "full")?.flatBottom).toBe(!autoFlatBottom);
    const { autoFlatBottom: _removed, ...legacySpec } = spec;
    const legacy = { ...saved, schemaVersion: 49, spec: legacySpec,
      history: { index: 0, stack: [{ label: "Legacy", doc: { ...doc, spec: legacySpec } }] },
      transformOrigins: { pockets: [{ spec: legacySpec, cutout: source.cutouts[0] }], fingerHoles: [] },
    };
    const migrated = parseProjectDoc(legacy)!;
    expect(migrated.spec.autoFlatBottom).toBe(false);
    expect(migrated.history!.stack[0].doc.spec.autoFlatBottom).toBe(false);
    expect(migrated.transformOrigins!.pockets[0].spec.autoFlatBottom).toBe(false);
    expect(gridSizeFromArbitrary(migrated.spec, "full")?.flatBottom).toBe(true);
  });
  it.each([true, false])("preserves released v25 fill-depth references and history (adjustment=%s)", adjustFixedPocketDepths => {
    const original = parseProjectDoc(VALID)!;
    const spec = { ...original.spec, fillHeightPercent: 75, adjustFixedPocketDepths };
    const cutouts = [{ ...original.cutouts[0], depth: { mode: "mm" as const, value: adjustFixedPocketDepths ? 11.55 : 20 },
      fillHeightReference: { topZ: 40.8, position: { x: 0, y: 0 }, depth: { mode: "mm" as const, value: 20 } } }];
    const doc = { spec, cutouts, fingerHoles: [] };
    const legacy = { ...original, ...doc, schemaVersion: 25,
      history: { stack: [{ doc, label: adjustFixedPocketDepths ? "Adjust fixed pocket depths" : "Restore original pocket depths" }], index: 0 },
      transformOrigins: { pockets: [{ cutout: cutouts[0], spec }], fingerHoles: [] } };
    const migrated = parseProjectDoc(JSON.parse(JSON.stringify(legacy)))!;
    expect(migrated).toEqual({ ...legacy, schemaVersion: PROJECT_SCHEMA_VERSION });
    expect(parseProjectDoc(JSON.parse(JSON.stringify(migrated)))).toEqual(migrated);
  });

  it("migrates v24 without changing ordinary pockets or as-drawn references", () => {
    const source = parseProjectDoc(VALID)!;
    const legacy = { ...source, schemaVersion: 24, transformOrigins: { pockets: [{ cutout: source.cutouts[0], spec: source.spec }], fingerHoles: [] } };
    const migrated = parseProjectDoc(legacy)!;
    expect(migrated.schemaVersion).toBe(PROJECT_SCHEMA_VERSION);
    expect(migrated.cutouts).toEqual(source.cutouts);
    expect(migrated.transformOrigins).toEqual(legacy.transformOrigins);
    expect(migrated.cutouts[0].profileBottom).toBeUndefined();
  });
  it("converts prototype profiles in every history snapshot and rejects malformed prototypes", () => {
    const source = parseProjectDoc(VALID)!;
    const before = { spec: source.spec, cutouts: source.cutouts, fingerHoles: [] };
    const after = { ...before, cutouts: [{ ...source.cutouts[0], tilt: { xDeg: 30, yDeg: 0 },
      profileBottom: { edge: "right" as const, widthMm: 8, elevationMm: 45 } }] };
    const project = { ...source, ...after, history: { stack: [{ doc: before, label: "Before" }, { doc: after, label: "Profile bottom" }], index: 1 } };
    const migrated = parseProjectDoc(JSON.parse(JSON.stringify(project)))!;
    expect(migrated.cutouts[0]).toMatchObject({depth:{mode:"mm",value:8},elevationMm:45,tilt:{xDeg:0,yDeg:90}});
    expect(migrated.history?.stack[0].doc).toEqual(before);
    expect(migrated.history?.stack[1].doc.cutouts).toEqual(migrated.cutouts);
    expect(JSON.stringify(parseProjectDoc(JSON.parse(JSON.stringify(migrated))))).toBe(JSON.stringify(migrated));
    const bad = structuredClone(project);
    bad.history.stack[1].doc.cutouts[0].profileBottom!.widthMm = -1;
    expect(parseProjectDoc(bad)).toBeNull();
  });
  it("migrates version 24 projects and history without changing existing pocket geometry", () => {
    const { adjustFixedPocketDepths: _removed, ...spec } = VALID.spec;
    const cutouts = [parseProjectDoc(VALID)!.cutouts[0]];
    const doc = { spec, cutouts, fingerHoles: [] };
    const legacy = { ...VALID, ...doc, schemaVersion: 24,
      transformOrigins: { pockets: [{ cutout: cutouts[0], spec }], fingerHoles: [] },
      history: { stack: [{ doc, label: "Start" }], index: 0 } };
    const migrated = parseProjectDoc(legacy)!;
    expect(migrated).not.toBeNull();
    expect(migrated.spec.adjustFixedPocketDepths).toBe(false);
    expect(migrated.history!.stack[0].doc.spec.adjustFixedPocketDepths).toBe(false);
    expect(migrated.transformOrigins!.pockets[0].spec.adjustFixedPocketDepths).toBe(false);
    expect(migrated.cutouts).toEqual(cutouts);
    expect(migrated.transformOrigins!.pockets[0].cutout).toEqual(cutouts[0]);
    expect(migrated.cutouts[0].fillHeightReference).toBeUndefined();
  });

  it("migrates legacy fill heights in the current design and every undo/redo snapshot", () => {
    const { fillHeightPercent: _removed, ...spec } = VALID.spec;
    const doc = { spec, cutouts: [], fingerHoles: [] };
    const legacy = { ...VALID, ...doc, schemaVersion: 19, history: {
      stack: [
        { doc, label: "Start" },
        { doc: { ...doc, spec: { ...spec, gridX: 3 } }, label: "Change width" },
      ], index: 0,
    } };
    const original = JSON.stringify(legacy);
    const migrated = parseProjectDoc(legacy)!;
    expect(migrated.schemaVersion).toBe(PROJECT_SCHEMA_VERSION);
    expect(migrated.spec.fillHeightPercent).toBe(100);
    expect(migrated.history!.stack.map(entry => entry.doc.spec.fillHeightPercent)).toEqual([100, 100]);
    expect(migrated.history!.index).toBe(0);
    expect(JSON.stringify(legacy)).toBe(original);
    expect(JSON.stringify(parseProjectDoc(JSON.parse(JSON.stringify(migrated))))).toBe(JSON.stringify(migrated));
  });

  it("round-trips a long access groove and its undo history without changing existing geometry", () => {
    const fingerHole = { id: "long", kind: "oblong-deep-scoop", center: { x: 0, y: 0 },
      diameterMm: 23, depthMm: 10, lengthMm: 193, topFilletMm: 0.6 };
    const doc = { spec: { ...VALID.spec, gridX: 5, gridY: 5 }, cutouts: VALID.cutouts, fingerHoles: [fingerHole] };
    const project = parseProjectDoc({ ...VALID, ...doc, history: {
      stack: [
        { doc: { ...doc, fingerHoles: [{ ...fingerHole, lengthMm: 160 }] }, label: "Start" },
        { doc, label: "Change length" },
      ], index: 1,
    } });
    expect(project).not.toBeNull();
    expect(project?.fingerHoles[0]).toMatchObject(fingerHole);
    expect(project?.history?.stack[0].doc.fingerHoles[0].lengthMm).toBe(160);
    expect(parseProjectDoc(JSON.parse(JSON.stringify(project)))).toEqual(project);
  });

  it("round-trips custom fill height and saved history", () => {
    const doc = { spec: { ...VALID.spec, fillHeightPercent: 37.5 }, cutouts: [], fingerHoles: [] };
    const project = parseProjectDoc({ ...VALID, ...doc, history: {
      stack: [{ doc: { ...doc, spec: VALID.spec }, label: "Start" }, { doc, label: "Change fill height" }], index: 1,
    } });
    expect(project?.spec.fillHeightPercent).toBe(37.5);
    expect(parseProjectDoc(JSON.parse(JSON.stringify(project)))).toEqual(project);
  });

  it("preserves independent pocket names alongside unnamed legacy placements", () => {
    const doc = parseProjectDoc({ ...VALID, cutouts: [
      { ...VALID.cutouts[0], name: "  First pocket  " },
      { ...VALID.cutouts[0], id: "copy" },
      { ...VALID.cutouts[0], id: "second-copy", name: "Second pocket" },
    ] });
    expect(doc?.cutouts.map(cutout => cutout.name)).toEqual(["First pocket", undefined, "Second pocket"]);
    expect(doc?.shapes).toEqual(VALID.shapes);
    expect(parseProjectDoc(JSON.parse(JSON.stringify(doc)))).toEqual(doc);
    for (const name of ["", "   ", null, 42]) {
      expect(parseProjectDoc({ ...VALID, cutouts: [{ ...VALID.cutouts[0], name }] })).toBeNull();
    }
  });

  it("preserves finger access names through save and reload alongside unnamed legacy holes", () => {
    const doc = parseProjectDoc({
      ...VALID,
      fingerHoles: [
        { id: "named", name: "Thumb access", center: { x: 0, y: 0 } },
        { id: "legacy", center: { x: 15, y: 0 } },
      ],
    });
    expect(doc?.fingerHoles[0].name).toBe("Thumb access");
    expect(doc?.fingerHoles[1].name).toBeUndefined();
    expect(parseProjectDoc(JSON.parse(JSON.stringify(doc)))).toEqual(doc);
  });


  it("round-trips a 3 by 5 standard-cell bin at quarter pitch", () => {
    const doc = parseProjectDoc({ ...VALID, spec: { ...VALID.spec, gridX: 12, gridY: 20, gridPitch: "quarter" } });
    expect(doc?.spec).toMatchObject({ gridX: 12, gridY: 20, gridPitch: "quarter" });
    expect(parseProjectDoc(JSON.parse(JSON.stringify(doc)))).toEqual(doc);
  });

  it("migrates the complete New Airduster Layout without changing any saved geometry or settings", () => {
    const original = JSON.stringify(airdusterV9);
    const doc = parseProjectDoc(airdusterV9);
    const { liteBase: _removed, ...spec } = airdusterV9.spec;
    expect(doc).toEqual({ ...airdusterV9, spec: { ...spec, bottomFilletRadiusMm: 0, compartments: { rows: 1, columns: 1, dividerThicknessMm: 1.2, scoop: false }, flatBottom: false, autoFlatBottom: false, arbitrarySizeMm: null, pegBottom: null, fillHeightPercent: 100, adjustFixedPocketDepths: false, surfaceTexts: [], textColor: null, wallThicknessMm: null, wallSlant: null }, schemaVersion: PROJECT_SCHEMA_VERSION });
    expect(doc!.shapes).toHaveLength(7);
    expect(doc!.cutouts).toHaveLength(4);
    expect(doc!.fingerHoles).toHaveLength(2);
    const named = { ...doc!, name: "New Airduster Layout", keepBinSize: true };
    expect(parseProjectDoc(JSON.parse(JSON.stringify(named)))).toEqual(named);
    expect(JSON.stringify(airdusterV9)).toBe(original);
    expect(doc!.shapes.every((shape) => shape.traceMarginMm === undefined)).toBe(true);
  });

  it("preserves new metadata through repeated round trips", () => {
    const doc = parseProjectDoc({ ...VALID, name: "Workshop tools", keepBinSize: true,
      shapes: VALID.shapes.map((shape) => ({ ...shape, traceMarginMm: 0.5 })) });
    expect(doc).not.toBeNull();
    expect(parseProjectDoc(JSON.parse(JSON.stringify(doc)))).toEqual(doc);
    expect(doc!.shapes[0].traceMarginMm).toBe(0.5);
  });
  it("round-trips negative pocket clearance without changing the saved trace", () => {
    const doc = parseProjectDoc({ ...VALID, cutouts: [{ ...VALID.cutouts[0], clearanceMm: -0.7 }] });
    expect(doc?.cutouts[0].clearanceMm).toBe(-0.7);
    expect(doc?.shapes[0].outlineMm).toEqual(VALID.shapes[0].outlineMm);
    expect(parseProjectDoc(JSON.parse(JSON.stringify(doc)))).toEqual(doc);
  });

  it("round-trips a valid document", () => {
    const doc = parseProjectDoc(VALID);
    expect(doc).not.toBeNull();
    expect(doc!.shapes).toHaveLength(1);
    expect(doc!.cutouts[0].shapeId).toBe("s1");
    expect(doc!.cutouts[0]).toMatchObject({
      scaleX: 1,
      scaleY: 1,
      aspectRatioLocked: true,
    });
  });

  it("migrates schema v7 placements with identity scale", () => {
    const previous = JSON.parse(JSON.stringify(VALID)) as Record<string, unknown>;
    previous.schemaVersion = 7;
    const doc = parseProjectDoc(previous);
    expect(doc?.schemaVersion).toBe(PROJECT_SCHEMA_VERSION);
    expect(doc?.cutouts[0]).toMatchObject({
      scaleX: 1,
      scaleY: 1,
      aspectRatioLocked: true,
    });
  });

  it("migrates schema v8 finger access features with sharp edge defaults", () => {
    const previous = JSON.parse(JSON.stringify(VALID)) as Record<string, unknown>;
    previous.schemaVersion = 8;
    previous.fingerHoles = [
      {
        id: "f1",
        kind: "straight",
        center: { x: 4, y: 1 },
        diameterMm: 20,
        depthMm: 12,
      },
    ];

    const doc = parseProjectDoc(previous);
    expect(doc?.schemaVersion).toBe(PROJECT_SCHEMA_VERSION);
    expect(doc?.fingerHoles[0]).toMatchObject({
      topFilletMm: 0,
      bottomFilletMm: 0,
    });
  });

  it("returns null rather than throwing on garbage", () => {
    expect(parseProjectDoc(undefined)).toBeNull();
    expect(parseProjectDoc({ schemaVersion: 3, shapes: [], spec: {}, cutouts: [] })).toBeNull();
    expect(parseProjectDoc({ ...VALID, extra: true })).toBeNull();
    expect(
      parseProjectDoc({ ...VALID, cutouts: [{ id: "broken" }] }),
    ).toBeNull();
  });
});

describe("project file round trip", () => {
  it("preserves round and oblong deep-scoop finger access features through JSON", () => {
    const withFeatures = JSON.parse(JSON.stringify(VALID)) as Record<string, unknown>;
    withFeatures.fingerHoles = [
        {
          id: "f1",
          kind: "straight",
          center: { x: 4, y: 1 },
          diameterMm: 20,
          depthMm: 12,
          topFilletMm: 1.2,
          bottomFilletMm: 2.4,
        },
        {
          id: "f2",
          kind: "scoop",
          center: { x: -4, y: 0 },
          diameterMm: 28,
          depthMm: 10,
        },
        {
          id: "f3",
          kind: "deep-scoop",
          center: { x: 12, y: 0 },
          diameterMm: 16,
          depthMm: 38,
        },
        {
          id: "f4",
          kind: "oblong-deep-scoop",
          center: { x: 0, y: 12 },
          diameterMm: 12,
          depthMm: 32,
          lengthMm: 48,
          rotationDeg: 35,
        },
      ];
    // The exact path the Save file / Open file buttons take.
    const doc = parseProjectDoc(JSON.parse(JSON.stringify(withFeatures)));
    expect(doc).not.toBeNull();
    expect(doc!.cutouts[0].fingerHoles).toEqual([]);
    expect(doc!.fingerHoles).toHaveLength(4);
    expect(doc!.fingerHoles[0]).toMatchObject({
      topFilletMm: 1.2,
      bottomFilletMm: 2.4,
    });
    expect(doc!.fingerHoles[1]).toMatchObject({
      id: "f2",
      kind: "scoop",
      depthMm: 10,
    });
    expect(doc!.fingerHoles[2]).toMatchObject({
      id: "f3",
      kind: "deep-scoop",
      depthMm: 38,
    });
    expect(doc!.fingerHoles[3]).toMatchObject({
      id: "f4",
      kind: "oblong-deep-scoop",
      lengthMm: 48,
      rotationDeg: 35,
    });
  });

  it("migrates a schema-v1 scoop into a typed finger access", () => {
    const legacy = JSON.parse(JSON.stringify(VALID)) as Record<string, unknown>;
    legacy.schemaVersion = 1;
    delete legacy.fingerHoles;
    (legacy.cutouts as Record<string, unknown>[])[0] = {
      ...(legacy.cutouts as Record<string, unknown>[])[0],
      fingerHoles: [{ id: "f1", center: { x: 4, y: 1 }, diameterMm: 20 }],
      scoop: { center: { x: -4, y: 0 }, diameterMm: 28, depthMm: 10 },
    };
    const doc = parseProjectDoc(legacy);
    expect(doc?.schemaVersion).toBe(PROJECT_SCHEMA_VERSION);
    expect(doc?.cutouts[0].fingerHoles).toEqual([]);
    expect(doc?.fingerHoles.map((hole) => hole.kind)).toEqual([
      "straight",
      "scoop",
    ]);
    expect(doc?.fingerHoles[1].id).toBe("legacy-scoop");
  });

  it("migrates schema v2 with the safe sharp top-edge default", () => {
    const legacy = JSON.parse(JSON.stringify(VALID)) as Record<string, unknown>;
    legacy.schemaVersion = 2;
    delete legacy.fingerHoles;
    delete (legacy.cutouts as Record<string, unknown>[])[0].topFilletMm;

    const doc = parseProjectDoc(legacy);
    expect(doc?.schemaVersion).toBe(PROJECT_SCHEMA_VERSION);
    expect(doc?.cutouts[0].topFilletMm).toBe(0);
  });

  it("still accepts a featureless schema-v1 document", () => {
    const { fingerHoles: _currentHoles, ...legacy } = VALID;
    const doc = parseProjectDoc({ ...legacy, schemaVersion: 1 });
    expect(doc!.schemaVersion).toBe(PROJECT_SCHEMA_VERSION);
    expect(doc!.cutouts[0].fingerHoles).toEqual([]);
    expect(doc!.fingerHoles).toEqual([]);
  });

  it("migrates schema v3 projects to a rectangular footprint", () => {
    const legacy = JSON.parse(JSON.stringify(VALID)) as Record<string, unknown>;
    legacy.schemaVersion = 3;
    delete legacy.fingerHoles;
    delete ((legacy.spec as Record<string, unknown>).footprint);
    const doc = parseProjectDoc(legacy);
    expect(doc?.schemaVersion).toBe(PROJECT_SCHEMA_VERSION);
    expect(doc?.spec.footprint).toEqual({ kind: "rectangle" });
  });

  it("migrates schema v4 finger access features without changing their geometry", () => {
    const legacy = JSON.parse(JSON.stringify(VALID)) as Record<string, unknown>;
    legacy.schemaVersion = 4;
    delete legacy.fingerHoles;
    (legacy.cutouts as Record<string, unknown>[])[0] = {
      ...(legacy.cutouts as Record<string, unknown>[])[0],
      fingerHoles: [
        {
          id: "f1",
          kind: "scoop",
          center: { x: 4, y: 0 },
          diameterMm: 18,
          depthMm: 8,
        },
      ],
    };
    const doc = parseProjectDoc(legacy);
    expect(doc?.schemaVersion).toBe(PROJECT_SCHEMA_VERSION);
    expect(doc?.cutouts[0].fingerHoles).toEqual([]);
    expect(doc?.fingerHoles[0]).toMatchObject({
      kind: "scoop",
      diameterMm: 18,
      depthMm: 8,
    });
  });

  it("normalizes the prototype oblong scoop into a vertical deep scoop", () => {
    const prototype = JSON.parse(JSON.stringify(VALID)) as Record<string, unknown>;
    prototype.schemaVersion = 4;
    delete prototype.fingerHoles;
    (prototype.cutouts as Record<string, unknown>[])[0] = {
      ...(prototype.cutouts as Record<string, unknown>[])[0],
      fingerHoles: [
        {
          id: "prototype",
          kind: "oblong-scoop",
          center: { x: 4, y: 0 },
          diameterMm: 18,
          depthMm: 24,
          reachMm: 30,
          directionDeg: 180,
        },
      ],
    };
    const doc = parseProjectDoc(prototype);
    expect(doc?.fingerHoles[0]).toEqual({
      id: "prototype",
      kind: "deep-scoop",
      center: { x: 4, y: 0 },
      diameterMm: 18,
      depthMm: 24,
      topFilletMm: 0,
      bottomFilletMm: 0,
      rotationDeg: undefined,
    });
  });

  it("migrates schema v5 projects before saving oblong deep scoops", () => {
    const legacy = JSON.parse(JSON.stringify(VALID)) as Record<string, unknown>;
    legacy.schemaVersion = 5;
    delete legacy.fingerHoles;
    const doc = parseProjectDoc(legacy);
    expect(doc?.schemaVersion).toBe(PROJECT_SCHEMA_VERSION);
    expect(doc?.cutouts).toHaveLength(1);
  });

  it("migrates v6 pocket-local holes into fixed bin-local positions", () => {
    const legacy = JSON.parse(JSON.stringify(VALID)) as Record<string, unknown>;
    legacy.schemaVersion = 6;
    delete legacy.fingerHoles;
    (legacy.cutouts as Record<string, unknown>[])[0] = {
      ...(legacy.cutouts as Record<string, unknown>[])[0],
      position: { x: 10, y: 20 },
      rotationDeg: 90,
      fingerHoles: [
        {
          id: "migrated",
          kind: "oblong-deep-scoop",
          center: { x: 4, y: 1 },
          diameterMm: 10,
          depthMm: 25,
          lengthMm: 30,
          rotationDeg: 0,
        },
      ],
    };
    const doc = parseProjectDoc(legacy);
    expect(doc?.cutouts[0].fingerHoles).toEqual([]);
    expect(doc?.fingerHoles[0].center.x).toBeCloseTo(9, 9);
    expect(doc?.fingerHoles[0].center.y).toBeCloseTo(24, 9);
    expect(doc?.fingerHoles[0].rotationDeg).toBeCloseTo(90, 9);
  });
});


describe("removed Lite Base migration", () => {
  it.each([1, 2, 3, 4, 5, 6, 7, 8, 9, 10])("migrates v%s with the removed flag", (schemaVersion) => {
    const legacy = JSON.parse(JSON.stringify(VALID)) as Record<string, unknown>;
    legacy.schemaVersion = schemaVersion;
    if (schemaVersion < 7) delete legacy.fingerHoles;
    (legacy.spec as Record<string, unknown>).liteBase = true;
    const migrated = parseProjectDoc(legacy);
    expect(migrated?.schemaVersion).toBe(PROJECT_SCHEMA_VERSION);
    expect(migrated?.spec).not.toHaveProperty("liteBase");
  });

  it.each([true, false])("migrates v10 liteBase=%s while preserving the project", (liteBase) => {
    const current = parseProjectDoc(VALID)!;
    const legacy = { ...current, schemaVersion: 10, name: "My tools", keepBinSize: true,
      spec: { ...current.spec, liteBase } };
    expect(parseProjectDoc(legacy)).toEqual({ ...current, name: "My tools", keepBinSize: true });
    expect(legacy.spec.liteBase).toBe(liteBase);
  });

  it("rejects malformed legacy flags and removed fields in current documents", () => {
    const current = parseProjectDoc(VALID)!;
    expect(parseProjectDoc({ ...current, schemaVersion: 10, spec: { ...current.spec, liteBase: "yes" } })).toBeNull();
    expect(parseProjectDoc({ ...current, spec: { ...current.spec, liteBase: true } })).toBeNull();
  });
});


describe("flat bottom projects", () => {
  it("defaults existing v11 documents to Gridfinity and preserves flat projects on reload", () => {
    const legacy = JSON.parse(JSON.stringify(VALID));
    legacy.schemaVersion = 11;
    delete legacy.spec.flatBottom;
    expect(parseProjectDoc(legacy)?.spec.flatBottom).toBe(false);
    const flat = parseProjectDoc({ ...VALID, spec: { ...VALID.spec, flatBottom: true } });
    expect(flat?.spec.flatBottom).toBe(true);
    expect(parseProjectDoc(JSON.parse(JSON.stringify(flat)))).toEqual(flat);
  });
});


it("round-trips flat-ended scoops and migrates v12 without changing existing geometry", () => {
  const old = parseProjectDoc({ ...VALID, schemaVersion: 12, spec: { ...VALID.spec, flatBottom: true } });
  expect(old).not.toBeNull();
  expect(old!.schemaVersion).toBe(PROJECT_SCHEMA_VERSION);
  expect(old!.spec.flatBottom).toBe(true);
  const doc = parseProjectDoc({ ...old!, fingerHoles: [{
    id: "flat", kind: "flat-ended-scoop", center: { x: 10, y: -5 },
    diameterMm: 16, lengthMm: 55, depthMm: 2, rotationDeg: 35,
    topFilletMm: 1, bottomFilletMm: 0,
  }] });
  expect(doc!.fingerHoles[0]).toMatchObject({ kind: "flat-ended-scoop", lengthMm: 55, rotationDeg: 35 });
  expect(parseProjectDoc(JSON.parse(JSON.stringify(doc)))).toEqual(doc);
  expect(doc!.cutouts).toEqual(old!.cutouts);
  expect(parseProjectDoc({ ...doc!, schemaVersion: PROJECT_SCHEMA_VERSION + 1 })).toBeNull();
});

it("migrates v13 without rewriting finger-access geometry and persists new slot choices", () => {
  const previous = parseProjectDoc({ ...VALID, fingerHoles: [
    { id: "legacy", kind: "scoop", center: { x: 0, y: 0 }, diameterMm: 18, depthMm: 30 },
    { id: "flat", kind: "flat-ended-scoop", center: { x: 10, y: 5 }, diameterMm: 24, lengthMm: 6, depthMm: 1, rotationDeg: 37 },
  ] })!;
  expect(parseProjectDoc({ ...previous, schemaVersion: 13 })).toEqual(previous);
  const current = parseProjectDoc({ ...previous, fingerHoles: [
    { ...previous.fingerHoles[1], kind: "flat-ended-straight", bottomFilletMm: 2 },
    { ...previous.fingerHoles[1], id: "rounded", kind: "oblong-straight", lengthMm: 40 },
    { ...previous.fingerHoles[1], id: "round", kind: "straight", slotEnds: "flat" },
  ] });
  expect(current).not.toBeNull();
  expect(parseProjectDoc(JSON.parse(JSON.stringify(current)))).toEqual(current);
  expect(current?.fingerHoles[2]).toMatchObject({ slotEnds: "flat", lengthMm: 6, rotationDeg: 37 });
  expect(parseProjectDoc({ ...current, fingerHoles: [{ ...current!.fingerHoles[0], slotEnds: "invalid" }] })).toBeNull();
});

it("migrates v14 with sharp slot corners and round-trips explicit and retained corner radii", () => {
  const previous = { ...VALID, schemaVersion: 14, fingerHoles: [
    { id: "slot", kind: "flat-ended-scoop", center: { x: 0, y: 0 }, diameterMm: 24, lengthMm: 6, depthMm: 1 },
  ] };
  const source = JSON.stringify(previous);
  const migrated = parseProjectDoc(previous)!;
  expect(migrated.schemaVersion).toBe(PROJECT_SCHEMA_VERSION);
  expect(migrated.fingerHoles[0].cornerRoundMm).toBeUndefined();
  expect(JSON.stringify(previous)).toBe(source);
  for (const kind of ["flat-ended-scoop", "flat-ended-straight", "straight", "oblong-straight"]) {
    const doc = parseProjectDoc({ ...migrated, fingerHoles: [{ ...migrated.fingerHoles[0], kind, cornerRoundMm: 8 }] });
    expect(doc?.fingerHoles[0]).toMatchObject({ kind, cornerRoundMm: 8, lengthMm: 6, depthMm: 1 });
    expect(parseProjectDoc(JSON.parse(JSON.stringify(doc)))).toEqual(doc);
  }
});

it.each([
  { version: 20, fill: 55, tilt: undefined, offset: undefined },
  { version: 20, fill: undefined, tilt: { xDeg: 12, yDeg: 30 }, offset: undefined },
  { version: 21, fill: undefined, tilt: { xDeg: 12, yDeg: 30 }, offset: 2 },
])("migrates both version-20 branches and v21 without losing history: %j", ({ version, fill, tilt, offset }) => {
  const { fillHeightPercent: _fill, ...oldSpec } = VALID.spec;
  const spec = fill === undefined ? oldSpec : { ...oldSpec, fillHeightPercent: fill };
  const cutouts = [{ ...VALID.cutouts[0], ...(tilt ? { tilt } : {}), ...(offset === undefined ? {} : { zOffsetMm: offset }) }];
  const doc = { spec, cutouts, fingerHoles: [] };
  const input = { ...VALID, ...doc, schemaVersion: version, history: {
    stack: [{ doc, label: "Start" }, { doc: { ...doc, cutouts: [{ ...cutouts[0], position: { x: 10, y: 5 } }] }, label: "Move" }], index: 0,
  } };
  const serialized = JSON.stringify(input), migrated = parseProjectDoc(input)!;
  expect(migrated).not.toBeNull();
  expect(migrated.schemaVersion).toBe(PROJECT_SCHEMA_VERSION);
  expect(migrated.spec.fillHeightPercent).toBe(fill ?? 100);
  for (const entry of migrated.history!.stack) {
    expect(entry.doc.spec.fillHeightPercent).toBe(fill ?? 100);
    expect(entry.doc.cutouts[0].tilt).toEqual(tilt);
    expect(entry.doc.cutouts[0].zOffsetMm).toBe(offset);
  }
  expect(JSON.stringify(input)).toBe(serialized);
  expect(JSON.stringify(parseProjectDoc(JSON.parse(JSON.stringify(migrated))))).toBe(JSON.stringify(migrated));
});


it("round-trips as-drawn references and migrates version 23 without changing geometry", () => {
  const doc = parseProjectDoc(VALID)!;
  const transformOrigins = { pockets: [{ cutout: doc.cutouts[0], spec: doc.spec }], fingerHoles: [] };
  const saved = { ...doc, transformOrigins, cutouts: [{ ...doc.cutouts[0], position: { x: 10, y: 4 } }] };
  expect(parseProjectDoc(JSON.parse(JSON.stringify(saved)))).toEqual(saved);
  expect(parseProjectDoc({ ...doc, schemaVersion: 23 })).toEqual(doc);
  expect(parseProjectDoc({ ...saved, transformOrigins: { ...transformOrigins, pockets: [{ cutout: { ...doc.cutouts[0], rotationDeg: Infinity }, spec: doc.spec }] } })).toBeNull();
});

it("retains unclipped rigid source depths with floor limits through save, history, and creation references", () => {
  const previous = parseProjectDoc({...VALID,schemaVersion:33})!;
  expect(previous).not.toBeNull();
  const cutout = {...previous.cutouts[0],elevationMm:3,insertionMode:"vertical",tilt:{xDeg:20,yDeg:25},
    depth:{mode:"remaining",floorThicknessMm:9,sourceDepthMm:16}};
  const doc = {...previous,cutouts:[cutout],history:{index:0,stack:[{label:"Lower pocket",doc:{spec:previous.spec,cutouts:[cutout],fingerHoles:[]}}]},
    transformOrigins:{pockets:[{cutout,spec:previous.spec}],fingerHoles:[]}};
  const parsed = parseProjectDoc(JSON.parse(JSON.stringify(doc)))!;
  expect(parsed).not.toBeNull();
  expect(parsed.cutouts[0].depth).toEqual(cutout.depth);
  expect(parsed.history!.stack[0].doc.cutouts[0].depth).toEqual(cutout.depth);
  expect(parsed.transformOrigins!.pockets[0].cutout.depth).toEqual(cutout.depth);
  expect(parseProjectDoc({...doc,cutouts:[{...cutout,depth:{...cutout.depth,sourceDepthMm:-1}}]})).toBeNull();
});

it("recovers a through object's original depth from ordered history and preserves moves and Undo", () => {
  const base = parseProjectDoc(VALID)!;
  const finite = {...base.cutouts[0],elevationMm:12,depth:{mode:"mm" as const,value:16},tilt:{xDeg:20,yDeg:25}};
  const through = {...finite,depth:{mode:"through" as const},elevationMm:50};
  const later = {...finite,depth:{mode:"mm" as const,value:24}};
  const snapshot = (cutout: typeof through | typeof finite) => ({spec:base.spec,cutouts:[cutout],fingerHoles:[]});
  const input = {...base,...snapshot(through),schemaVersion:34,
    history:{index:1,stack:[{label:"Original",doc:snapshot(finite)},{label:"Through and raise",doc:snapshot(through)},
      {label:"Later resize",doc:snapshot(later)}]},
    transformOrigins:{pockets:[{cutout:finite,spec:base.spec}],fingerHoles:[]}};
  const saved = JSON.stringify(input);
  const migrated = parseProjectDoc(JSON.parse(saved))!;
  expect(migrated.cutouts[0]).toMatchObject({elevationMm:50,depth:{mode:"through",sourceDepthMm:16}});
  expect(migrated.history!.stack[1].doc.cutouts).toEqual(migrated.cutouts);
  expect(migrated.history!.stack[0].doc.cutouts[0].depth).toEqual(finite.depth);
  expect(migrated.history!.stack[2].doc.cutouts[0].depth).toEqual(later.depth);
  expect(parseProjectDoc(JSON.parse(JSON.stringify(migrated)))).toEqual(migrated);
  expect(JSON.stringify(input)).toBe(saved);
  expect(parseProjectDoc({...migrated,history:undefined,cutouts:[{...migrated.cutouts[0],elevationMm:-0.01}]})).toBeNull();
});

it("recovers retained creation depths without history and freezes a legacy through default once", () => {
  const base = parseProjectDoc(VALID)!;
  const original = {...base.cutouts[0],elevationMm:7,depth:{mode:"mm" as const,value:16}};
  const through = {...original,depth:{mode:"through" as const}};
  const recovered = parseProjectDoc({...base,schemaVersion:34,cutouts:[through],
    transformOrigins:{pockets:[{cutout:original,spec:base.spec}],fingerHoles:[]}})!;
  expect(recovered.cutouts[0].depth).toEqual({mode:"through",sourceDepthMm:16});
  const migrated = parseProjectDoc({...base,schemaVersion:34,cutouts:[through]})!;
  const sourceDepth = migrated.cutouts[0].depth;
  expect(sourceDepth).toHaveProperty("sourceDepthMm");
  expect(parseProjectDoc({...migrated,spec:{...base.spec,heightUnits:8}})!.cutouts[0].depth).toEqual(sourceDepth);
});

it("keeps migrated linked through designs consistent even when creation depths differed", () => {
  const base = parseProjectDoc(VALID)!;
  const first = {...base.cutouts[0],elevationMm:7,depth:{mode:"through" as const},designLink:{id:"linked",tilt:false}};
  const second = {...first,id:"copy",elevationMm:12,position:{x:20,y:0}};
  const migrated = parseProjectDoc({...base,schemaVersion:34,cutouts:[first,second],
    transformOrigins:{pockets:[{cutout:{...first,designLink:undefined,depth:{mode:"mm",value:16}},spec:base.spec},
      {cutout:{...second,designLink:undefined,depth:{mode:"mm",value:24}},spec:base.spec}],fingerHoles:[]}})!;
  expect(migrated).not.toBeNull();
  expect(migrated.cutouts[0].depth).toEqual({mode:"through",sourceDepthMm:16});
  expect(migrated.cutouts[1].depth).toEqual(migrated.cutouts[0].depth);
});


it.each(["corners", 1, 2, 3, 4, 5])("restores every-hole pegs from v37 density %s throughout saved projects", density => {
  const base = parseProjectDoc(VALID)!;
  const legacyPegs = { ...DEFAULT_PEG_BOTTOM, underside: "sloped" as const, density: 1 as const };
  const spec = { ...base.spec, pegBottom: { ...legacyPegs, density } };
  const snapshot = { spec, cutouts: base.cutouts, fingerHoles: base.fingerHoles };
  const legacy = { ...base, ...snapshot, schemaVersion: 37,
    history: { index: 0, stack: [{ label: "Start", doc: snapshot }] },
    transformOrigins: { pockets: [{ cutout: base.cutouts[0], spec }], fingerHoles: [] } };
  const original = JSON.stringify(legacy);
  const migrated = parseProjectDoc(legacy)!;
  expect(migrated.schemaVersion).toBe(PROJECT_SCHEMA_VERSION);
  expect(migrated.spec.pegBottom).toEqual(legacyPegs);
  expect(migrated.history!.stack[0].doc.spec.pegBottom).toEqual(legacyPegs);
  expect(migrated.transformOrigins!.pockets[0].spec.pegBottom).toEqual(legacyPegs);
  expect(migrated.cutouts).toEqual(base.cutouts);
  expect(JSON.stringify(legacy)).toBe(original);
  expect(parseProjectDoc(JSON.parse(JSON.stringify(migrated)))).toEqual(migrated);
});

it.each([0, 6, 1.5, "everywhere", null])("rejects malformed v37 density %s", density => {
  expect(parseProjectDoc({ ...VALID, schemaVersion: 37, spec: { ...VALID.spec, pegBottom: { ...DEFAULT_PEG_BOTTOM, density } } })).toBeNull();
});

it.each([35, 36, 37])("repairs proven unraised surface Through conversions in v%s history and current design", schemaVersion => {
  const base = parseProjectDoc(VALID)!;
  const original = base.cutouts[0];
  const frozen = rigidPocket(original, base.shapes[0], base.spec);
  const through = { ...frozen, depth: { mode: "through" as const, sourceDepthMm: frozen.depth.mode === "mm" ? frozen.depth.value : frozen.depth.sourceDepthMm } };
  const snapshot = (cutout: typeof original) => ({ spec: base.spec, cutouts: [cutout], fingerHoles: [] });
  const legacy = { ...base, ...snapshot(through), schemaVersion,
    transformOrigins: { pockets: [{ cutout: original, spec: base.spec }], fingerHoles: [] },
    history: { index: 1, stack: [{ label: "Draw", doc: snapshot(original) }, { label: "Through", doc: snapshot(through) },
      { label: "Raise", doc: snapshot({ ...through, elevationMm: through.elevationMm! + 3 }) }] } };
  const text = JSON.stringify(legacy);
  const migrated = parseProjectDoc(legacy)!;
  expect(migrated.cutouts[0].depth).toEqual({ mode: "through" });
  expect(migrated.cutouts[0].elevationMm).toBeUndefined();
  expect(migrated.history!.stack[0].doc.cutouts[0]).toEqual(original);
  expect(migrated.history!.stack[1].doc.cutouts).toEqual(migrated.cutouts);
  expect(migrated.history!.stack[2].doc.cutouts[0]).toEqual(legacy.history.stack[2].doc.cutouts[0]);
  expect(migrated.transformOrigins).toEqual(legacy.transformOrigins);
  expect(JSON.stringify(legacy)).toBe(text);
  expect(parseProjectDoc(JSON.parse(JSON.stringify(migrated)))).toEqual(migrated);
});

it("preserves tilted, raised, and unproven finite Through pockets on upgrade", () => {
  const base = parseProjectDoc(VALID)!;
  const original = base.cutouts[0];
  const frozen = rigidPocket(original, base.shapes[0], base.spec);
  const through = { ...frozen, depth: { mode: "through" as const, sourceDepthMm: 16 } };
  for (const cutout of [through, { ...through, elevationMm: 20 }, { ...through, tilt: { xDeg: 20, yDeg: 0 } }]) {
    expect(parseProjectDoc({ ...base, schemaVersion: 36, cutouts: [cutout] })!.cutouts[0]).toEqual(cutout);
  }
});

it("migrates main v37 pending pocket depths, colors, history and creation references", () => {
  const parsed = parseProjectDoc(VALID)!;
  const cutout = { ...parsed.cutouts[0], depthPending: true };
  const snapshot = { spec: parsed.spec, cutouts: [cutout], fingerHoles: parsed.fingerHoles };
  const legacy = { ...parsed, ...snapshot, schemaVersion: 37,
    materials: { ...DEFAULT_BIN_MATERIALS, binColor: "#1256ab" },
    history: { index: 0, stack: [{ label: "Add traced tool", doc: snapshot }] },
    transformOrigins: { pockets: [{ cutout, spec: snapshot.spec }], fingerHoles: [] } };
  const migrated = parseProjectDoc(JSON.parse(JSON.stringify(legacy)))!;
  expect(migrated).not.toBeNull();expect(migrated.schemaVersion).toBe(PROJECT_SCHEMA_VERSION);
  expect(migrated.cutouts).toEqual(snapshot.cutouts);
  expect(migrated.history!.stack[0].doc).toEqual(snapshot);
  expect(migrated.transformOrigins).toEqual(legacy.transformOrigins);
  expect(migrated.materials).toEqual(legacy.materials);
  expect(parseProjectDoc(JSON.parse(JSON.stringify(serializeProjectDoc(migrated))))).toEqual(migrated);
});

it("migrates v40 ULTIM8 sizes, sparse pegs and colors without changing history", () => {
  const parsed = parseProjectDoc(VALID)!;
  const spec = parseBinSpec({ ...parsed.spec, arbitrarySizeMm: { width: 159.4, length: 75 }, heightUnits: 8.5 / 7,
    pegBottom: { underside: "flat", density: "corners", lengthMm: 3.5 } });
  const snapshot = { spec, cutouts: parsed.cutouts, fingerHoles: parsed.fingerHoles };
  const legacy = { ...parsed, ...snapshot, schemaVersion: 40, materials: { ...DEFAULT_BIN_MATERIALS, binColor: "#abcd12" },
    history: { index: 0, stack: [{ label: "Raise jig", doc: snapshot }] },
    transformOrigins: { pockets: [{ cutout: parsed.cutouts[0], spec }], fingerHoles: [] } };
  const migrated = parseProjectDoc(JSON.parse(JSON.stringify(legacy)))!;
  expect(migrated).toEqual({ ...legacy, schemaVersion: PROJECT_SCHEMA_VERSION });
  expect(parseProjectDoc(JSON.parse(JSON.stringify(serializeProjectDoc(migrated))))).toEqual(migrated);
});
