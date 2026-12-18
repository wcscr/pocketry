import * as React from "react";
import { expect, it, vi } from "vitest";
import { BinDesignerPage, EMPTY_PROJECT, clickBinHistory, flushHydration, openSettingsSection,
  rectangularShape, render, renderPage } from "./bin-designer.test-support";
import { PanelProvider } from "@/components/layout/panel-context";
import { createBasicPocket } from "@/lib/gridfinity/basic-shape";
import { useBinGeometry } from "@/lib/gridfinity/use-bin-geometry";
import { loadProjectDoc, loadProjectLibrary } from "@/lib/project/persist";
import { ShapeLibraryProvider } from "@/state/shape-library";
import { useTrace } from "@/state/trace-store";
import { parseCutoutPlacement } from "@shared/gridfinity/cutout";
import { validateLayout } from "@shared/gridfinity/validate";

const spec = () => vi.mocked(useBinGeometry).mock.lastCall![0];
const layout = () => vi.mocked(useBinGeometry).mock.lastCall![2]!;
const prompt = () => document.querySelector('[role="alertdialog"]');
const choose = (id: string) => React.act(() => document.querySelector<HTMLButtonElement>(`[data-testid="${id}"]`)!.click());
const queue = (width: number) => sessionStorage.setItem("pocketry:queued-tools", JSON.stringify([
  createBasicPocket("rectangle", { x: 0, y: 0 }, { x: width, y: 20 }, "incoming")!.shape,
]));

it("asks before outgrowing the default bin, then adds and resizes in one undo step", async () => {
  queue(110);
  const { container } = renderPage();
  await flushHydration();
  expect(prompt()?.textContent).toContain("2 × 2");
  expect(prompt()?.textContent).toContain("Resize & arrange · 3 × 1");
  expect(layout().cutouts).toHaveLength(0);
  expect(layout().shapes).toHaveLength(0);
  expect(JSON.parse(sessionStorage.getItem("pocketry:queued-tools")!)).toHaveLength(1);
  choose("trace-resize");
  expect(spec()).toMatchObject({ gridX: 3, gridY: 1 });
  expect(layout().cutouts).toHaveLength(1);
  clickBinHistory(container, "undo");
  expect(spec()).toEqual(EMPTY_PROJECT.spec);
  expect(layout().cutouts).toHaveLength(0);
  clickBinHistory(container, "redo");
  expect(layout().cutouts).toHaveLength(1);
  expect(prompt()).toBeNull();
});

it.each(["draft", "named", "redirect"])("keeps Redo intact when restoring a stale trace queue (%s)", async kind => {
  const { shape, cutout } = createBasicPocket("rectangle", { x: -55, y: -10 }, { x: 55, y: 10 }, "trace")!;
  const before = { spec: EMPTY_PROJECT.spec, cutouts: [], fingerHoles: [] };
  const after = { ...before, spec: { ...before.spec, gridX: 3 }, cutouts: [cutout] };
  vi.mocked(loadProjectDoc).mockResolvedValue({ ...EMPTY_PROJECT, shapes: [shape], history: { index: 0, stack: [
    { doc: before, label: "Start" }, { doc: after, label: "Add tool pocket" },
  ] } });
  if (kind !== "draft") vi.mocked(loadProjectLibrary).mockResolvedValue({ activeProjectId: "a",
    projects: [{ id: "a", name: "Tray", updatedAt: "2026-12-18T12:00:00Z" }] });
  const key = kind === "draft" ? "draft:before" : kind === "named" ? "project:a" : "project:b";
  sessionStorage.setItem("pocketry:queued-tools", JSON.stringify([{ ...shape, pendingDestination: { key, name: "Tray" } }]));
  const { container } = renderPage();
  await flushHydration();
  if (kind === "redirect") {
    React.act(() => container.querySelector<HTMLButtonElement>('[data-testid="queued-destination-changed"] button')!.click());
    React.act(() => [...prompt()!.querySelectorAll("button")].find(b => b.textContent === "Cancel")!.click());
  }
  expect(container.querySelector('[data-testid="queued-destination-changed"]')).toBeNull();
  expect(prompt()).toBeNull();
  expect(JSON.parse(sessionStorage.getItem("pocketry:queued-tools")!)).toEqual([]);
  expect(layout().cutouts).toHaveLength(0);
  clickBinHistory(container, "redo");
  expect(layout().cutouts).toEqual([cutout]);
  expect(layout().shapes).toEqual([shape]);
});

