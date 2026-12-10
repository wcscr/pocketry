import { EMPTY_PROJECT, flushHydration, renderPage, openSettingsSection, openConstructionGroup, clickBinHistory, rectangularShape, selectPocket } from "./bin-designer.test-support";
import * as React from "react";
import { expect, it, vi } from "vitest";
import { fingerHoleSchema, parseCutoutPlacement } from "@shared/gridfinity/cutout";
import { parseBinSpec } from "@shared/gridfinity/types";
import { DEFAULT_REFINED_MAGNETS } from "@shared/gridfinity/construction";
import * as ProjectPersistence from "@/lib/project/persist";
import { useBinGeometry } from "@/lib/gridfinity/use-bin-geometry";

it("edits refined magnets in Base & mounting with undo", async () => {
  vi.mocked(ProjectPersistence.loadProjectDoc).mockResolvedValue({ ...EMPTY_PROJECT,
    spec: parseBinSpec({ ...EMPTY_PROJECT.spec, magnetHoles: true, screwHoles: true, magnetCrushRibs: true, refinedMagnet: DEFAULT_REFINED_MAGNETS }) });
  const { container, unmount } = renderPage({ experimental: false });
  try {
    await flushHydration();
    openSettingsSection(container, "construction");
    openConstructionGroup(container, "base");
    const current = () => vi.mocked(useBinGeometry).mock.lastCall![0];
    expect(container.querySelector('[aria-label="Refined magnet settings"]')).toBeNull();
    expect(container.textContent).toContain("Turn off Screw holes");
    expect(current().screwHoles).toBe(true);
    React.act(() => container.querySelector<HTMLButtonElement>('[aria-label="Screw holes"]')!.click());
    expect(container.textContent).toContain("Turn off Crush ribs");
    React.act(() => container.querySelector<HTMLButtonElement>('[aria-label="Crush ribs"]')!.click());
    React.act(() => container.querySelector<HTMLButtonElement>('[aria-label="Magnet style"]')!
      .dispatchEvent(new KeyboardEvent("keydown", { key: " ", bubbles: true })));
    React.act(() => [...document.querySelectorAll<HTMLElement>('[role="option"]')].find(option => option.textContent === "Refined side entry")!.click());
    expect(current().magnetStyle).toBe("refined");
    expect(current().screwHoles).toBe(false);
    expect(current().magnetCrushRibs).toBe(false);
    expect(container.querySelector('[aria-label="Refined magnet settings"]')!.closest('[data-testid="construction-base-body"]')).not.toBeNull();
    expect(container.querySelector<HTMLButtonElement>('[aria-label="Crush ribs"]')!.disabled).toBe(true);
    expect(container.querySelector<HTMLButtonElement>('[aria-label="Screw holes"]')!.disabled).toBe(true);
    React.act(() => container.querySelector<HTMLButtonElement>('[aria-label="Corner magnets only"]')!.click());
    expect(current().refinedMagnet!.cornerOnly).toBe(false);
    clickBinHistory(container, "undo");
    expect(current().refinedMagnet!.cornerOnly).toBe(true);
  } finally { unmount(); }
});

it.each(["through first", "magnets first"] as const)("explains and disables the conflicting choice with %s", async order => {
  const through = order === "through first";
  const shape = rectangularShape("tool", "Gauge");
  const pocket = parseCutoutPlacement({ id: "gauge", shapeId: shape.id, position: { x: 0, y: 0 },
    depth: through ? { mode: "through" } : { mode: "remaining", floorThicknessMm: 7 } });
  vi.mocked(ProjectPersistence.loadProjectDoc).mockResolvedValue({ ...EMPTY_PROJECT, shapes: [shape], cutouts: [pocket],
    spec: parseBinSpec({ ...EMPTY_PROJECT.spec, magnetHoles: true, magnetStyle: through ? "standard" : "refined" }) });
  const { container, unmount } = renderPage({ experimental: false });
  const openSelect = (name: string) => React.act(() =>
    container.querySelector<HTMLButtonElement>(`[aria-label="${name}"]`)!.dispatchEvent(new KeyboardEvent("keydown", { key: " ", bubbles: true })));
  try {
    await flushHydration();
    if (through) {
      openSettingsSection(container, "construction");
      openConstructionGroup(container, "base");
      expect(container.textContent).toContain("A through pocket can cut away the magnet retainers");
      openSelect("Magnet style");
    } else {
      openSettingsSection(container, "tool-cutouts");
      selectPocket(container, pocket.id);
      expect(container.textContent).toContain("A through pocket can cut away the magnet retainers");
      openSelect("Pocket depth mode");
    }
    const label = through ? "Refined side entry" : "Through";
    const option = [...document.querySelectorAll<HTMLElement>('[role="option"]')].find(node => node.textContent === label)!;
    expect(option.getAttribute("aria-disabled")).toBe("true");
    React.act(() => option.click());
    const [spec, , layout] = vi.mocked(useBinGeometry).mock.lastCall!;
    expect(spec.magnetStyle).toBe(through ? "standard" : "refined");
    expect(layout!.cutouts[0].depth).toEqual(pocket.depth);
  } finally { unmount(); }
});

