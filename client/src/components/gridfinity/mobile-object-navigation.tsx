import { useEffect } from "react";
import { revealPanelSection } from "@/components/layout/panel-section";
import { useMobileWorkspaceActions } from "@/components/layout/mobile-workspace-actions";
import { Button } from "@/components/ui/button";
import { useMobileObjectTools } from "./mobile-object-tools-context";
import { useSelectionInspector } from "./selection-inspector-context";
import { useBin } from "@/state/bin-store";
import { ObjectName } from "./object-list-controls";

const areas = {
  pocket: { section: "bin-settings-pockets", properties: "pocket-properties" },
  finger: { section: "bin-settings-finger-holes", properties: "finger-access-properties" },
  text: { section: "bin-settings-text", properties: "surface-text-properties" },
};
export type ObjectArea = keyof typeof areas;
export interface ObjectOrigin { kind: ObjectArea; id: string; index: number; top: number }

function rows(kind: ObjectArea) {
  return Array.from(document.getElementById(areas[kind].section)
    ?.querySelectorAll<HTMLButtonElement>(`button[aria-controls="${areas[kind].properties}"]`) ?? []);
}

/** Explicit name activation only. Canvas picks and additive changes stay in place. */
export function useOpenObject() {
  const mobile = useMobileObjectTools();
  const inspector = useSelectionInspector();
  return (kind: ObjectArea, id: string, row: HTMLButtonElement) => {
    inspector?.setTool("properties");
    if (!mobile) return;
    const { section, properties } = areas[kind];
    const top = document.getElementById(section)?.parentElement?.scrollTop ?? 0;
    mobile.origin.current = { kind, id, top, index: rows(kind).indexOf(row) };
    if (inspector) inspector.openInspector();
    else revealPanelSection(section, [], `${properties}-heading`);
  };
}

function restoreList(kind: ObjectArea, origin: ObjectOrigin | null) {
  const section = document.getElementById(areas[kind].section);
  if (!section) return;
  const trigger = section.querySelector<HTMLButtonElement>("[data-panel-section-trigger]");
  if (section.dataset.state === "closed") trigger?.click();
  // Wait for the list and its scroll viewport to be visible again.
  window.requestAnimationFrame(() => {
    if (!section.isConnected || section.closest("[hidden]")) return;
    const scroller = section.parentElement;
    const buttons = rows(kind);
    const previous = origin?.kind === kind ? origin : null;
    const row = previous
      ? buttons.find(button => button.dataset.objectId === previous.id) ?? buttons[Math.min(previous.index, buttons.length - 1)]
      : buttons.find(button => button.getAttribute("aria-pressed") === "true");
    const target = row ?? trigger;
    if (!target || !scroller) return;
    if (previous) scroller.scrollTop = previous.top;
    const rect = target.getBoundingClientRect();
    const bounds = scroller.getBoundingClientRect();
    if (rect.top < bounds.top) scroller.scrollTop += rect.top - bounds.top;
    else if (rect.bottom > bounds.bottom) scroller.scrollTop += rect.bottom - bounds.bottom;
    target.focus({ preventScroll: true });
  });
}

export function MobileBackToObjects({ kind }: { kind: ObjectArea }) {
  const mobile = useMobileObjectTools();
  const workspace = useMobileWorkspaceActions();
  if (!mobile) return null;
  return <Button variant="link" className="min-h-11 shrink-0 px-1 text-xs" onClick={() => {
    workspace?.toggleWorkflow();
    restoreList(kind, mobile.origin.current);
    mobile.origin.current = null;
  }}>Back to objects</Button>;
}

/** If the selected row vanished, the editor can no longer host a Back button. */
export function useRestoreDeletedRow() {
  const mobile = useMobileObjectTools();
  const workspace = useMobileWorkspaceActions();
  const { cutouts, fingerHoles, spec } = useBin();
  useEffect(() => {
    const origin = mobile?.origin.current;
    if (!origin) return;
    const objects = origin.kind === "text" ? spec.surfaceTexts : origin.kind === "finger" ? fingerHoles : cutouts;
    if (objects.some(object => object.id === origin.id)) return;
    mobile.origin.current = null;
    if (workspace && document.getElementById("objects-panel")?.hidden === false) workspace.toggleWorkflow();
    restoreList(origin.kind, origin);
  }, [mobile, workspace, cutouts, fingerHoles, spec.surfaceTexts]);
}

export function MobileObjectHeading({ kind, name }: { kind: ObjectArea; name: string }) {
  return <div className="flex w-full min-w-0 items-center gap-2" tabIndex={-1} id={`${areas[kind].properties}-heading`}>
    <h3 className="min-w-0 flex-1 text-sm font-semibold"><ObjectName name={name} /></h3>
    <MobileBackToObjects kind={kind} />
  </div>;
}

export function objectHeadingId(section: string) {
  const area = Object.values(areas).find(target => target.section === section);
  return area ? `${area.properties}-heading` : undefined;
}
