import * as React from "react";
import { createRoot, type Root } from "react-dom/client";
import { beforeEach, afterEach, expect, it, vi } from "vitest";
import { Router } from "wouter";
import { memoryLocation } from "wouter/memory-location";
import { EDITOR_METADATA } from "@shared/editor-metadata";
import { parseBinSpec } from "@shared/gridfinity/types";
import { PROJECT_SCHEMA_VERSION, type ProjectDoc } from "@shared/gridfinity/project";
import { readProjectOverview, saveRetainedProject } from "@/lib/project/persist";
import { ProjectStorageConflictError } from "@/lib/project/storage";
import { downloadBlob } from "@/lib/download";
import { projectActivityLabel, ProjectActivityProvider, useProjectActivityActions } from "@/state/project-activity";
import { PanelProvider, usePanelState } from "./panel-context";
import { ProjectStatusBar } from "./project-status-bar";

vi.mock("@/lib/project/persist", () => ({ readProjectOverview: vi.fn(), saveRetainedProject: vi.fn() }));
vi.mock("@/lib/download", () => ({ downloadBlob: vi.fn() }));
const DOC: ProjectDoc = { schemaVersion: PROJECT_SCHEMA_VERSION, name: "Socket tray", spec: parseBinSpec({ gridX: 3, gridY: 2, heightUnits: 6 }), shapes: [], cutouts: [], fingerHoles: [] };
let host: HTMLDivElement, root: Root;
let actions: NonNullable<ReturnType<typeof useProjectActivityActions>>;
const route = memoryLocation({ path: "/" });
function Probe() {
  actions = useProjectActivityActions()!;
  const panel = usePanelState();
  return <output data-library-requested={String(panel.libraryRequested)} />;
}
beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.clearAllMocks();
  vi.mocked(readProjectOverview).mockResolvedValue({ doc: DOC, activeProjectId: "socket" });
  route.navigate("/");
  host = document.createElement("div"); document.body.append(host); root = createRoot(host);
});
afterEach(() => { React.act(() => root.unmount()); host.remove(); vi.unstubAllGlobals(); });
const render = async () => React.act(async () => root.render(<Router hook={route.hook}><PanelProvider><ProjectActivityProvider><ProjectStatusBar /><Probe /></ProjectActivityProvider></PanelProvider></Router>));
const button = (text: string) => [...document.querySelectorAll<HTMLButtonElement>("button")].find(button => button.textContent === text)!;

it("shows the saved project on Trace, updates the tab title and opens its library", async () => {
  await render();
  expect(host.textContent).toContain("Project: Socket tray");
  expect(host.textContent).toContain("Saved to Library in this browser");
  expect(button("Backups")).toBeUndefined();
  expect(button("Download unsaved work")).toBeUndefined();
  expect(document.title).toBe("Socket tray · Trace · Pocketry");
  React.act(() => host.querySelector<HTMLButtonElement>('[aria-label="Manage project: Socket tray"]')!.click());
  expect(host.querySelector("output")!.dataset.libraryRequested).toBe("true");
  expect(document.title).toBe("Socket tray · Trace · Pocketry");
});

it("changes public descriptions with the workspace and keeps project names in the tab only", async () => {
  const meta = document.createElement("meta");
  meta.name = "description";
  meta.content = EDITOR_METADATA.bin.description;
  document.head.append(meta);
  try {
    route.navigate("/bin");
    await render();
    expect(document.title).toBe("Socket tray · Bin · Pocketry");
    expect(meta.content).toBe(EDITOR_METADATA.bin.description);
    React.act(() => route.navigate("/"));
    expect(document.title).toBe("Socket tray · Trace · Pocketry");
    expect(meta.content).toBe(EDITOR_METADATA.trace.description);

    React.act(() => actions.publish({ name: null, activeProjectId: null, status: "saved", error: null, hasDocument: true }, null));
    expect(document.title).toBe(EDITOR_METADATA.trace.title);
    React.act(() => route.navigate("/bin"));
    expect(document.title).toBe(EDITOR_METADATA.bin.title);
    expect(meta.content).toBe(EDITOR_METADATA.bin.description);
    expect(host.textContent).toContain("Project: Untitled project");
  } finally {
    meta.remove();
  }
});

