import * as React from "react";
import { createRoot } from "react-dom/client";
import { afterEach, expect, it, vi } from "vitest";
import { Quaternion, Vector3 } from "three";
import { BinProvider, useBin, getCommittedBinDoc, type BinAction, type BinStore } from "./bin-store";
import { parseBinSpec } from "@shared/gridfinity/types";
import { objectGroupErrors } from "@shared/gridfinity/object-groups";
import { parseProjectDoc, PROJECT_SCHEMA_VERSION } from "@shared/gridfinity/project";
import { pocketDepthChangePatch } from "@shared/gridfinity/pocket-depth-change";
import { resolvePocketDepth } from "@shared/gridfinity/cutout";
import { validateLayout } from "@shared/gridfinity/validate";
import { createBasicPocket } from "@/lib/gridfinity/basic-shape";
import { createPlacementGroup, transformObjects } from "@/lib/gridfinity/object-arrangement";

const cleanup: (() => void)[] = [];
afterEach(() => { cleanup.splice(0).forEach(fn => fn()); vi.unstubAllGlobals(); });
function mount(experimental = true) {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  const root = createRoot(document.createElement("div"));
  let state!: BinStore;
  function Probe() { state = useBin(); return null; }
  React.act(() => root.render(<BinProvider><Probe /></BinProvider>));
  cleanup.push(() => React.act(() => root.unmount()));
  const send = (action: BinAction) => React.act(() => state.dispatch(action));
  send({ type: "SET_EDITING_CAPABILITY", enabled: experimental });
  const basic = createBasicPocket("rectangle", { x: -4, y: -7 }, { x: 4, y: 7 }, "tool")!;
  const cutouts = [-15, 15].map((x, i) => ({ ...basic.cutout, id: `p${i}`, position: { x, y: i * 6 },
    depth: { mode: "mm" as const, value: 10 }, rotationDeg: i * 25 }));
  send({ type: "HYDRATE", spec: parseBinSpec({ gridX: 4, gridY: 4, heightUnits: 8 }), cutouts });
  const objects = () => state.cutouts.map(cutout => ({ kind: "pocket" as const, cutout, shape: basic.shape }));
  const group = () => {
    send({ type: "SET_SELECTION", selection: cutouts.map(c => ({ kind: "pocket", id: c.id })) });
    send({ type: "GROUP_SELECTION", group: createPlacementGroup(objects(), state.spec, "group") });
  };
  return { state: () => state, send, group, objects, shape: basic.shape };
}

it("requires Experimental to group or ungroup but preserves saved groups and history when disabled", () => {
  const ui = mount(false), before = getCommittedBinDoc(ui.state()), history = ui.state().history;
  ui.group();
  expect(ui.state().editError).toContain("Enable experimental");
  expect(getCommittedBinDoc(ui.state())).toBe(before);
  expect(ui.state().history).toBe(history);
  ui.send({ type: "SET_EDITING_CAPABILITY", enabled: true });
  ui.group();
  const grouped = getCommittedBinDoc(ui.state());
  ui.send({ type: "SET_EDITING_CAPABILITY", enabled: false });
  ui.send({ type: "UNGROUP_SELECTION" });
  expect(ui.state().editError).toContain("Enable experimental");
  expect(getCommittedBinDoc(ui.state())).toBe(grouped);
  ui.send({ type: "UPDATE_OBJECTS", edits: transformObjects(ui.objects(), ui.state().spec, new Vector3(2, 0, 0))!, historyLabel: "Move group" });
  expect(ui.state().editError).toBeNull();
  expect(ui.state().cutouts.map(c => c.position.x)).toEqual(grouped.cutouts.map(c => c.position.x + 2));
  ui.send({ type: "UNDO" }); expect(getCommittedBinDoc(ui.state())).toEqual(grouped);
  ui.send({ type: "UNDO" }); expect(getCommittedBinDoc(ui.state())).toEqual(before);
  ui.send({ type: "REDO" }); expect(getCommittedBinDoc(ui.state())).toEqual(grouped);
  expect(ui.state().experimentalEditing).toBe(false);
});

