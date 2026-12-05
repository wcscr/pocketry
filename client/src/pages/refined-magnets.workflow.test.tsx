import { EMPTY_PROJECT, flushHydration, renderPage, openSettingsSection, openConstructionGroup, clickBinHistory } from "./bin-designer.test-support";
import * as React from "react";
import { expect, it, vi } from "vitest";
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
    React.act(() => container.querySelector<HTMLButtonElement>('[aria-label="Magnet style"]')!
      .dispatchEvent(new KeyboardEvent("keydown", { key: " ", bubbles: true })));
    React.act(() => [...document.querySelectorAll<HTMLElement>('[role="option"]')].find(option => option.textContent === "Refined side entry")!.click());
    expect(current().magnetStyle).toBe("refined");
    expect(current().screwHoles).toBe(false);
    expect(current().magnetCrushRibs).toBe(false);
    expect(container.querySelector('[aria-label="Refined magnet settings"]')!.closest('[data-testid="construction-base-body"]')).not.toBeNull();
    expect(container.querySelector('[aria-label="Crush ribs"]')).toBeNull();
    expect(container.querySelector<HTMLButtonElement>('[aria-label="Screw holes"]')!.disabled).toBe(true);
    React.act(() => container.querySelector<HTMLButtonElement>('[aria-label="Corner magnets only"]')!.click());
    expect(current().refinedMagnet!.cornerOnly).toBe(false);
    clickBinHistory(container, "undo");
    expect(current().refinedMagnet!.cornerOnly).toBe(true);
  } finally { unmount(); }
});
