// @vitest-environment jsdom
import * as React from "react";
import { createRoot } from "react-dom/client";
import { afterEach, describe, expect, it, vi } from "vitest";

import { AppShell } from "./app-shell";
import { CanvasToolbar } from "./canvas-toolbar";
import { PanelBody, PanelFooter, PanelSection } from "./panel-section";
import { WorkspaceLayout } from "./workspace-layout";
import { Dialog, DialogContent, DialogTitle, DialogDescription } from "@/components/ui/dialog";

/** jsdom has no ResizeObserver, and react-resizable-panels constructs one. */
class NoopResizeObserver implements ResizeObserver {
  observe() {}
  unobserve() {}
  disconnect() {}
}

/**
 * Render into a detached root and return the resulting markup.
 *
 * These are smoke tests: jsdom performs no layout, so the panel group never
 * gets real widths and the assertions stay on structure rather than geometry.
 * Their job is to catch the failures that only show up once the components
 * actually run — a crash from an imperative API called too early, a mobile
 * branch that never renders its canvas.
 */
function render(ui: React.ReactElement, { mobile = false, landscape = false, inspect }: {
  mobile?: boolean;
  landscape?: boolean;
  inspect?: (container: HTMLDivElement) => void;
} = {}) {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.stubGlobal("ResizeObserver", NoopResizeObserver);
  Object.defineProperty(window, "innerWidth", { value: mobile ? 400 : landscape ? 844 : 1440, writable: true, configurable: true });
  Object.defineProperty(window, "innerHeight", { value: landscape ? 375 : 800, writable: true, configurable: true });
  // Media changes follow resize so the test exercises the real layout subscription.
  vi.stubGlobal("matchMedia", (query: string) => ({
    get matches() { return query.split(",").some(part => {
      if (part.includes("pointer: coarse") && !(mobile || landscape)) return false;
      return [...part.matchAll(/\((min|max)-(width|height): (\d+)px\)/g)].every(([, limit, dimension, threshold]) => {
        const value = dimension === "width" ? window.innerWidth : window.innerHeight;
        return limit === "min" ? value >= +threshold : value <= +threshold;
      });
    }); },
    media: query,
    addEventListener: (_: string, callback: EventListener) => window.addEventListener("resize", callback),
    removeEventListener: (_: string, callback: EventListener) => window.removeEventListener("resize", callback),
  }));

  const container = document.createElement("div");
  document.body.appendChild(container);
  const root = createRoot(container);
  React.act(() => root.render(ui));

  inspect?.(container);
  const html = container.innerHTML;
  React.act(() => root.unmount());
  container.remove();
  return html;
}

afterEach(() => {
  vi.unstubAllGlobals();
  // jsdom 30 defers Web Storage to the platform, and Node provides
  // localStorage only when launched with --localstorage-file — so the global
  // can legitimately be absent here. Clear it only when it exists.
  globalThis.localStorage?.clear();
});

describe("AppShell", () => {
  it("keeps the body a zero-min-height flex child so the canvas cannot grow the page", () => {
    const html = render(
      <AppShell header={<span>ToolTrace</span>}>
        <div>body</div>
      </AppShell>,
    );

    expect(html).toContain("ToolTrace");
    expect(html).toContain("min-h-0 flex-1");
    expect(html).toContain("h-dvh");
  });

  it("omits the header bar when no header is given", () => {
    const html = render(
      <AppShell>
        <div>body</div>
      </AppShell>,
    );

    expect(html).not.toContain("<header");
  });
});

