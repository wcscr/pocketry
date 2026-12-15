import { EMPTY_PROJECT, binHistoryButton, clickBinHistory, experimentalSettings, flushHydration, openConstructionGroup, openSettingsSection, renderPage, setBinInterior } from "./bin-designer.test-support";
import * as React from "react";
import { expect, it, vi } from "vitest";
import { parseBinSpec } from "@shared/gridfinity/types";
import { parseProjectDoc } from "@shared/gridfinity/project";
import { surfaceTextSchema } from "@shared/gridfinity/surface-text";
import { labelTabSurfaces } from "@shared/gridfinity/label-tab-surfaces";
import { useBinGeometry } from "@/lib/gridfinity/use-bin-geometry";
import * as ProjectPersistence from "@/lib/project/persist";

const contexts = [
  { layout: "standard", mobile: false }, { layout: "workflow", mobile: false },
  { layout: "standard", mobile: true }, { layout: "workflow", mobile: true },
] as const;

function openTabs(container: HTMLElement, mobile: boolean): void {
  if (mobile) {
    const properties = container.querySelector<HTMLElement>('#objects-panel, [data-testid="mobile-properties-panel"]');
    const workflow = container.querySelector<HTMLElement>("#workflow-panel");
    if (workflow?.hidden || !workflow && properties?.hidden) {
      React.act(() => [...container.querySelectorAll<HTMLButtonElement>("button")].find(button => button.textContent === "All settings")!.click());
    }
  }
  openSettingsSection(container, "construction");
  openConstructionGroup(container, "labels");
}

function draft(input: HTMLInputElement, value: string): void {
  expect(input.closest("[hidden]")).toBeNull();
  React.act(() => input.focus());
  React.act(() => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(input, value);
    input.dispatchEvent(new Event("input", { bubbles: true }));
  });
}

function key(input: HTMLInputElement, value: string): void {
  React.act(() => input.dispatchEvent(new KeyboardEvent("keydown", { key: value, bubbles: true })));
}

