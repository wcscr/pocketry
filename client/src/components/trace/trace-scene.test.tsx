import * as React from "react";
import { createRoot } from "react-dom/client";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";

import type { Calibration, DraftCalibration } from "@shared/geometry/scale";
import type { Point } from "@shared/geometry/types";

import { rotateImageAlignment, type ImageAlignment } from "@shared/geometry/image-alignment";

import { TraceScene } from "./trace-scene";

const calibration: Calibration = {
  startX: 10,
  startY: 20,
  endX: 110,
  endY: 20,
  lengthMm: 50,
};

function renderRuler({
  completed = null,
  draft = null,
  rulerLengthMm = 100,
  rulerEditable = false,
  perspectivePoints = [],
  perspectiveEditable = false,
  perspectivePreview = null,
  imageRotation = 0,
  imageAlignment = null,
  measurement = null,
  measurementPreview = null,
  measurementMmPerPx = null,
  estimatedEdgeRegions = [],
}: {
  completed?: Calibration | null;
  draft?: DraftCalibration | null;
  rulerLengthMm?: number;
  rulerEditable?: boolean;
  perspectivePoints?: readonly Point[];
  perspectiveEditable?: boolean;
  perspectivePreview?: Point | null;
  imageRotation?: 0 | 1 | 2 | 3;
  imageAlignment?: ImageAlignment | null;
  measurement?: { start: Point; end: Point | null } | null;
  measurementPreview?: Point | null;
  measurementMmPerPx?: number | null;
  estimatedEdgeRegions?: Point[][];
}): string {
  return renderToStaticMarkup(
    <TraceScene
      imageUrl="data:image/png;base64,AA=="
      imageSize={{ width: 200, height: 100 }}
      imageRotation={imageRotation}
      imageAlignment={imageAlignment}
      transform={{ scale: 1, translateX: 0, translateY: 0 }}
      outline={[]}
      estimatedEdgeRegions={estimatedEdgeRegions}
      selection={null}
      region={null}
      calibration={completed}
      draftCalibration={draft}
      rulerLengthMm={rulerLengthMm}
      rulerEditable={rulerEditable}
      perspectivePoints={perspectivePoints}
      perspectiveEditable={perspectiveEditable}
      perspectivePreview={perspectivePreview}
      measurement={measurement}
      measurementPreview={measurementPreview}
      measurementMmPerPx={measurementMmPerPx}
    />,
  );
}

function count(markup: string, fragment: string): number {
  return markup.split(fragment).length - 1;
}