describe("WorkspaceLayout", () => {
  const noop = () => {};

  it.each([false, true])("retains the actual canvas through breakpoints and keyboard height changes (split=%s)", split => {
    let mounts = 0;
    function Canvas() { React.useEffect(() => { mounts++; }, []); return <svg data-testid="stable-scene"><g transform="translate(12 24) scale(3)" /></svg>; }
    const viewport = new EventTarget();
    Object.assign(viewport, { height: 800, offsetTop: 0 });
    vi.stubGlobal("visualViewport", viewport);
    render(<WorkspaceLayout autoSaveId="test:breakpoints" panelOpen onPanelOpenChange={noop}
      panel={<input aria-label="Property" />} inspector={split ? <input aria-label="Object property" /> : undefined}
      canvas={<Canvas />} mobileActions={<div>Workflow Adjust Export</div>} mobileActionsLayout="landscape-side" />, {
      inspect: container => {
        const canvas = container.querySelector('[data-testid="stable-scene"]');
        for (const width of [1100, 1099, 1024, 768, 767, 320, 667, 844, 1440]) {
          React.act(() => {
            Object.defineProperty(window, "innerWidth", { configurable: true, value: width });
            Object.defineProperty(window, "innerHeight", { configurable: true, value: 800 });
            window.dispatchEvent(new Event("resize"));
          });
          expect(container.querySelector('[data-testid="stable-scene"]')).toBe(canvas);
          expect(canvas!.querySelector('g')!.getAttribute('transform')).toBe('translate(12 24) scale(3)');
          expect(mounts).toBe(1);
          if (split && width >= 768 && width < 1100) {
            const open = (id: string) => React.act(() => container.querySelector<HTMLButtonElement>(`nav button[aria-controls="${id}"]`)!.click());
            open('workflow-panel');
            expect(container.querySelector<HTMLElement>('#objects-panel')!.hidden).toBe(true);
            open('objects-panel');
            expect(container.querySelector<HTMLElement>('#workflow-panel')!.hidden).toBe(true);
          }
        }
        React.act(() => { Object.defineProperty(window, 'innerWidth', {configurable:true,value:667}); window.dispatchEvent(new Event('resize')); });
        const workspace = container.querySelector<HTMLElement>(split ? '[data-testid="inspector-workspace"]' : '.mobile-workspace')!;
        const orientation = workspace.getAttribute('data-landscape-actions');
        React.act(() => { Object.assign(viewport,{height:320}); viewport.dispatchEvent(new Event('resize')); });
        expect(workspace.style.maxHeight).toBe('264px');
        expect(workspace.getAttribute('data-landscape-actions')).toBe(orientation);
        expect(container.querySelector('[data-testid="stable-scene"]')).toBe(canvas);
        expect(mounts).toBe(1);
      },
    });
  });

  it("keeps both panel handles reachable on short landscape screens without remounting the canvas", () => {
    render(<WorkspaceLayout autoSaveId="test:inspector" panelOpen onPanelOpenChange={noop}
      panel={<div>object-list</div>} canvas={<div>canvas</div>} inspector={<div>selection-properties</div>} />, {
      landscape: true,
      inspect: container => {
        const canvas = container.querySelector('[data-testid="inspector-workspace-canvas"]');
        expect(canvas).not.toBeNull();
        expect(container.querySelector('[data-testid$="restore-rail"]')).toBeNull();
        const click = (id: string) => React.act(() => container.querySelector<HTMLButtonElement>(`nav[aria-label="Editor panels"] button[aria-controls="${id}"]`)!.click());
        click('objects-panel');
        expect(container.querySelector('#objects-panel')!.hasAttribute('hidden')).toBe(false);
        expect(container.querySelector('#workflow-panel')!.hasAttribute('hidden')).toBe(true);
        click('objects-panel'); click('workflow-panel');
        expect(container.querySelector('#workflow-panel')!.hasAttribute('hidden')).toBe(false);
        expect(container.querySelector('[data-testid="inspector-workspace-canvas"]')).toBe(canvas);
        expect(canvas!.closest('#workflow-panel, #objects-panel, [role="dialog"]')).toBeNull();
        React.act(() => { Object.defineProperty(window, "innerWidth", { configurable: true, value: 1440 }); window.dispatchEvent(new Event("resize")); });
        expect(container.querySelector('[data-testid="inspector-workspace-canvas"]')).toBe(canvas);
      },
    });
  });

  it("collapses from the panel header and restores from the canvas without remounting either", () => {
    function Harness() {
      const [open, setOpen] = React.useState(true);
      return <WorkspaceLayout autoSaveId="test:panel-toggle" panelOpen={open} onPanelOpenChange={setOpen}
        panelTitle="Bin designer" panel={<input aria-label="Example property" />} canvas={<div data-testid="retained-canvas">canvas</div>} />;
    }
    render(<Harness />, { inspect: container => {
      const controls = container.querySelector('[data-testid="desktop-workspace-controls"]')!;
      const canvas = container.querySelector('[data-testid="retained-canvas"]');
      const field = controls.querySelector('input');
      const hide = controls.querySelector<HTMLButtonElement>('[aria-label="Hide controls"]')!;
      expect(hide).not.toBeNull();
      React.act(() => hide.click());
      expect(controls.getAttribute('aria-hidden')).toBe('true');
      expect(controls.hasAttribute('inert')).toBe(true);
      const show = container.querySelector<HTMLButtonElement>('[aria-label="Show controls"]')!;
      expect(show.closest('[data-testid="desktop-workspace-controls"]')).toBeNull();
      expect(show.textContent).toBe('Bin designer');
      React.act(() => show.click());
      expect(controls.hasAttribute('inert')).toBe(false);
      expect(controls.querySelector('input')).toBe(field);
      expect(container.querySelector('[data-testid="retained-canvas"]')).toBe(canvas);
    } });
  });

  it("restores either desktop panel from a labeled vertical rail without remounting its fields or canvas", () => {
    function Harness() {
      const [open, setOpen] = React.useState(true);
      return <WorkspaceLayout autoSaveId="test:workflow-restore" panelOpen={open} onPanelOpenChange={setOpen}
        inspectorPanelTitle="Workflow" panel={<input aria-label="Retained object" />}
        canvas={<div data-testid="retained-canvas">canvas</div>} inspector={<input aria-label="Retained property" />} />;
    }
    render(<Harness />, { inspect: container => {
      const canvas = container.querySelector('[data-testid="retained-canvas"]');
      const panel = container.querySelector('#workflow-panel')!;
      const properties = container.querySelector('#objects-panel')!;
      const field = panel.querySelector('input');
      const property = properties.querySelector('input');
      React.act(() => container.querySelector<HTMLButtonElement>('[aria-label="Collapse workflow panel"]')!.click());
      React.act(() => container.querySelector<HTMLButtonElement>('[aria-label="Collapse properties panel"]')!.click());
      expect(panel.hasAttribute('hidden')).toBe(true);
      expect(properties.hasAttribute('hidden')).toBe(true);
      const restore = container.querySelector<HTMLButtonElement>('[aria-label="Expand workflow panel"]')!;
      const restoreProperties = container.querySelector<HTMLButtonElement>('[aria-label="Expand properties panel"]')!;
      expect(restore.textContent).toBe('Workflow');
      expect(restoreProperties.textContent).toBe('Properties');
      expect(restore.closest('[aria-label="Editing tools"]')).toBeNull();
      expect(restoreProperties.closest('[aria-label="Editing tools"]')).toBeNull();
      expect(restore.title).toBe('Workflow collapsed — click to expand');
      expect(restore.getAttribute('aria-expanded')).toBe('false');
      React.act(() => restore.click());
      expect(panel.hasAttribute('hidden')).toBe(false);
      expect(properties.hasAttribute('hidden')).toBe(true);
      React.act(() => restoreProperties.click());
      expect(properties.hasAttribute('hidden')).toBe(false);
      expect(panel.querySelector('input')).toBe(field);
      expect(properties.querySelector('input')).toBe(property);
      expect(container.querySelector('[data-testid="retained-canvas"]')).toBe(canvas);
    } });
  });

  it.each([768, 900, 1099, 1100])("toggles the actual inspector workflow pane with [ at width=%s", width => {
    function Harness() {
      const [open, setOpen] = React.useState(true);
      return <WorkspaceLayout autoSaveId="test:workflow-shortcut" panelOpen={open} onPanelOpenChange={setOpen}
        panel={<input aria-label="Workflow field" />} inspector={<input aria-label="Property field" />}
        canvas={<div data-testid="retained-canvas">canvas</div>} />;
    }
    render(<Harness />, { inspect: container => {
      React.act(() => {
        Object.defineProperty(window, "innerWidth", { configurable: true, value: width });
        window.dispatchEvent(new Event("resize"));
      });
      const pane = container.querySelector<HTMLElement>("#workflow-panel")!;
      const properties = container.querySelector<HTMLElement>("#objects-panel")!;
      const canvas = container.querySelector('[data-testid="retained-canvas"]');
      const shortcut = (target: EventTarget = window, init: KeyboardEventInit = {}) => {
        const event = new KeyboardEvent("keydown", { key: "[", bubbles: true, cancelable: true, ...init });
        React.act(() => target.dispatchEvent(event));
        return event.defaultPrevented;
      };
      const compact = width < 1100;
      expect(pane.hidden).toBe(compact);
      if (compact) {
        // A mouse click changes the compact pane without changing desktop panelOpen.
        React.act(() => container.querySelector<HTMLButtonElement>('nav button[aria-controls="workflow-panel"]')!.click());
        expect(pane.hidden).toBe(false);
      }
      expect(shortcut(pane.querySelector("input")!)).toBe(false);
      expect(shortcut(window, { ctrlKey: true })).toBe(false);
      expect(pane.hidden).toBe(false);
      expect(shortcut()).toBe(true);
      expect(pane.hidden).toBe(true);
      expect(shortcut()).toBe(true);
      expect(pane.hidden).toBe(false);
      if (compact) {
        React.act(() => container.querySelector<HTMLButtonElement>('nav button[aria-controls="objects-panel"]')!.click());
        expect(properties.hidden).toBe(false);
        expect(pane.hidden).toBe(true);
        expect(shortcut()).toBe(true);
        expect(pane.hidden).toBe(false);
        expect(properties.hidden).toBe(true);
      } else {
        expect(properties.hidden).toBe(false);
      }
      expect(container.querySelector('[data-testid="retained-canvas"]')).toBe(canvas);
    } });
  });

  it("does not consume [ in the phone inspector layout", () => {
    render(<WorkspaceLayout autoSaveId="test:mobile-shortcut" panelOpen={false} onPanelOpenChange={noop}
      panel={<div>Workflow</div>} inspector={<div>Properties</div>} canvas={<div>Canvas</div>} />, {
      mobile: true, inspect: container => {
        const event = new KeyboardEvent("keydown", { key: "[", bubbles: true, cancelable: true });
        React.act(() => window.dispatchEvent(event));
        expect(event.defaultPrevented).toBe(false);
        expect(container.querySelector<HTMLElement>("#workflow-panel")!.hidden).toBe(true);
      },
    });
  });

  it.each([400, 900])("returns to the retained canvas from either compact panel (width=%s)", width => {
    function Harness() {
      const [open, setOpen] = React.useState(false);
      return <WorkspaceLayout autoSaveId="test:compact-return" panelOpen={open} onPanelOpenChange={setOpen}
        panel={<input aria-label="Retained workflow field" />} inspector={<input aria-label="Retained property field" />}
        canvas={<div data-testid="retained-canvas">canvas</div>} />;
    }
    render(<Harness />, { mobile: width < 768, inspect: container => {
      React.act(() => {
        Object.defineProperty(window, "innerWidth", { configurable: true, value: width });
        window.dispatchEvent(new Event("resize"));
      });
      const canvas = container.querySelector('[data-testid="retained-canvas"]');
      for (const id of ["workflow-panel", "objects-panel"]) {
        const pane = container.querySelector<HTMLElement>(`#${id}`)!;
        const field = pane.querySelector("input");
        React.act(() => container.querySelector<HTMLButtonElement>(`nav[aria-label="Editor panels"] button[aria-controls="${id}"]`)!.click());
        expect(pane.hidden).toBe(false);
        const back = [...pane.querySelectorAll("button")].find(button => button.textContent === "Back to Canvas")!;
        expect(back.classList.contains("whitespace-normal")).toBe(true);
        expect(back.classList.contains("h-auto")).toBe(true);
        React.act(() => back.click());
        expect(pane.hidden).toBe(true);
        expect(pane.querySelector("input")).toBe(field);
        expect(container.querySelector('[data-testid="retained-canvas"]')).toBe(canvas);
      }
    } });
  });

  it("returns from mobile controls without remounting the canvas or fields", () => {
    function Harness() {
      const [open, setOpen] = React.useState(true);
      return <WorkspaceLayout autoSaveId="test:mobile-return" panelOpen={open} onPanelOpenChange={setOpen}
        panel={<input aria-label="Retained field" />} canvas={<div data-testid="retained-canvas">canvas</div>} />;
    }
    render(<Harness />, { mobile: true, inspect: container => {
      const pane = container.querySelector<HTMLElement>('[data-testid="mobile-properties-panel"]')!;
      const field = pane.querySelector("input");
      const canvas = container.querySelector('[data-testid="retained-canvas"]');
      const back = [...pane.querySelectorAll("button")].find(button => button.textContent === "Back to Canvas")!;
      expect(back.closest("header")).not.toBeNull();
      React.act(() => back.click());
      expect(pane.hidden).toBe(true);
      expect(pane.querySelector("input")).toBe(field);
      expect(container.querySelector('[data-testid="retained-canvas"]')).toBe(canvas);
    } });
  });

  it("renders panel and canvas side by side on desktop", () => {
    const html = render(
      <WorkspaceLayout
        autoSaveId="tooltrace:test"
        panelOpen
        onPanelOpenChange={noop}
        panel={<div>panel-content</div>}
        canvas={<div>canvas-content</div>}
      />,
    );

    expect(html).toContain("panel-content");
    expect(html).toContain("canvas-content");
    // Both panels must be allowed to shrink below their content width, or the
    // drag handle jams well above minPanelSize.
    expect(html.match(/min-w-0/g)?.length).toBeGreaterThanOrEqual(3);
  });

  it("mounts without touching the panel group's imperative API before it has a layout", () => {
    // Regression: isCollapsed()/isExpanded() assert on a computed layout and
    // throw "Panel size not found" when called from the mount effect.
    expect(() =>
      render(
        <WorkspaceLayout
          autoSaveId="tooltrace:test"
          panelOpen={false}
          onPanelOpenChange={noop}
          panel={<div>panel-content</div>}
          canvas={<div>canvas-content</div>}
        />,
      ),
    ).not.toThrow();
  });

  it("excludes collapsed controls from interaction and accessibility, then restores them when opened", () => {
    function ToggleWorkspace(): JSX.Element {
      const [open, setOpen] = React.useState(false);
      return <>
        <button onClick={() => setOpen((current) => !current)}>Toggle controls</button>
        <WorkspaceLayout autoSaveId="tooltrace:hidden-test" panelOpen={open}
          onPanelOpenChange={setOpen} panel={<button>Panel action</button>}
          canvas={<button>Canvas action</button>} />
      </>;
    }
    render(<ToggleWorkspace />, { inspect: (container) => {
      const controls = container.querySelector('[data-testid="desktop-workspace-controls"]')!;
      const toggle = container.querySelector<HTMLButtonElement>("button")!;
      expect(controls.hasAttribute("inert")).toBe(true);
      expect(controls.getAttribute("aria-hidden")).toBe("true");
      // Keeping the subtree mounted preserves its local input state.
      expect(controls.textContent).toContain("Panel action");
      React.act(() => toggle.click());
      expect(controls.hasAttribute("inert")).toBe(false);
      expect(controls.hasAttribute("aria-hidden")).toBe(false);
      React.act(() => toggle.click());
      expect(controls.hasAttribute("inert")).toBe(true);
      expect(controls.getAttribute("aria-hidden")).toBe("true");
    } });
  });

  it("puts the canvas last when the panel sits on the right", () => {
    const html = render(
      <WorkspaceLayout
        autoSaveId="tooltrace:test"
        panelSide="right"
        panelOpen
        onPanelOpenChange={noop}
        panel={<div>panel-content</div>}
        canvas={<div>canvas-content</div>}
      />,
    );

    expect(html.indexOf("canvas-content")).toBeLessThan(
      html.indexOf("panel-content"),
    );
  });

  it("drops the panel group on mobile and keeps the canvas outside the drawer", () => {
    const html = render(
      <WorkspaceLayout
        autoSaveId="tooltrace:test"
        panelOpen={false}
        onPanelOpenChange={noop}
        panel={<div>panel-content</div>}
        canvas={<div>canvas-content</div>}
      />,
      { mobile: true },
    );

    // The canvas must stay out of the drawer: vaul animates with CSS
    // transforms, which getScreenCTM() would fold into the canvas' mapping.
    expect(html).toContain("canvas-content");
    expect(html).not.toContain("resize-handle");
  });
});

