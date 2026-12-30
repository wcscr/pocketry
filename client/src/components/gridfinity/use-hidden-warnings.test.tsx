// @vitest-environment jsdom
import * as React from "react";
import { createRoot } from "react-dom/client";
import { expect, it, vi } from "vitest";
import type { ValidationIssue } from "@shared/gridfinity/validate";
import { isHiddenWarning, useHiddenWarnings } from "./use-hidden-warnings";

const overlap: ValidationIssue = { code: "cutout-overlap", severity: "warning", message: "A and B", cutoutIds: ["a", "b"] };
const size: ValidationIssue = { code: "large-footprint", severity: "warning", message: "Check 293.5 mm" };

it("follows an edited draft through reload and first save, keeping new checks and errors visible", () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  const root = createRoot(document.createElement("div"));
  let visit = Symbol();
  let prefs: ReturnType<typeof useHiddenWarnings>;
  function Probe({ destination }: { destination: string }) {
    prefs = useHiddenWarnings(destination, visit);
    return null;
  }
  function open(destination: string) {
    React.act(() => root.render(<Probe destination={destination} />));
    return prefs;
  }
  try {
    const draft = open("draft:a");
    React.act(() => draft.hide([overlap, size, { ...size, severity: "error" }]));
    expect(open("draft:b").keys.size).toBe(2);
    visit = Symbol();
    open("");
    const loaded = open("draft:b");
    expect(isHiddenWarning({ ...overlap, cutoutIds: ["b", "a"], message: "New name" }, loaded.keys)).toBe(true);
    expect(isHiddenWarning({ ...overlap, cutoutIds: ["c", "a"] }, loaded.keys)).toBe(false);
    expect(isHiddenWarning({ ...size, message: "Check 335.5 mm" }, loaded.keys)).toBe(false);
    expect(isHiddenWarning({ ...size, severity: "error" }, loaded.keys)).toBe(false);
    expect(open("project:first").keys.size).toBe(2);
    visit = Symbol();
    expect(open("draft:c").keys.size).toBe(0);
    expect(open("project:first").keys.size).toBe(2);
    React.act(() => prefs.restoreAll());
    visit = Symbol();
    expect(open("project:first").keys.size).toBe(0);
    const write = vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => { throw new Error("Storage full"); });
    React.act(() => prefs.hide([size]));
    expect(isHiddenWarning(size, open("project:first").keys)).toBe(true);
    write.mockRestore();
  } finally {
    React.act(() => root.unmount());
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
    localStorage.clear();
  }
});
