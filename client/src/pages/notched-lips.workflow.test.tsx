import { validateBinSpec } from "@shared/gridfinity/validate";
import { EMPTY_PROJECT, flushHydration, renderPage, openSettingsSection, openConstructionGroup, clickBinHistory } from "./bin-designer.test-support";
import * as React from "react";
import { expect, it, vi } from "vitest";
import * as ProjectPersistence from "@/lib/project/persist";
import { useBinGeometry } from "@/lib/gridfinity/use-bin-geometry";

it("toggles top notches in Walls & rim with undo, and disables them without a stacking lip", async () => {
  vi.mocked(ProjectPersistence.loadProjectDoc).mockResolvedValue(EMPTY_PROJECT);
  const { container, unmount } = renderPage({ experimental: false });
  try {
    await flushHydration();
    openSettingsSection(container, "construction");
    openConstructionGroup(container, "walls");
    const current = () => vi.mocked(useBinGeometry).mock.lastCall![0];
    React.act(() => container.querySelector<HTMLButtonElement>('[aria-label="Top notches"]')!.click());
    expect(current().lipNotches).toBe(true);
    clickBinHistory(container, "undo");
    expect(current().lipNotches).toBeFalsy();
    React.act(() => container.querySelector<HTMLButtonElement>('[aria-label="Top notches"]')!.click());
    React.act(() => container.querySelector<HTMLButtonElement>('[aria-label="Stacking lip"]')!.click());
    expect(current().lip).toBe("none");
    expect(current().lipNotches).toBe(true);
    expect(container.querySelector<HTMLButtonElement>('[aria-label="Top notches"]')!.disabled).toBe(true);
  } finally { unmount(); }
});

it.each(["Half · 21 mm", "Quarter · 10.5 mm", "Arbitrary · no Gridfinity"])(
  "restores the notched rim after switching to %s and back", async pitch => {
    vi.mocked(ProjectPersistence.loadProjectDoc).mockResolvedValue(EMPTY_PROJECT);
    const { container, unmount } = renderPage({ experimental: false });
    const notches = () => {
      openSettingsSection(container, "construction");
      openConstructionGroup(container, "walls");
      return container.querySelector<HTMLButtonElement>('[aria-label="Top notches"]')!;
    };
    const choosePitch = (label: string) => {
      openSettingsSection(container, "size");
      const select = container.querySelector<HTMLButtonElement>('[aria-label="Grid pitch"]')!;
      React.act(() => select.dispatchEvent(new KeyboardEvent("keydown", { key: " ", bubbles: true })));
      const options = [...document.querySelectorAll<HTMLElement>('[role="option"]')];
      React.act(() => options.find(option => option.textContent === label)!.click());
    };
    try {
      await flushHydration();
      const toggle = notches();
      React.act(() => toggle.click());
      choosePitch(pitch);
      const dormant = notches();
      expect(dormant.disabled).toBe(true);
      expect(dormant.getAttribute("aria-checked")).toBe("false");
      expect(validateBinSpec(vi.mocked(useBinGeometry).mock.lastCall![0]).ok).toBe(true);
      choosePitch("Full · 42 mm");
      const restored = notches();
      expect(restored.disabled).toBe(false);
      expect(restored.getAttribute("aria-checked")).toBe("true");
    } finally { unmount(); }
  },
);
