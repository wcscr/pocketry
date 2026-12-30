import { expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { parseProjectDoc } from "@shared/gridfinity/project";
import audit from "../../../../samples/editor-audit.json";
import { importSvgShape } from "@/lib/geometry/svg-import";
import { pocketSourceSvg } from "./pocket-source";

it("lets a blank project reuse the contours from each editable download", () => {
  for (const { path } of audit.designs) {
    const raw = readFileSync(new URL("../../../../samples/" + path, import.meta.url), "utf8");
    const doc = parseProjectDoc(JSON.parse(raw))!;
    for (const shape of doc.shapes) {
      const restored = importSvgShape(pocketSourceSvg(shape));
      expect(restored.pointCount, path).toBe(shape.pointCount);
      expect(
        restored.outlineMm.map((s) => s.holes.length),
        path,
      ).toEqual(shape.outlineMm.map((s) => s.holes.length));
      for (const axis of ["X", "Y"] as const) {
        const span = (s: typeof shape) => s.bboxMm[`max${axis}`] - s.bboxMm[`min${axis}`];
        expect(span(restored), path).toBeCloseTo(span(shape), 5);
      }
    }
  }
});