it("groups without moving or linking geometry and selects/deselects complete groups", () => {
  const ui = mount(), before = getCommittedBinDoc(ui.state()); ui.group();
  expect(ui.state().cutouts.map(({ placementGroup, ...c }) => c)).toEqual(before.cutouts);
  expect(ui.state().history.index).toBe(1);
  ui.send({ type: "SET_SELECTION", selection: [] });
  ui.send({ type: "SELECT_CUTOUT", id: "p0" });
  expect(ui.state().selection.map(r => r.id)).toEqual(["p1", "p0"]);
  ui.send({ type: "SELECT_CUTOUT", id: "p1", additive: true });
  expect(ui.state().selection).toEqual([]);
  expect(ui.state().cutouts.every(c => !c.designLink)).toBe(true);
});

it("commits a rigid gesture once and restores group frames through undo, redo and save/load", () => {
  const ui = mount(); ui.group(); const before = getCommittedBinDoc(ui.state()), history = ui.state().history;
  const edits = transformObjects(ui.objects(), ui.state().spec, new Vector3(3, -4, 2), new Quaternion().setFromAxisAngle(new Vector3(0, 0, 1), Math.PI / 2))!;
  ui.send({ type: "UPDATE_OBJECTS", edits, transient: true, historyLabel: "Rotate group" });
  expect(ui.state().history).toBe(history);
  ui.send({ type: "UPDATE_OBJECTS", edits, historyLabel: "Rotate group" });
  const after = JSON.parse(JSON.stringify(getCommittedBinDoc(ui.state()))) as ReturnType<typeof getCommittedBinDoc>;
  expect(ui.state().history.index).toBe(history.index + 1);
  expect(objectGroupErrors(after)).toEqual([]);
  const saved = parseProjectDoc(JSON.parse(JSON.stringify({ schemaVersion: PROJECT_SCHEMA_VERSION, ...after, shapes: [ui.shape], history: ui.state().history })))!;
  expect(saved).not.toBeNull();
  ui.send({ type: "HYDRATE", ...saved });
  expect(ui.state().cutouts).toEqual(after.cutouts);
  ui.send({ type: "UNDO" }); expect(getCommittedBinDoc(ui.state())).toEqual(before);
  ui.send({ type: "REDO" }); expect(getCommittedBinDoc(ui.state())).toEqual(after);
  ui.send({ type: "SELECT_CUTOUT", id: "p0" });
  ui.send({ type: "UNGROUP_SELECTION" });
  expect(ui.state().cutouts).toEqual(after.cutouts.map(c => ({ ...c, placementGroup: undefined })));
  ui.send({ type: "SELECT_CUTOUT", id: "p0" });
  ui.send({ type: "UNDO" }); expect(getCommittedBinDoc(ui.state())).toEqual(after);
  expect(ui.state().selection).toHaveLength(2);
});