it("offers standard magnets when a through pocket prevents restoring the saved refined style", async () => {
  const shape = rectangularShape("gauge", "Gauge");
  const pocket = parseCutoutPlacement({ id: "p", shapeId: shape.id, position: { x: 0, y: 0 }, depth: { mode: "through" } });
  vi.mocked(ProjectPersistence.loadProjectDoc).mockResolvedValue({ ...EMPTY_PROJECT, shapes: [shape], cutouts: [pocket],
    spec: parseBinSpec({ ...EMPTY_PROJECT.spec, magnetHoles: false, magnetStyle: "refined" }) });
  const { container, unmount } = renderPage();
  try {
    await flushHydration();
    openSettingsSection(container, "construction");
    openConstructionGroup(container, "base");
    const toggle = () => container.querySelector<HTMLButtonElement>('[aria-label="Magnet holes"]')!;
    expect(toggle().disabled).toBe(true);
    React.act(() => container.querySelector<HTMLButtonElement>('[aria-label="Magnet style"]')!
      .dispatchEvent(new KeyboardEvent("keydown", { key: " ", bubbles: true })));
    React.act(() => [...document.querySelectorAll<HTMLElement>('[role="option"]')].find(option => option.textContent === "Standard bottom entry")!.click());
    expect(toggle().disabled).toBe(false);
    React.act(() => toggle().click());
    expect(vi.mocked(useBinGeometry).mock.lastCall![0]).toMatchObject({ magnetHoles: true, magnetStyle: "standard" });
  } finally { unmount(); }
});

it("explains the disabled Through button when choosing a new pocket's depth", async () => {
  const shape = rectangularShape("pending-tool", "Gauge");
  const pocket = parseCutoutPlacement({ id: "pending", shapeId: shape.id, position: { x: 0, y: 0 }, depthPending: true });
  vi.mocked(ProjectPersistence.loadProjectDoc).mockResolvedValue({ ...EMPTY_PROJECT, shapes: [shape], cutouts: [pocket],
    spec: parseBinSpec({ ...EMPTY_PROJECT.spec, magnetHoles: true, magnetStyle: "refined" }) });
  const { container, unmount } = renderPage();
  try {
    await flushHydration();
    openSettingsSection(container, "tool-cutouts");
    selectPocket(container, pocket.id);
    const prompt = container.querySelector<HTMLElement>('[data-testid="pending-pocket-depth"]')!;
    const through = [...prompt.querySelectorAll("button")].find(b => b.textContent === "Through — no bottom")!;
    expect(through.disabled).toBe(true);
    expect(prompt.textContent).toContain("Keep a 7 mm floor or use standard magnets.");
  } finally { unmount(); }
});

it.each(["finger first", "magnets first"] as const)("protects the finger-access roof with %s", async order => {
  const magnets = order === "magnets first";
  const finger = fingerHoleSchema.parse({ id: "thumb", kind: "straight", center: { x: 13, y: 13 },
    diameterMm: 11, depthMm: magnets ? 10 : 12 });
  vi.mocked(ProjectPersistence.loadProjectDoc).mockResolvedValue({ ...EMPTY_PROJECT, fingerHoles: [finger],
    spec: parseBinSpec({ ...EMPTY_PROJECT.spec, gridX: 1, gridY: 1, heightUnits: 2, fill: "solid", lip: "none",
      magnetHoles: true, magnetStyle: magnets ? "refined" : "standard" }) });
  const { container, unmount } = renderPage();
  try {
    await flushHydration();
    if (magnets) {
      openSettingsSection(container, "finger-holes");
      React.act(() => container.querySelector<HTMLButtonElement>('[data-testid="button-select-finger-hole-thumb"]')!.click());
      const properties = container.querySelector('#finger-access-properties')!;
      const depth = properties.querySelector<HTMLInputElement>('[aria-label="Depth in millimeters"]')!;
      expect(Number(depth.max)).toBeCloseTo(10.2);
      expect(properties.textContent).toContain("Move it to cut deeper");
    } else {
      openSettingsSection(container, "construction");
      openConstructionGroup(container, "base");
      expect(container.textContent).toContain("Move it or reduce its depth");
      React.act(() => container.querySelector<HTMLButtonElement>('[aria-label="Magnet style"]')!
        .dispatchEvent(new KeyboardEvent("keydown", { key: " ", bubbles: true })));
      const refined = [...document.querySelectorAll('[role="option"]')].find(item => item.textContent === "Refined side entry");
      expect(refined?.getAttribute("aria-disabled")).toBe("true");
    }
  } finally { unmount(); }
});
