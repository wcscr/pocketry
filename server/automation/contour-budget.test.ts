import { describe, expect, it } from "vitest";
import { withinContourInputBudget } from "./contour-budget";

describe("contour input budget", () => {
  it("shares one budget across all shapes, holes and edit coordinates", () => {
    const point = { x: 1, y: 2 };
    const ring = [point, point, point];
    const shapes = [{ outer: ring, holes: [ring] }, { outer: ring }];
    const edits = [{ points: ring }, { point }, { axis: { start: point, end: point } }];
    expect(withinContourInputBudget(shapes, edits, 15)).toBe(true);
    expect(withinContourInputBudget(shapes, edits, 14)).toBe(false);
    expect(withinContourInputBudget(undefined, [{ points: ring }], 2)).toBe(false);
    expect(withinContourInputBudget(shapes, [], 8)).toBe(false);
  });
});