it("keeps surface-anchored floors through grouped XY moves and Z turns, undo, redo and save/load", () => {
  const ui = mount(), spec = parseBinSpec({ gridX: 4, gridY: 4, heightUnits: 3 });
  const top = resolvePocketDepth(spec, { mode: "through" }).infillTopZ;
  // A valid legacy floor 6.5 mm above the underside, under the rigid 7 mm minimum.
  ui.send({ type: "HYDRATE", spec, cutouts: ui.state().cutouts.map(c => ({ ...c, depth: { mode: "mm" as const, value: top - 6.5 } })) });
  ui.group();
  const grouped = getCommittedBinDoc(ui.state()), index = ui.state().history.index;
  const floorErrors = () => validateLayout(spec, ui.state().cutouts, new Map([[ui.shape.id, ui.shape]])).filter(issue => issue.code === "too-deep");
  expect(floorErrors()).toEqual([]);
  const turn = (deg: number) => new Quaternion().setFromAxisAngle(new Vector3(0, 0, 1), deg * Math.PI / 180);
  const docs = [grouped];
  for (const [delta, rotation] of [[new Vector3(0, -5, 0), new Quaternion()], [new Vector3(), turn(15)], [new Vector3(), turn(165)]] as const) {
    ui.send({ type: "UPDATE_OBJECTS", edits: transformObjects(ui.objects(), spec, delta, rotation)!, historyLabel: "Transform group" });
    expect(ui.state().editError).toBeNull();
    expect(floorErrors()).toEqual([]);
    expect(ui.state().cutouts.map(({ position, rotationDeg, placementGroup, ...rest }) => rest))
      .toEqual(grouped.cutouts.map(({ position, rotationDeg, placementGroup, ...rest }) => rest));
    docs.push(getCommittedBinDoc(ui.state()));
  }
  expect(ui.state().history.index).toBe(index + 3);
  expect(ui.state().cutouts.map(c => Math.round(c.rotationDeg))).toEqual([180, -155]);
  const saved = parseProjectDoc(JSON.parse(JSON.stringify({ schemaVersion: PROJECT_SCHEMA_VERSION, ...docs.at(-1)!, shapes: [ui.shape], history: ui.state().history })))!;
  expect(saved).not.toBeNull();
  ui.send({ type: "HYDRATE", ...saved });
  expect(getCommittedBinDoc(ui.state())).toEqual(docs.at(-1));
  for (let i = docs.length - 2; i >= 0; i--) { ui.send({ type: "UNDO" }); expect(getCommittedBinDoc(ui.state())).toEqual(docs[i]); }
  for (let i = 1; i < docs.length; i++) { ui.send({ type: "REDO" }); expect(getCommittedBinDoc(ui.state())).toEqual(docs[i]); }
});

it("duplicates a group with a distinct frame and deletes only the selected group", () => {
  const ui = mount(); ui.group(); const original = ui.state().cutouts;
  ui.send({ type: "DUPLICATE_SELECTION", ids: ui.state().selection.map(source => ({ source, id: `${source.id}-copy` })) });
  const copies = ui.state().cutouts.slice(2);
  expect(copies[0].placementGroup?.id).toBeTruthy();
  expect(copies[0].placementGroup?.id).not.toBe(original[0].placementGroup?.id);
  expect(copies[0].placementGroup).toEqual(copies[1].placementGroup);
  expect(copies[0].placementGroup?.pivot.x).toBeCloseTo(original[0].placementGroup!.pivot.x + 10);
  expect(copies.map(c => c.position)).toEqual(original.map(c => ({ x: c.position.x + 10, y: c.position.y - 10 })));
  expect(objectGroupErrors(ui.state())).toEqual([]);
  ui.send({ type: "REMOVE_SELECTION" }); expect(ui.state().cutouts).toEqual(original);
  ui.send({ type: "UNDO" }); expect(ui.state().cutouts).toHaveLength(4);
});

it("prunes a one-member group and prevents single-member movement or auto-arrangement", () => {
  const ui = mount(); ui.group(); const before = getCommittedBinDoc(ui.state()), history = ui.state().history;
  ui.send({ type: "UPDATE_CUTOUT", id: "p0", patch: { position: { x: 99, y: 0 } } });
  expect(ui.state().editError).toContain("group Move and Rotate");
  expect(ui.state().history).toBe(history);
  ui.send({ type: "REPLACE_LAYOUT", operation: "auto-arrange", cutouts: before.cutouts, gridX: 2, gridY: 2 });
  expect(ui.state().editError).toContain("Ungroup");
  expect(getCommittedBinDoc(ui.state())).toBe(before);
  ui.send({ type: "REMOVE_CUTOUT", id: "p0" });
  expect(ui.state().cutouts[0]).toEqual({ ...before.cutouts[1], placementGroup: undefined });
  ui.send({ type: "UNDO" }); expect(getCommittedBinDoc(ui.state())).toEqual(before);
});

it("keeps grouping independent of a member's geometry edits", () => {
  const ui = mount(); ui.group(); const before = ui.state().cutouts;
  ui.send({ type: "UPDATE_CUTOUT", id: "p0", patch: { scaleX: 2 } });
  expect(ui.state().cutouts[0].scaleX).toBe(2);
  expect(ui.state().cutouts[1]).toEqual(before[1]);
  expect(ui.state().cutouts[0].placementGroup).toEqual(before[0].placementGroup);
});

