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
