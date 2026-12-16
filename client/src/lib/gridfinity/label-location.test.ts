import { expect, it } from "vitest";
import { binHistorySchema, type BinHistory } from "@shared/gridfinity/history";
import { parseBinSpec, type BinSpec } from "@shared/gridfinity/types";
import { surfaceTextSchema } from "@shared/gridfinity/surface-text";
import { placeSurfaceTextOnTab } from "./surface-text";
import { labelRecovery, relocateLabel } from "./label-location";

const label = surfaceTextSchema.parse({ id: "sockets", text: "SOCKETS", position: { x: 0, y: 0 }, rotationDeg: 5 });
const solid = parseBinSpec({ gridX: 2, gridY: 2, heightUnits: 6, surfaceTexts: [label] });
const hollow = parseBinSpec({ ...solid, fill: "none" });
const returned = parseBinSpec({ ...hollow, fill: "solid" });
const history = (...specs: BinSpec[]): BinHistory => ({ index: specs.length - 1, stack: specs.map(spec =>
  ({ doc: { spec, cutouts: [], fingerHoles: [] }, label: "Edit" })) });

it("uses stable IDs on the live branch after JSON restore, even after reordering and a footprint edit", () => {
  const edited = { ...returned.surfaceTexts[0], text: "M4", sizeMm: 6, style: "inset" as const };
  const second = { ...label, id: "second" };
  const resized = parseBinSpec({ ...returned, gridX: 3, surfaceTexts: [second, edited] });
  const saved = history(solid, hollow, returned, resized, { ...resized, surfaceTexts: [] });
  saved.index--;
  const branch = binHistorySchema.parse(JSON.parse(JSON.stringify(saved)));
  expect(labelRecovery(branch, second.id)).toBeNull();
  expect(labelRecovery(branch, label.id)).toBe("restore");
  expect(relocateLabel(branch, label.id, { surface: "bin", restore: true })).toEqual([second, { ...edited, surface: "bin" }]);
  expect(labelRecovery(history(resized), label.id)).toBe("choose");
  expect(labelRecovery(history(hollow, returned), label.id)).toBe("choose");
});

it("stops at replacement, moved or rotated text, another round trip, shelf and snap ownership", () => {
  const anchored = { ...returned.surfaceTexts[0], orphanedTab: { key: "outer", offset: { x: 1, y: 2 }, rotationDeg: 0 as const } };
  const snap = parseBinSpec({ ...hollow, labelTab: { wall: "south", snap: { widthMm: 22, clearanceMm: 0.25, labels: ["M3"] } } });
  for (const intervening of [
    { ...returned, surfaceTexts: [] },
    { ...returned, surfaceTexts: [{ ...returned.surfaceTexts[0], rotationDeg: 15 }] },
    { ...returned, surfaceTexts: [{ ...returned.surfaceTexts[0], position: { x: 3, y: 4 } }] },
    { ...returned, surfaceTexts: [anchored] }, solid, snap, { ...returned, disabledSnapLabelTab: snap.labelTab! },
  ]) {
    const branch = history(solid, hollow, intervening, returned);
    expect(labelRecovery(branch, label.id)).toBe("choose");
    expect(relocateLabel(branch, label.id, { surface: "bin", restore: true })).toBeNull();
  }
  expect(labelRecovery(history(solid, hollow, returned, hollow, returned), label.id)).toBe("choose");
  const tab = parseBinSpec({ ...solid, labelTab: { wall: "south" }, surfaceTexts: [] });
  const mounted = { ...tab, surfaceTexts: [placeSurfaceTextOnTab(tab, label)] };
  expect(labelRecovery(history(mounted, { ...mounted, fill: "none" }, mounted), label.id)).toBeNull();
});