function style(container: HTMLElement, option: string): void {
  React.act(() => container.querySelector<HTMLButtonElement>('[aria-label="Label tab style"]')!.focus());
  React.act(() => container.querySelector<HTMLButtonElement>('[aria-label="Label tab style"]')!
    .dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowDown", bubbles: true })));
  React.act(() => [...document.querySelectorAll<HTMLElement>('[role="option"]')].find(element => element.textContent === option)!.click());
}

it("gates snap editing and preserves saved blanks, socket assignments, and fit settings", async () => {
  const originalUrl = window.location.href;
  window.history.replaceState(null, "", "/bin?layout=standard");
  const original = parseBinSpec({ ...EMPTY_PROJECT.spec, gridX: 4, gridY: 4, gridPitch: "half",
    heightUnits: 3, fill: "none", lip: "none", compartments: { rows: 2, columns: 3 },
    labelTab: { wall: "south", scope: "compartments", width: "full", recessMm: 0.5, frontRim: true } });
  vi.mocked(ProjectPersistence.loadProjectDoc).mockResolvedValue({ ...EMPTY_PROJECT, spec: original });
  let page = renderPage({ experimental: false });
  const current = () => vi.mocked(useBinGeometry).mock.lastCall![0];
  const button = (name: string) => [...page.container.querySelectorAll<HTMLButtonElement>("button")]
    .find(element => element.getAttribute("aria-label") === name || element.textContent === name)!;
  const input = (id: string) => page.container.querySelector<HTMLInputElement>(`#${id}`)!;
  try {
    await flushHydration(); openTabs(page.container, false);
    expect(button("Snap-in labels")).toBeUndefined();
    expect(button("Preview installed labels")).toBeUndefined();
    expect(button("Label tab").disabled).toBe(false);
    React.act(() => experimentalSettings.setEnabled(true));
    React.act(() => button("Snap-in labels").click());
    expect(current().labelTab?.snap).toMatchObject({ widthMm: 22, clearanceMm: 0.25, labels: [] });
    expect(button("Flush").getAttribute("aria-checked")).toBe("true");
    expect(button("Preview installed labels").disabled).toBe(true);
    React.act(() => button("Expanded").click());
    React.act(() => button("Edit label text").click());
    await vi.waitFor(() => expect(document.activeElement?.id).toBe("snap-label-text-editor"));
    expect(button("Inset").getAttribute("aria-checked")).toBe("true");
    React.act(() => button("Raised").click());
    expect(current().labelTab?.snap?.textStyle).toBe("raised");
    openTabs(page.container, false);
    const advanced = page.container.querySelector<HTMLDetailsElement>('[data-testid="snap-label-advanced-fit"]')!;
    expect(advanced.open).toBe(false);
    React.act(() => advanced.querySelector("summary")!.click());
    const margin = input("snap-face-marginMm");
    draft(margin, "0.8"); key(margin, "Enter");
    expect(current().labelTab?.snap?.face?.marginMm).toBe(0.8);
    clickBinHistory(page.container, "undo");
    expect(current().labelTab?.snap?.face?.marginMm).toBe(0.6);
    clickBinHistory(page.container, "redo");

    openSettingsSection(page.container, "text");
    React.act(() => button("Add label").click());
    React.act(() => button("Add label").click());
    const first = input("snap-label-wording-0");
    const second = input("snap-label-wording-1");
    draft(first, "M2"); React.act(() => first.blur());
    draft(second, "M3, brass"); React.act(() => second.blur());
    expect(current().labelTab?.snap).toMatchObject({ labels: ["M2", "M3, brass"], tabKeys: ["r0c0", "r0c1"] });
    openTabs(page.container, false);
    const designBeforePreview = current();
    expect(vi.mocked(useBinGeometry).mock.lastCall![5]?.includeInstalledSnapLabels).toBe(true);
    expect(button("Preview installed labels").getAttribute("aria-checked")).toBe("true");
    React.act(() => button("Preview installed labels").click());
    expect(button("Preview installed labels").getAttribute("aria-checked")).toBe("false");
    React.act(() => button("Preview installed labels").click());
    expect(button("Preview installed labels").getAttribute("aria-checked")).toBe("true");
    expect(current()).toEqual(designBeforePreview);
    openSettingsSection(page.container, "text");
    const socket = button("Socket for label 2");
    React.act(() => socket.focus());
    React.act(() => socket.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowDown", bubbles: true })));
    React.act(() => [...document.querySelectorAll<HTMLElement>('[role="option"]')]
      .find(option => option.textContent === "Row 1, column 3")!.click());
    React.act(() => button("Label 2 options").click());
    const rotation = document.querySelector<HTMLInputElement>('[aria-label="Label 2 text rotation (°)"]')!;
    draft(rotation, "90"); key(rotation, "Enter");
    expect(current().labelTab?.snap?.textRotationsDeg).toEqual([null, 90]);
    React.act(() => button("Label 2 options").click());
    React.act(() => button("Label 1 options").click());
    React.act(() => document.querySelector<HTMLButtonElement>('[aria-label="Remove label 1"]')!.click());
    expect(current().labelTab?.snap).toMatchObject({ labels: ["M3, brass"], tabKeys: ["r0c2"], textRotationsDeg: [90] });
    React.act(() => button("Label 1 options").click());
    React.act(() => document.querySelector<HTMLButtonElement>('[aria-label="Make label 1 blank"]')!.click());
    expect(current().labelTab?.snap).toMatchObject({ labels: [""], tabKeys: ["r0c2"] });

    openTabs(page.container, false);
    const clearance = input("snap-clearance-r0c0");
    draft(clearance, "0.3"); key(clearance, "Enter");
    expect(current().labelTab?.snap?.clearanceByTab?.r0c0).toBe(0.3);
    React.act(() => button("Use default clearance for Row 1, column 1").click());
    expect(current().labelTab?.snap?.clearanceByTab?.r0c0).toBeUndefined();
    const defaultClearance = input("snap-label-clearance");
    draft(defaultClearance, "0.35"); key(defaultClearance, "Enter");
    expect(clearance.value).toBe("0.35");

    const saved = parseProjectDoc({ ...EMPTY_PROJECT, spec: current() })!;
    page.unmount();
    vi.mocked(ProjectPersistence.loadProjectDoc).mockResolvedValue(saved);
    page = renderPage({ experimental: false });
    await flushHydration(); openTabs(page.container, false);
    expect(button("Snap-in labels")).toBeUndefined();
    expect(button("Preview installed labels")).toBeUndefined();
    expect(vi.mocked(useBinGeometry).mock.lastCall![5]?.includeInstalledSnapLabels).toBe(false);
    expect(page.container.querySelector('[data-testid="saved-snap-labels"]')).not.toBeNull();
    expect(input("snap-label-wording-0")).toBeNull();
    expect(current().labelTab?.snap).toEqual(saved.spec.labelTab?.snap);
    React.act(() => button("Enable experimental features to edit").click());
    openSettingsSection(page.container, "text");
    expect(input("snap-label-wording-0").value).toBe("");
    expect(button("Socket for label 1").textContent).toBe("R1 C3");
    expect(saved.spec.labelTab?.snap?.textRotationsDeg).toEqual([90]);
    openTabs(page.container, false);
    expect(button("Expanded").getAttribute("aria-checked")).toBe("true");
    const expanded = current().labelTab!.snap!;
    React.act(() => button("Flush").click());
    expect(current().labelTab?.snap).toEqual({ ...expanded, face: { ...expanded.face, enabled: false } });
    expect(input("snap-face-marginMm")).toBeNull();
    clickBinHistory(page.container, "undo");
    expect(current().labelTab?.snap).toEqual(expanded);
    clickBinHistory(page.container, "redo");
    expect(button("Flush").getAttribute("aria-checked")).toBe("true");
    React.act(() => button("Expanded").click());
    expect(current().labelTab?.snap).toEqual(expanded);
    expect(input("snap-face-marginMm").value).toBe("0.8");
  } finally { page.unmount(); window.history.replaceState(null, "", originalUrl); }
});

it("keeps both disabled settings through a project reload and restores the labels and fit", async () => {
  const originalUrl = window.location.href;
  window.history.replaceState(null, "", "/bin?layout=standard");
  const snap = { widthMm: 21, clearanceMm: 0.35, clearanceByTab: { r0c1: 0.3 },
    labels: ["M2 × 8", ""], tabKeys: ["r0c1", "r0c0"],
    face: { mode: "manual" as const, marginMm: 0.9, widthMm: 24, heightMm: 13, thicknessMm: 0.6, textSizeMm: 2.8 } };
  const spec = parseBinSpec({ ...EMPTY_PROJECT.spec, gridX: 4, gridY: 4, gridPitch: "half",
    heightUnits: 4.5, fill: "none", lip: "none", compartments: { rows: 2, columns: 3 },
    labelTab: { wall: "south", scope: "compartments", snap } });
  vi.mocked(ProjectPersistence.loadProjectDoc).mockResolvedValue({ ...EMPTY_PROJECT, spec });
  let page = renderPage();
  const current = () => vi.mocked(useBinGeometry).mock.lastCall![0];
  const button = (name: string) => [...page.container.querySelectorAll<HTMLButtonElement>("button")]
    .find(element => element.getAttribute("aria-label") === name || element.textContent === name)!;
  const input = (id: string) => page.container.querySelector<HTMLInputElement>(`#${id}`)!;
  try {
    await flushHydration(); openTabs(page.container, false);
    expect(button("Expanded").getAttribute("aria-checked")).toBe("true");
    React.act(() => button("Flush").click());
    React.act(() => button("Snap-in labels").click());
    expect(current().labelTab?.snap).toEqual({ ...snap, enabled: false, face: { ...snap.face, enabled: false } });
    expect(button("Snap-in labels").getAttribute("aria-checked")).toBe("false");
    expect(button("Add label")).toBeUndefined();

    const saved = parseProjectDoc({ ...EMPTY_PROJECT, spec: current() })!;
    page.unmount();
    vi.mocked(ProjectPersistence.loadProjectDoc).mockResolvedValue(saved);
    page = renderPage({ experimental: false });
    await flushHydration(); openTabs(page.container, false);
    expect(button("Snap-in labels")).toBeUndefined();
    expect(button("Add label")).toBeUndefined();
    expect(current().labelTab?.snap).toEqual(saved.spec.labelTab?.snap);
    openSettingsSection(page.container, "export");
    expect(page.container.querySelector('[data-testid="button-export-snap-labels"]')).toBeNull();

    openTabs(page.container, false);
    React.act(() => button("Enable experimental features to edit").click());
    expect(button("Snap-in labels").getAttribute("aria-checked")).toBe("false");
    React.act(() => button("Snap-in labels").click());
    expect(button("Flush").getAttribute("aria-checked")).toBe("true");
    openSettingsSection(page.container, "text");
    expect(input("snap-label-wording-0").value).toBe("M2 × 8");
    expect(input("snap-label-wording-1").value).toBe("");
    expect(button("Socket for label 1").textContent).toBe("R1 C2");
    openTabs(page.container, false);
    React.act(() => button("Expanded").click());
    React.act(() => page.container.querySelector<HTMLElement>('[data-testid="snap-label-advanced-fit"] summary')!.click());
    expect(input("snap-label-width").value).toBe("21");
    expect(input("snap-label-clearance").value).toBe("0.35");
    expect(Number(input("snap-clearance-r0c1").value)).toBe(0.3);
    expect(input("snap-face-marginMm").value).toBe("0.9");
    expect(input("snap-face-thicknessMm").value).toBe("0.6");
    expect(current().labelTab?.snap).toEqual({ ...snap, enabled: true, face: { ...snap.face, enabled: true } });
  } finally { page.unmount(); window.history.replaceState(null, "", originalUrl); }
});

it("adds a symbol and moves the lettering on one snap-in label in Layout", async () => {
  const spec = parseBinSpec({ ...EMPTY_PROJECT.spec, heightUnits: 4.5, fill: "none",
    labelTab: { wall: "south", snap: { widthMm: 22, clearanceMm: 0.25, labels: ["", "M3"], tabKeys: ["outer", "outer"] } },
  });
  vi.mocked(ProjectPersistence.loadProjectDoc).mockResolvedValue({ ...EMPTY_PROJECT, spec });
  const { container, unmount } = renderPage();
  const button = (name: string) => [...document.querySelectorAll<HTMLButtonElement>("button")]
    .find(element => element.getAttribute("aria-label") === name || element.textContent === name)!;
  const current = () => vi.mocked(useBinGeometry).mock.lastCall![0].labelTab!.snap!;
  try {
    await flushHydration(); openSettingsSection(container, "text");
    expect(button("Add alternate")).toBeTruthy();
    React.act(() => button("Label 1 options").click());
    React.act(() => button("Hardware symbol").click());
    React.act(() => [...document.querySelectorAll<HTMLElement>('[role="option"]')]
      .find(option => option.textContent?.trim() === "Hex nut")!.click());
    expect(current().lettering?.[0]?.symbol).toBe("hex-nut");
    expect(current().labels).toEqual(["", "M3"]);
    if (!button("Position in Layout")) React.act(() => button("Label 1 options").click());
    const x = document.querySelector<HTMLInputElement>('[aria-label="X offset (mm)"]')!;
    draft(x, "2"); key(x, "Enter");
    expect(current().lettering?.[0]?.offset).toEqual({ x: 2, y: 0 });
    React.act(() => button("Position in Layout").click());
    expect(container.querySelector('[data-testid="snap-label-text-layer"] [data-testid="surface-text-snap-label-0"]')?.getAttribute("d")).toBeTruthy();
    React.act(() => window.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowRight", bubbles: true })));
    expect(current().lettering?.[0]?.offset?.x).toBe(3);
    expect(current().lettering?.[1]?.offset).toBeUndefined();
    expect(current().textRotationsDeg).toBeUndefined();
    clickBinHistory(container, "undo");
    expect(current().lettering?.[0]?.offset?.x).toBe(2);
  } finally { unmount(); }
});

it("keeps fixed lettering editable with snap-in labels enabled", async () => {
  const spec = parseBinSpec({ ...EMPTY_PROJECT.spec, heightUnits: 4.5, fill: "none",
    labelTab: { wall: "south", snap: { widthMm: 22, clearanceMm: 0.25, labels: ["M2"] } },
    surfaceTexts: [surfaceTextSchema.parse({ id: "fixed", text: "Fixed", surface: "label-tab",
      position: { x: 0, y: -33 } })],
  });
  vi.mocked(ProjectPersistence.loadProjectDoc).mockResolvedValue({ ...EMPTY_PROJECT, spec });
  const { container, unmount } = renderPage();
  const fixedRow = () => container.querySelector('[data-testid="surface-text-row-fixed"]');
  try {
    await flushHydration(); openSettingsSection(container, "text");
    expect(fixedRow()).not.toBeNull();
    expect(container.querySelector('#snap-label-wording-0')).not.toBeNull();
    expect(container.querySelector('[data-testid="button-add-surface-text"]')).toBeNull();
    React.act(() => container.querySelector<HTMLButtonElement>('[data-testid="button-select-surface-text-fixed"]')!.click());
    expect(container.querySelector('[data-testid="surface-text-editor"]')).not.toBeNull();
    openTabs(container, false);
    React.act(() => container.querySelector<HTMLButtonElement>('[aria-label="Snap-in labels"]')!.click());
    openSettingsSection(container, "text");
    expect(fixedRow()).not.toBeNull();
    expect(container.querySelector('#snap-label-wording-0')).toBeNull();
    expect(container.querySelector('[data-testid="button-add-surface-text"]')).not.toBeNull();
    expect(vi.mocked(useBinGeometry).mock.lastCall![0].labelTab?.snap?.labels).toEqual(["M2"]);
  } finally { unmount(); }
});

it("keeps an over-limit draft editable without committing it to the project", async () => {
  const spec = parseBinSpec({ ...EMPTY_PROJECT.spec, labelTab: { wall: "south", snap: {
    widthMm: 22, clearanceMm: 0.25, labels: ["M3"], tabKeys: ["outer"],
  } } });
  vi.mocked(ProjectPersistence.loadProjectDoc).mockResolvedValue({ ...EMPTY_PROJECT, spec });
  const { container, unmount } = renderPage();
  try {
    await flushHydration(); openSettingsSection(container, "text");
    const wording = container.querySelector<HTMLInputElement>("#snap-label-wording-0")!;
    const tooLong = "Assorted stainless steel machine screws and washers";
    draft(wording, tooLong); React.act(() => wording.blur());
    expect(wording.value).toBe(tooLong);
    expect(wording.getAttribute("aria-invalid")).toBe("true");
    expect(container.querySelector("#snap-label-wording-0-error")?.textContent).toContain("40 characters");
    expect(vi.mocked(useBinGeometry).mock.lastCall![0].labelTab?.snap?.labels).toEqual(["M3"]);
    draft(wording, "M3 washers"); key(wording, "Enter");
    expect(wording.hasAttribute("aria-invalid")).toBe(false);
    expect(vi.mocked(useBinGeometry).mock.lastCall![0].labelTab?.snap?.labels).toEqual(["M3 washers"]);
  } finally { unmount(); }
});

it.each(contexts)("enables tabs for every sub-bin, including dividers added later, in $layout (mobile: $mobile)", async ({ layout, mobile }) => {
  const originalUrl = window.location.href;
  window.history.replaceState(null, "", `/bin?layout=${layout}`);
  vi.mocked(ProjectPersistence.loadProjectDoc).mockResolvedValue({ ...EMPTY_PROJECT,
    spec: parseBinSpec({ ...EMPTY_PROJECT.spec, fill: "none", gridX: 2, gridY: 2, heightUnits: 6,
      compartments: { enabled: false, rows: 2, columns: 3 }, labelTab: null }) });
  const page = renderPage({ mobile });
  const { container } = page;
  let unmount = page.unmount;
  const current = () => vi.mocked(useBinGeometry).mock.lastCall![0];
  try {
    await flushHydration(); openTabs(container, mobile);
    React.act(() => container.querySelector<HTMLButtonElement>('[aria-label="Label tab"]')!.click());
    expect(container.querySelector('[aria-label="Label tab placement"]')!.textContent).toBe("Each sub-bin");
    expect(current().labelTab).toMatchObject({ scope: "compartments", width: "full", autoWall: true });
    expect(labelTabSurfaces(current())).toHaveLength(1);
    clickBinHistory(container, "undo"); expect(current().labelTab).toBeNull();
    clickBinHistory(container, "redo"); expect(current().labelTab!.scope).toBe("compartments");
    openConstructionGroup(container, "compartments");
    React.act(() => container.querySelector<HTMLButtonElement>('[aria-label="Internal compartments"]')!.click());
    expect(labelTabSurfaces(current())).toHaveLength(6);
    openTabs(container, mobile);
    React.act(() => container.querySelector<HTMLButtonElement>('[aria-label="Label tab"]')!.click());
    React.act(() => container.querySelector<HTMLButtonElement>('[aria-label="Label tab"]')!.click());
    expect(labelTabSurfaces(current())).toHaveLength(6);
    const saved = parseProjectDoc({ ...EMPTY_PROJECT, spec: current() })!;
    unmount(); unmount = () => {};
    vi.mocked(ProjectPersistence.loadProjectDoc).mockResolvedValue(saved);
    const reopened = renderPage({ mobile }); unmount = reopened.unmount;
    await flushHydration(); openTabs(reopened.container, mobile);
    expect(reopened.container.querySelector('[aria-label="Label tab placement"]')!.textContent).toBe("Each sub-bin");
    expect(labelTabSurfaces(current())).toHaveLength(6);
  } finally { unmount(); window.history.replaceState(null, "", originalUrl); }
});

it.each(contexts)("edits tab dimensions with undo, cancellation and retained width in $layout (mobile: $mobile)", async ({ layout, mobile }) => {
  const originalUrl = window.location.href;
  window.history.replaceState(null, "", `/bin?layout=${layout}`);
  const original = parseBinSpec({ ...EMPTY_PROJECT.spec, fill: "none", gridX: 2, gridY: 2, heightUnits: 6,
    compartments: { rows: 2, columns: 3 }, labelTab: { wall: "north", scope: "compartments", width: "center", recessMm: 0.5, frontRim: true },
    surfaceTexts: [surfaceTextSchema.parse({ id: "authored-label", text: "M3", sizeMm: 3.2, rotationDeg: 5, position: { x: 12, y: 18 } })] });
  vi.mocked(ProjectPersistence.loadProjectDoc).mockResolvedValue({ ...EMPTY_PROJECT, spec: original });
  const { container, unmount } = renderPage({ mobile });
  const current = () => vi.mocked(useBinGeometry).mock.lastCall![0];
  const depth = () => container.querySelector<HTMLInputElement>("#bin-label-tab-depth")!;
  const width = () => container.querySelector<HTMLInputElement>("#bin-label-tab-width");
  try {
    await flushHydration(); openTabs(container, mobile);
    expect(depth().value).toBe("15.85"); expect(width()!.value).toBe("42");
    expect(container.querySelector('[data-testid="label-tab-size-controls"]')!.textContent).toContain("Width limited to");
    expect(current()).toEqual(original);
    draft(depth(), "8"); expect(vi.mocked(useBinGeometry).mock.lastCall![5]?.spec.labelTab!.depthMm).toBe(8);
    key(depth(), "Escape");
    expect(current()).toEqual(original);
    expect(binHistoryButton(container, "undo").disabled).toBe(true);
    draft(depth(), "0"); React.act(() => depth().blur());
    expect(current()).toEqual(original);
    expect(container.querySelector('[data-testid="label-tab-size-controls"]')!.textContent).toContain("Change not applied");
    draft(depth(), "8"); key(depth(), "Enter");
    clickBinHistory(container, "undo"); expect(depth().value).toBe("15.85");
    clickBinHistory(container, "redo"); expect(depth().value).toBe("8");
    draft(width()!, "18"); React.act(() => width()!.blur());
    expect(current().labelTab).toMatchObject({ depthMm: 8, widthMm: 18, scope: "compartments" });
    style(container, "Full width"); expect(width()).toBeNull();
    expect(current().labelTab!.widthMm).toBe(18);
    style(container, "Center · 18 mm"); expect(width()!.value).toBe("18");
    draft(width()!, "16");
    style(container, "Full width");
    expect(current().labelTab).toMatchObject({ width: "full", widthMm: 16 });
    style(container, "Center · 16 mm");
    draft(width()!, "18"); draft(width()!, "100");
    style(container, "Full width");
    expect(current().labelTab).toMatchObject({ width: "full", widthMm: 16 });
    style(container, "Center · 16 mm");
    draft(width()!, "18"); key(width()!, "Enter");
    draft(depth(), "6");
    React.act(() => container.querySelector<HTMLButtonElement>('[data-testid="construction-labels-trigger"]')!.click());
    openConstructionGroup(container, "labels");
    expect(depth().value).toBe("6");
    clickBinHistory(container, "undo"); expect(depth().value).toBe("8");
    setBinInterior(container, "solid"); setBinInterior(container, "none");
    expect(current().labelTab).toMatchObject({ depthMm: 8, widthMm: 18 });
    expect(current().surfaceTexts).toEqual(original.surfaceTexts);
    const reset = [...container.querySelectorAll<HTMLButtonElement>("button")].find(button => button.textContent === "Use standard tab size")!;
    draft(depth(), "15.85"); draft(depth(), "100");
    React.act(() => reset.focus());
    React.act(() => reset.click());
    expect(depth().value).toBe("15.85"); expect(width()!.value).toBe("42");
    clickBinHistory(container, "undo");
    expect(current().labelTab).toMatchObject({ depthMm: 8, widthMm: 18 });
    expect(current().surfaceTexts).toEqual(original.surfaceTexts);
  } finally { unmount(); window.history.replaceState(null, "", originalUrl); }
});

it.each(contexts)("explains capped tab depth and reloads requested dimensions in $layout (mobile: $mobile)", async ({ layout, mobile }) => {
  const originalUrl = window.location.href;
  window.history.replaceState(null, "", `/bin?layout=${layout}`);
  const spec = parseBinSpec({ ...EMPTY_PROJECT.spec, fill: "none", gridX: 1, gridY: 1, heightUnits: 6, wallThicknessMm: 2,
    compartments: { rows: 3, columns: 3 }, labelTab: { wall: "north", width: "left", scope: "compartments", depthMm: 12, widthMm: 8, recessMm: 0.5, frontRim: true } });
  vi.mocked(ProjectPersistence.loadProjectDoc).mockResolvedValue({ ...EMPTY_PROJECT, spec });
  let page = renderPage({ mobile });
  const current = () => vi.mocked(useBinGeometry).mock.lastCall![0];
  try {
    await flushHydration(); openTabs(page.container, mobile);
    const controls = () => page.container.querySelector<HTMLElement>('[data-testid="label-tab-size-controls"]')!;
    const depth = () => page.container.querySelector<HTMLInputElement>("#bin-label-tab-depth")!;
    expect(controls().textContent).toContain("Depth limited to");
    expect(depth().value).toBe("12");
    draft(depth(), "1"); key(depth(), "Enter");
    expect(controls().textContent).toContain("front rim uses the entire tab depth");
    expect(current().labelTab!.depthMm).toBe(1);
    clickBinHistory(page.container, "undo");
    const saved = parseProjectDoc({ ...EMPTY_PROJECT, spec: current() })!;
    page.unmount();
    vi.mocked(ProjectPersistence.loadProjectDoc).mockResolvedValue(saved);
    page = renderPage({ mobile });
    await flushHydration(); openTabs(page.container, mobile);
    expect(depth().value).toBe("12");
    expect(page.container.querySelector<HTMLInputElement>("#bin-label-tab-width")!.value).toBe("8");
    expect(current()).toEqual(spec);
  } finally { page.unmount(); window.history.replaceState(null, "", originalUrl); }
});
