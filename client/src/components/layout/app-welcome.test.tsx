// @vitest-environment jsdom
import * as React from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const route = vi.hoisted(() => ({ path: "/", search: "", navigate: vi.fn() }));
vi.mock("wouter", () => ({ useLocation: () => [route.path, route.navigate], useSearch: () => route.search }));

let Welcome: typeof import("./app-welcome").AppWelcome;
let Panels: typeof import("./panel-context").PanelProvider;
let panelState: ReturnType<typeof import("./panel-context").usePanelState>;
let PanelProbe: () => null;
let Provider: typeof import("@/state/experimental-features").ExperimentalFeaturesProvider;
let SettingsDialog: typeof import("./experimental-features-dialog").ExperimentalFeaturesDialog;
let host: HTMLDivElement;
let root: Root;
let values: Map<string, string>;
let storage: { getItem: ReturnType<typeof vi.fn>; setItem: ReturnType<typeof vi.fn>; removeItem: ReturnType<typeof vi.fn> };
let resizeListeners: Set<() => void>;
const KEY = "pocketry:welcome:1.1.1";
const UPGRADE_KEY = "pocketry:library-upgrade:1.44";
const MOBILE_KEY = "pocketry:mobile-development-welcome:v2";

it("lets the fixture entry supply its own welcome across replacement and Trace", async () => {
  await navigate("/ultim8");
  expect(dialog()).toBeNull();
  expect(values.get(KEY)).toBe("dismissed");
  await navigate("/bin");
  expect(dialog()).toBeNull();
  await navigate("/");
  expect(dialog()).toBeNull();
});
const dialog = () => document.querySelector<HTMLElement>('[role="dialog"]:not([aria-hidden="true"])');
const render = async () => React.act(async () => root.render(<Panels><PanelProbe /><Provider><Welcome /><SettingsDialog /></Provider></Panels>));
const resize = async (width: number) => React.act(async () => {
  Object.defineProperty(window, "innerWidth", { configurable: true, value: width });
  for (const listener of resizeListeners) listener();
});
const navigate = async (path: string) => { route.path = path; await render(); };
const close = async (label: string) => React.act(async () => {
  Array.from(dialog()!.querySelectorAll("button")).find((button) => button.textContent?.trim() === label)!.click();
});

beforeEach(async () => {
  // A fresh module represents a fresh page session; individual tests can then
  // remount without resetting it to verify the blocked-storage fallback.
  vi.resetModules();
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  route.path = "/";
  route.search = "";
  route.navigate.mockReset();
  values = new Map();
  storage = {
    getItem: vi.fn((key: string) => values.get(key) ?? null),
    setItem: vi.fn((key: string, value: string) => { values.set(key, value); }),
    removeItem: vi.fn((key: string) => { values.delete(key); }),
  };
  vi.stubGlobal("localStorage", storage);
  resizeListeners = new Set();
  Object.defineProperty(window, "innerWidth", { configurable: true, value: 390 });
  vi.stubGlobal("matchMedia", (query: string) => ({
    media: query,
    matches: window.innerWidth < 768,
    addEventListener: (_type: string, listener: () => void) => resizeListeners.add(listener),
    removeEventListener: (_type: string, listener: () => void) => resizeListeners.delete(listener),
  }));
  ({ AppWelcome: Welcome } = await import("./app-welcome"));
  const panelModule = await import("./panel-context");
  Panels = panelModule.PanelProvider;
  PanelProbe = () => { panelState = panelModule.usePanelState(); return null; };
  ({ ExperimentalFeaturesProvider: Provider } = await import("@/state/experimental-features"));
  ({ ExperimentalFeaturesDialog: SettingsDialog } = await import("./experimental-features-dialog"));
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
});

afterEach(async () => {
  await React.act(async () => {
    root.unmount();
    // Radix restores focus on the next task; finish before the next test.
    await new Promise(resolve => setTimeout(resolve, 0));
  });
  host.remove();
  vi.unstubAllGlobals();
});

