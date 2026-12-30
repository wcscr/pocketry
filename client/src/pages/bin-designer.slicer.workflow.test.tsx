import { binGeometryMock, EMPTY_PROJECT, flushHydration, openSettingsSection, rectangularShape, renderPage, selectPocket } from "./bin-designer.test-support";
import { act } from "react";
import { afterEach, expect, it, vi } from "vitest";
import { strFromU8, unzipSync } from "fflate";
import { DEFAULT_BIN_MATERIALS } from "@shared/gridfinity/materials";
import { parseBinSpec } from "@shared/gridfinity/types";
import { parseCutoutPlacement } from "@shared/gridfinity/cutout";
import { downloadBlob } from "@/lib/download";
import { preparePrintablesEntry } from "@/lib/printables";
import { uploadToPrusa } from "@/lib/export/prusa-import";
import { loadProjectDoc } from "@/lib/project/persist";

vi.mock("@/lib/export/prusa-import", { spy: true });
const upload = vi.mocked(uploadToPrusa);

function button(text: string): HTMLButtonElement {
  const match = [...document.querySelectorAll("button")].find(el => el.textContent === text);
  if (!match) throw new Error("Missing button " + text);
  return match;
}
const click = async (text: string) => { await act(async () => button(text).click()); };

function bytes(blob: Blob): Promise<Uint8Array> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(new Uint8Array(reader.result as ArrayBuffer));
    reader.onerror = () => reject(reader.error);
    reader.readAsArrayBuffer(blob);
  });
}

const mesh = {
  positions: new Float32Array([0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 0, 1]),
  indices: new Uint32Array([0, 2, 1, 0, 1, 3, 0, 3, 2, 1, 2, 3]), normals: null,
};
const web = "https://www.printables.com/slice?file_url=example";
const desktop = "prusaslicer://open?file=example";
const originalUrl = window.location.href;

afterEach(() => {
  vi.restoreAllMocks();
  upload.mockReset();
  window.history.replaceState(null, "", originalUrl);
  preparePrintablesEntry();
});

it("keeps the Printables card in Export after a successful transfer until dismissed", async () => {
  window.history.replaceState(null, "", "/bin?from=printables");
  preparePrintablesEntry();
  binGeometryMock.buildOnce.mockResolvedValue({ mesh, materialMeshes: { body: mesh, stackingRim: mesh } });
  const launch = vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(() => {});
  upload.mockRejectedValueOnce(new Error("Transfer failed")).mockResolvedValue(web);
  const { container } = renderPage();
  await flushHydration();
  openSettingsSection(container, "export");
  const rating = () => container.querySelector('#bin-settings-export a[href$="/comments"]');
  for (const [attempt, show] of [false, true, false].entries()) {
    await click("Print with EasyPrint");
    expect(rating()).toBeNull();
    await click("Upload and open");
    expect(upload).toHaveBeenCalledTimes(attempt + 1);
    expect(document.querySelector('[role="dialog"] a[href$="/comments"]')).toBeNull();
    await click("Close");
    expect(rating() !== null).toBe(show);
    if (show) {
      await click("Don't ask again");
      expect(rating()).toBeNull();
    }
  }
  expect(launch).toHaveBeenCalledTimes(2);
});

it.each(["Maybe later", "Rate Pocketry"] as const)("keeps a card after STL download until %s", async choice => {
  window.history.replaceState(null, "", "/bin?from=printables");
  preparePrintablesEntry();
  binGeometryMock.buildOnce.mockRejectedValueOnce(new Error("Build failed")).mockResolvedValue({ mesh });
  const { container } = renderPage();
  await flushHydration();
  openSettingsSection(container, "export");
  const rating = () => container.querySelector<HTMLAnchorElement>('#bin-settings-export a[href$="/comments"]');
  async function download() {
    await click("Save STL");
    await act(async () => document.querySelector<HTMLButtonElement>('[data-testid="button-confirm-export"]')!.click());
  }
  expect(rating()).toBeNull();
  await download();
  expect(rating()).toBeNull();
  await download();
  expect(downloadBlob).toHaveBeenCalledOnce();
  expect(rating()?.href).toBe("https://www.printables.com/app/kR9b4Zp-pocketry-gridfinity-bins-from-tool-photos/comments");
  expect(rating()?.target).toBe("_blank");
  expect(rating()?.rel).toBe("noopener noreferrer");
  await download();
  expect(container.querySelectorAll('[aria-label="Rate Pocketry"]')).toHaveLength(1);
  if (choice === "Maybe later") await click(choice);
  else {
    rating()!.addEventListener("click", event => event.preventDefault());
    await act(async () => rating()!.click());
  }
  expect(rating()).toBeNull();
  await download();
  expect(rating()).toBeNull();
});

