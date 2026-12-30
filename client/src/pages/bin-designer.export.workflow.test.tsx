import {
  binGeometryMock,
  EMPTY_PROJECT,
  rectangularShape,
  flushHydration,
  renderPage,
  openSettingsSection,
  readExportHint,
  selectPocket,
} from "./bin-designer.test-support";
import * as React from "react";
import { describe, expect, it, vi } from "vitest";
import { parseProjectDoc, type ProjectDoc } from "@shared/gridfinity/project";
import { DEFAULT_BIN_MATERIALS } from "@shared/gridfinity/materials";
import { fingerHoleSchema, parseCutoutPlacement } from "@shared/gridfinity/cutout";
import { parseBinSpec } from "@shared/gridfinity/types";
import { downloadBlob } from "@/lib/download";
import { useBinGeometry } from "@/lib/gridfinity/use-bin-geometry";
import * as ProjectPersistence from "@/lib/project/persist";
import { strFromU8, unzipSync } from "fflate";

describe("BinDesignerPage", () => {

  it("shares only intentional pairs through an editable backup and lets recipients unmark them", async () => {
    const shapes = ["a", "b", "c"].map(id => rectangularShape(id, "Pocket " + id));
    vi.mocked(ProjectPersistence.loadProjectDoc).mockResolvedValue({
      ...EMPTY_PROJECT, shapes, spec: parseBinSpec({ gridX: 7, gridY: 2, heightUnits: 6, fill: "solid" }),
      cutouts: shapes.map(({ id }, index) => parseCutoutPlacement({ id, shapeId: id, position: { x: index * 2, y: 0 } })),
    });
    const button = (host: ParentNode, text: string) => [...host.querySelectorAll("button")].find(item => item.textContent?.trim() === text)!;
    const expand = (host: ParentNode) => React.act(() => host.querySelector<HTMLButtonElement>('[aria-controls="canvas-warning-list"]')!.click());
    const source = renderPage({ experimental: false });
    await flushHydration();
    expand(source.container);
    const panel = source.container.querySelector('[data-testid="canvas-warnings"]')!;
    React.act(() => panel.querySelector<HTMLButtonElement>('[aria-label^="Hide warning: 14"],[aria-label^="Hide warning: 7"]')!.click());
    React.act(() => button(panel, "Hide all").click());
    React.act(() => button(panel, "Save 3 hidden overlaps as intentional").click());
    expect(panel.textContent).toContain("Intentional overlaps (3)");
    expect(panel.textContent).toContain("1 hidden");
    openSettingsSection(source.container, "export");
    React.act(() => source.container.querySelector<HTMLButtonElement>('[data-testid="button-export-current-project-backup"]')!.click());
    const [blob] = vi.mocked(downloadBlob).mock.lastCall!;
    const json = await new Promise<string>(resolve => { const r = new FileReader(); r.onload = () => resolve(String(r.result)); r.readAsText(blob); });
    const saved = parseProjectDoc(JSON.parse(json))!;
    expect(saved.intentionalOverlaps).toHaveLength(3);
    source.unmount();
    localStorage.clear();
    sessionStorage.clear();

    vi.mocked(ProjectPersistence.loadProjectDoc).mockResolvedValue(saved);
    binGeometryMock.validationIssues = [
      { code: "tilted-pocket-overlap", cutoutIds: ["b", "a"], severity: "warning", message: "Same pair in 3D" },
      { code: "thin-material", cutoutIds: ["a", "b"], severity: "warning", message: "Thin wall" },
    ];
    const recipient = renderPage({ experimental: false });
    await flushHydration();
    expand(recipient.container);
    const warnings = recipient.container.querySelector('[data-testid="canvas-warnings"]')!;
    expect(warnings.textContent).toContain("2 warnings");
    expect(warnings.textContent).toContain("print bed");
    expect(warnings.textContent).toContain("Thin wall");
    expect(warnings.textContent).not.toContain("Same pair in 3D");
    React.act(() => button(warnings, "Intentional overlaps (3)").click());
    React.act(() => warnings.querySelector<HTMLButtonElement>('[aria-label^="Unmark intentional overlap:"]')!.click());
    expect(warnings.textContent).toContain("Intentional overlaps (2)");
    React.act(() => button(warnings, "Unmark all").click());
    expect(warnings.textContent).not.toContain("Intentional overlaps (");
    React.act(() => button(warnings, "Save all 4 as intentional").click());
    expect(warnings.textContent).toContain("Intentional overlaps (3)");
    recipient.unmount();
  });

  it.each([
    { layout: "standard", mobile: false, named: false }, { layout: "workflow", mobile: false, named: true },
    { layout: "standard", mobile: true, named: true }, { layout: "workflow", mobile: true, named: true },
  ])("downloads editable backups directly from Export ($layout, mobile=$mobile, named=$named)", async ({ layout, mobile, named }) => {
    const originalUrl = window.location.href;
    window.history.replaceState(null, "", `/bin?layout=${layout}`);
    const shape = rectangularShape("tool", "Wrench");
    const project = { ...EMPTY_PROJECT, ...(named ? { name: "My tools" } : {}), shapes: [shape],
      spec: parseBinSpec({ ...EMPTY_PROJECT.spec, gridX: 3 }),
      cutouts: [parseCutoutPlacement({ id: "pocket", shapeId: shape.id, position: { x: 0, y: 0 } })],
    };
    vi.mocked(ProjectPersistence.loadProjectDoc).mockResolvedValue(project);
    const projects = named ? [{ id: "tools", name: "My tools", updatedAt: "2026-10-21T12:00:00Z", doc: project }] : [];
    vi.mocked(ProjectPersistence.loadProjectLibrary).mockResolvedValue({ activeProjectId: named ? "tools" : null, projects });
    const library = { format: "pocketry-library" as const, schemaVersion: 1 as const, projects };
    vi.mocked(ProjectPersistence.exportProjectLibrary).mockResolvedValue(library);
    const { container, unmount } = renderPage({ mobile, experimental: false });
    try {
      await flushHydration();
      if (mobile) React.act(() => [...container.querySelectorAll<HTMLButtonElement>("button")].find(button => button.textContent === "Export")!.click());
      else openSettingsSection(container, "export");
      const fitExport = container.querySelector<HTMLButtonElement>('#bin-settings-export [data-testid="button-export-open-fit-check"]')!;
      expect(fitExport.closest('[hidden], [inert], .hidden')).toBeNull();
      const modelExport = container.querySelector('[data-testid="export-final-model"]')!;
      expect(fitExport.compareDocumentPosition(modelExport) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
      expect(container.querySelector('#bin-settings-export [data-testid="select-surface-fit-test-style"]')).toBeNull();
      const backups = container.querySelector('[aria-label="Editable backups"]')!;
      expect(backups.closest('[hidden], [inert], .hidden')).toBeNull();
      expect(backups.textContent).not.toContain("Unnamed drafts are not included");
      expect(container.querySelector('#bin-settings-export')!.textContent).not.toContain("Download a model");
      for (const [label, guidance] of [
        ["current project export", ".pocketry.json"],
        ["library export", "Unnamed drafts are not included"],
      ]) {
        const hint = backups.querySelector<HTMLButtonElement>(`[aria-label="About ${label}"]`)!;
        await React.act(async () => hint.click());
        expect(document.querySelector('[role="tooltip"]')!.textContent).toContain(guidance);
        React.act(() => hint.click());
        expect(document.querySelector('[role="tooltip"]')).toBeNull();
      }
      const projectButton = backups.querySelector<HTMLButtonElement>('[data-testid="button-export-current-project-backup"]')!;
      const libraryButton = backups.querySelector<HTMLButtonElement>('[data-testid="button-export-library-backup"]')!;
      expect(projectButton.disabled).toBe(false);
      React.act(() => projectButton.click());
      expect(downloadBlob).toHaveBeenCalledTimes(1);
      const [blob, filename] = vi.mocked(downloadBlob).mock.calls[0];
      expect(filename).toMatch(/\.pocketry\.json$/);
      const json = await new Promise<string>(resolve => { const reader = new FileReader(); reader.onload = () => resolve(String(reader.result)); reader.readAsText(blob); });
      expect(parseProjectDoc(JSON.parse(json))).toMatchObject({ spec: project.spec, shapes: [shape] });
      expect(binGeometryMock.buildOnce).not.toHaveBeenCalled();
      expect(libraryButton.textContent).toBe("Export Full Library");
      expect(libraryButton.disabled).toBe(false);
      await React.act(async () => libraryButton.click());
      expect(ProjectPersistence.exportProjectLibrary).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ spec: project.spec, shapes: [shape] }));
      expect(downloadBlob).toHaveBeenCalledTimes(2);
      expect(vi.mocked(downloadBlob).mock.calls[1][1]).toMatch(/^pocketry-library-.*\.json$/);
      expect(ProjectPersistence.startNewProject).not.toHaveBeenCalled();
      expect(ProjectPersistence.openProjectFromLibrary).not.toHaveBeenCalled();
      expect(ProjectPersistence.saveProjectToLibrary).not.toHaveBeenCalled();
      await React.act(async () => fitExport.click());
      const thickness = container.querySelector<HTMLInputElement>('#bin-settings-fit [data-testid="input-surface-fit-test-thickness"]')!;
      expect(thickness.closest('[hidden], [inert], .hidden')).toBeNull();
      expect(thickness.value).toBe("0.6");
      expect(container.querySelector<HTMLButtonElement>('#bin-settings-fit [data-testid="button-export-surface-fit-test"]')!.disabled).toBe(false);
    } finally { unmount(); window.history.replaceState(null, "", originalUrl); }
  });

  it("keeps backup exports available when model validation blocks printing, and recovers after library export fails", async () => {
    const shape = rectangularShape("tool", "Wrench");
    vi.mocked(ProjectPersistence.loadProjectDoc).mockResolvedValue({ ...EMPTY_PROJECT, shapes: [shape],
      cutouts: [parseCutoutPlacement({ id: "pocket", shapeId: shape.id, position: { x: 1000, y: 0 } })],
      keepBinSize: true,
    });
    let rejectExport!: (error: Error) => void;
    vi.mocked(ProjectPersistence.exportProjectLibrary).mockReturnValue(new Promise((_, reject) => { rejectExport = reject; }));
    const { container } = renderPage();
    await flushHydration();
    openSettingsSection(container, "export");
    expect(container.querySelector<HTMLButtonElement>('[data-testid="button-export-stl"]')!.disabled).toBe(true);
    const projectButton = container.querySelector<HTMLButtonElement>('[data-testid="button-export-current-project-backup"]')!;
    const libraryButton = container.querySelector<HTMLButtonElement>('[data-testid="button-export-library-backup"]')!;
    expect(projectButton.disabled).toBe(false);
    expect(libraryButton.disabled).toBe(false);
    React.act(() => projectButton.click());
    expect(downloadBlob).toHaveBeenCalledOnce();
    React.act(() => libraryButton.click());
    expect(projectButton.disabled).toBe(true);
    expect(libraryButton.disabled).toBe(true);
    await React.act(async () => rejectExport(new Error("Library unavailable")));
    expect(projectButton.disabled).toBe(false);
    expect(libraryButton.disabled).toBe(false);
    expect(downloadBlob).toHaveBeenCalledOnce();
  });

  it("waits for the current project and library to load before exporting", async () => {
    let resolveProject!: (doc: ProjectDoc) => void;
    vi.mocked(ProjectPersistence.loadProjectDoc).mockReturnValue(new Promise(resolve => { resolveProject = resolve; }));
    const { container } = renderPage();
    openSettingsSection(container, "export");
    const projectButton = container.querySelector<HTMLButtonElement>('[data-testid="button-export-current-project-backup"]')!;
    const libraryButton = container.querySelector<HTMLButtonElement>('[data-testid="button-export-library-backup"]')!;
    expect(projectButton.disabled).toBe(true);
    expect(libraryButton.disabled).toBe(true);
    await flushHydration();
    expect(projectButton.disabled).toBe(true);
    expect(libraryButton.disabled).toBe(true);
    React.act(() => projectButton.click());
    expect(downloadBlob).not.toHaveBeenCalled();
    await React.act(async () => resolveProject(EMPTY_PROJECT));
    expect(projectButton.disabled).toBe(false);
    expect(libraryButton.disabled).toBe(false);
  });

  it("exports lettered and blank labels with Experimental off", async () => {
    const labels = ["M2", ""];
    const spec = parseBinSpec({ ...EMPTY_PROJECT.spec, labelTab: {
      wall: "south", snap: { widthMm: 22, clearanceMm: 0.25, labels },
    } });
    vi.mocked(ProjectPersistence.loadProjectDoc).mockResolvedValue({ ...EMPTY_PROJECT, spec });
    const mesh = {
      positions: new Float32Array([0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 0, 1]),
      indices: new Uint32Array([0, 2, 1, 0, 1, 3, 0, 3, 2, 1, 2, 3]),
      normals: null,
    };
    binGeometryMock.buildOnce.mockResolvedValue({ mesh, snapLabelMeshes: labels.map(text => ({ text, mesh })) });
    const { container, unmount } = renderPage({ experimental: false });
    try {
      await flushHydration();
      openSettingsSection(container, "export");
      const button = container.querySelector<HTMLButtonElement>('[data-testid="button-export-snap-labels"]')!;
      await React.act(async () => button.click());
      expect(downloadBlob).toHaveBeenCalledOnce();
      const [model, filename] = vi.mocked(downloadBlob).mock.calls[0];
      expect(filename).toMatch(/-snap-labels-.*\.3mf$/);
      const bytes = await new Promise<ArrayBuffer>((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => resolve(reader.result as ArrayBuffer);
        reader.onerror = () => reject(reader.error);
        reader.readAsArrayBuffer(model);
      });
      const xml = strFromU8(unzipSync(new Uint8Array(bytes))["3D/3dmodel.model"]);
      expect(xml.match(/<item /g)).toHaveLength(2);
      expect(xml).toContain('name="Snap label 1: M2"');
      expect(xml).toContain('name="Snap label 2: Blank"');
    } finally { unmount(); }
  });

  it("keeps bin exports available and directs a snap-label wording error to its row", async () => {
    const spec = parseBinSpec({ ...EMPTY_PROJECT.spec, labelTab: { wall: "south", snap: {
      widthMm: 22, clearanceMm: 0.25, labels: ["M2", "M3 stainless steel machine screws"],
    } } });
    vi.mocked(ProjectPersistence.loadProjectDoc).mockResolvedValue({ ...EMPTY_PROJECT, spec });
    binGeometryMock.validationIssues = [{
      code: "snap-label-text", severity: "error", message: "Label 2 does not fit",
      snapLabel: { index: 1, control: "wording" },
    }];
    const { container, unmount } = renderPage();
    try {
      await flushHydration();
      openSettingsSection(container, "export");
      const button = (id: string) => container.querySelector<HTMLButtonElement>(`[data-testid="${id}"]`)!;
      expect(button("button-export-stl").disabled).toBe(false);
      expect(button("button-export-3mf").disabled).toBe(false);
      expect(button("button-export-snap-labels").disabled).toBe(true);
      expect(container.querySelector('[data-testid="export-blocked-reasons"]')).toBeNull();
      const recovery = container.querySelector<HTMLButtonElement>(
        '[data-testid="export-snap-label-blocked-reasons"] button',
      )!;
      expect(recovery.textContent).toContain("Edit label wording");
      React.act(() => recovery.click());
      await vi.waitFor(() => expect(document.activeElement?.id).toBe("snap-label-wording-1"));
    } finally { unmount(); }
  });

  it("does not download a partial label set if the export worker finds an error", async () => {
    const spec = parseBinSpec({ ...EMPTY_PROJECT.spec, labelTab: { wall: "south", snap: {
      widthMm: 22, clearanceMm: 0.25, labels: ["M2", "M3 stainless steel machine screws"],
    } } });
    vi.mocked(ProjectPersistence.loadProjectDoc).mockResolvedValue({ ...EMPTY_PROJECT, spec });
    binGeometryMock.buildOnce.mockResolvedValueOnce({
      validationIssues: [{ code: "snap-label-text", severity: "error", message: "Label 2 does not fit" }],
    });
    const { container, unmount } = renderPage();
    try {
      await flushHydration();
      openSettingsSection(container, "export");
      const button = container.querySelector<HTMLButtonElement>('[data-testid="button-export-snap-labels"]')!;
      expect(button.disabled).toBe(false);
      await React.act(async () => button.click());
      expect(downloadBlob).not.toHaveBeenCalled();
      expect(binGeometryMock.buildOnce).toHaveBeenCalledOnce();
    } finally { unmount(); }
  });

  it.each(["stl", "3mf"])("cancels %s without building or downloading", async (format) => {
    const { container, unmount } = renderPage();
    await flushHydration();
    openSettingsSection(container, "export");
    const trigger = container.querySelector<HTMLButtonElement>(`[data-testid="button-export-${format}"]`)!;
    React.act(() => trigger.click());
    React.act(() => [...document.querySelectorAll<HTMLButtonElement>('[role="dialog"] button')].find((button) => button.textContent === "Cancel")!.click());
    expect(document.querySelector('[role="dialog"]')).toBeNull();
    expect(downloadBlob).not.toHaveBeenCalled();
    expect(binGeometryMock.buildOnce).not.toHaveBeenCalled();
    unmount();
  });

  it.each(["button-show-full-bin", "button-inspect-pocket"])(
    "exits pocket inspection from %s and restores the full preview without editing the model",
    async (exitButton) => {
      const shape = rectangularShape("tool", "Wrench");
      vi.mocked(ProjectPersistence.loadProjectDoc).mockResolvedValue({
        ...EMPTY_PROJECT,
        shapes: [shape],
        cutouts: [parseCutoutPlacement({ id: "pocket", shapeId: shape.id, position: { x: 12, y: 0 } })],
      });
      const { container, unmount } = renderPage();
      await flushHydration();
      openSettingsSection(container, "tool-cutouts");
      React.act(() => {
        selectPocket(container, "pocket");
        container.querySelector<HTMLButtonElement>('[data-testid="view-toggle-2d"]')!.click();
      });
      const precision = container.querySelector<HTMLDetailsElement>('[aria-label="X position in millimeters"]')!.closest("details")!;
      expect(precision.open).toBe(false);
      expect(container.querySelector('[data-testid="button-show-full-bin"]')).toBeNull();
      const before = vi.mocked(useBinGeometry).mock.lastCall!;
      React.act(() => container.querySelector<HTMLButtonElement>('[data-testid="button-inspect-pocket"]')!.click());
      expect(container.querySelector('[data-testid="bin-viewport-stub"]')).not.toBeNull();
      expect(vi.mocked(useBinGeometry).mock.lastCall![3]).toEqual({ axis: "x", offsetMm: 12 });
      expect(container.querySelector('[data-testid="button-inspect-pocket"]')!.textContent).toBe("Show full bin");
      const outlines = container.querySelector<HTMLButtonElement>('#hide-inspection-pocket-outline')!;
      expect(container.querySelector('label[for="hide-inspection-pocket-outline"]')!.textContent).toBe('Hide pocket outline');
      expect(outlines.getAttribute('aria-checked')).toBe('false');
      expect(container.querySelector('[data-testid="bin-viewport-stub"]')!.getAttribute('data-pocket-outlines')).toBe('on');
      const inspected = vi.mocked(useBinGeometry).mock.lastCall!;
      React.act(() => outlines.click());
      expect(outlines.getAttribute('aria-checked')).toBe('true');
      expect(container.querySelector('[data-testid="bin-viewport-stub"]')!.getAttribute('data-pocket-outlines')).toBe('off');
      expect(vi.mocked(useBinGeometry).mock.lastCall![3]).toBe(inspected[3]);
      React.act(() => outlines.click());
      expect(container.querySelector('[data-testid="bin-viewport-stub"]')!.getAttribute('data-pocket-outlines')).toBe('on');
      React.act(() => outlines.click());
      expect(container.querySelector('[data-testid="bin-viewport-stub"]')!.getAttribute('data-pocket-outlines')).toBe('off');
      React.act(() => container.querySelector<HTMLButtonElement>(`[data-testid="${exitButton}"]`)!.click());
      const after = vi.mocked(useBinGeometry).mock.lastCall!;
      expect(after[3]).toBeNull();
      expect(after[0]).toBe(before[0]);
      expect(after[2]).toBe(before[2]);
      expect(container.querySelector('[data-testid="button-show-full-bin"]')).toBeNull();
      expect(container.querySelector('[data-testid="button-inspect-pocket"]')!.textContent).toBe("Inspect this pocket in 3D");
      expect(container.querySelector('[data-testid="bin-viewport-stub"]')).not.toBeNull();
      expect(container.querySelector('[data-testid="bin-viewport-stub"]')!.getAttribute('data-pocket-outlines')).toBe('on');
      expect(container.querySelector('#hide-inspection-pocket-outline')).toBeNull();
      unmount();
    },
  );

  it.each(['standard', 'workflow'])("ends pocket inspection when leaving its context in the %s layout", async layout => {
    const originalUrl = window.location.href;
    window.history.replaceState(null, '', `/bin?layout=${layout}`);
    const shape = rectangularShape('inspect-tool', 'Tool');
    const cutouts = [0, 1].map(i => parseCutoutPlacement({ id: `inspect-${i}`, shapeId: shape.id, position: { x: i * 20, y: 4 } }));
    vi.mocked(ProjectPersistence.loadProjectDoc).mockResolvedValue({ ...EMPTY_PROJECT, shapes: [shape], cutouts });
    const { container, unmount } = renderPage();
    try {
      await flushHydration();
      const click = (testId: string) => React.act(() => container.querySelector<HTMLButtonElement>(`[data-testid="${testId}"]`)!.click());
      for (const leave of [
        () => click('button-clear-3d-selection'),
        () => selectPocket(container, cutouts[1].id),
        () => openSettingsSection(container, 'size'),
        () => click('view-toggle-2d'),
      ]) {
        openSettingsSection(container, 'tool-cutouts');
        selectPocket(container, cutouts[0].id);
        click('button-inspect-pocket');
        expect(vi.mocked(useBinGeometry).mock.lastCall![3]).toEqual({ axis: 'x', offsetMm: 0 });
        leave();
        expect(vi.mocked(useBinGeometry).mock.lastCall![3]).toBeNull();
        expect(container.querySelector('[data-testid="button-show-full-bin"]')).toBeNull();
        expect(vi.mocked(useBinGeometry).mock.lastCall![2]!.cutouts).toEqual(cutouts);
        expect(container.querySelector<HTMLButtonElement>('[data-testid="button-bin-undo"]')!.disabled).toBe(true);
      }
      // A general cross-section remains useful while browsing different pockets.
      openSettingsSection(container, 'check-fit');
      const group = document.querySelector<HTMLDetailsElement>('[data-testid="cross-section-settings"]')!;
      React.act(() => { group.open = true; group.querySelector<HTMLButtonElement>('[role="switch"]')!.click(); });
      openSettingsSection(container, 'tool-cutouts');
      selectPocket(container, cutouts[1].id);
      expect(vi.mocked(useBinGeometry).mock.lastCall![3]).toEqual({ axis: 'x', offsetMm: 0 });
    } finally { unmount(); window.history.replaceState(null, '', originalUrl); }
  });

  it.each([
    ["stl", "", "stl"],
    ["single-color-3mf", "", "3mf"],
    ["multicolor-3mf", "-multicolor", "3mf"],
    ["separate-parts-3mf", "-separate-parts", "3mf"],
    ["surface-fit-test", "-surface-fit-test-0.6mm", "stl"],
    ["surface-outline", "-tool-outlines-5mm-wide-0.6mm-thick", "stl"],
    ["fit-check", "-Left-wrench-fit-template-0.6mm", "stl"],
    ["layout-svg", "-layout", "svg"],
    ["layout-dxf", "-layout", "dxf"],
  ])("downloads only the selected %s file", async (kind, suffix, extension) => {
    const shape = rectangularShape("tool", "Wrench");
    const project: ProjectDoc = {
      ...EMPTY_PROJECT,
      spec: parseBinSpec({ gridX: 4, gridY: 4, heightUnits: 6.5 }),
      shapes: [shape, rectangularShape("unused", "Unplaced tool")],
      cutouts: [parseCutoutPlacement({ id: "pocket", shapeId: shape.id, name: "Left wrench", position: { x: 0, y: 0 } })],
      fingerHoles: [fingerHoleSchema.parse({ id: "hole", kind: "straight", center: { x: 40, y: 0 } })],
    };
    vi.mocked(ProjectPersistence.loadProjectDoc).mockResolvedValue(project);
    vi.mocked(ProjectPersistence.loadProjectLibrary).mockResolvedValue({
      activeProjectId: "layout-2",
      projects: [{ id: "layout-2", name: "Layout 2", updatedAt: "2026-09-05T12:00:00Z" }],
    });
    const mesh = {
      positions: new Float32Array([0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 0, 1]),
      indices: new Uint32Array([0, 2, 1, 0, 1, 3, 0, 3, 2, 1, 2, 3]),
      normals: null,
    };
    const result = { mesh, materialMeshes: { body: mesh, pocketFloors: mesh, stackingRim: mesh } };
    binGeometryMock.buildOnce.mockResolvedValue(result);
    binGeometryMock.buildFitCheck.mockResolvedValue(result);
    binGeometryMock.buildSurfaceFitCheck.mockResolvedValue(result);
    const { container, unmount } = renderPage();
    await flushHydration();
    try {
      if (kind === "fit-check") {
        openSettingsSection(container, "tool-cutouts");
        React.act(() => {
          selectPocket(container, "pocket");
        });
      }
      openSettingsSection(container, "export");
      if (kind.startsWith("surface-") || kind === "fit-check") {
        await React.act(async () => container.querySelector<HTMLButtonElement>('[data-testid="button-export-open-fit-check"]')!.click());
        expect(container.querySelector('[data-fit-diagram="surface"]')).not.toBeNull();
        if (kind === "fit-check") expect(container.querySelector('[data-fit-diagram="tool"]')).not.toBeNull();
      }
      if (kind === "surface-fit-test") {
        React.act(() => container.querySelector('[data-testid="select-surface-fit-test-style"]')!.dispatchEvent(new KeyboardEvent("keydown", { key: " ", bubbles: true })));
        React.act(() => [...document.querySelectorAll<HTMLElement>('[role="option"]')].find(option => option.textContent === "Full surface")!.click());
      }
      await React.act(async () => {
        const button = kind === "surface-outline" ? "button-export-surface-fit-test"
          : kind.startsWith("layout-") ? `button-${kind}` : `button-export-${kind.endsWith("3mf") ? "3mf" : kind}`;
        container.querySelector<HTMLButtonElement>(`[data-testid="${button}"]`)!.click();
      });
      expect(downloadBlob).not.toHaveBeenCalled();
      expect(document.querySelector('[role="dialog"] [role="checkbox"]')).toBeNull();
      await React.act(async () => {
        const button = kind.endsWith("3mf") ? `button-export-${kind}` : "button-confirm-export";
        document.querySelector<HTMLButtonElement>(`[data-testid="${button}"]`)!.click();
      });
      expect(downloadBlob).toHaveBeenCalledTimes(1);
      if (kind.startsWith("surface-")) {
        expect(binGeometryMock.buildSurfaceFitCheck).toHaveBeenCalledWith(0.6, expect.any(Object), kind === "surface-outline" ? "outline" : "full");
      }
      const [model, modelName] = vi.mocked(downloadBlob).mock.calls.at(-1)!;
      expect(modelName).toMatch(new RegExp(`^Layout-2-bin-4x4x6\\.5${suffix.replaceAll(".", "\\.")}-\\d{4}-\\d{2}-\\d{2}_\\d{2}-\\d{2}-\\d{2}-\\d{3}\\.${extension}$`));
      expect(model.size).toBeGreaterThan(84);
      if (kind === "multicolor-3mf" || kind === "separate-parts-3mf") {
        const buffer = await new Promise<ArrayBuffer>((resolve, reject) => {
          const reader = new FileReader();
          reader.onload = () => resolve(reader.result as ArrayBuffer);
          reader.onerror = () => reject(reader.error);
          reader.readAsArrayBuffer(model);
        });
        const entries = unzipSync(new Uint8Array(buffer));
        const xml = strFromU8(entries["3D/3dmodel.model"]);
        if (kind === "multicolor-3mf") {
          expect(xml.match(/<object /g)).toHaveLength(1);
          expect(xml).toContain('pid="1" p1="1"');
          expect(entries["Metadata/model_settings.config"]).toBeUndefined();
          expect(strFromU8(entries["Metadata/Slic3r_PE.config"])).toContain("filament_colour = #BFBFBF;#000000");
          expect(JSON.parse(strFromU8(entries["Metadata/PrusaSlicer3_project.json"])).config_containers[0].preset.hw_config.tool_count).toBe(2);
          expect(xml).toContain('slic3rpe:mmu_segmentation="8"');
          expect(JSON.parse(strFromU8(entries["Metadata/Slic3r_facets_annotation.json"]))[0].mmSegmentationFacets)
            .toEqual(expect.arrayContaining([{ triangle: expect.any(Number), dividing: "8" }]));
        } else {
          expect(xml.match(/<mesh>/g)).toHaveLength(3);
          expect(xml).toContain("pocket floors");
          expect(xml).toContain("stacking rim top");
          expect(xml).not.toContain("mmu_segmentation");
          expect(entries["Metadata/Slic3r_facets_annotation.json"]).toBeUndefined();
          expect(entries["Metadata/Slic3r_PE.config"]).toBeUndefined();
          expect(entries["Metadata/PrusaSlicer3_project.json"]).toBeUndefined();
        }
      }
    } finally {
      unmount();
    }
  });

  it("does not download a file when geometry generation fails", async () => {
    binGeometryMock.buildOnce.mockRejectedValueOnce(new Error("Mesh failed"));
    const { container, unmount } = renderPage();
    await flushHydration();
    openSettingsSection(container, "export");
    React.act(() => container.querySelector<HTMLButtonElement>('[data-testid="button-export-stl"]')!.click());
    await React.act(async () => {
      document.querySelector<HTMLButtonElement>('[data-testid="button-confirm-export"]')!.click();
    });
    expect(binGeometryMock.buildOnce).toHaveBeenCalledTimes(1);
    expect(downloadBlob).not.toHaveBeenCalled();
    unmount();
  });

  it.each([
    ["standard", "45.6"],
    ["none", "42.0"],
  ] as const)("shows the outer printed dimensions in STL and 3MF confirmations with %s lip", async (lip, height) => {
    vi.mocked(ProjectPersistence.loadProjectDoc).mockResolvedValue({
      ...EMPTY_PROJECT,
      spec: parseBinSpec({ ...EMPTY_PROJECT.spec, gridX: 2, gridY: 3, heightUnits: 6, lip }),
    });
    const { container, unmount } = renderPage();
    await flushHydration();
    openSettingsSection(container, "export");
    for (const format of ["3mf", "stl"]) {
      React.act(() => container.querySelector<HTMLButtonElement>(`[data-testid="button-export-${format}"]`)!.click());
      const dialog = document.querySelector('[role="dialog"]')!;
      expect(dialog.textContent).toContain(`Outer size: 83.5 × 125.5 × ${height} mm (width × length × height).`);
      if (format === "3mf") expect(document.activeElement).toBe(dialog.querySelector('h2'));
      React.act(() => [...dialog.querySelectorAll<HTMLButtonElement>('button')].find(button => button.textContent === "Cancel")!.click());
    }
    expect(binGeometryMock.buildOnce).not.toHaveBeenCalled();
    unmount();
  });

  it("shows all three 3MF outcomes, returns focus on cancel and warns before discarding colors in STL", async () => {
    const { container, unmount } = renderPage();
    openSettingsSection(container, "export");

    React.act(() => {
      (
        container.querySelector(
          '[data-testid="button-export-3mf"]',
        ) as HTMLButtonElement
      ).click();
    });
    expect(document.body.textContent).toContain(
      "Choose a 3MF format",
    );
    const dialog = document.querySelector('[role="dialog"]')!;
    const choices = [...dialog.querySelectorAll<HTMLButtonElement>('button[data-testid^="button-export-"]')];
    expect(choices.map(choice => choice.getAttribute("aria-label"))).toEqual([
      "One color", "Multicolor", "Separate parts",
    ]);
    expect(choices[0].textContent).toContain("Use only the body color");
    expect(choices[1].textContent).toContain("Keep your colors on one model");
    expect(choices[2].textContent).toContain("Set part colors in your slicer");
    expect(choices[2].getAttribute("aria-describedby")).toContain("export-separate-parts-description");
    expect(choices.every(choice => !choice.disabled)).toBe(true);
    expect(dialog.textContent?.match(/Separate parts/g)).toHaveLength(1);
    expect(dialog.textContent).not.toMatch(/PrusaSlicer|Bambu Studio|pocketry\.json|mm down/);
    expect(dialog.textContent).not.toContain("Also save editable project");
    expect(await readExportHint("One color")).toContain("body color");
    const painted = await readExportHint("Multicolor");
    expect(painted).toContain("Check filament matches in Bambu Studio");
    expect(painted).toContain("In PrusaSlicer, open as a project");
    expect(painted).toContain("select your printer and print settings");
    const separate = await readExportHint("Separate parts");
    expect(separate).toContain("even when parts share a color");
    expect(separate).toContain("Bambu Studio may assign one filament to all parts");
    expect(binGeometryMock.buildOnce).not.toHaveBeenCalled();
    expect(downloadBlob).not.toHaveBeenCalled();

    React.act(() => {
      [...document.querySelectorAll<HTMLButtonElement>('[role="dialog"] button')].find((button) => button.textContent === "Cancel")!.click();
    });
    await vi.waitFor(() => expect(document.activeElement).toBe(container.querySelector('[data-testid="button-export-3mf"]')));
    React.act(() => {
      (
        container.querySelector(
          '[data-testid="button-export-stl"]',
        ) as HTMLButtonElement
      ).click();
    });
    expect(document.body.textContent).toContain("STL will not include your colors");
    expect(
      document.querySelector('[data-testid="button-confirm-export"]'),
    ).not.toBeNull();
    expect(document.body.textContent).toContain("Use Save 3MF → Multicolor");
    unmount();
  });

  it("defaults surface fit test to Full surface when only finger access is present without pockets", async () => {
    vi.mocked(ProjectPersistence.loadProjectDoc).mockResolvedValue({
      ...EMPTY_PROJECT,
      fingerHoles: [fingerHoleSchema.parse({ id: "finger-1", center: { x: 0, y: 0 }, diameterMm: 20, depthMm: 10 })],
    });
    const { container, unmount } = renderPage();
    try {
      await flushHydration();
      openSettingsSection(container, "check-fit");
      const styleTrigger = container.querySelector('[data-testid="select-surface-fit-test-style"]')!;
      expect(styleTrigger.textContent).toBe("Full surface");
      const exportButton = container.querySelector<HTMLButtonElement>('[data-testid="button-export-surface-fit-test"]')!;
      expect(exportButton.disabled).toBe(false);
    } finally {
      unmount();
    }
  });

  it("offers only One color and explains how to enable color exports for a plain model", async () => {
    vi.mocked(ProjectPersistence.loadProjectDoc).mockResolvedValue({
      ...EMPTY_PROJECT,
      materials: {
        ...DEFAULT_BIN_MATERIALS,
        colorPocketFloors: false,
        colorStackingRim: false,
        colorDividerTops: false,
        labelBackgroundColor: null,
      },
    });
    const { container, unmount } = renderPage();
    try {
      await flushHydration();
      openSettingsSection(container, "export");
      React.act(() => container.querySelector<HTMLButtonElement>('[data-testid="button-export-3mf"]')!.click());
      const dialog = document.querySelector('[role="dialog"]')!;
      const choices = [...dialog.querySelectorAll<HTMLButtonElement>('button[data-testid^="button-export-"]')];
      expect(choices.map(choice => choice.disabled)).toEqual([false, true, true]);
      expect(dialog.textContent).toContain("Materials & Colors");
      for (const name of ["Multicolor", "Separate parts"]) {
        expect(await readExportHint(name)).toContain("Add surface text");
      }
      expect(dialog.textContent).not.toContain("Bambu Studio");
    } finally {
      unmount();
    }
  });
});

