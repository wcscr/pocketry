// @vitest-environment jsdom
import * as React from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { parseProjectDoc } from "@shared/gridfinity/project";
import source from "@shared/gridfinity/fixtures/ryobi-split-reload.pocketry.json";
import { loadSampleLibrary, type SampleLibrary } from "@/lib/project/samples";
import { SampleLibraryDialog } from "./sample-library-dialog";

vi.mock("@/lib/project/samples", () => ({ loadSampleLibrary: vi.fn() }));
const sample = { id: "sample", name: "Ryobi cutter", updatedAt: "2026-10-08T12:00:00.000Z", doc: parseProjectDoc(source)! };
const library: SampleLibrary = { format: "pocketry-library", schemaVersion: 1, projects: [sample] };
let host: HTMLDivElement;
let root: Root;
const openSample = vi.fn();
const importAll = vi.fn();
const changed = vi.fn();
const render = async (open = true, busy = false) => React.act(async () => root.render(<SampleLibraryDialog open={open} busy={busy} onOpenChange={changed} onOpenSample={openSample} onImportAll={importAll} />));
const click = async (text: string) => React.act(async () => {
  [...document.querySelectorAll("button")].find(button => button.textContent === text)!.click();
});
beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.stubGlobal("matchMedia", () => ({ matches: false, addEventListener() {}, removeEventListener() {} }));
  vi.clearAllMocks();
  vi.mocked(loadSampleLibrary).mockResolvedValue(library);
  host = document.createElement("div"); document.body.append(host); root = createRoot(host);
});
afterEach(async () => {
  await React.act(async () => { root.unmount(); await new Promise(resolve => setTimeout(resolve, 0)); });
  host.remove(); vi.unstubAllGlobals();
});
it("loads only when opened and leaves import decisions to the save guard", async () => {
  await render(false);
  expect(loadSampleLibrary).not.toHaveBeenCalled();
  await render();
  expect(document.querySelector('[aria-label="Sample projects"]')?.textContent).toContain("Ryobi cutter");
  expect(openSample).not.toHaveBeenCalled(); expect(importAll).not.toHaveBeenCalled();
  await click("Open a copy"); expect(openSample).toHaveBeenCalledWith(sample);
  await click("Add all 1 project"); expect(importAll).toHaveBeenCalledWith(library);
});
it("shows a failed load and supports retry", async () => {
  vi.mocked(loadSampleLibrary).mockRejectedValueOnce(new Error("Offline"));
  await render();
  expect(document.querySelector('[role="alert"]')?.textContent).toContain("Offline");
  await click("Try again");
  expect(document.querySelector('[aria-label="Sample projects"]')).not.toBeNull();
});
it.each([[true, "6 compartments"], [false, "Open interior"]] as const)(
  "describes hollow samples with dividers enabled=%s", async (enabled, summary) => {
    const doc = {
      ...sample.doc,
      cutouts: [],
      spec: {
        ...sample.doc.spec,
        fill: "none" as const,
        compartments: { ...sample.doc.spec.compartments, enabled, rows: 2, columns: 3 },
      },
    };
    vi.mocked(loadSampleLibrary).mockResolvedValue({
      ...library, projects: [{ ...sample, name: "Divided bin", doc }],
    });
    await render();
    expect(document.querySelector('[aria-label="Sample projects"] li')?.textContent).toContain(summary);
  });
it("prevents closing or importing while an operation is pending", async () => {
  await render(true, true);
  await click("Open a copy"); await click("Add all 1 project"); await click("Cancel"); await click("Close");
  expect(openSample).not.toHaveBeenCalled(); expect(importAll).not.toHaveBeenCalled(); expect(changed).not.toHaveBeenCalled();
});

it("finds a tool by its catalog metadata and keeps an empty search reversible", async () => {
  vi.mocked(loadSampleLibrary).mockResolvedValue({ ...library, projects: [
    { ...sample, name: "Driver tray", id: "pocketry-sample-wiha-drivers" },
  ] });
  await render();
  await React.act(async () => { await import("@/lib/project/sample-details"); });
  const search = document.querySelector<HTMLInputElement>('[aria-label="Find a sample"]')!;
  function type(query: string) {
    React.act(() => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(search, query);
      search.dispatchEvent(new Event("input", { bubbles: true }));
    });
  }
  type("no such tool");
  expect(document.body.textContent).toContain("No matches");
  type("Wiha 26192");
  expect(document.querySelector('[aria-label="Sample projects"]')?.textContent).toContain("Driver tray");
  expect(openSample).not.toHaveBeenCalled();
  expect(importAll).not.toHaveBeenCalled();
});

it("requires an explicit action before a direct link can write to a local folder", async () => {
  const open = vi.fn().mockResolvedValue(true);
  await React.act(async () => root.render(<SampleLibraryDialog open busy={false} destination="the local folder Tools"
    sampleId="sample" link={{ current: null, draft: false, writesToFolder: true, blocked: false, busy: false, open, discard: vi.fn() }}
    onOpenChange={changed} onOpenSample={openSample} onImportAll={importAll} />));
  expect(document.querySelector('[role="dialog"]')?.textContent).toContain("local folder Tools");
  expect(open).not.toHaveBeenCalled();
  await click("Open a copy");
  expect(open).toHaveBeenCalledExactlyOnceWith(sample);
});
