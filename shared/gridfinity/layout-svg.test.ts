import { readFile } from "node:fs/promises";
import { describe, expect, it } from "vitest";
import { readFolderProject } from "../project-library/format";
import { INITIAL_BIN_SPEC } from "../../client/src/state/bin-store";
import { cutoutPlacementSchema } from "./cutout";
import { renderProjectLayoutSvg } from "./layout-svg";
import { PROJECT_SCHEMA_VERSION, type ProjectDoc } from "./project";
import { parseBinSpec } from "./types";

describe("renderProjectLayoutSvg", () => {
  it("renders a sample project with bin walls, stacking lip, pockets, finger access, and labels", async () => {
    const sample = readFolderProject(
      JSON.parse(await readFile("samples/wiha-60mm-drivers/wiha-60mm-drivers.pocketry.json", "utf8")),
    );
    const svg = renderProjectLayoutSvg(sample);
    expect(svg.startsWith("<svg ")).toBe(true);
    expect(svg.trimEnd().endsWith("</svg>")).toBe(true);
    expect(svg).toContain('id="bin-envelope"');
    expect(svg).toContain('id="pockets"');
    expect(svg).toContain('id="finger-access"');
    expect(svg).toContain('id="labels"');
    expect(svg).toContain("Stacking lip intrusion");
    expect(svg).toContain("+X right, +Y up (North)");
    expect(Buffer.byteLength(svg)).toBeLessThan(64 * 1024);
  });

  it("renders hollow compartment dividers, highlights out-of-bounds/pending pockets, and escapes XML", () => {
    const hollowDoc: ProjectDoc = {
      schemaVersion: PROJECT_SCHEMA_VERSION,
      name: 'Bin <1> & "Main"',
      spec: parseBinSpec({
        ...INITIAL_BIN_SPEC,
        gridX: 2,
        gridY: 2,
        heightUnits: 4,
        fill: "none",
        compartments: { enabled: true, rows: 2, columns: 3, dividerThicknessMm: 1.2, scoop: false },
        surfaceTexts: [],
      }),
      shapes: [],
      cutouts: [],
      fingerHoles: [],
    };
    const hollowSvg = renderProjectLayoutSvg(hollowDoc);
    expect(hollowSvg).toContain('id="compartments"');
    expect(hollowSvg).toContain("Bin &lt;1&gt; &amp; &quot;Main&quot;");
    expect(hollowSvg).not.toContain("<1>");

    const denseRing = Array.from({ length: 5000 }, (_, i) => {
      const a = (i / 5000) * Math.PI * 2;
      return { x: Math.cos(a) * 10, y: Math.sin(a) * 5 };
    });
    const invalidDoc: ProjectDoc = {
      schemaVersion: PROJECT_SCHEMA_VERSION,
      name: "Error Case",
      spec: parseBinSpec({
        ...INITIAL_BIN_SPEC,
        gridX: 2,
        gridY: 1,
        heightUnits: 4,
        fill: "solid",
      }),
      shapes: [{
        id: "dense-shape",
        name: "Tool <A>&B",
        outlineMm: [{ outer: denseRing, holes: [] }],
        bboxMm: { minX: -10, minY: -5, maxX: 10, maxY: 5 },
        pointCount: denseRing.length,
        sourceMmPerPx: null,
      }],
      cutouts: [cutoutPlacementSchema.parse({
        id: "oob-pocket",
        shapeId: "dense-shape",
        position: { x: 120, y: 0 },
        rotationDeg: 0,
        clearanceMm: 0.4,
        depth: { mode: "mm", value: 10 },
        depthPending: true,
        topFilletMm: 0,
        bottomFilletMm: 0,
        mirrored: false,
      })],
      fingerHoles: [],
    };
    const errorSvg = renderProjectLayoutSvg(invalidDoc);
    expect(errorSvg).toContain('data-pocket-id="oob-pocket"');
    expect(errorSvg).toContain('stroke="#dc2626"');
    expect(errorSvg).toContain("Tool &lt;A&gt;&amp;B");
    expect(Buffer.byteLength(errorSvg)).toBeLessThan(16 * 1024);
  });

  it("visibly flags truncation instead of reporting OK when the point budget omits pockets", async () => {
    const sample = readFolderProject(
      JSON.parse(await readFile("samples/wiha-60mm-drivers/wiha-60mm-drivers.pocketry.json", "utf8")),
    );
    // Exhaust point budget right after the bin envelope so pockets are omitted.
    const truncatedSvg = renderProjectLayoutSvg(sample, { maxTotalPoints: 220 });
    expect(truncatedSvg).toContain('data-truncated="true"');
    expect(truncatedSvg).toContain("TRUNCATED:");
    expect(truncatedSvg).toContain("omitted (point budget)");
    expect(truncatedSvg).not.toContain("· OK");
    expect(truncatedSvg).toContain("outline omitted (point budget)");
  });
});
