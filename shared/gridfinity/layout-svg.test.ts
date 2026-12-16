import { version } from "../../package.json";
import { readFile } from "node:fs/promises";
import { describe, expect, it } from "vitest";
import { binDimensionsMm } from "../../client/src/lib/gridfinity/bin";
import { INITIAL_BIN_SPEC } from "../../client/src/state/bin-store";
import { readFolderProject } from "../project-library/format";
import { cutoutPlacementSchema } from "./cutout";
import { downsampleOpenPolyline, renderProjectLayoutSvg } from "./layout-svg";
import { PROJECT_SCHEMA_VERSION, type ProjectDoc } from "./project";
import { parseBinSpec } from "./types";

function parsePathCoords(pathD: string): Array<{ x: number; y: number }> {
  return [...pathD.matchAll(/[ML](-?\d+(?:\.\d+)?)\s+(-?\d+(?:\.\d+)?)/g)].map(m => ({
    x: Number(m[1]),
    y: -Number(m[2]),
  }));
}

function parsePathXSpan(pathD: string): { minX: number; maxX: number } {
  const coords = parsePathCoords(pathD).map(p => p.x);
  return { minX: Math.min(...coords), maxX: Math.max(...coords) };
}

function assertHeaderFitsViewport(svg: string) {
  const viewBox = svg.match(/viewBox="([^"]+)"/)![1].split(" ").map(Number);
  const [vbLeft, vbTop, vbWidth] = viewBox;
  const vbRight = vbLeft + vbWidth;
  const headerBlock = svg.match(/<g id="header">[\s\S]*?<\/g>/)?.[0] ?? "";
  expect(headerBlock.length).toBeGreaterThan(0);
  const lines = [...headerBlock.matchAll(/<text x="([^"]+)" y="([^"]+)"[^>]*font-size="([^"]+)"[^>]*>([^<]+)<\/text>/g)]
    .map(m => ({ x: Number(m[1]), y: Number(m[2]), fs: Number(m[3]), text: m[4] }));
  expect(lines.length).toBeGreaterThanOrEqual(3);
  for (const line of lines) {
    const decoded = line.text.replace(/&amp;/g, "&").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"');
    const estRight = line.x + decoded.length * line.fs * 0.62;
    expect(line.x).toBeGreaterThanOrEqual(vbLeft);
    expect(estRight).toBeLessThanOrEqual(vbRight + 0.25);
    expect(line.y).toBeGreaterThan(vbTop);
  }
  return { lines, headerBlock };
}

