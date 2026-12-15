// @vitest-environment jsdom
import * as React from "react";
import { createRoot } from "react-dom/client";
import { expect, it, vi } from "vitest";
import { CanvasWarnings } from "./canvas-warnings";
import type { ValidationIssue } from "@shared/gridfinity/validate";
import { distinctIssues } from "@/lib/gridfinity/issue-settings";

it("shows the active blocker with closed controls, counts objects and avoids announcing every value change", () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  const host = document.createElement("div"); document.body.append(host);
  const root = createRoot(host), reveal = vi.fn();
  const render = (value: number) => {
    const issue: ValidationIssue = { code: "too-deep", severity: "error", message: `Depth ${value} mm exceeds the limit.`, cutoutIds: ["a"] };
    const issues = distinctIssues([issue, { ...issue }, { ...issue, cutoutIds: ["b"] }, { ...issue, severity: "warning", code: "advisory" }]);
    React.act(() => root.render(<CanvasWarnings panelOpen={false} issues={issues} selectedCutoutId="b" selectedFingerHoleId={null}
      issueObjects={issue => issue.cutoutIds?.[0] === "b" ? "Driver" : "Wrench"} onRevealIssue={reveal} />));
  };
  try {
    render(35);
    expect(host.querySelector('[aria-expanded]')?.textContent).toBe("2 errors · 1 warning");
    const active = host.querySelector<HTMLButtonElement>('[data-active-issue="too-deep"]')!;
    expect(active.textContent).toContain("Driver");
    expect(active.textContent).toContain("Edit pocket");
    const announced = host.querySelector('[role="status"]')?.textContent;
    render(36);
    expect(active.textContent).toContain("Depth 36 mm");
    expect(host.querySelector('[role="status"]')?.textContent).toBe(announced);
    React.act(() => active.click());
    expect(reveal).toHaveBeenCalledWith(expect.objectContaining({ cutoutIds: ["b"] }));
  } finally { React.act(() => root.unmount()); host.remove(); vi.unstubAllGlobals(); }
});

it("identifies and selects the label whose fine details may disappear", () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  const host = document.createElement("div"); document.body.append(host);
  const root = createRoot(host), reveal = vi.fn();
  const issue: ValidationIssue = { code: "surface-text-thin-strokes", severity: "warning", message: "Fine detail may disappear.", surfaceTextIds: ["label"] };
  try {
    React.act(() => root.render(<CanvasWarnings issues={[issue]} selectedCutoutId={null} selectedFingerHoleId={null} selectedSurfaceTextId="label" onRevealIssue={reveal} />));
    React.act(() => host.querySelector<HTMLButtonElement>('button[aria-expanded]')!.click());
    const action = host.querySelector<HTMLButtonElement>('[data-issue-code="surface-text-thin-strokes"]')!;
    expect(action.textContent).toContain("Edit text or symbol");
    expect(action.dataset.selected).toBe("true");
    React.act(() => action.click());
    expect(reveal).toHaveBeenCalledWith(issue);
  } finally { React.act(() => root.unmount()); host.remove(); vi.unstubAllGlobals(); }
});

it.each([
  { ids: ["hole"], label: "Edit hole" },
  { ids: ["pocket"], label: "Edit pocket" },
  { ids: ["hole", "pocket"], label: "Show objects · click to switch" },
])("identifies the correct object type for a warning action: $label", ({ ids, label }) => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  const host = document.createElement("div"); document.body.append(host);
  const root = createRoot(host), reveal = vi.fn();
  const issue: ValidationIssue = { code: "through-island", severity: "error", message: "Retained material is detached.", cutoutIds: ids };
  try {
    React.act(() => root.render(<CanvasWarnings issues={[issue]} holeIds={new Set(["hole"])} selectedCutoutId={null} selectedFingerHoleId={null} onRevealIssue={reveal} />));
    React.act(() => host.querySelector<HTMLButtonElement>('button[aria-expanded]')!.click());
    const action = host.querySelector<HTMLButtonElement>('[data-issue-code="through-island"]')!;
    expect(action.textContent).toContain(label);
    React.act(() => action.click());
    expect(reveal).toHaveBeenCalledWith(issue);
  } finally { React.act(() => root.unmount()); host.remove(); vi.unstubAllGlobals(); }
});

