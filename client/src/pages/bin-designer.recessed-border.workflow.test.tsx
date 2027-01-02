import { binGeometryMock, experimentalSettings, selectPocket, flushHydration, openSettingsSection, renderPage, clickBinHistory } from "./bin-designer.test-support";
import { surfaceTextSchema } from "@shared/gridfinity/surface-text";
import { downloadBlob } from "@/lib/download";
import { act } from "react";
import { expect, it, vi } from "vitest";
import { useBinGeometry } from "@/lib/gridfinity/use-bin-geometry";
import { recessedExample } from "@/lib/gridfinity/recessed-border.test-support";
import * as ProjectPersistence from "@/lib/project/persist";

it.each([false, true])("edits a connected border and preserves the layout (mobile %s)", async mobile => {
  vi.mocked(ProjectPersistence.loadProjectDoc).mockResolvedValue(recessedExample());
  const { container, unmount } = renderPage({ mobile });
  try {
    await flushHydration();
    if (mobile && container.querySelector<HTMLElement>("#workflow-panel")?.hidden) {
      act(() => [...container.querySelectorAll("button")].find(b => b.textContent === "All settings")!.click());
    }
    const current = () => vi.mocked(useBinGeometry).mock.lastCall!;
    const click = (selector: string) => act(() => container.querySelector<HTMLButtonElement>(selector)!.click());
    openSettingsSection(container, "construction");
    click('[aria-label="Full depth"]');
    expect(current()[0].recessedBorder?.fullDepth).toBe(true);
    expect(current()[2]?.cutouts[0].depth).toEqual({ mode: "mm", value: 19.8 });
    click("#recessed-border");
    expect(current()[0].recessedBorder?.enabled).toBe(false);
    expect(current()[2]?.cutouts[0].matchBorderDepth).toBe(true);
    clickBinHistory(container, "undo");
    expect(current()[0].recessedBorder?.enabled).toBe(true);
    openSettingsSection(container, "tool-cutouts");
    expect(container.querySelector<HTMLButtonElement>('[data-testid="button-auto-arrange"]')!.disabled).toBe(true);
    expect(container.textContent).toContain("Move pockets manually");
    if (!mobile) {
      selectPocket(container, "cutout-rect-0");
      const changeDepth = (label: string) => {
        act(() => container.querySelector('[aria-label="Pocket depth mode"]')!
          .dispatchEvent(new KeyboardEvent("keydown", { key: " ", bubbles: true })));
        act(() => [...document.querySelectorAll<HTMLElement>('[role="option"]')].find(o => o.textContent === label)!.click());
      };
      changeDepth("Fixed depth");
      expect(current()[2]?.cutouts[0].matchBorderDepth).toBeUndefined();
      expect(current()[2]?.cutouts[0].depth).toEqual({ mode: "mm", value: 19.8 });
      changeDepth("Match border depth");
      expect(current()[2]?.cutouts[0].matchBorderDepth).toBe(true);
    }
    openSettingsSection(container, "materials");
    expect(container.textContent).toContain("Raised tops");
    expect(container.textContent).toContain("Recessed floor");
  } finally { unmount(); }
});

it.each([false, true])("asks before saving separate surface pieces and honors continue=%s", async proceed => {
  vi.mocked(ProjectPersistence.loadProjectDoc).mockResolvedValue(recessedExample());
  const confirm = vi.spyOn(window, "confirm").mockReturnValue(proceed);
  const { container, unmount } = renderPage();
  try {
    await flushHydration();
    binGeometryMock.buildSurfaceFitCheck.mockResolvedValue({ pieceCount: 3, mesh: {
      positions: new Float32Array([0, 0, 0, 1, 0, 0, 0, 1, 0]), indices: new Uint32Array([0, 1, 2]), normals: null,
    } });
    openSettingsSection(container, "check-fit");
    act(() => container.querySelector('[data-testid="select-surface-fit-test-style"]')!
      .dispatchEvent(new KeyboardEvent("keydown", { key: " ", bubbles: true })));
    act(() => [...document.querySelectorAll<HTMLElement>('[role="option"]')].find(o => o.textContent === "Full surface")!.click());
    for (const id of ["button-export-surface-fit-test", "button-confirm-export"]) {
      await act(async () => document.querySelector<HTMLButtonElement>(`[data-testid="${id}"]`)!.click());
    }
    expect(confirm).toHaveBeenCalledWith(expect.stringContaining("3 separate pieces"));
    expect(binGeometryMock.buildSurfaceFitCheck).toHaveBeenCalledTimes(1);
    expect(downloadBlob).toHaveBeenCalledTimes(proceed ? 1 : 0);
  } finally { confirm.mockRestore(); unmount(); }
});