it.each([
  { layout: "standard", mobile: false, kind: "rim" },
  { layout: "standard", mobile: true, kind: "rim" },
  { layout: "workflow", mobile: false, kind: "fixture" },
  { layout: "standard", mobile: true, kind: "plain" },
  { layout: "workflow", mobile: true, kind: "text" },
])("transfers the local $kind geometry and Prusa colors in $layout (mobile=$mobile)", async ({ layout, mobile, kind }) => {
  window.history.replaceState(null, "", "/bin?layout=" + layout);
  if (mobile) vi.spyOn(navigator, "userAgent", "get").mockReturnValue("Android");
  const painted = kind === "text" || kind === "rim";
  const spec = parseBinSpec({
    ...EMPTY_PROJECT.spec,
    ...(kind === "fixture" && { lip: "none", heightUnits: 8.5 / 7, arbitrarySizeMm: { width: 159.4, length: 75 },
      pegBottom: { underside: "flat", density: "corners", lengthMm: 3.5 } }),
    surfaceTexts: kind === "text" ? [{ id: "a", text: "SOCKETS", name: "Private label", position: { x: 0, y: 0 } }] : [],
  });
  vi.mocked(loadProjectDoc).mockResolvedValue({ ...EMPTY_PROJECT, name: "Private project", spec,
    materials: { ...DEFAULT_BIN_MATERIALS, colorStackingRim: kind === "rim", colorPocketFloors: false } });
  binGeometryMock.buildOnce.mockResolvedValue({ mesh,
    materialMeshes: kind === "rim" ? { body: mesh, stackingRim: mesh } : undefined,
    textMeshes: spec.surfaceTexts.map(label => ({ label, mesh })),
  });
  const launch = vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(() => {});
  upload.mockResolvedValue(mobile ? web : desktop);
  const { container } = renderPage({ mobile, experimental: false });
  await flushHydration();
  if (mobile) await click("Export");
  else openSettingsSection(container, "export");
  expect(container.textContent?.includes("Open in PrusaSlicer")).toBe(!mobile);
  const trigger = mobile ? "Print with EasyPrint" : "Open in PrusaSlicer";
  await click(trigger);
  const dialog = document.querySelector('[role="dialog"]')!;
  expect(dialog.textContent).toContain("Outer size");
  expect(dialog.textContent).toContain(painted ? "Painted 3MF" : "One-color 3MF");
  expect(dialog.textContent).toContain("30 minutes");
  if (mobile) expect(dialog.textContent).toContain("Prusa account");
  await click("Cancel");
  await vi.waitFor(() => expect(document.activeElement).toBe(button(trigger)));
  expect(binGeometryMock.buildOnce).not.toHaveBeenCalled();
  await click(trigger);
  expect(upload).not.toHaveBeenCalled();
  await click("Upload and open");
  expect(upload).toHaveBeenCalledOnce();
  const [target, sent] = upload.mock.calls[0];
  expect(target).toBe(mobile ? "easyprint" : "prusaslicer");
  expect(sent.type).toBe("model/3mf");
  expect(downloadBlob).not.toHaveBeenCalled();
  expect(launch).toHaveBeenCalledOnce();
  const anchor = launch.mock.contexts[0] as HTMLAnchorElement;
  expect(anchor.href).toBe(mobile ? web : desktop);
  expect(anchor.target).toBe(mobile ? "_blank" : "");
  expect(document.querySelector("a[href='" + anchor.href + "']")?.textContent).toContain("Open again");
  await click("Download 3MF instead");
  expect(downloadBlob).toHaveBeenCalledWith(sent, "Pocketry.3mf");
  await click("Close");
  await click("Save 3MF");
  await act(async () => document.querySelector<HTMLButtonElement>(painted
    ? '[data-testid="button-export-multicolor-3mf"]' : '[data-testid="button-export-single-color-3mf"]')!.click());
  const transferred = await bytes(sent);
  const saved = await bytes(vi.mocked(downloadBlob).mock.calls[1][0]);
  const files = unzipSync(transferred);
  const xml = strFromU8(files["3D/3dmodel.model"]);
  expect(xml).not.toContain("Private");
  expect(xml.includes("slic3rpe:mmu_segmentation")).toBe(painted);
  const config = "Metadata/Slic3r_PE.config";
  if (painted) {
    const preview = unzipSync(saved);
    const palette = strFromU8(files[config]);
    const colors = Array.from(xml.matchAll(/<m:color color="(#[0-9A-F]{6})FF"/g), match => match[1]);
    expect(colors.length).toBeGreaterThan(0);
    const slots = colors.join(";");
    expect(palette).toBe(`; filament_colour = ${slots}\n; extruder_colour = ${slots}\n`);
    expect(strFromU8(preview[config])).toContain(palette);
    expect(files["3D/3dmodel.model"]).toEqual(preview["3D/3dmodel.model"]);
    expect(files["Metadata/Slic3r_facets_annotation.json"]).toEqual(preview["Metadata/Slic3r_facets_annotation.json"]);
  } else {
    expect(files[config]).toBeUndefined();
    expect(transferred).toEqual(saved);
  }
  expect(files["Metadata/PrusaSlicer3_project.json"]).toBeUndefined();
  expect(upload).toHaveBeenCalledOnce();
});