it.each(["trace-resize", "trace-arrange", "trace-keep-size", "cancel"])("handles a locked occupied bin with %s", async choice => {
  const shape = rectangularShape("original", "Original");
  const cutout = parseCutoutPlacement({ id: "first", shapeId: shape.id, position: { x: 0, y: 0 } });
  vi.mocked(loadProjectDoc).mockResolvedValue({ ...EMPTY_PROJECT, keepBinSize: true,
    spec: { ...EMPTY_PROJECT.spec, gridX: 1, gridY: 1 }, shapes: [shape], cutouts: [cutout] });
  queue(60);
  const { container } = renderPage();
  await flushHydration();
  expect(prompt()?.textContent).toContain("“Keep bin size fixed” is on");
  expect(layout().cutouts).toEqual([cutout]);
  if (choice === "cancel") {
    React.act(() => [...prompt()!.querySelectorAll("button")].find(b => b.textContent === "Cancel")!.click());
    expect(prompt()).toBeNull();
    expect(JSON.parse(sessionStorage.getItem("pocketry:queued-tools")!)).toEqual([]);
    expect(layout().cutouts).toEqual([cutout]);
    expect(container.querySelector<HTMLButtonElement>('[data-testid="button-bin-undo"]')!.disabled).toBe(true);
    return;
  }
  choose(choice);
  expect(layout().cutouts).toHaveLength(2);
  if (choice === "trace-keep-size") expect(spec()).toMatchObject({ gridX: 1, gridY: 1 });
  else {
    expect(spec().gridX * spec().gridY).toBeGreaterThan(1);
    expect(validateLayout(spec(), layout().cutouts, new Map(layout().shapes.map(s => [s.id, s])))
      .filter(issue => issue.severity === "error")).toEqual([]);
  }
  const original = layout().cutouts.find(c => c.id === "first")!;
  if (choice === "trace-arrange") expect(original.position).not.toEqual(cutout.position);
  else expect(original).toEqual(cutout);
  openSettingsSection(container, "size");
  expect(container.querySelector('[aria-label="Keep bin size fixed"]')?.getAttribute("aria-checked")).toBe("true");
  clickBinHistory(container, "undo");
  expect(spec()).toMatchObject({ gridX: 1, gridY: 1 });
  expect(layout().cutouts).toEqual([cutout]);
});

async function renderWithTrace(mobile: boolean) {
  let trace!: ReturnType<typeof useTrace>;
  function Probe() { trace = useTrace(); return null; }
  const { container } = render(<PanelProvider><ShapeLibraryProvider>
    <Probe /><BinDesignerPage />
  </ShapeLibraryProvider></PanelProvider>, { mobile });
  await flushHydration();
  const openMenu = () => {
    React.act(() => container.querySelector('[data-testid="toolbar-add-object"]')!
      .dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true })));
    return [...document.querySelectorAll<HTMLElement>('[role="menuitem"]')].find(item => item.textContent === "Add last trace")!;
  };
  const item = openMenu();
  expect(item.hasAttribute("data-disabled")).toBe(true);
  React.act(() => item.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true })));
  React.act(() => {
    trace.dispatch({ type: "SOURCE_LOADED", imageUrl: "synthetic", fileName: "test" });
    trace.dispatch({ type: "SOURCE_READY", imageSize: { width: 300, height: 100 } });
    trace.dispatch({ type: "SET_CALIBRATION", calibration: { startX: 0, startY: 0, endX: 100, endY: 0, lengthMm: 50 } });
    trace.dispatch({ type: "OUTLINE_IMPORTED", replace: true, outline: [{
      outer: [{ x: 10, y: 10 }, { x: 230, y: 10 }, { x: 230, y: 50 }, { x: 10, y: 50 }],
      holes: [[{ x: 20, y: 20 }, { x: 20, y: 30 }, { x: 30, y: 30 }, { x: 30, y: 20 }]],
    }] });
  });
  return { openMenu };
}