it("keeps one public canonical through workspace navigation and omits unknown pages", async () => {
  const canonical = document.createElement("link");
  canonical.rel = "canonical";
  canonical.href = "https://pocketry.xyz/";
  document.head.append(canonical);
  try {
    await render();
    for (const [path, href] of [
      ["/bin", "https://pocketry.xyz/bin"],
      ["/bin/", "https://pocketry.xyz/bin"],
      ["/ultim8", "https://pocketry.xyz/ultim8"],
      ["/help/ultim8", "https://pocketry.xyz/help/ultim8"],
      ["/about", "https://pocketry.xyz/about"],
      ["/feedback", "https://pocketry.xyz/feedback"],
      ["/missing-page", null],
      ["/", "https://pocketry.xyz/"],
    ] as const) {
      React.act(() => route.navigate(path));
      const links = document.querySelectorAll<HTMLLinkElement>('link[rel="canonical"]');
      expect([...links].map(link => link.href)).toEqual(href ? [href] : []);
    }
  } finally {
    React.act(() => route.navigate("/"));
    canonical.remove();
  }
});

it("creates a canonical when the initial shell has none and cleans up on unmount", async () => {
  route.navigate("/bin");
  await render();
  expect(document.querySelector<HTMLLinkElement>('link[rel="canonical"]')?.href).toBe("https://pocketry.xyz/bin");
  React.act(() => root.render(null));
  expect(document.querySelector('link[rel="canonical"]')).toBeNull();
});

it("warns before unloading until all unsaved visits have been recovered", async () => {
  await render();
  const canUnload = () => window.dispatchEvent(new Event("beforeunload", { cancelable: true }));
  const first = Symbol(), second = Symbol();
  expect(canUnload()).toBe(true);
  for (const visit of [first, second]) {
    React.act(() => actions.publish({ name: "Tray", activeProjectId: null, status: "error", error: "Conflict", hasDocument: true }, DOC, visit));
  }
  expect(canUnload()).toBe(false);
  React.act(() => actions.saved(true, undefined, second));
  expect(canUnload()).toBe(false);
  React.act(() => actions.saved(true, undefined, first));
  expect(canUnload()).toBe(true);
});

it("only removes the selected conflict and never rebinds a new visit during a pending recovery", async () => {
  await render();
  for (const name of ["First", "Second"]) {
    const visit = Symbol();
    React.act(() => actions.publish({ name, activeProjectId: null, status: "saving", error: null, hasDocument: true }, { ...DOC, name }, visit));
    React.act(() => actions.saved(false, new ProjectStorageConflictError(), visit));
  }
  let finish!: (name: string) => void;
  vi.mocked(saveRetainedProject).mockReturnValueOnce(new Promise(resolve => { finish = resolve; }));
  React.act(() => button("Keep both · Second").click());
  expect(button("Keep both · Second").disabled).toBe(true);
  expect(saveRetainedProject).toHaveBeenCalledWith({ ...DOC, name: "Second" });
  React.act(() => actions.publish({ name: DOC.name!, activeProjectId: "socket", status: "saved", error: null, hasDocument: true }, DOC, Symbol()));
  await React.act(async () => finish("Second"));
  expect(host.textContent).toContain("Project: Socket tray");
  expect(button("Download unsaved work").title).toContain("First");
  expect(window.dispatchEvent(new Event("beforeunload", { cancelable: true }))).toBe(false);
  await React.act(async () => button("Keep both").click());
  expect(button("Download unsaved work")).toBeUndefined();
  expect(window.dispatchEvent(new Event("beforeunload", { cancelable: true }))).toBe(true);
});

it("offers a direct recovery download of the latest in-memory edits after leaving Bin", async () => {
  await render();
  React.act(() => actions.publish({ name: "Unsaved changes", activeProjectId: "socket", status: "saving", error: null, hasDocument: true }, { ...DOC, name: "Unsaved changes", spec: { ...DOC.spec, gridX: 5 } }));
  React.act(() => route.navigate("/bin"));
  React.act(() => route.navigate("/"));
  // Completion may arrive after the Bin page has unmounted.
  React.act(() => actions.saved(false, new Error("Storage is full")));
  expect(host.textContent).toContain("Could not save. Download unsaved work.");
  expect(document.body.textContent).toContain("Storage is full");
  React.act(() => button("Download unsaved work").click());
  expect(document.querySelector('[role="dialog"]')).toBeNull();
  const [blob, name] = vi.mocked(downloadBlob).mock.calls[0];
  expect(name).toMatch(/^Unsaved-changes-.*\.pocketry\.json$/);
  const json = await new Promise<string>(resolve => { const reader = new FileReader(); reader.onload = () => resolve(String(reader.result)); reader.readAsText(blob); });
  expect(JSON.parse(json).spec.gridX).toBe(5);
});

