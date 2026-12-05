import { describe, expect, it } from "vitest";
import { parseBinSpec } from "./types";
import { validateBinSpec } from "./validate";
import { parseProjectDoc, PROJECT_SCHEMA_VERSION } from "./project";

describe("notched stacking lip settings", () => {
  it("blocks notches on fractional or arbitrary rims", () => {
    for (const dimensions of [{ gridPitch: "quarter" as const }, { arbitrarySizeMm: { width: 60, length: 40 }, flatBottom: true }]) {
      const spec = parseBinSpec({ gridX: 2, gridY: 1, heightUnits: 3, lipNotches: true, ...dimensions });
      expect(validateBinSpec(spec).issues).toContainEqual(expect.objectContaining({ code: "notched-lip-pitch", severity: "error" }));
    }
    const full = parseBinSpec({ gridX: 2, gridY: 1, heightUnits: 3, lipNotches: true });
    expect(validateBinSpec(full).issues.filter(issue => issue.code === "notched-lip-pitch")).toEqual([]);
  });
  it("migrates the preceding project without notches and saves the explicit preference", () => {
    const spec = parseBinSpec({ gridX: 2, gridY: 1, heightUnits: 3 });
    const legacy = parseProjectDoc({ schemaVersion: 63, shapes: [], cutouts: [], fingerHoles: [], spec });
    expect(legacy?.spec).toEqual(spec);
    expect(legacy?.schemaVersion).toBe(PROJECT_SCHEMA_VERSION);
    expect(legacy?.spec.lipNotches).toBeUndefined();
    const current = parseProjectDoc({ ...legacy, spec: parseBinSpec({ ...spec, lipNotches: true }) })!;
    expect(current.spec.lipNotches).toBe(true);
    expect(parseProjectDoc(JSON.parse(JSON.stringify(current)))).toEqual(current);
  });
});