it.each([false, true])("lists a saved border and gates its controls (with artwork %s)", async withArtwork => {
  const project = recessedExample();
  if (withArtwork) project.spec.surfaceTexts = [surfaceTextSchema.parse({
    id: "mark", text: "P", style: "deboss", position: { x: 0, y: 0 },
  })];
  vi.mocked(ProjectPersistence.loadProjectDoc).mockResolvedValue(project);
  const { container, unmount } = renderPage({ experimental: false });
  try {
    await flushHydration();
    const notice = () => container.querySelector('[data-testid="experimental-design-notice"]');
    expect(notice()?.textContent).toContain(withArtwork ? "recessed border, artwork." : "recessed border.");
    openSettingsSection(container, "construction");
    expect(container.querySelector("#recessed-border")).toBeNull();
    expect(container.querySelector('[aria-label="Visible border width in millimeters"]')).toBeNull();
    expect(container.textContent).toContain("Saved recessed border: 5 mm wide, 8 mm deep.");
    expect(vi.mocked(useBinGeometry).mock.lastCall![0].recessedBorder).toEqual(project.spec.recessedBorder);
    act(() => experimentalSettings.setEnabled(true));
    expect(notice()).toBeNull();
    expect(container.querySelector("#recessed-border")).not.toBeNull();
    expect(container.textContent).not.toContain("Saved recessed border");
    expect(vi.mocked(useBinGeometry).mock.lastCall![0].recessedBorder).toEqual(project.spec.recessedBorder);
  } finally { unmount(); }
});

it.each(["raisedTopColor", "recessFloorColor"] as const)("offers both color 3MF formats for %s alone", async key => {
  const project = recessedExample();
  project.materials = { ...project.materials!, colorPocketFloors: false, colorStackingRim: false, [key]: "#733441" };
  vi.mocked(ProjectPersistence.loadProjectDoc).mockResolvedValue(project);
  const { container, unmount } = renderPage({ experimental: false });
  try {
    await flushHydration();
    openSettingsSection(container, "export");
    act(() => container.querySelector<HTMLButtonElement>('[data-testid="button-export-3mf"]')!.click());
    for (const variant of ["multicolor", "separate-parts"]) {
      expect(document.querySelector<HTMLButtonElement>(`[data-testid="button-export-${variant}-3mf"]`)!.disabled).toBe(false);
    }
  } finally { unmount(); }
});

it("counts only the channel and body colors for a matched floor and its mark", async () => {
  const doc = recessedExample();
  doc.shapes = doc.shapes.slice(0, 1);
  doc.cutouts = doc.cutouts.slice(0, 1);
  doc.materials = { ...doc.materials!, colorStackingRim: false, colorPocketFloors: true,
    binColor: "#222222", pocketFloorColor: "#AA0000", recessFloorColor: "#00AA00" };
  doc.spec.surfaceTexts = [surfaceTextSchema.parse({
    id: "matched", text: "P", position: { x: 0, y: -4 }, style: "raised", ink: "surface",
    pocket: { id: doc.cutouts[0].id, section: 0, upright: false },
  })];
  vi.mocked(ProjectPersistence.loadProjectDoc).mockResolvedValue(doc);
  const { container, unmount } = renderPage();
  await flushHydration();
  const colorSummary = () => container.querySelector("#bin-settings-materials")?.textContent;
  expect(colorSummary()).toContain("2 colors");
  openSettingsSection(container, "construction");
  act(() => container.querySelector<HTMLButtonElement>("#recessed-border")!.click());
  expect(colorSummary()).toContain("2 colors");
  unmount();
});

it("checks seated height, reuses a project logo on the lid and supports undo", async () => {
  const doc = recessedExample();
  doc.spec.lip = "none";
  doc.spec.recessedBorder = { ...doc.spec.recessedBorder!, edgeWidthMm: 3,
    lid: { headroomMm: 25, loadedHeightMm: 27, clearanceMm: 0.35 } };
  const artwork = { name: "Triangle", data: JSON.stringify([
    { outer: [{ x: 0, y: 0 }, { x: 1, y: 0 }, { x: 1, y: 1 }], holes: [] },
  ]) };
  doc.spec.surfaceTexts = [surfaceTextSchema.parse({
    id: "mark", text: "", position: { x: 0, y: 0 }, artwork, widthMm: 6,
  })];
  vi.mocked(ProjectPersistence.loadProjectDoc).mockResolvedValue(doc);
  const { container, unmount } = renderPage({ experimental: true });
  try {
    await flushHydration();
    openSettingsSection(container, "construction");
    const button = (text: string) => [...container.querySelectorAll("button")].find(b => b.textContent === text)!;
    const lid = () => vi.mocked(useBinGeometry).mock.lastCall![0].recessedBorder!.lid!;
    expect(button("Lid STL").disabled).toBe(true);
    act(() => button("Allow 3 mm above tools").click());
    expect(lid().headroomMm).toBe(30);
    expect(button("Lid STL").disabled).toBe(false);
    act(() => button("Use Triangle").click());
    expect(lid().engraving).toEqual({ artwork, widthMm: 18 });
    clickBinHistory(container, "undo");
    expect(lid().engraving).toBeUndefined();
    expect(lid().headroomMm).toBe(30);
  } finally { unmount(); }
});