it("does not let a slow initial read replace a newer workspace identity", async () => {
  let resolve!: (value: Awaited<ReturnType<typeof readProjectOverview>>) => void;
  vi.mocked(readProjectOverview).mockReturnValue(new Promise(done => { resolve = done; }));
  await render();
  React.act(() => actions.publish({ name: "New tray", activeProjectId: "new", status: "saving", error: null, hasDocument: true }, { ...DOC, name: "New tray" }));
  await React.act(async () => resolve({ doc: DOC, activeProjectId: "socket" }));
  expect(host.textContent).toContain("New tray");
  expect(host.textContent).not.toContain("Socket tray");
  React.act(() => actions.saved(true));
  expect(host.textContent).toContain("Saved to Library in this browser");
});

it("lists multiple failed visits and returns focus to the recovery action when closed", async () => {
  await render();
  for (const name of ["First tray", "Second tray"]) {
    React.act(() => actions.publish({ name, activeProjectId: name, status: "error", error: "Storage is full", hasDocument: true }, { ...DOC, name }, Symbol(name)));
  }
  React.act(() => button("Download unsaved work").click());
  expect(button("Download unsaved edits: First tray")).toBeTruthy();
  React.act(() => button("Download unsaved edits: Second tray").click());
  expect(vi.mocked(downloadBlob).mock.lastCall![1]).toMatch(/^Second-tray-.*-unsaved\.pocketry\.json$/);
  await React.act(async () => button("Close").click());
  await vi.waitFor(() => expect(document.activeElement).toBe(button("Download unsaved work")));
});

it("retains an old visit's late failure without changing the new project's status", async () => {
  await render();
  const oldVisit = Symbol("old"), newVisit = Symbol("new");
  React.act(() => actions.publish({ name: "Old tray", activeProjectId: "old", status: "saving", error: null, hasDocument: true }, { ...DOC, name: "Old tray", spec: { ...DOC.spec, gridX: 5 } }, oldVisit));
  React.act(() => actions.publish({ name: "New tray", activeProjectId: "new", status: "saved", error: null, hasDocument: true }, { ...DOC, name: "New tray" }, newVisit));
  React.act(() => actions.saved(false, new Error("Storage is full"), oldVisit));
  expect(host.textContent).toContain("Project: New tray");
  expect(host.textContent).toContain("Saved to Library in this browser");
  expect(host.textContent).toContain("Unsaved work: Old tray");
  React.act(() => actions.saved(true, undefined, newVisit));
  expect(button("Download unsaved work").title).toContain("Old tray");
  React.act(() => button("Download unsaved work").click());
  const [blob] = vi.mocked(downloadBlob).mock.lastCall!;
  const json = await new Promise<string>(resolve => { const reader = new FileReader(); reader.onload = () => resolve(String(reader.result)); reader.readAsText(blob); });
  expect(JSON.parse(json).spec.gridX).toBe(5);
});

it("does not let an old visit's successful flush clear a new save error", async () => {
  await render();
  const oldVisit = Symbol("old"), newVisit = Symbol("new");
  React.act(() => actions.publish({ name: "Old tray", activeProjectId: "old", status: "saving", error: null, hasDocument: true }, DOC, oldVisit));
  React.act(() => actions.publish({ name: "New tray", activeProjectId: "new", status: "error", error: "New save failed", hasDocument: true }, { ...DOC, name: "New tray" }, newVisit));
  React.act(() => actions.saved(true, undefined, oldVisit));
  expect(host.textContent).toContain("Could not save. Download unsaved work.");
  expect(document.body.textContent).toContain("New save failed");
  expect(button("Download unsaved work").title).toContain("New tray");
  React.act(() => actions.saved(true, undefined, newVisit));
  expect(button("Download unsaved work")).toBeUndefined();
});

it.each(["empty", "unreadable"])("does not offer a fabricated project backup for %s storage", async kind => {
  if (kind === "empty") vi.mocked(readProjectOverview).mockResolvedValue({ doc: null, activeProjectId: null });
  else vi.mocked(readProjectOverview).mockRejectedValue(new Error("Saved by a newer Pocketry version"));
  await render();
  expect(button("Backups")).toBeUndefined();
  expect(button("Download unsaved work")).toBeUndefined();
  expect(document.body.textContent).toContain(kind === "empty" ? "No bin project yet" : "Saved by a newer Pocketry version");
});

it("only reports a folder save after confirmation for this revision", () => {
  const local = { status: "saved" as const, hasDocument: true, activeProjectId: null };
  expect(projectActivityLabel(local)).toBe("Draft autosaved in this browser · not in Library");
  const folder = { name: "Workshop", confirmed: true };
  expect(projectActivityLabel({ ...local, folder })).toBe("Saved to folder · Workshop");
  expect(projectActivityLabel({ ...local, folder: { ...folder, confirmed: false } })).toContain("Folder update pending");
  expect(projectActivityLabel({ ...local, folder, status: "saving" })).toBe("Saving…");
  expect(projectActivityLabel({ ...local, folder, status: "error" })).toContain("Could not save");
});