it.each(["outline", "full", "template"] as const)("sends the selected %s fit check without the tool name or bin", async kind => {
  const shape = rectangularShape("tool", "Private wrench");
  const cutout = parseCutoutPlacement({ id: "pocket", shapeId: shape.id, name: "Private wrench", position: { x: 0, y: 0 } });
  vi.mocked(loadProjectDoc).mockResolvedValue({ ...EMPTY_PROJECT, shapes: [shape], cutouts: [cutout] });
  binGeometryMock.buildFitCheck.mockResolvedValue({ mesh });
  binGeometryMock.buildSurfaceFitCheck.mockResolvedValue({ mesh });
  vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(() => {});
  const template = kind === "template";
  upload.mockResolvedValue(template ? desktop : web);
  const { container } = renderPage();
  await flushHydration();
  openSettingsSection(container, "tool-cutouts");
  act(() => selectPocket(container, cutout.id));
  openSettingsSection(container, "export");
  await act(async () => container.querySelector<HTMLButtonElement>('[data-testid="button-export-open-fit-check"]')!.click());
  if (kind === "full") {
    act(() => container.querySelector('[data-testid="select-surface-fit-test-style"]')!
      .dispatchEvent(new KeyboardEvent("keydown", { key: " ", bubbles: true })));
    act(() => [...document.querySelectorAll<HTMLElement>('[role="option"]')].find(o => o.textContent === "Full surface")!.click());
  }
  const input = container.querySelector<HTMLInputElement>(template
    ? '[data-testid="input-fit-check-depth"]' : '[data-testid="input-surface-fit-test-thickness"]')!;
  act(() => {
    input.focus();
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(input, "1.2");
    input.dispatchEvent(new Event("input", { bubbles: true }));
  });
  act(() => input.blur());
  const local = button(template ? "Save fit template STL" : "Save surface fit test STL");
  const buttons = [...local.parentElement!.querySelectorAll("button")];
  const prusa = buttons.find(b => b.textContent === "Open in PrusaSlicer");
  const easyPrint = buttons.find(b => b.textContent === "Print with EasyPrint");
  expect(prusa && easyPrint).toBeDefined();
  await act(async () => (template ? prusa! : easyPrint!).click());
  const consent = document.querySelector('[role="dialog"]')!.textContent!;
  expect(consent).toContain(template ? "Private wrench" : kind === "full" ? "Full surface" : "Tool outlines");
  expect(consent).toContain("1.2 mm thick");
  expect(consent).toContain("only this fit-check STL");
  expect(upload).not.toHaveBeenCalled();
  await click("Upload and open");
  expect(upload).toHaveBeenCalledOnce();
  const [target, sent] = upload.mock.calls[0];
  expect(target).toBe(template ? "prusaslicer" : "easyprint");
  expect(sent.type).toBe("model/stl");
  expect(binGeometryMock.buildOnce).not.toHaveBeenCalled();
  if (template) {
    expect(binGeometryMock.buildFitCheck).toHaveBeenCalledWith(shape, expect.objectContaining({ id: cutout.id }), 1.2, expect.any(Object));
    expect(binGeometryMock.buildSurfaceFitCheck).not.toHaveBeenCalled();
  } else {
    expect(binGeometryMock.buildSurfaceFitCheck).toHaveBeenCalledWith(1.2, expect.any(Object), kind);
    expect(binGeometryMock.buildFitCheck).not.toHaveBeenCalled();
  }
  await click("Download STL instead");
  expect(downloadBlob).toHaveBeenCalledWith(sent, "Pocketry-fit-check.stl");
  await click("Close");
  await act(async () => local.click());
  await click("Download STL");
  const original = await bytes(vi.mocked(downloadBlob).mock.calls[1][0]);
  const transferred = await bytes(sent);
  expect(new TextDecoder().decode(transferred.slice(0, 80))).not.toContain("Private");
  expect(transferred.slice(80)).toEqual(original.slice(80));
  expect(upload).toHaveBeenCalledOnce();
});

