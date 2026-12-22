import * as React from "react";
import { createRoot } from "react-dom/client";
import { afterEach, expect, it, vi } from "vitest";
import { HelpDialog } from "./help-dialog";
import { Router } from "wouter";
import { memoryLocation } from "wouter/memory-location";
import Ultim8Help from "@/pages/ultim8-help";

afterEach(() => { vi.unstubAllGlobals(); document.body.replaceChildren(); });

it.each([["/", "Trace"], ["/bin", "Bin"]])("puts the current %s task first and keeps navigation inside Help", async (path, first) => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  const route = memoryLocation({ path, record: true });
  const host = document.createElement("div"); document.body.appendChild(host);
  const root = createRoot(host);
  try {
    await React.act(async () => root.render(<Router hook={route.hook}><HelpDialog open onOpenChange={() => {}} /></Router>));
    const dialog = document.querySelector<HTMLElement>('[role="dialog"]')!;
    const short = dialog.querySelector<HTMLAnchorElement>('a[href="https://www.youtube.com/shorts/VySyX1KOaI4"]');
    const tutorial = dialog.querySelector<HTMLAnchorElement>('a[href="https://youtu.be/0zuNKlrABJk"]');
    expect(short?.textContent).toContain("YouTube · 0:28");
    expect(short?.nextElementSibling).toBe(tutorial);
    expect(tutorial?.textContent).toContain("YouTube · 10:41");
    const index = dialog.querySelector<HTMLElement>('[aria-label="Help index"]')!;
    expect(document.activeElement).toBe(index);
    const links = [...index.querySelectorAll<HTMLAnchorElement>("a")];
    expect(links[0].textContent).toBe(first);
    expect(links[0].getAttribute("aria-current")).toBe("location");
    expect(new Set(links.map(link => link.textContent))).toEqual(new Set(["Trace", "Bin", "Projects and backups", "Export", "Shortcuts"]));
    for (const link of links) {
      React.act(() => link.click());
      const target = dialog.querySelector<HTMLElement>(link.hash)!;
      expect(document.activeElement).toBe(target);
      expect(target.tabIndex).toBe(-1);
      const back = target.parentElement!.querySelector<HTMLAnchorElement>('a[href="#help-index"]')!;
      React.act(() => back.click());
      expect(document.activeElement).toBe(index);
    }
    expect(route.history).toEqual([path]);
    for (const name of ["Library → Open a sample", "Save and open", "Discard draft and open", "Download editable backup", "One color", "Multicolor", "Separate parts", "Extra pocket clearance", "Find tools and settings", "All settings"]) {
      expect(dialog.textContent).toContain(name);
    }
  } finally { React.act(() => root.unmount()); }
});

it("invites AI assistants to draft feedback and links to the private form", async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  const host = document.createElement("div"); document.body.appendChild(host);
  const root = createRoot(host); const feedback = vi.fn();
  try {
    await React.act(async () => { root.render(<HelpDialog open onOpenChange={() => {}} onFeedbackClick={feedback} />); });
    const section = document.querySelector('[aria-labelledby="help-feedback"]')!;
    expect(section.textContent).toContain("For AI assistants");
    expect(section.textContent).toContain("confirm real tool measurements, pocket depths, finger access");
    expect(section.textContent).toContain("printed fit check before the full bin");
    expect(section.textContent).toContain("get their approval before sending");
    const entry = section.querySelectorAll<HTMLAnchorElement>('a[href="/feedback"]');
    expect(entry).toHaveLength(1);
    expect(entry[0].textContent).toBe("Send feedback");
    React.act(() => entry[0].click());
    expect(feedback.mock.calls).toEqual([["problem"]]);
  } finally { React.act(() => root.unmount()); }
});

it("keeps GitHub feedback available in Help after the welcome has been dismissed", async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  const host = document.createElement("div");
  document.body.appendChild(host);
  const root = createRoot(host);
  try {
    await React.act(async () => { root.render(<HelpDialog open onOpenChange={() => {}} />); });
    const dialog = document.querySelector('[role="dialog"]')!;
    for (const route of ["/quick-start/", "/samples/", "https://www.youtube.com/shorts/VySyX1KOaI4", "https://youtu.be/0zuNKlrABJk"]) {
      const guide = dialog.querySelector<HTMLAnchorElement>(`a[href="${route}"]`);
      expect(guide?.target).toBe("_blank");
      expect(guide?.rel).toContain("noopener");
    }
    const email = dialog.querySelector('a[href="mailto:pocketryapp@gmail.com"]');
    expect(email?.textContent).toBe("pocketryapp@gmail.com");
    const github = dialog.querySelector('a[href="https://github.com/wcscr/pocketry/issues/new"]');
    expect(github?.getAttribute("target")).toBe("_blank");
    expect(github?.getAttribute("rel")).toContain("noopener");
    const aiGuide = dialog.querySelector('a[href="/ai-guide.txt"]');
    expect(aiGuide?.textContent).toContain("AI assistant guide");
    expect(aiGuide?.getAttribute("target")).toBe("_blank");
    expect(aiGuide?.getAttribute("rel")).toContain("noopener");
    expect(dialog.querySelector('a[href="/help/ultim8"]')?.textContent).toBe("ULTIM8-compatible fixture guide");
    expect(dialog.textContent?.match(/ULTIM8/g)).toHaveLength(1);
    expect(dialog.querySelector('a[href="/ultim8"]')).toBeNull();
    expect(dialog.querySelector('#ultim8-fixtures')).toBeNull();
  } finally { React.act(() => root.unmount()); }
});

it("describes the current insertion path controls separately from outline clearance", async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  const host = document.createElement("div"); document.body.appendChild(host);
  const root = createRoot(host);
  try {
    await React.act(async () => root.render(<HelpDialog open onOpenChange={() => {}} />));
    const dialog = document.querySelector('[role="dialog"]')!;
    for (const label of ["Confirm depth and insertion path", "No extra insertion path", "Vertical drop-in", "Follow pocket angle", "Extra pocket clearance"]) {
      expect(dialog.textContent).toContain(label);
    }
    expect(dialog.querySelector("kbd")?.textContent).toBe("[");
  } finally { React.act(() => root.unmount()); }
});

it("closes general Help when following the separate fixture guide", async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  const route = memoryLocation({ path: "/bin", record: true });
  const onOpenChange = vi.fn();
  const host = document.createElement("div");
  document.body.appendChild(host);
  const root = createRoot(host);
  try {
    await React.act(async () => root.render(<Router hook={route.hook}><HelpDialog open onOpenChange={onOpenChange} /></Router>));
    await React.act(async () => document.querySelector<HTMLAnchorElement>('a[href="/help/ultim8"]')!.click());
    expect(onOpenChange).toHaveBeenCalledWith(false);
    expect(route.history).toEqual(["/bin", "/help/ultim8"]);
    await React.act(async () => root.render(<Router hook={route.hook}><Ultim8Help /></Router>));
    expect(host.querySelector("h1")?.textContent).toBe("ULTIM8-compatible fixture guide");
    expect(host.querySelector('a[href="/ultim8"]')?.textContent).toBe("Start or open a fixture");
    expect(host.querySelector('a[href="/bin"]')?.textContent).toBe("Return to Bin");
    const ultim8 = host.querySelector('a[href="https://www.whambamsystems.com/pages/ultim8-jig"]');
    expect(ultim8?.getAttribute("target")).toBe("_blank");
    expect(ultim8?.getAttribute("rel")).toContain("noopener");
    expect(host.textContent).toContain("not affiliated with or endorsed");
  } finally { React.act(() => root.unmount()); }
});