it.each([false, true])("allows grouped depth modes without moving peers (rotated: %s)", rotated => {
  const ui = mount(); ui.group();
  if (rotated) ui.send({ type: "UPDATE_OBJECTS", historyLabel: "Rotate group", edits: transformObjects(ui.objects(), ui.state().spec, new Vector3(),
    new Quaternion().setFromAxisAngle(new Vector3(1, 0, 0), 0.2))! });
  const before = ui.state().cutouts;
  for (const depth of [{ mode: "mm", value: 8 }, { mode: "remaining", floorThicknessMm: 2 }, { mode: "through" }] as const) {
    ui.send({ type: "UPDATE_CUTOUT", id: "p0", patch: pocketDepthChangePatch(ui.state().spec, ui.shape, ui.state().cutouts[0], depth) });
    expect(ui.state().editError).toBeNull();
    expect(ui.state().cutouts[0].depth.mode).toBe(depth.mode);
    expect(ui.state().cutouts[0].placementGroup).toEqual(before[0].placementGroup);
    expect(ui.state().cutouts[1]).toEqual(before[1]);
    expect(parseProjectDoc({ schemaVersion: PROJECT_SCHEMA_VERSION, ...getCommittedBinDoc(ui.state()), shapes: [ui.shape], history: ui.state().history })).not.toBeNull();
  }
});

it("keeps fallback and authored pocket names through linking, save/load, unlink and history", () => {
  const ui = mount();
  const otherShape = { ...ui.shape, id: "traced", name: "Tool 1" };
  const before = ui.state().cutouts.map((c, i) => ({ ...c, shapeId: i ? otherShape.id : ui.shape.id, name: i ? undefined : "My rectangle" }));
  ui.send({ type: "HYDRATE", spec: ui.state().spec, cutouts: before });
  ui.send({ type: "LINK_DESIGNS", kind: "pocket", ids: ["p0", "p1"], sourceId: "p0", linkId: "link", tilt: false, shapes: [ui.shape, otherShape] });
  const linked = ui.state().cutouts;
  expect(linked.map(c => c.name)).toEqual(["My rectangle", "Tool 1"]);
  expect(linked.map(c => c.shapeId)).toEqual([ui.shape.id, ui.shape.id]);
  ui.send({ type: "UNDO" }); expect(ui.state().cutouts).toEqual(before);
  ui.send({ type: "REDO" }); expect(ui.state().cutouts).toEqual(linked);
  const saved = parseProjectDoc(JSON.parse(JSON.stringify({ schemaVersion: PROJECT_SCHEMA_VERSION,
    ...getCommittedBinDoc(ui.state()), shapes: [ui.shape, otherShape], history: ui.state().history })))!;
  expect(saved).not.toBeNull(); ui.send({ type: "HYDRATE", ...saved });
  ui.send({ type: "UNLINK_DESIGNS", kind: "pocket", ids: ["p0", "p1"] });
  expect(ui.state().cutouts.map(c => c.name)).toEqual(["My rectangle", "Tool 1"]);
});

it("does not leak a drawing dialog depth into later tools or a new project", () => {
  const ui = mount();
  const draw = () => ui.send({ type: "SET_EDITOR_MODE", editorMode: "draw-rectangle", drawDraft: { depth: { mode: "mm", value: 5 } } });
  draw(); expect(ui.state().drawDraft).toEqual({ depth: { mode: "mm", value: 5 } });
  ui.send({ type: "SET_EDITOR_MODE", editorMode: "placement" }); expect(ui.state().drawDraft).toBeUndefined();
  draw(); ui.send({ type: "SET_EDITOR_MODE", editorMode: "draw-circle" }); expect(ui.state().drawDraft).toBeUndefined();
  draw(); ui.send({ type: "SET_VIEW_MODE", viewMode: "3d" }); expect(ui.state().drawDraft).toBeUndefined();
  draw(); ui.send({ type: "HYDRATE", spec: ui.state().spec, cutouts: [] }); expect(ui.state().drawDraft).toBeUndefined();
});