it("adjusts the rim and channel independently and moves the color band between parts", async () => {
  vi.mocked(ProjectPersistence.loadProjectDoc).mockResolvedValue(recessedExample());
  const { container, unmount } = renderPage({ experimental: true });
  try {
    await flushHydration();
    openSettingsSection(container, "construction");
    const current = () => vi.mocked(useBinGeometry).mock.lastCall![0].recessedBorder!;
    const click = (s: string) => act(() => container.querySelector<HTMLButtonElement>(s)!.click());
    click('[aria-label="Edge band"]');
    expect(current()).toMatchObject({ edgeWidthMm: 2, edgeRiseMm: 1.5, openingChamferMm: 0.4, floorChamferMm: 0.4 });
    const edit = (field: string, value: string) => act(() => {
      const el = container.querySelector<HTMLInputElement>(`[aria-label="${field} in millimeters"]`)!;
      el.focus();
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(el, value);
      el.dispatchEvent(new Event("input", { bubbles: true }));
      el.blur();
    });
    edit("Opening chamfer", "0");
    expect(current()).toMatchObject({ openingChamferMm: 0, floorChamferMm: 0.4 });
    edit("Floor chamfer", "0.3");
    expect(current()).toMatchObject({ openingChamferMm: 0, floorChamferMm: 0.3 });
    click('[aria-label="Inset lid"]');
    expect(current().lid).toMatchObject({ contactRibs: true, bandOnLid: true, ribInterferenceMm: 0 });
    edit("Rim width", "2.25");
    edit("Channel width", "5.5");
    expect(current()).toMatchObject({ edgeWidthMm: 2.25, edgeRiseMm: 1.5, widthMm: 5.5 });
    edit("Rim rise", "0");
    expect(current().edgeRiseMm).toBe(0);
    click('[aria-label="Base color band"]');
    expect(current().lid?.bandOnLid).toBe(false);
    click('[aria-label="Off color band"]');
    expect(container.querySelector('[aria-label="Off color band"]')?.getAttribute("aria-checked")).toBe("true");
    clickBinHistory(container, "undo");
    expect(container.querySelector('[aria-label="Base color band"]')?.getAttribute("aria-checked")).toBe("true");
    click('[aria-label="Lid color band"]');
    expect(current().lid?.bandOnLid).toBe(true);
    edit("Interference per rib", "0.025");
    expect(current().lid?.ribInterferenceMm).toBe(0.025);
    click("#lid-contact-ribs");
    expect(current().lid?.contactRibs).toBeFalsy();
    clickBinHistory(container, "undo");
    expect(current().lid?.contactRibs).toBe(true);
  } finally { unmount(); }
});

it.each([false, true])("shows a saved lid on, lifted and off without editing the project (mobile %s)", async mobile => {
  const doc = recessedExample();
  doc.spec.lip = "none";
  doc.spec.recessedBorder = { ...doc.spec.recessedBorder!, edgeWidthMm: 3, depthMm: 5,
    lid: { headroomMm: 29, clearanceMm: 0.45, contactRibs: true } };
  vi.mocked(ProjectPersistence.loadProjectDoc).mockResolvedValue(doc);
  const hook = vi.mocked(useBinGeometry);
  const original = hook.getMockImplementation()!;
  const { BoxGeometry } = await import("three");
  const lidGeometry = new BoxGeometry(83.5, 83.5, 35.8).translate(0, 0, 41.1);
  lidGeometry.computeBoundingBox();
  hook.mockImplementation((...args) => ({ ...original(...args), lidGeometry }));
  const { container, unmount } = renderPage({ mobile, experimental: false });
  try {
    await flushHydration();
    const toggles = () => container.querySelector('[aria-label="Lid preview"]');
    const button = (name: string) => [...toggles()!.querySelectorAll("button")].find(b => b.textContent === name)!;
    const height = () => Number(container.querySelector('[data-testid="bin-viewport-stub"]')!.getAttribute("data-fit-height"));
    const before = JSON.stringify(hook.mock.lastCall![0]);
    expect(button("Off").getAttribute("aria-pressed")).toBe("true");
    expect(height()).toBe(28);
    act(() => button("On").click());
    expect(height()).toBeCloseTo(59);
    act(() => button("Lifted").click());
    expect(height()).toBeCloseTo(94);
    act(() => button("Off").click());
    expect(height()).toBe(28);
    expect(JSON.stringify(hook.mock.lastCall![0])).toEqual(before);
    expect(experimentalSettings.enabled).toBe(false);
    act(() => container.querySelector<HTMLButtonElement>('[data-testid="view-toggle-2d"]')!.click());
    expect(toggles()).toBeNull();
  } finally { unmount(); hook.mockImplementation(original); lidGeometry.dispose(); }
});
