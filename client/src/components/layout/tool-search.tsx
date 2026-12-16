import { useEffect, useState } from "react";
import { Button } from "@/components/ui/button";
import { Command, CommandInput, CommandItem, CommandList } from "@/components/ui/command";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog";
import { canHandleCanvasShortcut } from "@/lib/canvas-keyboard";
import { useExperimentalFeatures } from "@/state/experimental-features";
import { usePanelState } from "./panel-context";
import { useAppRoute } from "./app-routes";
import { findTools, resolveTool, type Destination } from "./tool-index";

export function ToolSearch() {
  const { dialogs, dialogFocus, searchContext, setSearchTarget } = usePanelState();
  const { setSettingsOpen } = useExperimentalFeatures();
  const route = useAppRoute();
  const workspace = route === "trace" ? "Trace" : route === "bin" || route === "fixture" ? "Bin" : undefined;
  const visit = dialogs.layer?.kind === "search" ? dialogs.layer : null;
  const [query, setQuery] = useState("");
  const [pending, setPending] = useState<Destination>();
  useEffect(() => {
    if (!visit) { setPending(undefined); setQuery(""); }
  }, [visit]);

  useEffect(() => {
    const pressed = new Set<number>();
    const down = (event: PointerEvent) => pressed.add(event.pointerId);
    const up = (event: PointerEvent) => pressed.delete(event.pointerId);
    const reset = () => pressed.clear();
    const keydown = (event: KeyboardEvent) => {
      if (pressed.size || event.repeat || event.shiftKey || event.altKey || !(event.ctrlKey || event.metaKey)
        || event.key.toLowerCase() !== "k" || !canHandleCanvasShortcut(event)) return;
      event.preventDefault();
      dialogs.present("search", document.activeElement instanceof HTMLElement ? document.activeElement : null);
    };
    window.addEventListener("pointerdown", down, true);
    window.addEventListener("pointercancel", up, true);
    window.addEventListener("pointerup", up, true);
    window.addEventListener("blur", reset);
    window.addEventListener("keydown", keydown);
    return () => {
      window.removeEventListener("pointerdown", down, true);
      window.removeEventListener("pointercancel", up, true);
      window.removeEventListener("pointerup", up, true);
      window.removeEventListener("blur", reset);
      window.removeEventListener("keydown", keydown);
    };
  }, [dialogs.present]);

  if (!visit) return null;
  const results = findTools(query, workspace, searchContext);
  function go(item: Destination) {
    if (!visit) return;
    const { area } = item;
    if (area === "Library") {
      dialogs.present("library", visit.opener);
      if (item.focus) highlightTool(item.focus);
    } else if (area === "App settings") {
      dialogFocus.remember(visit.opener);
      dialogs.finish(undefined, false);
      setSettingsOpen(true);
      if (item.focus) highlightTool(item.focus);
    } else {
      setSearchTarget(item);
      dialogs.finish(area === workspace ? undefined : area === "Bin" ? "/bin" : "/", false);
    }
  }
  return <Dialog open onOpenChange={open => { if (!open) dialogs.finish(); }}>
    <DialogContent className="flex h-[min(32rem,85dvh)] flex-col gap-2 overflow-hidden p-0 max-sm:h-dvh max-sm:w-full"
      onCloseAutoFocus={event => event.preventDefault()}>
      <DialogTitle className="px-4 pb-1 pr-14 pt-4 text-base">Find tools and settings</DialogTitle>
      <DialogDescription className="sr-only">Search by name or task. Use the arrow keys and Enter.</DialogDescription>
      {pending ? <div className="space-y-4 overflow-y-auto px-4 pb-4">
        <p className="text-sm">Switch to {pending.area} to find {pending.label}?</p>
        <div className="flex flex-wrap gap-2">
          <Button variant="outline" autoFocus onClick={() => setPending(undefined)}>Back to search</Button>
          <Button onClick={() => go(pending)}>Go to {pending.area}</Button>
        </div>
      </div> :
      <Command label="Find tools and settings" shouldFilter={false} loop className="min-h-0 flex-1">
        <CommandInput autoFocus className="min-h-11 text-base" placeholder="Try magnets or too tight" value={query} onValueChange={setQuery} />
        <CommandList className="min-h-0 max-h-none flex-1 p-2">
          {!results.length && <p role="status" className="p-3 text-sm">No matches. Try a tool name or a shorter phrase.</p>}
          {results.map(item => {
            const cross = (item.area === "Bin" || item.area === "Trace") && item.area !== workspace;
            const hint = cross ? item.hint : resolveTool(item, searchContext).hint;
            return <CommandItem key={item.label} value={item.label} className="min-h-11 cursor-pointer flex-col items-start gap-0.5 py-2"
              onSelect={() => cross ? setPending(item) : go(item)}>
              <span className="font-medium">{item.label}</span>
              <span className="text-xs text-muted-foreground">{[item.area, item.path].filter(Boolean).join(" → ")}</span>
              {hint && <span className="text-xs">{hint}</span>}
            </CommandItem>;
          })}
        </CommandList>
      </Command>}
    </DialogContent>
  </Dialog>;
}

// A panel, nested disclosure or mobile sheet can mount several frames later.
// Never activate a control to focus it. A new user action cancels this reveal.
export function highlightTool(id: string, section?: string) {
  let frame = 0;
  let attempts = 0;
  const stop = () => {
    cancelAnimationFrame(frame);
    document.removeEventListener("pointerdown", stop, true);
    document.removeEventListener("keydown", stop, true);
  };
  function reveal() {
    const target = document.getElementById(id);
    const group = section ? document.getElementById(section) : null;
    // Two-panel settings render as a property group without a disclosure.
    const control = target === group ? group?.querySelector<HTMLElement>("[data-panel-section-trigger]") ?? group : target;
    const details = control?.closest("details");
    if (details) details.open = true;
    if (!control || control.closest('[hidden],[inert],[aria-hidden="true"]') || control.getClientRects().length === 0) {
      if (++attempts < 120) frame = requestAnimationFrame(reveal);
      else stop();
      return;
    }
    if (attempts++ < 5) { frame = requestAnimationFrame(reveal); return; }
    stop();
    const element = control.matches(":disabled") ? control.parentElement ?? control : control;
    if (element.tabIndex < 0) element.tabIndex = -1;
    element.focus({ preventScroll: true });
    element.scrollIntoView({ block: "nearest", inline: "nearest" });
    element.setAttribute("data-found-tool", "");
    window.setTimeout(() => element.removeAttribute("data-found-tool"), 2200);
  }
  document.addEventListener("pointerdown", stop, true);
  document.addEventListener("keydown", stop, true);
  frame = requestAnimationFrame(reveal);
  return stop;
}