it("respects blocking errors", async () => {
  binGeometryMock.validationIssues = [{ severity: "error", code: "surface-text-needs-tab", message: "Needs a tab." }];
  const { container } = renderPage();
  await flushHydration();
  openSettingsSection(container, "export");
  expect(button("Open in PrusaSlicer").disabled).toBe(true);
  expect(button("Print with EasyPrint").disabled).toBe(true);
});

it.each(["preparing", "uploading", "failure", "unmount", "pagehide"] as const)("handles %s without a late launch", async phase => {
  const launch = vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(() => {});
  const build = Promise.withResolvers<{ mesh: typeof mesh; materialMeshes: { body: typeof mesh; stackingRim: typeof mesh } }>();
  const remote = Promise.withResolvers<string>();
  binGeometryMock.buildOnce.mockReturnValue(build.promise);
  binGeometryMock.validationIssues = [{ severity: "warning", code: "floor-color-on-underside", message: "Floor" }];
  upload.mockImplementation((_target, _file, _signal, progress) => { progress(42); return remote.promise; });
  const { container, unmount } = renderPage();
  await flushHydration();
  openSettingsSection(container, "export");
  await click("Print with EasyPrint");
  expect(document.querySelector('[role="dialog"]')?.textContent).toContain("Floor color may show");
  const confirm = button("Upload and open");
  await act(async () => { confirm.click(); confirm.click(); });
  expect(binGeometryMock.buildOnce).toHaveBeenCalledOnce();
  if (phase === "preparing") await click("Cancel");
  await act(async () => build.resolve({ mesh, materialMeshes: { body: mesh, stackingRim: mesh } }));
  if (phase === "preparing") expect(upload).not.toHaveBeenCalled();
  else {
    expect(document.querySelector("progress")?.value).toBe(42);
    if (phase === "failure") {
      await act(async () => remote.reject(new Error("Offline")));
      expect(document.querySelector('[role="dialog"]')?.textContent).toContain("Offline");
      await click("Download 3MF instead");
      expect(downloadBlob).toHaveBeenCalledOnce();
    } else {
      if (phase === "unmount") unmount();
      else if (phase === "pagehide") {
        act(() => { window.dispatchEvent(new Event("pagehide")); });
        expect(document.querySelector('[role="dialog"]')).toBeNull();
      }
      else await click("Cancel");
      expect(upload.mock.calls[0][2].aborted).toBe(true);
      await act(async () => remote.resolve(web));
    }
  }
  expect(launch).not.toHaveBeenCalled();
});

it("expires the link after 30 minutes and retains the local download", async () => {
  vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(() => {});
  upload.mockResolvedValue(web);
  binGeometryMock.buildOnce.mockResolvedValue({ mesh, materialMeshes: { body: mesh, stackingRim: mesh } });
  const { container } = renderPage();
  await flushHydration();
  openSettingsSection(container, "export");
  await click("Print with EasyPrint");
  vi.useFakeTimers();
  try {
    await click("Upload and open");
    expect(document.querySelector('[role="dialog"] a')?.textContent).toContain("Open again");
    act(() => { vi.advanceTimersByTime(30 * 60_000); });
    expect(document.querySelector('[role="dialog"] a')).toBeNull();
    expect(document.querySelector('[role="alert"]')?.textContent).toContain("expired");
    await click("Download 3MF instead");
    expect(downloadBlob).toHaveBeenCalledOnce();
    expect(upload).toHaveBeenCalledOnce();
  } finally {
    vi.useRealTimers();
  }
});
