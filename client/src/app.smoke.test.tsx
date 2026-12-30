// @vitest-environment jsdom
import * as React from "react";
import { createRoot, type Root } from "react-dom/client";
import { act } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import App from "./App";
import { initialTraceState } from "./state/trace-store";
import { loadTraceDraft, traceDraftSnapshot } from "./lib/trace-draft";

vi.mock("./lib/trace-draft", async importOriginal => ({
  ...await importOriginal<typeof import("./lib/trace-draft")>(),
  loadTraceDraft: vi.fn(async () => null),
  saveTraceDraft: vi.fn(async () => {}),
}));

async function renderWithPhoto() {
  vi.mocked(loadTraceDraft).mockResolvedValueOnce(traceDraftSnapshot({ ...initialTraceState,
    imageUrl: "data:image/png;base64,dGVzdA==", fileName: "Test", imageSize: { width: 800, height: 600 },
  }));
  await act(async () => renderApp());
}

/**
 * Whole-app render smoke tests.
 *
 * No browser is available in this environment, so these stand in for "open the
 * page and see whether it explodes". They catch the failure modes a unit test
 * on an individual component cannot: a hook used outside its provider, a
 * circular import, a component that touches an imperative DOM API during its
 * first render. jsdom does no layout, so nothing here asserts geometry.
 */

class NoopResizeObserver implements ResizeObserver {
  observe() {}
  unobserve() {}
  disconnect() {}
}

let container: HTMLDivElement;
let root: Root;

beforeEach(() => {
  localStorage.setItem("pocketry:welcome:1.1.1", "dismissed");
  localStorage.setItem("pocketry:library-upgrade:1.44", "dismissed");
  localStorage.removeItem("pocketry:experimental-features");
  localStorage.removeItem("pocketry:selection-inspector");
  localStorage.removeItem("pocketry:editor-layout");
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.stubGlobal("ResizeObserver", NoopResizeObserver);
  window.history.replaceState(null, "", "/");
  // Called unguarded by useIsMobile().
  vi.stubGlobal("matchMedia", (query: string) => ({
    matches: false,
    media: query,
    onchange: null,
    addListener: () => {},
    removeListener: () => {},
    addEventListener: () => {},
    removeEventListener: () => {},
    dispatchEvent: () => false,
  }));

  container = document.createElement("div");
  document.body.appendChild(container);
  root = createRoot(container);
});

afterEach(() => {
  act(() => root.unmount());
  container.remove();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  localStorage.removeItem("pocketry:experimental-features");
  localStorage.removeItem("pocketry:selection-inspector");
  localStorage.removeItem("pocketry:editor-layout");
  localStorage.removeItem("pocketry:welcome:1.1.1");
  localStorage.removeItem("pocketry:library-upgrade:1.44");
});

function renderApp(): void {
  act(() => {
    root.render(React.createElement(App));
  });
}

function clickWorkspace(label: "Trace" | "Bin"): void {
  const link = [...container.querySelectorAll<HTMLAnchorElement>("nav a")].find(
    (candidate) => candidate.textContent?.trim() === label,
  );
  expect(link).toBeDefined();
  act(() => {
    link!.dispatchEvent(
      new MouseEvent("click", { bubbles: true, cancelable: true, button: 0 }),
    );
  });
}

function openTraceSettings(section: "detect" | "scale" | "output"): void {
  const jump = container.querySelector<HTMLButtonElement>(
    `[data-testid="trace-settings-index"] [aria-controls="trace-settings-${section}"]`,
  );
  expect(jump).not.toBeNull();
  act(() => jump!.click());
}