it("offers one explicit arrangement action for oversized axes while retaining size settings", () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  const host = document.createElement("div"); document.body.append(host);
  const root = createRoot(host), arrange = vi.fn(), reveal = vi.fn();
  const issues: ValidationIssue[] = ["x", "y"].map(axis => ({ code: "large-footprint", severity: "warning", message: `Large ${axis} dimension` }));
  try {
    React.act(() => root.render(<CanvasWarnings issues={issues} selectedCutoutId={null} selectedFingerHoleId={null} onRevealIssue={reveal} onAutoArrange={arrange} />));
    React.act(() => host.querySelector<HTMLButtonElement>('button[aria-expanded]')!.click());
    expect(arrange).not.toHaveBeenCalled();
    expect(host.querySelectorAll('[data-testid="button-warning-auto-arrange"]')).toHaveLength(1);
    expect(host.textContent).toContain("moves and rotates all pockets and may resize the bin");
    expect(host.textContent).toContain("Undo restores your layout");
    React.act(() => host.querySelector<HTMLButtonElement>('[data-issue-code="large-footprint"]')!.click());
    expect(reveal).toHaveBeenCalledWith(issues[0]);
    expect(arrange).not.toHaveBeenCalled();
    React.act(() => host.querySelector<HTMLButtonElement>('[data-testid="button-warning-auto-arrange"]')!.click());
    expect(arrange).toHaveBeenCalledOnce();
    React.act(() => root.render(<CanvasWarnings issues={[{code:"no-infill-space",severity:"warning",message:"No fill"}]} selectedCutoutId={null} selectedFingerHoleId={null} onRevealIssue={reveal} onAutoArrange={arrange} />));
    expect(host.querySelector('[data-testid="compact-layout-action"]')).toBeNull();
  } finally { React.act(() => root.unmount()); host.remove(); vi.unstubAllGlobals(); }
});

it.each([
  { code: "surface-text-placement", label: "Position text in Layout" },
  { code: "surface-text-needs-tab", label: "Edit label tab" },
])("sends $code label issues to the matching fix", ({ code, label }) => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  const host = document.createElement("div"); document.body.append(host);
  const root = createRoot(host), reveal = vi.fn();
  const issues: ValidationIssue[] = ["a", "b"].map(id => ({ code, severity: "error", message: `Text “${id}” cannot be placed.`, surfaceTextIds: [id] }));
  try {
    React.act(() => root.render(<CanvasWarnings issues={issues} selectedCutoutId={null} selectedFingerHoleId={null} onRevealIssue={reveal} />));
    React.act(() => host.querySelector<HTMLButtonElement>('button[aria-expanded]')!.click());
    const actions = host.querySelectorAll<HTMLButtonElement>(`[data-issue-code="${code}"]`);
    expect(actions).toHaveLength(2);
    expect(actions[1].textContent).toContain(label);
    React.act(() => actions[1].click());
    expect(reveal).toHaveBeenCalledWith(issues[1]);
  } finally { React.act(() => root.unmount()); host.remove(); vi.unstubAllGlobals(); }
});

it("retires resolved blockers and reopens minimized details if the same issue returns", () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  const host = document.createElement("div"); document.body.append(host);
  const root = createRoot(host);
  const render = (...ids: string[]) => React.act(() => root.render(
    <CanvasWarnings panelOpen={false} selectedCutoutId="b" selectedFingerHoleId={null} onRevealIssue={vi.fn()}
      issues={ids.map(id => ({ severity: "error", code: "too-deep", message: "Depth error " + id, cutoutIds: [id] }))} />,
  ));
  try {
    render();
    const live = host.querySelector('[role="status"]')!;
    render("a");
    render("a", "b");
    expect(host.querySelector('[role="status"]')).toBe(live);
    expect(live.textContent).toBe("Depth error b");
    React.act(() => host.querySelector<HTMLButtonElement>('[aria-label="Minimize issue details"]')!.click());
    expect(host.querySelector("[data-active-issue]")).toBeNull();
    render("a");
    expect(live.textContent).toBe("");
    render("a", "b");
    expect(live.textContent).toBe("Depth error b");
    expect(host.querySelector("[data-active-issue]")?.textContent).toContain("Depth error b");
  } finally { React.act(() => root.unmount()); host.remove(); vi.unstubAllGlobals(); }
});