it("keeps collapsed pockets actionable when overlaps are hidden or reopened as intentional", async () => {
  const shapes = ["a", "b", "c"].map(id => rectangularShape(id, "Pocket " + id));
  const project = {
    ...EMPTY_PROJECT, shapes, spec: parseBinSpec({ gridX: 2, gridY: 2, heightUnits: 6, fill: "solid" }),
    cutouts: shapes.map(({ id }, i) => parseCutoutPlacement({ id, shapeId: id, position: { x: i * 5, y: 0 } })),
  };
  binGeometryMock.validationIssues = [
    { code: "cutout-collapsed", severity: "error", cutoutIds: ["b"], message: "Pocket b collapsed" },
  ];
  const checkExport = (host: HTMLElement, blocked: boolean) => {
    openSettingsSection(host, "export");
    expect(host.querySelector<HTMLButtonElement>('[data-testid="button-export-stl"]')!.disabled).toBe(blocked);
    const errors = host.querySelector('[data-testid="export-blocked-reasons"]');
    if (blocked) {
      expect(errors?.textContent).toContain("Pocket b collapsed");
      expect(errors?.textContent).toContain("Edit pocket");
    } else expect(errors).toBeNull();
  };
  vi.mocked(ProjectPersistence.loadProjectDoc).mockResolvedValue(project);
  const first = renderPage({ experimental: false });
  await flushHydration();
  React.act(() => first.container.querySelector<HTMLButtonElement>('[aria-controls="canvas-warning-list"]')!.click());
  React.act(() => first.container.querySelector<HTMLButtonElement>('[aria-label="Hide all current pocket overlaps"]')!.click());
  checkExport(first.container, true);
  first.unmount();
  sessionStorage.clear();
  vi.mocked(ProjectPersistence.loadProjectDoc).mockResolvedValue({ ...project, intentionalOverlaps: [["a", "b"], ["a", "c"], ["b", "c"]] });
  const reopened = renderPage({ experimental: false });
  await flushHydration();
  checkExport(reopened.container, true);
  // Opening the reported pocket renders the next (repaired) worker result.
  binGeometryMock.validationIssues = [];
  React.act(() => reopened.container.querySelector<HTMLButtonElement>('[data-testid="export-blocked-reasons"] button')!.click());
  checkExport(reopened.container, false);
  reopened.unmount();
});