describe("renderProjectLayoutSvg", () => {
  it("renders the Wiha sample with overall+rim height, non-overlapping captions, and valid XML", async () => {
    const sample = readFolderProject(
      JSON.parse(await readFile("samples/wiha-60mm-drivers/wiha-60mm-drivers.pocketry.json", "utf8")),
    );
    const dims = binDimensionsMm(sample.spec);
    const svg = renderProjectLayoutSvg(sample);
    expect(svg).toContain(`<!-- Designed with Pocketry ${version} -->`);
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

    // Status has its own header line(s) and every header line fits inside the narrow Wiha viewport.
    const { headerBlock } = assertHeaderFitsViewport(svg);
    expect(headerBlock).toContain('data-header-status="true"');
    expect(headerBlock).toContain("3 warnings");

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

    // A steep 75° bin's own slanted rim must not be clipped by the 250 mm misplaced-object cap.
    const steepDoc: ProjectDoc = {
      ...slantedDoc,
      spec: parseBinSpec({
        ...INITIAL_BIN_SPEC,
        gridX: 2,
        gridY: 1,
        heightUnits: 12,
        fill: "solid",
        lip: "none",
        wallSlant: { axis: "x", angleDeg: 75 },
      }),
    };
    const steepSvg = renderProjectLayoutSvg(steepDoc);
    const steepRim = steepSvg.match(/<path d="([^"]+)" data-slanted-rim="true"/)![1];
    const steepSpan = parsePathXSpan(steepRim);
    const steepVb = steepSvg.match(/viewBox="([^"]+)"/)![1].split(" ").map(Number);
    expect(steepSpan.maxX).toBeGreaterThan(250);
    expect(steepVb[0] + steepVb[2]).toBeGreaterThanOrEqual(steepSpan.maxX + 7.5);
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
    const openingPath = group.match(/<path d="([^"]+)" data-pocket-opening="true"/)?.[1] ?? "";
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
    const { headerBlock: partialHeader } = assertHeaderFitsViewport(partialSvg);
    expect(partialHeader).toContain("rings)");

    const sample = readFolderProject(
      JSON.parse(await readFile("samples/wiha-60mm-drivers/wiha-60mm-drivers.pocketry.json", "utf8")),
    );
    const fullOmitSvg = renderProjectLayoutSvg(sample, { maxTotalPoints: 220 });
    expect(fullOmitSvg).toContain('data-truncated="true"');
    expect(fullOmitSvg).toContain("TRUNCATED:");
    expect(fullOmitSvg).toContain("omitted (point budget)");
    expect(fullOmitSvg).not.toContain("· OK");
    assertHeaderFitsViewport(fullOmitSvg);
  });

  it("draws rigid vertical drop-in pockets once without evenodd self-cancellation and projects axial rigid pockets to fill-surface elevation", () => {
    const rect = [{ x: -10, y: -5 }, { x: 10, y: -5 }, { x: 10, y: 5 }, { x: -10, y: 5 }];
    const shape = {
      id: "rect-rigid",
      name: "Block",
      outlineMm: [{ outer: rect, holes: [] }],
      bboxMm: { minX: -10, minY: -5, maxX: 10, maxY: 5 },
      pointCount: 4,
      sourceMmPerPx: null,
    };
    const spec = parseBinSpec({ ...INITIAL_BIN_SPEC, gridX: 2, gridY: 2, heightUnits: 6, fill: "solid", lip: "none" });

    // 1. Vertical drop-in rigid pocket: must emit exactly 1 ring (not 2 identical rings that cancel under evenodd).
    const verticalCutout = cutoutPlacementSchema.parse({
      id: "rigid-vert",
      shapeId: "rect-rigid",
      position: { x: 0, y: 0 },
      elevationMm: 10,
      insertionMode: "vertical",
      depth: { mode: "mm", value: 12 },
      clearanceMm: 0,
      cornerRoundMm: 0,
      topFilletMm: 0,
      bottomFilletMm: 0,
    });
    const vertSvg = renderProjectLayoutSvg({ name: "Rigid Vertical", spec, shapes: [shape], cutouts: [verticalCutout], fingerHoles: [] });
    const vertGroup = vertSvg.match(/<g data-pocket-id="rigid-vert"[\s\S]*?<\/g>/)?.[0] ?? "";
    const vertOpening = vertGroup.match(/<path d="([^"]+)" data-pocket-opening="true"[^>]*fill-rule="([^"]+)"/) ?? [];
    expect(vertOpening[1]).toBeTruthy();
    expect(vertOpening[1].match(/Z/g)).toHaveLength(1);
    expect(vertOpening[2]).toBe("nonzero");

    // 2. 30° axial-insertion rigid pocket: opening must reflect axial projection to infillTopZ (42 mm), not raw placement.
    const axialCutout = cutoutPlacementSchema.parse({
      id: "rigid-axial-30",
      shapeId: "rect-rigid",
      position: { x: 0, y: 0 },
      elevationMm: 14,
      tilt: { xDeg: 30, yDeg: 0 },
      insertionMode: "axis",
      depth: { mode: "mm", value: 12 },
      clearanceMm: 0,
      cornerRoundMm: 0,
      topFilletMm: 0,
      bottomFilletMm: 0,
    });
    const axialSvg = renderProjectLayoutSvg({ name: "Rigid Axial", spec, shapes: [shape], cutouts: [axialCutout], fingerHoles: [] });
    const axialGroup = axialSvg.match(/<g data-pocket-id="rigid-axial-30"[\s\S]*?<\/g>/)?.[0] ?? "";
    expect(axialGroup).toContain('data-shaft-envelope="true"');
    const axialOpening = axialGroup.match(/<path d="([^"]+)" data-pocket-opening="true"/)?.[1] ?? "";
    const openingYs = parsePathCoords(axialOpening).map(p => p.y);
    const minY = Math.min(...openingYs);
    const maxY = Math.max(...openingYs);
    // Projecting along 30° X-tilt up to z = 42 mm shifts the surface opening in Y (unlike raw un-elevated ±5 mm).
    expect(Math.abs(minY + 5) + Math.abs(maxY - 5)).toBeGreaterThan(2);
    expect(axialOpening.match(/Z/g)).toHaveLength(1);
  });

  it("strokes only the perimeter of multi-cell round and non-convex rigid pockets and labels no-opening pockets accurately", () => {
    const circle = (r: number, count: number) =>
      Array.from({ length: count }, (_, i) => {
        const a = (i / count) * Math.PI * 2;
        return { x: Math.cos(a) * r, y: Math.sin(a) * r };
      });
    const roundShape = {
      id: "round-rigid",
      name: "Round",
      outlineMm: [{ outer: circle(12, 64), holes: [] }],
      bboxMm: { minX: -12, minY: -12, maxX: 12, maxY: 12 },
      pointCount: 64,
      sourceMmPerPx: null,
    };
    // Non-convex L-shape: 20x20 outer minus 12x12 top-right notch -> area = 400 - 144 = 256 mm².
    const lRing = [
      { x: -10, y: -10 },
      { x: 10, y: -10 },
      { x: 10, y: -2 },
      { x: -2, y: -2 },
      { x: -2, y: 10 },
      { x: -10, y: 10 },
    ];
    const lShape = {
      id: "l-rigid",
      name: "L-Bracket",
      outlineMm: [{ outer: lRing, holes: [] }],
      bboxMm: { minX: -10, minY: -10, maxX: 10, maxY: 10 },
      pointCount: 6,
      sourceMmPerPx: null,
    };
    const spec = parseBinSpec({ ...INITIAL_BIN_SPEC, gridX: 3, gridY: 2, heightUnits: 4, fill: "solid", lip: "standard" });

    // 1. Round vertical drop-in rigid pocket (32 scan-line cells): single perimeter ring, zero internal stripes.
    const roundVertical = cutoutPlacementSchema.parse({
      id: "round-vert",
      shapeId: "round-rigid",
      position: { x: -30, y: 0 },
      elevationMm: 10,
      insertionMode: "vertical",
      depth: { mode: "mm", value: 10 },
      clearanceMm: 0,
      cornerRoundMm: 0,
      topFilletMm: 0,
      bottomFilletMm: 0,
    });
    // 2. Round 30° tilted axial rigid pocket: both opening and shaft envelope collapse to single perimeter rings.
    const roundAxial = cutoutPlacementSchema.parse({
      id: "round-axial",
      shapeId: "round-rigid",
      position: { x: 0, y: 0 },
      elevationMm: 10,
      tilt: { xDeg: 30, yDeg: 0 },
      insertionMode: "axis",
      depth: { mode: "mm", value: 10 },
      clearanceMm: 0,
      cornerRoundMm: 0,
      topFilletMm: 0,
      bottomFilletMm: 0,
    });
    // 3. Non-convex L-shaped rigid pocket: single non-convex perimeter ring (not convex hull, no internal seam).
    const lCutout = cutoutPlacementSchema.parse({
      id: "l-vert",
      shapeId: "l-rigid",
      position: { x: 35, y: 0 },
      elevationMm: 10,
      insertionMode: "vertical",
      depth: { mode: "mm", value: 10 },
      clearanceMm: 0,
      cornerRoundMm: 0,
      topFilletMm: 0,
      bottomFilletMm: 0,
    });
    // 4. Round rigid pocket raised to 45 mm above a ~22.84 mm fill surface: no opening, accurate tooltip, clean perimeter.
    const raisedRound = cutoutPlacementSchema.parse({
      id: "round-raised",
      shapeId: "round-rigid",
      position: { x: 0, y: 20 },
      elevationMm: 45,
      insertionMode: "vertical",
      depth: { mode: "mm", value: 8 },
      clearanceMm: 0,
      cornerRoundMm: 0,
      topFilletMm: 0,
      bottomFilletMm: 0,
    });

    // 5. Donut rigid pocket (outer circle + inner hole): 2 perimeter rings (outer CCW + inner CW), no internal stripes.
    const donutShape = {
      id: "donut-rigid",
      name: "Ring",
      outlineMm: [{ outer: circle(12, 48), holes: [circle(5, 32).reverse()] }],
      bboxMm: { minX: -12, minY: -12, maxX: 12, maxY: 12 },
      pointCount: 80,
      sourceMmPerPx: null,
    };
    const donutCutout = cutoutPlacementSchema.parse({
      id: "donut-vert",
      shapeId: "donut-rigid",
      position: { x: -35, y: 20 },
      elevationMm: 10,
      insertionMode: "vertical",
      depth: { mode: "mm", value: 10 },
      clearanceMm: 0,
      cornerRoundMm: 0,
      topFilletMm: 0,
      bottomFilletMm: 0,
    });
    // 6. Round rigid pocket with 2-axis tilt (vertical drop-in): clean single perimeter ring.
    const roundTwoAxis = cutoutPlacementSchema.parse({
      id: "round-2axis",
      shapeId: "round-rigid",
      position: { x: 35, y: 20 },
      elevationMm: 12,
      tilt: { xDeg: 25, yDeg: 15 },
      insertionMode: "vertical",
      depth: { mode: "mm", value: 10 },
      clearanceMm: 0,
      cornerRoundMm: 0,
      topFilletMm: 0,
      bottomFilletMm: 0,
    });

    const svg = renderProjectLayoutSvg({
      name: "Rigid Perimeters",
      spec,
      shapes: [roundShape, lShape, donutShape],
      cutouts: [roundVertical, roundAxial, lCutout, raisedRound, donutCutout, roundTwoAxis],
      fingerHoles: [],
    });

    const groupFor = (id: string) => svg.match(new RegExp(`<g data-pocket-id="${id}"[\\s\\S]*?<\\/g>`))?.[0] ?? "";

    const vertOpening = groupFor("round-vert").match(/<path d="([^"]+)" data-pocket-opening="true"/)?.[1] ?? "";
    expect(vertOpening.match(/Z/g)).toHaveLength(1);
    const vertSpan = parsePathXSpan(vertOpening);
    expect(vertSpan.maxX - vertSpan.minX).toBeCloseTo(24, 1);

    const axialGroup = groupFor("round-axial");
    const axialOpening = axialGroup.match(/<path d="([^"]+)" data-pocket-opening="true"/)?.[1] ?? "";
    const axialShaft = axialGroup.match(/<path d="([^"]+)" data-shaft-envelope="true"/)?.[1] ?? "";
    expect(axialOpening.match(/Z/g)).toHaveLength(1);
    expect(axialShaft.match(/Z/g)).toHaveLength(1);

    const lOpening = groupFor("l-vert").match(/<path d="([^"]+)" data-pocket-opening="true"/)?.[1] ?? "";
    expect(lOpening.match(/Z/g)).toHaveLength(1);
    const lPts = parsePathCoords(lOpening);
    const lArea = Math.abs(lPts.reduce((acc, p, idx) => {
      const next = lPts[(idx + 1) % lPts.length];
      return acc + (p.x * next.y - next.x * p.y);
    }, 0) / 2);
    expect(lArea).toBeCloseTo(256, 0);

    const raisedGroup = groupFor("round-raised");
    expect(raisedGroup).toContain("no opening at the fill surface");
    expect(raisedGroup).not.toContain("seated below fill surface");
    const raisedShaft = raisedGroup.match(/<path d="([^"]+)" data-shaft-envelope="true"/)?.[1] ?? "";
    expect(raisedShaft.match(/Z/g)).toHaveLength(1);

    const donutOpening = groupFor("donut-vert").match(/<path d="([^"]+)" data-pocket-opening="true"/)?.[1] ?? "";
    expect(donutOpening.match(/Z/g)).toHaveLength(2);
    const twoAxisOpening = groupFor("round-2axis").match(/<path d="([^"]+)" data-pocket-opening="true"/)?.[1] ?? "";
    expect(twoAxisOpening.match(/Z/g)).toHaveLength(1);
  });

  it("shares the perimeter work limit across pocket openings and shaft envelopes", () => {
    const outer = Array.from({ length: 16 }, (_, i) => ({
      x: 5 * Math.cos(i * Math.PI / 8),
      y: 5 * Math.sin(i * Math.PI / 8),
    }));
    const shape = {
      id: "round", name: "Round", outlineMm: [{ outer, holes: [] }],
      bboxMm: { minX: -5, minY: -5, maxX: 5, maxY: 5 }, pointCount: outer.length, sourceMmPerPx: null,
    };
    const first = cutoutPlacementSchema.parse({
      id: "first", shapeId: shape.id, position: { x: -10, y: 0 }, insertionMode: "axis",
      elevationMm: 8, depth: { mode: "mm", value: 6 }, clearanceMm: 0,
      cornerRoundMm: 0, topFilletMm: 0, bottomFilletMm: 0,
    });
    const doc = {
      name: "Two pockets", spec: parseBinSpec({ ...INITIAL_BIN_SPEC, fill: "solid" }),
      shapes: [shape], cutouts: [first, { ...first, id: "second", position: { x: 10, y: 0 } }], fingerHoles: [],
    };
    const openings = (svg: string) => [...svg.matchAll(/<path d="([^"]+)" data-pocket-opening="true"/g)]
      .map(match => match[1]);
    const detailed = renderProjectLayoutSvg(doc);
    const cells = renderProjectLayoutSvg(doc, { maxPerimeterWork: 0 });
    const shared = renderProjectLayoutSvg(doc, { maxPerimeterWork: 2_000 });
    expect(detailed).not.toContain("Complex pockets show cell edges");
    expect(cells).toContain("Complex pockets show cell edges");
    expect(openings(detailed)).toHaveLength(2);
    expect(openings(cells)).toHaveLength(2);
    expect(openings(cells)[0].match(/Z/g)!.length).toBeGreaterThan(1);
    expect(parsePathXSpan(openings(cells)[0])).toEqual(parsePathXSpan(openings(detailed)[0]));
    expect(openings(shared)).toEqual([openings(detailed)[0], openings(cells)[1]]);
    // The first opening consumed the available detail work. Its shaft uses the cells.
    expect(shared).toContain(`d="${openings(cells)[0]}" data-shaft-envelope="true"`);
    expect(shared).toContain("Complex pockets show cell edges");
    expect(shared).not.toContain('data-truncated="true"');
  });

  it("caps open-polyline downsampling to the remaining point budget while preserving endpoints", () => {
    const line = Array.from({ length: 10 }, (_, i) => ({ x: i * 2, y: i }));
    for (const budget of [2, 3, 4, 10]) {
      const sampled = downsampleOpenPolyline(line, budget);
      expect(sampled).toHaveLength(budget);
      expect(sampled[0]).toEqual(line[0]);
      expect(sampled[sampled.length - 1]).toEqual(line[line.length - 1]);
    }
  });

  it("reports effective cut depth in the SVG tooltip for legacy over-deep round scoops", () => {
    const doc: ProjectDoc = {
      schemaVersion: PROJECT_SCHEMA_VERSION,
      name: "Legacy Scoop",
      spec: parseBinSpec({ ...INITIAL_BIN_SPEC, gridX: 2, gridY: 2, heightUnits: 4, fill: "solid" }),
      shapes: [],
      cutouts: [],
      fingerHoles: [{
        id: "legacy-scoop",
        center: { x: 0, y: 0 },
        kind: "scoop",
        diameterMm: 18,
        depthMm: 12,
        rotationDeg: 0,
        topFilletMm: 0,
        bottomFilletMm: 0,
      }],
    };
    const svg = renderProjectLayoutSvg(doc);
    expect(svg).toContain("<title>Finger access (legacy-scoop) · scoop · Ø18 mm · depth 9 mm</title>");
    expect(svg).not.toContain("depth 12 mm");
  });
});
