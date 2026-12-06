// @vitest-environment jsdom
import * as React from "react";
import { createRoot } from "react-dom/client";
import { expect, it, vi } from "vitest";
import { effectiveFingerHoleDepthMm, fingerHoleSchema, fingerHoleSizeLimits, parseCutoutPlacement } from "@shared/gridfinity/cutout";
import { MAX_HEIGHT_UNITS } from "@shared/gridfinity/types";
import { BinProvider, useBin, type BinStore } from "@/state/bin-store";
import { ShapeLibraryProvider } from "@/state/shape-library";
import { MobileBinActions } from "./mobile-bin-actions";

it("edits tall bins up to the shared height limit with undo and redo", () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.stubGlobal("ResizeObserver", class { observe() {} unobserve() {} disconnect() {} });
  const host = document.createElement("div"); document.body.append(host);
  const root = createRoot(host);
  let store!: BinStore;
  function Probe() {
    store = useBin();
    return <MobileBinActions open onOpenChange={() => {}} onMore={() => {}} onExport={() => {}} />;
  }
  try {
    React.act(() => root.render(<ShapeLibraryProvider><BinProvider><Probe /></BinProvider></ShapeLibraryProvider>));
    React.act(() => store.dispatch({ type: "PATCH_SPEC", patch: { heightUnits: 50.5 } }));
    const slider = host.querySelector<HTMLElement>('#quick-bin-height [role="slider"]')!;
    expect(slider.getAttribute("aria-valuenow")).toBe("50.5");
    expect(slider.getAttribute("aria-valuemax")).toBe(String(MAX_HEIGHT_UNITS));
    React.act(() => slider.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowRight", bubbles: true })));
    expect(store.spec.heightUnits).toBe(51);
    React.act(() => store.dispatch({ type: "UNDO" }));
    expect(store.spec.heightUnits).toBe(50.5);
    React.act(() => store.dispatch({ type: "REDO" }));
    expect(store.spec.heightUnits).toBe(51);
    React.act(() => slider.dispatchEvent(new KeyboardEvent("keydown", { key: "End", bubbles: true })));
    expect(store.spec.heightUnits).toBe(MAX_HEIGHT_UNITS);
    React.act(() => slider.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowRight", bubbles: true })));
    expect(store.spec.heightUnits).toBe(MAX_HEIGHT_UNITS);
  } finally {
    React.act(() => root.unmount()); host.remove(); vi.unstubAllGlobals();
  }
});

it.each(["depth", "clearance"])("keeps the mobile %s slider tied to its pocket and section", property => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.stubGlobal("ResizeObserver", class { observe() {} unobserve() {} disconnect() {} });
  const host = document.createElement("div"); document.body.append(host);
  const root = createRoot(host);
  let store!: BinStore;
  function Probe() {
    store = useBin();
    return <MobileBinActions open onOpenChange={() => {}} onMore={() => {}} onExport={() => {}} />;
  }
  try {
    React.act(() => root.render(<ShapeLibraryProvider><BinProvider><Probe /></BinProvider></ShapeLibraryProvider>));
    const first = parseCutoutPlacement({ id: "first", shapeId: "source", position: { x: -15, y: 0 }, elevationMm: 3,
      split: { boundary: [{ x: 0, y: -10 }, { x: 0, y: 10 }],
        depths: [{ mode: "remaining", floorThicknessMm: 6, sourceDepthMm: 16 }, { mode: "remaining", floorThicknessMm: 4, sourceDepthMm: 20 }] } });
    const second = { ...first, id: "second", position: { x: 15, y: 0 }, clearanceMm: 0.5 };
    React.act(() => store.dispatch({ type: "ADD_PLACED", cutouts: [first, second], gridX: 2, gridY: 2 }));
    const placedSecond = store.cutouts[1];
    React.act(() => store.dispatch({ type: "SELECT_CUTOUT", id: first.id }));
    const slider = () => host.querySelector<HTMLElement>(`#quick-pocket-${property} [role="slider"]`)!;
    const previous = slider();
    React.act(() => previous.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowRight", bubbles: true })));
    const edited = store.cutouts[0];
    expect(edited).not.toEqual(first);
    expect(edited.split!.depths[0]).toMatchObject({sourceDepthMm:16});
    expect(edited.split!.depths[1]).toMatchObject({sourceDepthMm:20});
    React.act(() => store.dispatch({ type: "SELECT_CUTOUT", id: first.id, section: 1 }));
    expect(slider()).not.toBe(previous);
    React.act(() => store.dispatch({ type: "SELECT_CUTOUT", id: second.id }));
    expect(slider().getAttribute("aria-valuenow")).toBe(property === "depth" ? "6" : "0.5");
    React.act(() => previous.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowRight", bubbles: true })));
    expect(store.cutouts).toEqual([edited, placedSecond]);
    React.act(() => slider().dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowRight", bubbles: true })));
    expect(store.cutouts[0]).toEqual(edited);
    expect(store.cutouts[1]).not.toEqual(placedSecond);
  } finally {
    React.act(() => root.unmount()); host.remove(); vi.unstubAllGlobals();
  }
});


it("describes hole protection and offsets in mobile adjustment controls", () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.stubGlobal("ResizeObserver", class { observe() {} unobserve() {} disconnect() {} });
  const host = document.createElement("div"); document.body.append(host);
  const root = createRoot(host);
  let store!: BinStore;
  function Probe() {
    store = useBin();
    return <MobileBinActions open onOpenChange={() => {}} onMore={() => {}} onExport={() => {}} />;
  }
  try {
    React.act(() => root.render(<ShapeLibraryProvider><BinProvider><Probe /></BinProvider></ShapeLibraryProvider>));
    const hole = parseCutoutPlacement({ id: "hole", shapeId: "source", role: "hole", position: { x: 0, y: 0 }, depth: { mode: "through" } });
    React.act(() => store.dispatch({ type: "ADD_PLACED", cutouts: [hole], gridX: 2, gridY: 2 }));
    expect(host.textContent).toContain("Keeps material through the bin");
    expect(host.textContent).toContain("Hole offset");
    expect(host.textContent).toContain("reduces the surrounding pocket opening");
    expect(host.textContent).not.toContain("Through pocket");
    React.act(() => store.dispatch({ type: "UPDATE_CUTOUT", id: hole.id, patch: { depth: { mode: "mm", value: 5 } } }));
    expect(host.textContent).toContain("Kept depth");
    const slider = host.querySelector<HTMLElement>('#quick-pocket-clearance [role="slider"]')!;
    React.act(() => slider.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowRight", bubbles: true })));
    expect(store.cutouts[0].clearanceMm).toBeCloseTo(0.1);
    expect(store.history.stack.at(-1)!.label).toBe("Change hole offset");
  } finally { React.act(() => root.unmount()); host.remove(); vi.unstubAllGlobals(); }
});

it("matches desktop finger-access depth bounds, legacy scoop promotion, and undo label", () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.stubGlobal("ResizeObserver", class { observe() {} unobserve() {} disconnect() {} });
  const host = document.createElement("div"); document.body.append(host);
  const root = createRoot(host);
  let store!: BinStore;
  function Probe() {
    store = useBin();
    return <MobileBinActions open onOpenChange={() => {}} onMore={() => {}} onExport={() => {}} />;
  }
  try {
    React.act(() => root.render(<ShapeLibraryProvider><BinProvider><Probe /></BinProvider></ShapeLibraryProvider>));
    // Legacy scoop with stored depthMm (20) exceeding its radius (10).
    const scoop = fingerHoleSchema.parse({ id: "legacy-scoop", kind: "scoop", diameterMm: 20, depthMm: 20, center: { x: 0, y: 0 } });
    React.act(() => store.dispatch({ type: "ADD_FINGER_HOLE", hole: scoop }));
    const slider = host.querySelector<HTMLElement>('#quick-finger-depth [role="slider"]')!;
    const limits = fingerHoleSizeLimits(scoop, store.spec);
    expect(slider.getAttribute("aria-valuenow")).toBe(String(effectiveFingerHoleDepthMm(scoop)));
    expect(slider.getAttribute("aria-valuemin")).toBe("1");
    expect(slider.getAttribute("aria-valuemax")).toBe(String(limits.depthMm));
    const historyCountBefore = store.history.stack.length;
    React.act(() => slider.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowRight", bubbles: true })));
    expect(store.fingerHoles[0].kind).toBe("deep-scoop");
    expect(store.fingerHoles[0].depthMm).toBe(10.5);
    expect(store.history.stack.length).toBe(historyCountBefore + 1);
    expect(store.history.stack.at(-1)!.label).toBe("Change finger access depth");
    React.act(() => store.dispatch({ type: "UNDO" }));
    expect(store.fingerHoles[0].kind).toBe("scoop");
    expect(store.fingerHoles[0].depthMm).toBe(20);
  } finally {
    React.act(() => root.unmount()); host.remove(); vi.unstubAllGlobals();
  }
});

it("uses desktop min=1 for fixed pocket depth and shows Adjust fixture for ULTIM8 fixtures", () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.stubGlobal("ResizeObserver", class { observe() {} unobserve() {} disconnect() {} });
  const host = document.createElement("div"); document.body.append(host);
  const root = createRoot(host);
  let store!: BinStore;
  function Probe() {
    store = useBin();
    return <MobileBinActions open onOpenChange={() => {}} onMore={() => {}} onExport={() => {}} />;
  }
  try {
    React.act(() => root.render(<ShapeLibraryProvider><BinProvider><Probe /></BinProvider></ShapeLibraryProvider>));
    React.act(() => store.dispatch({ type: "PATCH_SPEC", patch: { pegBottom: {} } }));
    expect(host.textContent).toContain("Adjust fixture");
    const pocket = parseCutoutPlacement({ id: "fixed-pocket", shapeId: "source", position: { x: 0, y: 0 }, depth: { mode: "mm", value: 8 } });
    React.act(() => store.dispatch({ type: "ADD_PLACED", cutouts: [pocket], gridX: 2, gridY: 2 }));
    const slider = host.querySelector<HTMLElement>('#quick-pocket-depth [role="slider"]')!;
    expect(slider.getAttribute("aria-valuemin")).toBe("1");
  } finally {
    React.act(() => root.unmount()); host.remove(); vi.unstubAllGlobals();
  }
});