describe("App", () => {
  it("keeps right-side properties through Trace, Bin, Library and a fresh app mount", async () => {
    window.history.replaceState(null, "", "/bin?layout=workflow");
    await renderWithPhoto();
    const inspector = () => container.querySelector('[aria-label="Selection inspector"]');
    expect(inspector()).not.toBeNull();
    clickWorkspace("Trace");
    expect(inspector()).toBeNull();
    expect(container.querySelector('[aria-label="Trace properties"]')).not.toBeNull();
    expect(container.querySelector('[aria-label="Photo tracing workflow"]')).not.toBeNull();
    clickWorkspace("Bin");
    expect(inspector()).not.toBeNull();
    const library = [...container.querySelectorAll<HTMLButtonElement>("nav button")].find(link => link.textContent?.trim() === "Library")!;
    await act(async () => library.click());
    expect(inspector()).not.toBeNull();
    expect(window.location.search).toBe("");
    act(() => root.unmount());
    root = createRoot(container);
    renderApp();
    expect(inspector()).not.toBeNull();
  });

  it.each(["desktop", "mobile"])("opens experimental settings from the %s header", async mode => {
    renderApp();
    if (mode === "desktop") act(() => container.querySelector<HTMLButtonElement>('[aria-label="App settings"]')!.click());
    else {
      act(() => container.querySelector<HTMLButtonElement>('[aria-label="More options"]')!
        .dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true })));
      await act(async () => [...document.querySelectorAll<HTMLElement>('[role="menuitem"]')].find(item => item.textContent === "App settings")!.click());
    }
    expect(document.querySelector('[role="dialog"]')?.textContent).toContain("Enable experimental features");
    const toggle = document.querySelector<HTMLButtonElement>('#experimental-features')!;
    expect(toggle.getAttribute("aria-checked")).toBe("false");
    act(() => toggle.click());
    expect(localStorage.getItem("pocketry:experimental-features")).toBe("true");
    if (mode === "desktop") {
      expect(container.querySelector('nav[aria-label="Workspaces"] a[aria-current="page"]')?.textContent).toContain("Trace");
      const settingsButton = container.querySelector<HTMLButtonElement>('[aria-label="App settings (experimental features enabled)"]');
      expect(settingsButton).not.toBeNull();
      expect(settingsButton?.querySelector('span[aria-label]')).toBeNull();
    }
  });
  it.each(["desktop", "mobile", "large text"])("offers private, email, and GitHub feedback from the %s header", mode => {
    const matchMedia = window.matchMedia;
    vi.stubGlobal("matchMedia", (query: string) => ({
      ...matchMedia(query),
      // A tablet with large text can fit the desktop workspace but not its full header.
      matches: mode === "large text" ? query === "(width < 48rem)" : mode === "mobile" && query.includes("max-width"),
    }));
    renderApp();
    expect(document.querySelector('a[href="mailto:pocketryapp@gmail.com"]')).toBeNull();
    const trigger = container.querySelector<HTMLButtonElement>(
      mode === "desktop"
        ? '[aria-label="Report an Issue / Provide Feedback"]'
        : '[aria-label="More options"]',
    );
    expect(trigger).not.toBeNull();
    expect(trigger!.closest("header")).not.toBeNull();
    expect(trigger!.parentElement?.classList.contains("hidden")).toBe(false);
    act(() => trigger!.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true })));
    const menu = document.querySelector('[role="menu"]');
    expect([...menu!.querySelectorAll('[role="menuitem"]')].filter(item => item.textContent?.trim() === "Send feedback")).toHaveLength(1);
    expect(menu?.textContent).not.toContain("Report a problem privately");
    expect(menu?.textContent).not.toContain("Make a suggestion privately");
    const email = menu?.querySelector<HTMLAnchorElement>('a[href="mailto:pocketryapp@gmail.com"]');
    expect(email?.textContent).toContain("Email pocketryapp@gmail.com");
    const github = menu?.querySelector<HTMLAnchorElement>('a[href="https://github.com/wcscr/pocketry/issues/new"]');
    expect(github?.textContent).toContain("Open a GitHub issue");
    expect(github?.target).toBe("_blank");
    expect(github?.rel).toBe("noopener noreferrer");
    act(() => menu!.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true })));
    expect(document.querySelector('[role="menu"]')).toBeNull();
  });

  it("mounts without throwing", () => {
    expect(() => renderApp()).not.toThrow();
  });

  it.each(["/feedback", "/feedback/", "/FEEDBACK/"])("opens the private form from %s on a first visit", async (path) => {
    localStorage.removeItem("pocketry:welcome:1.1.1");
    window.history.replaceState(null, "", path);
    const fetchFeedback = vi.fn().mockResolvedValue(new Response(null, { status: 503 }));
    vi.stubGlobal("fetch", fetchFeedback);

    await act(async () => renderApp());

    const dialogs = document.querySelectorAll('[role="dialog"]');
    expect(dialogs).toHaveLength(1);
    expect(dialogs[0].querySelector("h2")?.textContent).toBe("Send feedback");
    expect(dialogs[0].querySelector("form")).not.toBeNull();
    expect(document.title).toBe("Send feedback · Pocketry");
    expect(container.querySelector('[aria-label="Workspace: Feedback"]')).not.toBeNull();
    expect(fetchFeedback.mock.calls).toEqual([["/api/feedback", { signal: expect.any(AbortSignal), cache: "no-store" }]]);

    const close = [...dialogs[0].querySelectorAll("button")].find(button => button.textContent === "Close")!;
    act(() => close.click());
    expect(window.location.pathname).toBe("/");
    expect(document.querySelector('[role="dialog"] h2')?.textContent).toBe("Welcome to Pocketry");
  });

  it("renders the shell chrome", () => {
    renderApp();
    expect(container.textContent).not.toContain("ToolTrace");
    expect(container.querySelector('header a[href="/"]')?.textContent).toBe("Pocketry.xyz");
    const pocketryWordmark = [...container.querySelectorAll("span")].find(
      (element) => element.textContent === "Pocketry",
    );
    expect(pocketryWordmark?.style.fontFamily).toContain("Rockwell");
    expect(container.textContent).toContain("Trace");
    expect(
      container.querySelector<HTMLAnchorElement>('a[aria-label="Pocketry.xyz home"]')
        ?.getAttribute("href"),
    ).toBe("/");
    expect(
      [...container.querySelectorAll("nav a, nav button[aria-haspopup=dialog]")].map((link) =>
        link.textContent?.trim(),
      ),
    ).toEqual(["Trace", "Bin", "Library", "Browse samples ↗ (opens in a new tab)"]);
    expect(container.querySelector('header a[href="/samples/"]')?.getAttribute("target")).toBe("_blank");
    expect(container.querySelector('header a[href="https://github.com/wcscr/pocketry"]')).toBeNull();
  });

  it("opens the privacy section directly on a first visit without an entry dialog", () => {
    localStorage.removeItem("pocketry:welcome:1.1.1");
    window.history.replaceState(null, "", "/about#privacy");
    renderApp();
    const policy = container.querySelector('section[aria-labelledby="privacy"]');
    expect(container.querySelector('section[aria-labelledby="related-projects-heading"]')?.nextElementSibling).toBe(policy);
    const heading = policy?.querySelector("h2#privacy");
    expect(heading?.textContent).toBe("Privacy policy");
    expect(document.activeElement).toBe(heading);
    expect(document.querySelector('[role="dialog"]')).toBeNull();
    expect(policy?.textContent).toContain("browser storage");
    expect(policy?.textContent).toContain("Cloudflare Web Analytics");
    expect(policy?.textContent).toContain("Send photo report");
    expect(policy?.textContent).toContain("location metadata");
    expect(policy?.textContent).toContain("original filename without its extension");
    expect(policy?.textContent).toContain("paid links");
    expect(policy?.querySelector('a[href="mailto:pocketryapp@gmail.com"]')).not.toBeNull();
  });

  it("links to a scrollable About page with legal notices and related tools", () => {
    renderApp();
    const about = container.querySelector<HTMLAnchorElement>(
      '[aria-label="About Pocketry"]',
    );
    expect(about).not.toBeNull();

    act(() => {
      about!.dispatchEvent(
        new MouseEvent("click", { bubbles: true, cancelable: true, button: 0 }),
      );
    });

    expect(window.location.pathname).toBe("/about");
    expect(container.textContent).toContain("About Pocketry");
    expect(container.querySelector('main a[href="#privacy"]')?.textContent).toBe("Privacy policy");
    expect(document.activeElement).not.toBe(container.querySelector("h2#privacy"));
    expect(container.querySelector('main a[href="https://github.com/wcscr/pocketry"]')?.textContent).toContain("View source on GitHub");
    expect(container.textContent).toContain(
      "Pocketry began in March 2025 as ToolTrace SVG Generator and was renamed in August 2026.",
    );
    const originalAnnouncement = container.querySelector<HTMLAnchorElement>(
      'a[href="https://www.reddit.com/r/gridfinity/comments/1j801r8/tooltrace_svg_generator/"]',
    );
    expect(originalAnnouncement?.textContent).toBe("ToolTrace SVG Generator");
    expect(originalAnnouncement?.target).toBe("_blank");
    expect(originalAnnouncement?.rel).toContain("noreferrer");
    expect(container.textContent).toContain("AGPL-3.0 (version 3 only)");
    const openSourceStatement = container.querySelector<HTMLAnchorElement>(
      'a[aria-label="Pocketry is fully open source under AGPL-3.0"]',
    );
    expect(openSourceStatement?.textContent).toContain("Fully open source under");
    expect(openSourceStatement?.getAttribute("href")).toBe("/LICENSE.txt");
    expect(container.querySelector('a[href="https://github.com/wcscr/pocketry/blob/main/CONTRIBUTING.md"]')?.textContent).toBe("contribution guidelines");
    expect(container.querySelector('a[href="https://github.com/wcscr/pocketry/blob/main/CLA.md"]')?.textContent).toBe("CLA");
    expect(container.textContent).toContain("OpenCV/OpenCV.js");
    const slantedAttribution = container.querySelector<HTMLAnchorElement>('a[href="https://github.com/cdslug/slanted-gridfinity"]');
    expect(slantedAttribution?.textContent).toBe("slanted-gridfinity project");
    expect(slantedAttribution?.parentElement?.textContent).toContain("Slanted bin walls were inspired by");
    expect(slantedAttribution?.target).toBe("_blank");
    expect(container.textContent).toContain("Gridfinity Rebuilt OpenSCAD");
    expect(container.textContent).toContain("Gridfinity Extended");
    expect(container.textContent).toContain("Gridfinity Layout Tool");
    expect(container.textContent).toContain("Outline App");
    expect(container.textContent).toContain("Tracefinity");
    expect(container.textContent).toContain("Perplexing Labs Gridfinity Generator");
    expect(container.textContent).toContain("ToolTrace.ai");
    expect(container.textContent).toContain("Systemax DIY");
    expect(container.textContent).toContain("Gridfinity Rebase");
    expect(container.textContent).toContain("GridFlock");
    expect(container.textContent).toContain(
      "complement Pocketry or provide",
    );
    const openSourceProjects = container.querySelector<HTMLElement>(
      '[aria-labelledby="open-source-projects-heading"]',
    );
    const closedSourceTools = container.querySelector<HTMLElement>(
      '[aria-labelledby="closed-source-projects-heading"]',
    );
    expect(openSourceProjects?.textContent).toContain("Tracefinity");
    expect(openSourceProjects?.textContent).toContain("GridFlock");
    expect(openSourceProjects?.textContent).not.toContain("Perplexing Labs");
    expect(openSourceProjects?.textContent).not.toContain("ToolTrace.ai");
    expect(openSourceProjects?.textContent).not.toContain("Systemax DIY");
    expect(closedSourceTools?.textContent).toContain("Perplexing Labs");
    expect(closedSourceTools?.textContent).toContain("ToolTrace.ai");
    expect(closedSourceTools?.textContent).toContain("Systemax DIY");
    expect(closedSourceTools?.querySelector('a[href="https://formfitprint.com/"]')?.textContent).toContain("Form Fit Print");
    for (const href of [
      "https://www.tooltrace.ai",
      "https://www.systemax.no/diy",
    ]) {
      const commercialCard = container
        .querySelector<HTMLAnchorElement>(`a[href="${href}"]`)
        ?.closest(".rounded-lg");
      expect(commercialCard?.textContent).toContain("Commercial service");
    }
    expect(closedSourceTools?.textContent).not.toContain("Tracefinity");
    expect(closedSourceTools?.textContent).toContain(
      "not presented as open-source projects",
    );
    expect(container.textContent).not.toContain("Visit open-source project");
    expect(container.textContent).not.toContain("Visit service");
    for (const [name, href] of [
      ["Form Fit Print", "https://formfitprint.com/"],
      ["GridFlock", "https://github.com/yawkat/GridFlock"],
      [
        "Perplexing Labs Gridfinity Generator",
        "https://gridfinity.perplexinglabs.com/",
      ],
    ] as const) {
      const titleLink = container.querySelector<HTMLAnchorElement>(
        `h3 > a[href="${href}"]`,
      );
      expect(titleLink?.textContent).toContain(name);
      expect(titleLink?.target).toBe("_blank");
    }
    expect(
      container.querySelector<HTMLAnchorElement>('a[href="/LICENSE.txt"]'),
    ).not.toBeNull();
    expect(
      container.querySelector<HTMLAnchorElement>('a[href="/NOTICE.txt"]'),
    ).not.toBeNull();
    expect(container.querySelector('[aria-label="Hide controls"]')).toBeNull();
  });

  it("renders a themed 404 page with Trace and Bin links for retired or unknown routes", () => {
    window.history.replaceState(null, "", "/baseplate");
    renderApp();
    expect(container.textContent).toContain("Page not found");
    expect(document.title).toBe("Page not found · Pocketry");
    expect(container.querySelector('main a[href="/"]')?.textContent).toContain("Open Trace");
    expect(container.querySelector('main a[href="/bin"]')?.textContent).toContain("Open Bin");
    expect(container.querySelector("nav")?.textContent).not.toContain(
      "Baseplate",
    );
  });

  it.each([
    { path: "/bin/", title: "Gridfinity Bin Designer – Dividers, Labels & Custom Cutouts | Pocketry", workspace: "Bin", newLabel: "New project" },
    { path: "/ultim8", title: "Untitled project · Fixture · Pocketry", workspace: "Bin", newLabel: "New project" },
    { path: "/", title: "Pocketry – Free Gridfinity Bin Generator & Tool Cutouts", workspace: "Trace", newLabel: "New bin project" },
  ])("shows accurate title, active workspace, and new-project label on $path", ({ path, title, workspace, newLabel }) => {
    window.history.replaceState(null, "", path);
    renderApp();
    expect(document.title).toBe(title);
    expect(container.querySelector('nav[aria-label="Workspaces"] a[aria-current="page"]')?.textContent?.trim()).toBe(workspace);
    const statusBar = container.querySelector('[data-testid="global-project-status"]');
    expect(statusBar?.textContent).toContain(newLabel);
  });

  it.each([
    { path: "/about/", label: "About", title: "About · Pocketry", heading: "About Pocketry" },
    { path: "/ABOUT", label: "About", title: "About · Pocketry", heading: "About Pocketry" },
    { path: "/help/ultim8/", label: "Help", title: "ULTIM8 fixture guide · Pocketry", heading: "ULTIM8-compatible fixture guide" },
    { path: "/HELP/Ultim8", label: "Help", title: "ULTIM8 fixture guide · Pocketry", heading: "ULTIM8-compatible fixture guide" },
    { path: "/BIN/", label: "Menu", title: "Page not found · Pocketry", heading: "Page not found" },
  ])("keeps mobile route chrome aligned with the actual page on $path", ({ path, label, title, heading }) => {
    const matchMedia = window.matchMedia;
    vi.stubGlobal("matchMedia", (query: string) => ({
      ...matchMedia(query),
      matches: query.includes("max-width"),
    }));
    window.history.replaceState(null, "", path);
    renderApp();
    expect(container.querySelector('main h1')?.textContent).toBe(heading);
    expect(document.title).toBe(title);
    const workspace = container.querySelector(`button[aria-label="Workspace: ${label}"]`);
    expect(workspace?.parentElement?.classList.contains("hidden")).toBe(false);
  });

  it("toggles the desktop controls panel with [ and ignores it inside text inputs", async () => {
    await renderWithPhoto();
    expect(container.querySelector('[aria-label="Hide controls"]')).not.toBeNull();
    act(() => {
      window.dispatchEvent(new KeyboardEvent("keydown", { key: "[", bubbles: true }));
    });
    expect(container.querySelector('[aria-label="Show controls"]')).not.toBeNull();
    const input = document.createElement("input");
    container.appendChild(input);
    input.focus();
    act(() => {
      input.dispatchEvent(new KeyboardEvent("keydown", { key: "[", bubbles: true }));
    });
    expect(container.querySelector('[aria-label="Show controls"]')).not.toBeNull();
    input.remove();
    act(() => {
      window.dispatchEvent(new KeyboardEvent("keydown", { key: "[", bubbles: true }));
    });
    expect(container.querySelector('[aria-label="Hide controls"]')).not.toBeNull();
  });

  it("shows the empty state before an image is loaded", () => {
    renderApp();
    // The dropzone belongs in the empty canvas, not in the controls panel.
    expect(container.querySelectorAll('[aria-label="Choose a photo"]')).toHaveLength(1);
    expect(container.querySelector('[data-testid="trace-settings-index"]')).toBeNull();
    expect(container.querySelector('[aria-label="Trace properties"]')).toBeNull();
    expect(container.textContent).toContain(
      "Photograph your tool from above on a plain, contrasting background.",
    );
    expect(container.textContent).toContain("Choose a photo");
    expect(container.querySelector('[data-testid="global-project-status"]')?.textContent).toContain("Untitled project");
    expect(container.querySelector('#trace-settings-source')).toBeNull();
    expect(container.textContent).not.toContain("0 × 0 px");
    expect(
      container.querySelector('[data-testid="button-source-image"]'),
    ).toBeNull();
    expect(container.textContent).not.toContain("Replace image");
  });

  it("opens the first-bin guide and lets users send feedback without leaving the workspace", async () => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(new Response(null, { status: 503 })));
    renderApp();
    const trace = container.querySelector('[aria-label="Trace properties"]');
    act(() => {
      container.querySelector<HTMLButtonElement>('[aria-label="Help"]')!.click();
    });
    const help = document.querySelector<HTMLElement>('[role="dialog"]');
    expect(help?.querySelectorAll("ol > li")).toHaveLength(7);
    expect(help?.textContent).toContain("Two panels");
    expect(help?.textContent).toContain("One panel");
    expect(help?.textContent).toContain("Confirm scale");
    expect(help?.textContent).toContain("Add to Bin");
    expect(help?.textContent).toContain("Export Tool Outline");
    expect(help?.textContent).toContain("Back to Canvas");
    expect(help?.textContent).toContain("Save surface fit test STL");
    expect(help?.textContent).toContain("Save 3MF");
    expect(help?.textContent).toContain("Download optional calibration aids");
    expect(help?.querySelector('[aria-label="Download a measurement aid as 3MF"]')).toBeNull();
    expect(help?.textContent).toContain("Back to objects");
    expect(help?.textContent).toContain("All settings");
    expect(help?.textContent).toContain("Save to Library");
    expect(help?.textContent).toContain("Import project");

    await act(async () => help!.querySelector<HTMLAnchorElement>('a[href="/feedback"]')!.click());
    expect(document.querySelector('[role="dialog"] h2')?.textContent).toBe("Send feedback");
    expect(window.location.pathname).toBe("/");
    expect(container.querySelector('[aria-label="Trace properties"]')).toBe(trace);
  });

  it("fills the viewport instead of a fixed-width column", () => {
    renderApp();
    // The regression guard for the reported layout problem: the old page was
    // capped at max-w-4xl (896px) inside `container mx-auto`.
    const html = container.innerHTML;
    expect(html).not.toContain("max-w-4xl");
    expect(html).toContain("h-dvh");
  });

  it("exposes the panel toggle, so a collapsed panel can be recovered", async () => {
    await renderWithPhoto();
    // WorkspaceLayout persists panel size in localStorage; without a visible
    // toggle a user who collapses it has no way back on the next visit.
    const toggle = container.querySelector('[aria-label="Hide controls"]');
    expect(toggle).not.toBeNull();
    expect(toggle!.closest('[data-testid="desktop-workspace-controls"]')).not.toBeNull();
    expect(toggle!.closest("header")).toBeNull();
  });

  it("renders the controls panel sections", async () => {
    await renderWithPhoto();
    const text = container.textContent ?? "";
    for (const section of [
      "Photo",
      "Outline",
      "Scale",
      "Region",
      "Margin",
      "Export Tool Outline",
    ]) {
      expect(text).toContain(section);
    }
  });

  it("keeps trace settings scannable and visibly gates later workflow steps", async () => {
    await renderWithPhoto();

    const index = container.querySelector('[data-testid="trace-settings-index"]');
    expect(index?.textContent).toContain("Find a setting");
    expect(index?.textContent).not.toContain("Color by purpose");

    for (const [id, tone, state] of [
      ["trace-settings-source", "slate", "closed"],
      ["trace-settings-scale", "amber", "open"],
      ["trace-settings-detect", "blue", "open"],
      ["trace-settings-crop", "rose", "closed"],
      ["trace-settings-margin", "violet", "closed"],
      ["trace-settings-output", "emerald", "open"],
    ] as const) {
      const section = container.querySelector<HTMLElement>(`#${id}`);
      expect(section?.dataset.tone).toBe(tone);
      expect(section?.dataset.state).toBe(state);
    }
    const tones = [
      ...container.querySelectorAll<HTMLElement>('[id^="trace-settings-"]'),
    ].map((section) => section.dataset.tone);
    expect(new Set(tones).size).toBe(tones.length);
    expect(
      [...container.querySelectorAll<HTMLElement>("#trace-settings-source, #trace-settings-scale, #trace-settings-detect")]
        .map((section) => section.id),
    ).toEqual([
      "trace-settings-source",
      "trace-settings-scale",
      "trace-settings-detect",
    ]);

    for (const section of ["crop", "detect", "margin", "output"]) {
      const jump = container.querySelector<HTMLButtonElement>(
        `[aria-controls="trace-settings-${section}"]`,
      );
      expect(jump?.disabled).toBe(true);
      expect(jump?.title).toContain(["crop", "detect"].includes(section) ? "scale" : "Detect a tool");
    }
    openTraceSettings("output");
    expect(
      container.querySelector<HTMLElement>("#trace-settings-output")?.dataset
        .state,
    ).toBe("open");
  });

  it("does not expose editing steps before a photo", () => {
    renderApp();
    expect(container.querySelector("#trace-settings-detect")).toBeNull();
    expect(container.textContent).not.toContain("Sensitivity");
    expect(container.querySelector("#margin")).toBeNull();
  });

  it("disables export until something has been traced", async () => {
    await renderWithPhoto();
    const buttons = [...container.querySelectorAll("button")];
    const save = buttons.find((b) => b.textContent === "Export Tool Outline");
    expect(save).toBeDefined();
    expect(save?.disabled).toBe(true);
  });

  it("gates Add to bin behind a trace and a calibration", async () => {
    await renderWithPhoto();
    const addToBin = container.querySelector(
      '[data-testid="button-add-to-bin"]',
    ) as HTMLButtonElement | null;
    expect(addToBin).not.toBeNull();
    expect(addToBin!.disabled).toBe(true);
  });

  it("does not leave a stale ruler-calibration DOM channel behind", () => {
    renderApp();
    // Exports used to read the scale back out of this attribute with
    // document.querySelector, silently losing it whenever the overlay
    // unmounted. Calibration now lives in the store.
    expect(container.querySelector("[data-ruler-calibration]")).toBeNull();
  });

  it("keeps the active Trace session across Bin navigation", async () => {
    await renderWithPhoto();
    expect(
      container.querySelector("#trace-settings-scale")?.getAttribute("data-state"),
    ).toBe("open");

    clickWorkspace("Bin");
    expect(window.location.pathname).toBe("/bin");
    clickWorkspace("Trace");
    expect(window.location.pathname).toBe("/");
    expect(container.querySelector('[aria-label="Choose a photo"]')).toBeNull();
    expect(
      container.querySelector("#trace-settings-scale")?.getAttribute("data-state"),
    ).toBe("open");
  });
});