describe("PanelSection", () => {
  it("renders open by default and hides the body when closed", () => {
    const open = render(
      <PanelSection title="Threshold">
        <p>slider</p>
      </PanelSection>,
    );
    expect(open).toContain("Threshold");
    expect(open).toContain("<p>slider</p>");

    const closed = render(
      <PanelSection title="Threshold" defaultOpen={false}>
        <p>slider</p>
      </PanelSection>,
    );
    // The header stays visible; only the body unmounts.
    expect(closed).toContain("Threshold");
    expect(closed).not.toContain("<p>slider</p>");
  });

  it("disables the trigger when disabled", () => {
    const html = render(
      <PanelSection title="Export" disabled>
        <p>controls</p>
      </PanelSection>,
    );

    expect(html).toContain("disabled");
  });

  it("composes a scrolling body over a pinned footer", () => {
    const html = render(
      <div className="flex h-full flex-col">
        <PanelBody>
          <PanelSection title="Threshold">
            <p>controls</p>
          </PanelSection>
        </PanelBody>
        <PanelFooter>export</PanelFooter>
      </div>,
    );

    expect(html).toContain("min-h-0 flex-1 overflow-y-auto");
    expect(html).toContain("shrink-0 border-t");
  });
});

describe("CanvasToolbar", () => {
  it("defaults to the top-left corner", () => {
    const html = render(<CanvasToolbar>zoom</CanvasToolbar>);
    expect(html).toContain("left-2 top-2");
    expect(html).toContain("absolute");
  });

  it("honours the requested corner", () => {
    const html = render(
      <CanvasToolbar position="bottom-right">zoom</CanvasToolbar>,
    );
    expect(html).toContain("bottom-2 right-2");
  });
});

it("keeps a focused dialog in the visual viewport when the keyboard reduces available height", () => {
  const viewport = Object.assign(new EventTarget(), { height: 800, offsetTop: 0 });
  vi.stubGlobal("visualViewport", viewport);
  render(<Dialog open><DialogContent><DialogTitle>Name draft</DialogTitle><DialogDescription>Save to Library</DialogDescription><input aria-label="Name" /></DialogContent></Dialog>, {
    mobile: true,
    inspect: () => {
      const dialog = document.querySelector<HTMLElement>('[role="dialog"]')!;
      const input = dialog.querySelector("input")!;
      React.act(() => input.focus());
      React.act(() => { viewport.height = 320; viewport.offsetTop = 80; viewport.dispatchEvent(new Event("resize")); });
      expect(dialog.style.top).toBe("240px");
      expect(dialog.style.maxHeight).toBe("288px");
      expect(document.activeElement).toBe(input);
      expect(document.querySelectorAll('[role="dialog"]')).toHaveLength(1);
    },
  });
});