describe("TraceScene ruler overlay", () => {
  it("rotates the displayed source image into the working frame", () => {
    const clockwise = renderRuler({ imageRotation: 1 });
    expect(clockwise).toContain('data-testid="trace-source-image"');
    expect(clockwise).toContain('width="100"');
    expect(clockwise).toContain('height="200"');
    expect(clockwise).toContain('transform="translate(200 0) rotate(90)"');

    const counterclockwise = renderRuler({ imageRotation: 3 });
    expect(counterclockwise).toContain('transform="translate(0 100) rotate(-90)"');
  });

  it("composes upright photo alignment after the existing quarter-turn", () => {
    const { alignment } = rotateImageAlignment({ width: 200, height: 100 }, .6);
    const markup = renderRuler({ imageRotation: 1, imageAlignment: alignment });
    expect(markup).toContain(`transform="matrix(${alignment.matrix.join(" ")})"`);
    expect(markup).toContain('transform="translate(200 0) rotate(90)"');
    expect(markup).toContain('width="100"'); expect(markup).toContain('height="200"');
    expect(count(markup, 'data-testid="trace-source-image"')).toBe(1);
  });

  it("renders completed endpoints as persistent X markers with a length label", () => {
    const markup = renderRuler({ completed: calibration, rulerEditable: true });

    expect(count(markup, 'data-testid="ruler-marker"')).toBe(2);
    expect(count(markup, "data-ruler-handle=")).toBe(2);
    expect(count(markup, 'data-testid="ruler-handle-hit-area"')).toBe(2);
    expect(markup).toContain('r="18"');
    expect(markup).toContain("cursor-grab");
    expect(markup).toContain("Drag the start scale point");
    expect(markup).toContain("Drag the end scale point");
    expect(markup).toContain('data-testid="ruler-line"');
    expect(markup).toContain('data-testid="ruler-length-label"');
    expect(markup).toContain("50 mm");
    expect(markup).toContain("M 3 13 L 17 27 M 17 13 L 3 27");
  });

  it("shows a detected ruler without drag targets or edit affordances", () => {
    const markup = renderRuler({ completed: calibration, rulerEditable: false });
    expect(count(markup, 'data-testid="ruler-marker"')).toBe(2);
    expect(markup).toContain("50 mm");
    expect(markup).not.toContain("data-ruler-handle");
    expect(markup).not.toContain("Drag the");
    expect(markup).not.toContain('role="button"');
  });

  it("advertises inline editing only for a committed ruler", () => {
    const markup = renderRuler({
      completed: calibration,
      rulerEditable: true,
    });
    expect(markup).toContain('role="button"');
    expect(markup).toContain("Tap or double-click to edit the reference length");
    expect(markup).toContain("Edit reference length, currently 50 mm");

    const preview = renderRuler({
      draft: { startX: 10, startY: 20, endX: 80, endY: 70 },
    });
    expect(preview).not.toContain("Double-click to edit the reference length");
  });

  it("renders a live dashed ruler from the first marker to the pointer", () => {
    const markup = renderRuler({
      draft: { startX: 10, startY: 20, endX: 80, endY: 70 },
      rulerLengthMm: 125.5,
    });

    expect(count(markup, 'data-testid="ruler-marker"')).toBe(2);
    expect(count(markup, "data-ruler-handle=")).toBe(0);
    expect(markup).toContain('data-ruler-preview="true"');
    expect(markup).toContain('stroke-dasharray="6 4"');
    expect(markup).not.toContain('data-testid="ruler-length-label"');
    expect(markup).not.toContain("125.5 mm");
  });

  it("keeps inline-editor text screen-sized while the scene is zoomed", async () => {
    vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
    const host = document.createElement("div");
    document.body.appendChild(host);
    const root = createRoot(host);

    try {
      await React.act(async () => {
        root.render(
          <TraceScene
            imageUrl="data:image/png;base64,AA=="
            imageSize={{ width: 200, height: 100 }}
            transform={{ scale: 4, translateX: 0, translateY: 0 }}
            outline={[]}
            selection={null}
            region={null}
            calibration={calibration}
            draftCalibration={null}
            rulerLengthMm={100}
            rulerEditable
          />,
        );
      });

      await React.act(async () => {
        host
          .querySelector<SVGGElement>('[data-testid="ruler-length-label"]')
          ?.dispatchEvent(new MouseEvent("dblclick", { bubbles: true }));
      });

      const input = document.querySelector<HTMLInputElement>(
        '[data-testid="ruler-length-inline-input"]',
      );
      const editor = document.querySelector<HTMLElement>(
        '[data-testid="ruler-length-inline-editor"]',
      );
      expect(editor?.parentElement).toBe(document.body);
      expect(editor?.style.position || editor?.className).toContain("fixed");
      expect(editor?.style.width).toBe("96px");
      expect(editor?.style.height).toBe("30px");
      expect(input?.type).toBe("text");
      expect(input?.className).toContain("text-xs");
      expect(input?.className).toContain("text-foreground");
      expect(input?.getAttribute("aria-label")).toBe("Ruler length in millimeters");
      expect(document.activeElement).toBe(input);
    } finally {
      React.act(() => root.unmount());
      host.remove();
      vi.unstubAllGlobals();
    }
  });

  it("commits locale decimal-comma ruler lengths from the on-canvas editor", async () => {
    vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
    const host = document.createElement("div");
    document.body.appendChild(host);
    const root = createRoot(host);
    const onRulerLengthCommit = vi.fn();
    try {
      await React.act(async () => {
        root.render(
          <TraceScene
            imageUrl="data:image/png;base64,AA=="
            imageSize={{ width: 200, height: 100 }}
            transform={{ scale: 4, translateX: 0, translateY: 0 }}
            outline={[]}
            selection={null}
            region={null}
            calibration={calibration}
            draftCalibration={null}
            rulerLengthMm={100}
            rulerEditable
            onRulerLengthCommit={onRulerLengthCommit}
          />,
        );
      });
      await React.act(async () => {
        host.querySelector<SVGGElement>('[data-testid="ruler-length-label"]')
          ?.dispatchEvent(new MouseEvent("dblclick", { bubbles: true }));
      });
      const input = document.querySelector<HTMLInputElement>('[data-testid="ruler-length-inline-input"]')!;
      await React.act(async () => {
        input.value = "25,4";
        input.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true }));
      });
      expect(onRulerLengthCommit).toHaveBeenCalledWith(25.4);
    } finally {
      React.act(() => root.unmount());
      host.remove();
      vi.unstubAllGlobals();
    }
  });

  it("opens a 44 px touch ruler editor on single touch tap and exposes a 44 px hit area", async () => {
    vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
    const host = document.createElement("div");
    document.body.appendChild(host);
    const root = createRoot(host);
    const onRulerLengthCommit = vi.fn();
    try {
      await React.act(async () => {
        root.render(
          <TraceScene
            imageUrl="data:image/png;base64,AA=="
            imageSize={{ width: 200, height: 100 }}
            transform={{ scale: 2, translateX: 0, translateY: 0 }}
            outline={[]}
            selection={null}
            region={null}
            calibration={calibration}
            draftCalibration={null}
            rulerLengthMm={100}
            rulerEditable
            compactHandles
            onRulerLengthCommit={onRulerLengthCommit}
          />,
        );
      });
      const hitArea = host.querySelector<SVGRectElement>('[data-testid="ruler-length-hit-area"]');
      expect(hitArea).not.toBeNull();
      expect(Number(hitArea!.getAttribute("height")) * 2).toBeGreaterThanOrEqual(44);
      const label = host.querySelector<SVGGElement>('[data-testid="ruler-length-label"]')!;
      const touchEvent = (type: string, x: number, y: number) => {
        const event = new MouseEvent(type, { bubbles: true, clientX: x, clientY: y });
        Object.defineProperty(event, "pointerType", { value: "touch" });
        Object.defineProperty(event, "pointerId", { value: 7 });
        return event;
      };
      // Dragging across the label should not trigger the inline editor.
      await React.act(async () => {
        label.dispatchEvent(touchEvent("pointerdown", 50, 50));
        label.dispatchEvent(touchEvent("pointerup", 80, 50));
      });
      expect(document.querySelector('[data-testid="ruler-length-inline-editor"]')).toBeNull();
      // A clean touch tap opens a 44 px tall editor.
      await React.act(async () => {
        label.dispatchEvent(touchEvent("pointerdown", 50, 50));
        label.dispatchEvent(touchEvent("pointerup", 52, 51));
      });
      const editor = document.querySelector<HTMLElement>('[data-testid="ruler-length-inline-editor"]');
      expect(editor).not.toBeNull();
      expect(editor!.style.height).toBe("44px");
      const input = document.querySelector<HTMLInputElement>('[data-testid="ruler-length-inline-input"]')!;
      await React.act(async () => {
        input.value = "42.5";
        input.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true }));
      });
      expect(onRulerLengthCommit).toHaveBeenCalledWith(42.5);
    } finally {
      React.act(() => root.unmount());
      host.remove();
      vi.unstubAllGlobals();
    }
  });

  it("shows only the first X before the pointer supplies a preview endpoint", () => {
    const markup = renderRuler({ draft: { startX: 10, startY: 20 } });

    expect(count(markup, 'data-testid="ruler-marker"')).toBe(1);
    expect(markup).not.toContain('data-testid="ruler-line"');
    expect(markup).not.toContain('data-testid="ruler-length-label"');
  });

  it("renders a separate point-to-point measurement in physical units", () => {
    const markup = renderRuler({
      completed: calibration,
      measurement: {
        start: { x: 20, y: 30 },
        end: { x: 80, y: 30 },
      },
      measurementMmPerPx: 0.5,
    });

    expect(markup).toContain('data-testid="ruler-overlay"');
    expect(markup).toContain('data-testid="measurement-overlay"');
    expect(count(markup, 'data-testid="measurement-marker"')).toBe(2);
    expect(markup).toContain('data-testid="measurement-line"');
    expect(markup).toContain('data-testid="measurement-length-label"');
    expect(markup).toContain("30 mm");
    expect(markup).toContain("stroke-cyan-500");
  });

  it("previews the measurement from its first point without scale handles", () => {
    const markup = renderRuler({
      measurement: { start: { x: 10, y: 10 }, end: null },
      measurementPreview: { x: 40, y: 50 },
      measurementMmPerPx: 0.2,
    });

    expect(markup).toContain('data-measurement-preview="true"');
    expect(markup).toContain('stroke-dasharray="6 4"');
    expect(markup).toContain("10 mm");
    expect(markup).not.toContain("data-ruler-handle");
  });

  it("renders four numbered, editable perspective corners as a closed quad", () => {
    const markup = renderRuler({
      perspectivePoints: [
        { x: 10, y: 10 },
        { x: 190, y: 12 },
        { x: 188, y: 90 },
        { x: 12, y: 88 },
      ],
      perspectiveEditable: true,
    });

    expect(count(markup, 'data-testid="perspective-marker"')).toBe(4);
    expect(count(markup, "data-perspective-handle=")).toBe(4);
    expect(markup).toContain('data-testid="perspective-outline"');
    expect(markup).toContain("L 12 88 Z");
  });

  it("previews the next manual perspective edge at the pointer", () => {
    const markup = renderRuler({
      perspectivePoints: [
        { x: 10, y: 10 },
        { x: 190, y: 12 },
      ],
      perspectiveEditable: true,
      perspectivePreview: { x: 180, y: 90 },
    });

    expect(markup).toContain('data-perspective-preview="true"');
    expect(markup).toContain("L 180 90");
  });
});

it("marks estimated-edge regions without obscuring the photo or intercepting editing", () => {
  const markup = renderRuler({ estimatedEdgeRegions: [[{ x: 10, y: 20 }, { x: 30, y: 20 }, { x: 30, y: 50 }]] });
  expect(markup).toContain('data-testid="estimated-edge-region"');
  expect(markup).toContain('pointer-events-none stroke-amber-600');
  expect(markup).toContain('Estimated edge area: review the contour hidden by the measurement aid.');
  expect(markup).toContain('fill="none"');
});
