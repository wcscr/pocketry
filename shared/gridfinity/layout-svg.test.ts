import { readFile } from "node:fs/promises";
import { describe, expect, it } from "vitest";
import { binDimensionsMm } from "../../client/src/lib/gridfinity/bin";
import { INITIAL_BIN_SPEC } from "../../client/src/state/bin-store";
import { readFolderProject } from "../project-library/format";
import { cutoutPlacementSchema } from "./cutout";
import { renderProjectLayoutSvg } from "./layout-svg";
import { PROJECT_SCHEMA_VERSION, type ProjectDoc } from "./project";
import { parseBinSpec } from "./types";

function parsePathXSpan(pathD: string): { minX: number; maxX: number } {
  const coords = [...pathD.matchAll(/[ML](-?\d+(?:\.\d+)?)\s+(-?\d+(?:\.\d+)?)/g)].map(m => Number(m[1]));
  return { minX: Math.min(...coords), maxX: Math.max(...coords) };
}

describe("renderProjectLayoutSvg", () => {
  it("renders the Wiha sample with overall+rim height, non-overlapping captions, and valid XML", async () => {
    const sample = readFolderProject(
      JSON.parse(await readFile("samples/wiha-60mm-drivers/wiha-60mm-drivers.pocketry.json", "utf8")),
    );
    const dims = binDimensionsMm(sample.spec);
    const svg = renderProjectLayoutSvg(sample);
    expect(svg.startsWith("<svg ")).toBe(true);
    expect(svg.trimEnd().endsWith("</svg>")).toBe(true);
    expect(svg).toContain('id="bin-envelope"');
    expect(svg).toContain('id="pockets"');
    expect(svg).toContain('id="finger-access"');
    expect(svg).toContain('id="labels"');
    expect(svg).toContain("Stacking lip intrusion");
    expect(svg).toContain("+X right, +Y up (North)");
    expect(svg).toContain(`${Math.round(dims.totalHeightMm * 100) / 100} mm overall (${Math.round(dims.heightToRimMm * 100) / 100} mm rim)`);
    expect(Buffer.byteLength(svg)).toBeLessThan(64 * 1024);

    // Pocket captions inside <g id="pockets"> must not overlap one another.
    const pocketsBlock = svg.match(/<g id="pockets">[\s\S]*?<\/g>\s*<g id="finger-access">/)?.[0] ?? "";
    const captions = [...pocketsBlock.matchAll(/<text x="([^"]+)" y="([^"]+)"[^>]*font-size="([^"]+)"[^>]*>([^<]+)<\/text>/g)]
      .map(m => ({ x: Number(m[1]), y: Number(m[2]), fs: Number(m[3]), text: m[4] }));
    for (let i = 0; i < captions.length; i++) {
      for (let j = i + 1; j < captions.length; j++) {
        const a = captions[i];
        const b = captions[j];
        const aw = a.text.length * a.fs * 0.62;
        const bw = b.text.length * b.fs * 0.62;
        const overlaps = Math.abs(a.x - b.x) < (aw + bw) / 2 && Math.abs(a.y - b.y) < (a.fs + b.fs) * 0.6;
        expect(overlaps).toBe(false);
      }
    }
  });

  it("matches resolved custom wall thickness and slanted bin rim geometry and dimensions", () => {
    const thickHollow: ProjectDoc = {
      schemaVersion: PROJECT_SCHEMA_VERSION,
      name: "Thick Hollow",
      spec: parseBinSpec({
        ...INITIAL_BIN_SPEC,
        gridX: 2,
        gridY: 1,
        heightUnits: 4,
        fill: "none",
        wallThicknessMm: 3,
        lip: "none",
      }),
      shapes: [],
      cutouts: [],
      fingerHoles: [],
    };
    const hollowSvg = renderProjectLayoutSvg(thickHollow);
    const interiorMatch = hollowSvg.match(/<path d="([^"]+)"[^>]*><title>Interior cavity \(3 mm walls\)<\/title>/);
    expect(interiorMatch).not.toBeNull();
    const span = parsePathXSpan(interiorMatch![1]);
    expect(span.maxX - span.minX).toBeCloseTo(77.5, 1);

    const slantedDoc: ProjectDoc = {
      schemaVersion: PROJECT_SCHEMA_VERSION,
      name: "Slanted Bin",
      spec: parseBinSpec({
        ...INITIAL_BIN_SPEC,
        gridX: 2,
        gridY: 1,
        heightUnits: 6,
        fill: "solid",
        lip: "none",
        wallSlant: { axis: "x", angleDeg: 20 },
      }),
      shapes: [],
      cutouts: [],
      fingerHoles: [],
    };
    const slantedDims = binDimensionsMm(slantedDoc.spec);
    const slantedSvg = renderProjectLayoutSvg(slantedDoc);
    expect(slantedSvg).toContain('data-slanted-rim="true"');
    expect(slantedSvg).toContain(`${Math.round(slantedDims.widthMm * 100) / 100}×`);
    const rimMatch = slantedSvg.match(/<path d="([^"]+)" data-slanted-rim="true"/);
    expect(rimMatch).not.toBeNull();
    const rimSpan = parsePathXSpan(rimMatch![1]);
    // Slanted rim shifts along +X past the base footprint; viewBox must encompass it.
    const viewBox = slantedSvg.match(/viewBox="([^"]+)"/)![1].split(" ").map(Number);
    expect(viewBox[0] + viewBox[2]).toBeGreaterThan(rimSpan.maxX);
  });

  it("draws hole masks after enclosing pockets regardless of saved order", () => {
    const outerRect = [{ x: -20, y: -10 }, { x: 20, y: -10 }, { x: 20, y: 10 }, { x: -20, y: 10 }];
    const maskRect = [{ x: -5, y: -5 }, { x: 5, y: -5 }, { x: 5, y: 5 }, { x: -5, y: 5 }];
    const shapes = [
      { id: "s-pocket", name: "Pocket", outlineMm: [{ outer: outerRect, holes: [] }], bboxMm: { minX: -20, minY: -10, maxX: 20, maxY: 10 }, pointCount: 4, sourceMmPerPx: null },
      { id: "s-mask", name: "Island Mask", outlineMm: [{ outer: maskRect, holes: [] }], bboxMm: { minX: -5, minY: -5, maxX: 5, maxY: 5 }, pointCount: 4, sourceMmPerPx: null },
    ];
    const pocket = cutoutPlacementSchema.parse({ id: "pocket-1", shapeId: "s-pocket", position: { x: 0, y: 0 }, depth: { mode: "mm", value: 10 } });
    const mask = cutoutPlacementSchema.parse({ id: "mask-1", shapeId: "s-mask", role: "hole", position: { x: 0, y: 0 }, depth: { mode: "mm", value: 10 } });
    const spec = parseBinSpec({ ...INITIAL_BIN_SPEC, gridX: 2, gridY: 1, heightUnits: 4, fill: "solid" });

    for (const cutouts of [[mask, pocket], [pocket, mask]]) {
      const svg = renderProjectLayoutSvg({ name: "Masked", spec, shapes, cutouts, fingerHoles: [] });
      const pocketIdx = svg.indexOf('data-pocket-id="pocket-1"');
      const maskIdx = svg.indexOf('data-pocket-id="mask-1"');
      expect(pocketIdx).toBeGreaterThan(0);
      expect(maskIdx).toBeGreaterThan(pocketIdx);
    }
  });

  it("draws tilted pockets with their recognizable opening outline plus a dashed shaft envelope", () => {
    const triangle = [{ x: 0, y: 8 }, { x: -12, y: -6 }, { x: 12, y: -6 }];
    const doc: ProjectDoc = {
      schemaVersion: PROJECT_SCHEMA_VERSION,
      name: "Tilted Triangle",
      spec: parseBinSpec({ ...INITIAL_BIN_SPEC, gridX: 2, gridY: 2, heightUnits: 6, fill: "solid" }),
      shapes: [{
        id: "tri",
        name: "Tri",
        outlineMm: [{ outer: triangle, holes: [] }],
        bboxMm: { minX: -12, minY: -6, maxX: 12, maxY: 8 },
        pointCount: 3,
        sourceMmPerPx: null,
      }],
      cutouts: [cutoutPlacementSchema.parse({
        id: "tilted-tri",
        shapeId: "tri",
        position: { x: 0, y: 0 },
        tilt: { xDeg: 15, yDeg: 0 },
        depth: { mode: "mm", value: 10 },
      })],
      fingerHoles: [],
    };
    const svg = renderProjectLayoutSvg(doc);
    expect(svg).toContain('data-shaft-envelope="true"');
    const group = svg.match(/<g data-pocket-id="tilted-tri"[\s\S]*?<\/g>/)?.[0] ?? "";
    const openingPath = group.match(/<path d="([^"]+)" fill="[^"]+" fill-rule="evenodd"/)?.[1] ?? "";
    // A triangle has 1 M command + 2 L commands (3 vertices), not a 4-vertex axis-aligned box.
    const vertexCommands = openingPath.match(/[ML]/g) ?? [];
    expect(vertexCommands).toHaveLength(3);
  });

  it("renders printed label wording rather than renamed object name and falls back for symbol-only labels", async () => {
    const sample = readFolderProject(
      JSON.parse(await readFile("samples/wiha-60mm-drivers/wiha-60mm-drivers.pocketry.json", "utf8")),
    );
    const renamed = {
      ...sample,
      spec: {
        ...sample.spec,
        surfaceTexts: [
          { ...sample.spec.surfaceTexts[0], name: "Shelf annotation", text: "Wiha" },
          { ...sample.spec.surfaceTexts[0], id: "sym-only", name: "Driver icon", text: "", symbol: "phillips" as const, position: { x: 0, y: -10 } },
        ],
      },
    };
    const svg = renderProjectLayoutSvg(renamed);
    const labelsBlock = svg.match(/<g id="labels">[\s\S]*?<\/g>\s*<g id="legend"/)?.[0] ?? "";
    expect(labelsBlock).toContain(">Wiha<title>");
    expect(labelsBlock).toContain("Shelf annotation");
    expect(labelsBlock).not.toContain(">Shelf annotation<title>");
    expect(labelsBlock).toContain(">Phillips<title>");
  });

  it("strips XML-forbidden control characters and escapes special XML characters", () => {
    const hollowDoc: ProjectDoc = {
      schemaVersion: PROJECT_SCHEMA_VERSION,
      name: 'Bin <1> & "Main"\f\u0000\u0007',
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
    const svg = renderProjectLayoutSvg(hollowDoc);
    expect(svg).toContain('id="compartments"');
    expect(svg).toContain("Bin &lt;1&gt; &amp; &quot;Main&quot;");
    expect(svg).not.toContain("<1>");
    // eslint-disable-next-line no-control-regex
    expect(/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/.test(svg)).toBe(false);
  });

  it("flags partial pocket omissions under the production point budget (64-hole pocket) and full omissions", async () => {
    const circle = (cx: number, cy: number, r: number, count: number, cw: boolean) =>
      Array.from({ length: count }, (_, i) => {
        const a = ((cw ? -1 : 1) * i / count) * Math.PI * 2;
        return { x: cx + Math.cos(a) * r, y: cy + Math.sin(a) * r };
      });
    const holes = Array.from({ length: 64 }, (_, idx) => {
      const col = idx % 8;
      const row = Math.floor(idx / 8);
      return circle(-35 + col * 10, -17.5 + row * 5, 1.5, 300, true);
    });
    const holedDoc: ProjectDoc = {
      schemaVersion: PROJECT_SCHEMA_VERSION,
      name: "64-Hole Pocket",
      spec: parseBinSpec({ ...INITIAL_BIN_SPEC, gridX: 3, gridY: 2, heightUnits: 4, fill: "solid" }),
      shapes: [{
        id: "s-64",
        name: "Perforated",
        outlineMm: [{ outer: circle(0, 0, 42, 300, false), holes }],
        bboxMm: { minX: -42, minY: -42, maxX: 42, maxY: 42 },
        pointCount: 300 + 64 * 300,
        sourceMmPerPx: null,
      }],
      cutouts: [cutoutPlacementSchema.parse({
        id: "p-64",
        shapeId: "s-64",
        position: { x: 0, y: 0 },
        depth: { mode: "mm", value: 10 },
      })],
      fingerHoles: [],
    };
    // Production point budget (16,000) cannot fit 65 × 256 = 16,640 ring vertices.
    const partialSvg = renderProjectLayoutSvg(holedDoc);
    expect(partialSvg).toContain('data-truncated="true"');
    expect(partialSvg).toContain("TRUNCATED:");
    expect(partialSvg).toContain("partial pocket");
    expect(partialSvg).not.toContain("· OK");

    const sample = readFolderProject(
      JSON.parse(await readFile("samples/wiha-60mm-drivers/wiha-60mm-drivers.pocketry.json", "utf8")),
    );
    const fullOmitSvg = renderProjectLayoutSvg(sample, { maxTotalPoints: 220 });
    expect(fullOmitSvg).toContain('data-truncated="true"');
    expect(fullOmitSvg).toContain("TRUNCATED:");
    expect(fullOmitSvg).toContain("omitted (point budget)");
    expect(fullOmitSvg).not.toContain("· OK");
  });
});
