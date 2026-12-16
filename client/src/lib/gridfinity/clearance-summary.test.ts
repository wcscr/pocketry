import { expect, it } from "vitest";
import { clearanceSummary } from "./clearance-summary";

const shape = { traceMarginMm: 0.5 };
const placement = { scaleX: 1, scaleY: 1, clearanceMm: 0 };
it("separates the included Trace margin and the per-edge change", () => {
  expect(clearanceSummary(shape, placement)).toBe("Trace +0.50 mm · Extra 0.00 mm per edge");
  expect(clearanceSummary(shape, { ...placement, scaleY: 1.5, clearanceMm: -0.1 }))
    .toBe("Trace +0.50 mm before scaling · Extra -0.10 mm per edge after scaling");
  expect(clearanceSummary({}, placement)).toBe("Trace margin unknown · Extra 0.00 mm per edge");
  expect(clearanceSummary({ source: "basic-shape" }, placement)).toBe("Extra 0.00 mm per edge");
  expect(clearanceSummary(shape, { ...placement, role: "hole", clearanceMm: 0.25 }))
    .toBe("Trace +0.50 mm · Kept outline offset +0.25 mm per edge");
});
