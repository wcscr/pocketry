import { expect, it } from "vitest";
import { supportsLipNotches } from "./bin-size";
import { parseProjectDoc, PROJECT_SCHEMA_VERSION } from "./project";
import { parseBinSpec } from "./types";
import { validateBinSpec } from "./validate";

it.each([
  { gridPitch: "half" }, { gridPitch: "quarter" }, { lip: "none" },
  { arbitrarySizeMm: { width: 60, length: 40 }, flatBottom: true },
])("keeps the notches dormant and the project exportable with %j", settings => {
  const spec = parseBinSpec({ gridX: 2, gridY: 1, heightUnits: 3, lipNotches: true, ...settings });
  expect(spec.lipNotches).toBe(true);
  expect(supportsLipNotches(spec)).toBe(false);
  expect(validateBinSpec(spec).ok).toBe(true);
});

it("opens a v67 project, preserves snap rotations, and round-trips the new rim choice", () => {
  const snap = { labels: ["M3", "M4"], textRotationsDeg: [null, 90], widthMm: 22, clearanceMm: 0.25 };
  const spec = parseBinSpec({ gridX: 2, gridY: 1, heightUnits: 3, labelTab: { wall: "south", snap } });
  const legacy = parseProjectDoc({ schemaVersion: 67, shapes: [], cutouts: [], fingerHoles: [], spec });
  expect(legacy?.schemaVersion).toBe(PROJECT_SCHEMA_VERSION);
  expect(legacy?.spec).toEqual(spec);
  expect(legacy?.spec.lipNotches).toBeUndefined();

  const current = parseProjectDoc({ ...legacy, spec: { ...spec, lipNotches: true } })!;
  expect(current.spec.labelTab?.snap?.textRotationsDeg).toEqual([null, 90]);
  expect(current.spec.lipNotches).toBe(true);
  expect(parseProjectDoc(JSON.parse(JSON.stringify(current)))).toEqual(current);
});