it.each([false, true])("checks the hollow interior before queuing the last trace, mobile=%s", async mobile => {
  const hollow = { ...EMPTY_PROJECT.spec, fill: "none" as const };
  vi.mocked(loadProjectDoc).mockResolvedValue({ ...EMPTY_PROJECT, spec: hollow });
  const { openMenu } = await renderWithTrace(mobile);
  const add = openMenu();
  React.act(() => add.click());
  const dialog = document.querySelector('[role="dialog"]')!;
  expect(dialog.textContent).toContain("Pockets need a solid interior");
  React.act(() => [...dialog.querySelectorAll("button")].find(button => button.textContent === "Cancel")!.click());
  expect(prompt()).toBeNull();
  expect(spec()).toEqual(hollow);
  expect(layout().cutouts).toHaveLength(0);
  expect(sessionStorage.getItem("pocketry:queued-tools")).toBeNull();
});

it.each([false, true])("adds independent copies of the current calibrated trace from Bin, mobile=%s", async mobile => {
  const { openMenu } = await renderWithTrace(mobile);
  const url = window.location.href;
  for (const count of [1, 2]) {
    const add = openMenu();
    React.act(() => add.click());
    expect(prompt()).not.toBeNull();
    choose("trace-resize");
    expect(window.location.href).toBe(url);
    expect(layout().cutouts).toHaveLength(2 * count);
    const [pocket, hole] = layout().cutouts.slice(-2);
    expect(hole.role).toBe("hole");
    expect(hole.position.x - pocket.position.x).toBe(-47.5);
    expect(layout().shapes.find(s => s.id === pocket.shapeId)).toMatchObject({
      name: `Tool ${count}`, sourceMmPerPx: 0.5, bboxMm: { minX: -55, maxX: 55 },
    });
    expect(new Set(layout().cutouts.map(c => c.shapeId)).size).toBe(2 * count);
  }
});

it("offers to rearrange within the current size when a centered pocket blocks the free strips", async () => {
  const shape = rectangularShape("original", "Original");
  const cutout = parseCutoutPlacement({ id: "first", shapeId: shape.id, position: { x: 0, y: 0 } });
  vi.mocked(loadProjectDoc).mockResolvedValue({ ...EMPTY_PROJECT, spec: { ...EMPTY_PROJECT.spec, gridY: 1 },
    shapes: [shape], cutouts: [cutout] });
  queue(30);
  renderPage();
  await flushHydration();
  expect(prompt()?.textContent).toContain("Arrange in current bin");
  choose("trace-arrange");
  expect(spec()).toMatchObject({ gridX: 2, gridY: 1 });
  expect(layout().cutouts).toHaveLength(2);
  expect(validateLayout(spec(), layout().cutouts, new Map(layout().shapes.map(s => [s.id, s])))
    .filter(issue => issue.severity === "error")).toEqual([]);
});

it("does not offer a resize that still overflows the largest grid", async () => {
  queue(800);
  renderPage();
  await flushHydration();
  expect(prompt()?.textContent).toContain("Check the scale");
  expect(prompt()?.querySelector('[data-testid="trace-resize"], [data-testid="trace-arrange"]')).toBeNull();
  expect(layout().cutouts).toHaveLength(0);
});

it("places a fitting trace in an empty, manually sized bin without a prompt or size change", async () => {
  vi.mocked(loadProjectDoc).mockResolvedValue({ ...EMPTY_PROJECT, spec: { ...EMPTY_PROJECT.spec, gridX: 5, gridY: 3 } });
  queue(60);
  renderPage();
  await flushHydration();
  expect(prompt()).toBeNull();
  expect(layout().cutouts).toHaveLength(1);
  expect(spec()).toMatchObject({ gridX: 5, gridY: 3 });
});