describe("first-use welcome", () => {
  it.each(["/bin", "/"])("opens %s#editor without a second workspace choice or permanent dismissal", async path => {
    window.history.replaceState(null, "", path + "#editor");
    try {
      await navigate(path);
      expect(dialog()).toBeNull();
      window.history.replaceState(null, "", path);
      await navigate(path === "/" ? "/bin" : "/");
      expect(dialog()).toBeNull();
      expect(storage.setItem).not.toHaveBeenCalled();
    } finally {
      window.history.replaceState(null, "", "/");
    }
  });

  it("defers a returning user's library notice until a normal visit", async () => {
    values.set(KEY, "dismissed");
    await resize(1280);
    window.history.replaceState(null, "", "/bin#editor");
    try {
      await navigate("/bin");
      expect(dialog()).toBeNull();
      expect(values.has(UPGRADE_KEY)).toBe(false);
    } finally {
      window.history.replaceState(null, "", "/");
    }
    React.act(() => root.unmount());
    root = createRoot(host);
    await navigate("/bin");
    expect(dialog()?.textContent).toContain("Library → Settings → Browser storage");
  });

  it("includes the desktop recommendation in the first phone welcome, without a second prompt", async () => {
    await render();
    expect(document.querySelectorAll('[role="dialog"]')).toHaveLength(1);
    expect(dialog()?.textContent).toContain("Mobile support is still in development.");
    expect(dialog()?.textContent).toContain("We recommend a desktop or laptop");
    expect(dialog()!.querySelectorAll('[aria-label="Get started"] button')).toHaveLength(3);
    expect(values.has(MOBILE_KEY)).toBe(false);
    await close("Design a Bin");
    expect(values.get(MOBILE_KEY)).toBe("dismissed");
    expect(values.get(UPGRADE_KEY)).toBe("dismissed");
    await navigate("/bin");
    expect(dialog()).toBeNull();
  });

  it.each(["/", "/bin", "/bin/"])("warns returning phone users once on %s without changing their workspace", async path => {
    values.set(KEY, "dismissed");
    values.set(UPGRADE_KEY, "dismissed");
    values.set("pocketry:mobile-development-welcome:v1", "dismissed");
    await navigate(path);
    expect(document.activeElement?.textContent).toBe("Pocketry on mobile");
    expect(dialog()?.textContent).toContain("We recommend a desktop or laptop");
    expect(dialog()?.querySelector('[aria-label="Get started"]')).toBeNull();
    await close("Continue on mobile");
    expect(dialog()).toBeNull();
    expect(route.navigate).not.toHaveBeenCalled();
    expect(storage.setItem).toHaveBeenCalledExactlyOnceWith(MOBILE_KEY, "dismissed");
    await navigate("/bin");
    await navigate("/");
    expect(dialog()).toBeNull();
  });

  it.each(["/", "/bin"])("offers a one-time, optional copy on upgrade at %s", async path => {
    await resize(1280);
    values.set(KEY, "dismissed");
    const picker = vi.fn();
    vi.stubGlobal("showDirectoryPicker", picker);
    await navigate(path);
    expect(dialog()?.textContent).toContain("Library → Settings → Browser storage");
    expect(dialog()?.textContent).toContain("Copy to a local folder");
    await close("Keep using browser storage");
    expect(picker).not.toHaveBeenCalled();
    expect(storage.setItem).toHaveBeenCalledExactlyOnceWith(UPGRADE_KEY, "dismissed");
    React.act(() => root.unmount());
    root = createRoot(host);
    await render();
    expect(dialog()).toBeNull();
  });

  it("keeps the browser library selected if the copy fails", async () => {
    await resize(1280);
    values.set(KEY, "dismissed");
    const { BrowserLibraryFolder } = await import("@/lib/project/browser-folder");
    const { ConnectedLibrary } = await import("@shared/project-library/library");
    const persistence = await import("@/lib/project/persist");
    const folder = new BrowserLibraryFolder({ name: "Workshop" } as ConstructorParameters<typeof BrowserLibraryFolder>[0]);
    vi.spyOn(BrowserLibraryFolder, "supported").mockReturnValue(true);
    vi.spyOn(BrowserLibraryFolder, "saved").mockResolvedValue(folder);
    vi.spyOn(folder, "canWrite").mockResolvedValue(true);
    vi.spyOn(folder, "pending").mockResolvedValue([]);
    vi.spyOn(ConnectedLibrary.prototype, "browse").mockResolvedValue({ projects: [], hasPublishedRevisions: false, canRecoverLegacy: false });
    const read = vi.spyOn(persistence, "exportProjectLibrary").mockRejectedValue(new Error("Read failed"));
    try {
      await render();
      await close("Copy to a local folder…");
      expect(read).not.toHaveBeenCalled();
      await close("Copy browser projects");
      expect(read).toHaveBeenCalledOnce();
      expect(dialog()?.querySelector('[role="alert"]')).not.toBeNull();
      expect(dialog()?.textContent).not.toContain("Use local folder");
      await close("Keep using browser storage");
      expect(values.has("pocketry:library-storage:v2")).toBe(false);
    } finally { vi.restoreAllMocks(); }
  });

  it("combines phone guidance with the upgrade and explains how to transfer without a picker", async () => {
    values.set(KEY, "dismissed");
    await render();
    expect(document.querySelectorAll('[role="dialog"]')).toHaveLength(1);
    expect(dialog()?.textContent).toContain("Mobile support");
    expect(dialog()?.textContent).toContain("Export library");
    expect(dialog()?.textContent).not.toContain("Copy to a local folder");
    await close("Close");
    expect(values.get(UPGRADE_KEY)).toBe("dismissed");
    expect(values.get(MOBILE_KEY)).toBe("dismissed");
  });

  it("defers the upgrade for a shared project link", async () => {
    await resize(1280);
    values.set(KEY, "dismissed");
    route.search = "source=project";
    await navigate("/bin");
    expect(dialog()).toBeNull();
    expect(values.has(UPGRADE_KEY)).toBe(false);
  });

  it("keeps desktop visits unchanged and never interrupts an edit on resize", async () => {
    await resize(1280);
    await render();
    expect(dialog()?.textContent).not.toContain("Mobile support");
    await close("Close");
    await resize(390);
    expect(dialog()).toBeNull();
    expect(values.has(MOBILE_KEY)).toBe(false);
  });

  it("does not treat a narrow mouse-only window as a phone", async () => {
    const matchMedia = window.matchMedia;
    vi.stubGlobal("matchMedia", (query: string) => ({ ...matchMedia(query), matches: query.includes("max-width") }));
    await render();
    expect(dialog()?.textContent).toContain("Welcome to Pocketry");
    expect(dialog()?.textContent).not.toContain("Mobile support");
  });

  it.each([["/bin", "sample=tray"], ["/ultim8", ""]])("leaves %s entry links in charge of their own first step", async (path, search) => {
    values.set(KEY, "dismissed");
    route.search = search;
    await navigate(path);
    expect(dialog()).toBeNull();
    route.search = "";
    await navigate("/bin");
    expect(dialog()).toBeNull();
    expect(values.has(MOBILE_KEY)).toBe(false);
  });

  it("explains the photo-to-bin workflow and keeps useful resources within reach", async () => {
    await render();
    expect(dialog()?.textContent).toContain("Design custom Gridfinity or flat-bottom bins, or create templates for laser etching and UV printing.");
    expect(dialog()!.querySelectorAll('ol[aria-label="From photo to bin"] li')).toHaveLength(3);
    expect(dialog()?.textContent).not.toContain("Projects save in this browser by default.");
    expect(dialog()!.querySelectorAll('[aria-label="Get started"] button')).toHaveLength(3);
    const short = dialog()!.querySelector<HTMLAnchorElement>('a[href="https://www.youtube.com/shorts/VySyX1KOaI4"]');
    const tutorial = dialog()!.querySelector<HTMLAnchorElement>('a[href="https://youtu.be/0zuNKlrABJk"]');
    expect(short?.nextElementSibling).toBe(tutorial);
    expect(short?.textContent).toContain("SHORT: From a photo to a custom Gridfinity bin");
    expect(short?.textContent).toContain("YouTube · 0:28");
    expect(tutorial?.textContent).toContain("FULL TUTORIAL: Your first Gridfinity bin");
    expect(tutorial?.textContent).toContain("YouTube · 10:41");
    for (const video of [short, tutorial]) {
      expect(video?.closest("details")).toBeNull();
      expect(video?.target).toBe("_blank");
      expect(video?.relList.contains("noopener")).toBe(true);
      expect(video?.relList.contains("noreferrer")).toBe(true);
      expect(video?.textContent).toContain("opens in a new tab");
    }
    expect(dialog()!.querySelector<HTMLDetailsElement>("details")?.open).toBe(false);
    expect(document.activeElement?.textContent?.trim()).toBe("Welcome to Pocketry");
    expect(document.querySelectorAll('[role="dialog"]')).toHaveLength(1);
    expect(dialog()?.textContent).toContain("Open Sample Projects");
    expect(storage.setItem).not.toHaveBeenCalled();
    await React.act(async () => dialog()!.querySelector<HTMLButtonElement>('[aria-label="About project storage"]')!.click());
    expect(document.querySelector('[role="tooltip"]')?.textContent).toContain("Projects save in this browser by default.");
    expect(document.querySelector('[role="tooltip"]')?.textContent).toContain("Download editable backup");
    expect(document.querySelector('[role="tooltip"]')?.textContent).toContain("Library → Settings → Local folder");
    expect(document.querySelector('[role="tooltip"]')?.textContent).not.toMatch(/experimental/i);
  });

  it("welcomes desktop and phone users while keeping other routes unobstructed", async () => {
    await resize(1280);
    await navigate("/about");
    expect(dialog()).toBeNull();
    await navigate("/missing");
    expect(dialog()).toBeNull();
    await navigate("/bin");
    expect(dialog()).not.toBeNull();
    await resize(390);
    expect(dialog()).not.toBeNull();
    expect(document.querySelectorAll('[role="dialog"]')).toHaveLength(1);
  });

  it.each([
    ["/bin", "Trace a tool", "/"],
    ["/", "Design a Bin", "/bin"],
    ["/", "Trace a tool", "/"],
    ["/bin", "Design a Bin", "/bin"],
  ])("takes %s users to the workspace for %s without changing their settings", async (from, action, to) => {
    await navigate(from);
    await close(action);
    expect(values.get(KEY)).toBe("dismissed");
    expect(dialog()).toBeNull();
    if (from !== to) expect(route.navigate).toHaveBeenCalledWith(to);
    else expect(route.navigate).not.toHaveBeenCalled();
    expect(values.has('pocketry:experimental-features')).toBe(false);
    expect(values.has('pocketry:editor-layout')).toBe(false);
  });

  it("opens the in-app samples without changing editor preferences", async () => {
    await render();
    await close("Open Sample Projects");
    expect(panelState.sampleLibraryRequested).toBe(true);
    expect(route.navigate).toHaveBeenCalledWith("/bin");
    expect(values.get(KEY)).toBe("dismissed");
  });

  it("opens calibration aids and returns to the welcome without dismissing it", async () => {
    await render();
    await React.act(async () => dialog()!.querySelector("summary")!.click());
    expect(dialog()!.querySelector<HTMLDetailsElement>("details")?.open).toBe(true);
    const download = Array.from(dialog()!.querySelectorAll("button")).find(button => button.textContent === "Download optional calibration aids")!;
    React.act(() => download.focus());
    await close("Download optional calibration aids");
    const aids = dialog()!;
    expect(aids.textContent).toContain("Print at 100%");
    expect(aids.textContent).toContain("A4 PDF");
    expect(aids.textContent).toContain("US Letter PDF");
    expect(values.has(KEY)).toBe(false);
    await close("Close");
    expect(dialog()?.textContent).toContain("Welcome to Pocketry");
    await vi.waitFor(() => expect(document.activeElement).toBe(download));
    expect(values.has(KEY)).toBe(false);
  });

  it("returns keyboard focus to the previous control when closed", async () => {
    const previous = document.createElement("button");
    document.body.append(previous);
    previous.focus();
    try {
      await render();
      await close("Close");
      await vi.waitFor(() => expect(document.activeElement).toBe(previous));
    } finally {
      previous.remove();
    }
  });

  it("shows the welcome even when the old mobile welcome was already dismissed", async () => {
    values.set('pocketry:mobile-development-welcome:v1', 'dismissed');
    await render();
    expect(dialog()).not.toBeNull();
  });

  it("runs the mounted input synchronously once, without navigating", async () => {
    await render();
    const pick = vi.fn();
    await React.act(async () => panelState.registerTraceEntry(pick));
    await close("Choose a photo");
    expect(pick).toHaveBeenCalledTimes(1);
    expect(route.navigate).not.toHaveBeenCalled();
  });

  it("continues existing work without requesting a picker", async () => {
    await render();
    await React.act(async () => panelState.registerTraceEntry("continue"));
    await close("Continue Trace");
    expect(panelState.focusPhotoRequested).toBe(false);
    expect(route.navigate).not.toHaveBeenCalled();
  });

  it("remembers dismissal after tracing is selected and stays closed on navigation, resizing or a later page session", async () => {
    await render();
    await close("Trace a tool");
    expect(storage.setItem).toHaveBeenCalledWith(KEY, "dismissed");
    expect(dialog()).toBeNull();
    await navigate("/bin");
    await resize(1280);
    await resize(390);
    expect(dialog()).toBeNull();
    React.act(() => root.unmount());
    vi.resetModules();
    ({ AppWelcome: Welcome } = await import("./app-welcome"));
  const panelModule = await import("./panel-context");
  Panels = panelModule.PanelProvider;
  PanelProbe = () => { panelState = panelModule.usePanelState(); return null; };
    ({ ExperimentalFeaturesProvider: Provider } = await import("@/state/experimental-features"));
    ({ ExperimentalFeaturesDialog: SettingsDialog } = await import("./experimental-features-dialog"));
    root = createRoot(host);
    await render();
    expect(dialog()).toBeNull();
  });

  it.each(["Close", "Escape"])("remembers dismissal with %s", async (method) => {
    await render();
    if (method === "Close") await close("Close");
    else await React.act(async () => document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true })));
    expect(dialog()).toBeNull();
    expect(values.get(KEY)).toBe("dismissed");
  });

  it("does not repeat after navigating away from an open welcome", async () => {
    await render();
    await navigate("/about");
    expect(dialog()).toBeNull();
    await navigate("/bin");
    expect(dialog()).toBeNull();
  });

  it("respects dismissals already stored by a previous session", async () => {
    values.set(KEY, "dismissed");
    values.set(UPGRADE_KEY, "dismissed");
    values.set(MOBILE_KEY, "dismissed");
    await render();
    expect(dialog()).toBeNull();
  });

  it("still dismisses and stays dismissed within the session when browser storage is blocked", async () => {
    storage.getItem.mockImplementation(() => { throw new DOMException("Blocked", "SecurityError"); });
    storage.setItem.mockImplementation(() => { throw new DOMException("Quota exceeded", "QuotaExceededError"); });
    await render();
    expect(dialog()).not.toBeNull();
    await close("Trace a tool");
    await navigate("/bin");
    await resize(1280);
    await resize(390);
    React.act(() => root.unmount());
    root = createRoot(host);
    await render();
    expect(dialog()).toBeNull();
  });
});
