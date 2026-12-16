import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import { PanelLeftClose, PanelLeftOpen, PanelRightClose, PanelRightOpen } from "lucide-react";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import { canHandleCanvasShortcut } from "@/lib/canvas-keyboard";
import { useWorkspaceViewport } from "@/hooks/use-workspace-viewport";
import { MobileWorkspaceActionsContext } from "./mobile-workspace-actions";
import { CanvasReturnButton } from "./canvas-return-button";
import { CollapsedPanelRail } from "./collapsed-panel-rail";

/** Objects and properties have stable homes. Mobile sheets are siblings of the
 * canvas: resizing or opening a sheet never remounts or transforms the canvas. */
export function InspectorWorkspace({ panel, canvas, inspector, panelOpen, onPanelOpenChange, controlsRequest, inspectorRequest, header, toolbar, canvasEditingMode, panelTitle = "Workflow", mobileActions }: {
  panel: ReactNode; canvas: ReactNode; inspector: ReactNode; header?: ReactNode; toolbar?: ReactNode;
  panelOpen: boolean; onPanelOpenChange: (open: boolean) => void;
  panelTitle?: string;
  controlsRequest?: unknown;
  inspectorRequest: number; canvasEditingMode?: string;
  mobileActions?: ReactNode;
}): JSX.Element {
  const { width, height, availableHeight, phone } = useWorkspaceViewport();
  const compact = width < 1100;
  const landscapeSide = phone && width >= 560 && width > height;
  const [compactPane, setCompactPane] = useState<"objects" | "properties" | null>(null);
  const [rightOpen, setRightOpen] = useState(true);
  const previousPanelOpen = useRef(panelOpen);
  useEffect(() => {
    if (previousPanelOpen.current !== panelOpen) setCompactPane(pane => panelOpen ? "objects" : pane === "objects" ? null : pane);
    previousPanelOpen.current = panelOpen;
  }, [panelOpen]);
  // Back to Canvas closes a compact sheet without changing the desktop
  // preference. A fresh request must reopen it even when panelOpen is true.
  useEffect(() => { if (controlsRequest) setCompactPane("objects"); }, [controlsRequest]);
  useEffect(() => { if (inspectorRequest) { setRightOpen(true); setCompactPane("properties"); } }, [inspectorRequest]);
  useEffect(() => { if (canvasEditingMode && canvasEditingMode !== "placement") setCompactPane(null); }, [canvasEditingMode]);
  const leftVisible = compact ? compactPane === "objects" : panelOpen;
  const rightVisible = compact ? compactPane === "properties" : rightOpen;
  useEffect(() => {
    const focused = document.activeElement;
    if (focused instanceof HTMLElement && focused.closest('[hidden], [inert]')) focused.blur();
  }, [leftVisible, rightVisible, phone]);
  useEffect(() => {
    if (!phone || !rightVisible || !inspectorRequest) return;
    const inspector = document.getElementById("objects-panel");
    const scroll = inspector?.querySelector<HTMLElement>('[data-testid="inspector-scroll"]');
    if (scroll) scroll.scrollTop = 0;
    inspector?.querySelector<HTMLElement>('[data-testid="inspector-properties-header"] h3')?.focus({ preventScroll: true });
  }, [phone, rightVisible, inspectorRequest]);
  const showLeftRestore = !compact && !leftVisible;
  const showRightRestore = !compact && !rightVisible;
  const toggleLeft = useCallback(() => {
    if (compact) setCompactPane(pane => pane === "objects" ? null : "objects");
    else onPanelOpenChange(!panelOpen);
  }, [compact, onPanelOpenChange, panelOpen]);
  useEffect(() => {
    if (phone) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== "[" || event.metaKey || event.ctrlKey || event.altKey || !canHandleCanvasShortcut(event)) return;
      event.preventDefault();
      toggleLeft();
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [phone, toggleLeft]);
  const toggleRight = () => { if (compact) setCompactPane(rightVisible ? null : "properties"); else setRightOpen(!rightOpen); };
  const collapseClass = "absolute right-1 top-1 z-40 h-11 w-11";
  return <MobileWorkspaceActionsContext.Provider value={phone ? { toggleWorkflow: toggleLeft, showCanvas: () => setCompactPane(null) } : null}>
    <div className={cn("flex h-full min-h-0 flex-col", phone && "compact-canvas")} style={{ maxHeight: Math.max(120, availableHeight - 56) }} data-testid="inspector-workspace">
      {header && <div className={cn("shrink-0 border-b bg-background", phone && "hidden")}>{header}</div>}
      <div className="relative grid min-h-0 flex-1" style={{ gridTemplateColumns: `${!phone && leftVisible ? "min(280px, max(0px, calc(100% - 480px)))" : showLeftRestore ? "32px" : "0px"} minmax(0,1fr) ${!phone && rightVisible ? "min(340px, max(0px, calc(100% - 480px)))" : showRightRestore ? "32px" : "0px"}` }}>
        <div id="workflow-panel" hidden={!leftVisible} data-testid="desktop-workspace-controls" aria-label={`Design ${panelTitle.toLowerCase()}`}
          className={cn("relative min-h-0 min-w-0 overflow-hidden border-r bg-background", leftVisible && "flex flex-col", phone && "absolute inset-y-0 left-0 z-40 w-[min(320px,calc(100%-48px))] shadow-xl")}>
          {compact && <div className="shrink-0 border-b bg-background p-3"><CanvasReturnButton onClick={toggleLeft} /></div>}
          <div className="min-h-0 flex-1 overflow-hidden">{panel}</div>
          {!compact && <Button variant="ghost" size="icon" className={collapseClass} title={`Collapse ${panelTitle.toLowerCase()} panel ([)`} aria-label={`Collapse ${panelTitle.toLowerCase()} panel`} aria-controls="workflow-panel" onClick={toggleLeft}><PanelLeftClose /></Button>}
        </div>
        {showLeftRestore && <CollapsedPanelRail label={panelTitle} side="left" controls="workflow-panel" onExpand={toggleLeft} className="col-start-1 row-start-1" testId="workflow-restore-rail" />}
        <div className="col-start-2 flex min-h-0 min-w-0 flex-col overflow-hidden">
          {toolbar && <div className="flex min-h-11 shrink-0 items-center border-b bg-background px-1" aria-label="Editing tools">{toolbar}</div>}
          <div className={cn("flex min-h-0 flex-1", landscapeSide ? "flex-row" : "flex-col")}>
          <div className="relative min-h-0 min-w-0 flex-1 overflow-hidden" data-testid="inspector-workspace-canvas">
            {canvas}
          </div>
          {phone && mobileActions && <div className={cn("mobile-workspace-actions shrink-0 overflow-y-auto border-t bg-background p-2", landscapeSide && "w-60 border-l border-t-0")} data-testid="mobile-workspace-actions">{mobileActions}</div>}
          </div>
        </div>
        {showRightRestore && <CollapsedPanelRail label="Properties" side="right" controls="objects-panel" onExpand={toggleRight} className="col-start-3 row-start-1" testId="properties-restore-rail" />}
        <div id="objects-panel" hidden={!rightVisible} className={cn("relative min-h-0 min-w-0 overflow-hidden border-l bg-background", rightVisible && "flex flex-col", phone ? "absolute inset-x-0 bottom-0 top-0 z-40 rounded-t-xl border-t shadow-xl" : "col-start-3")}>
          {compact && <div className="shrink-0 border-b bg-background p-3"><CanvasReturnButton onClick={toggleRight} /></div>}
          <div className="min-h-0 flex-1 overflow-hidden">{inspector}</div>
          {!compact && <Button variant="ghost" size="icon" className={collapseClass} aria-label="Collapse properties panel" aria-controls="objects-panel" onClick={toggleRight}><PanelRightClose /></Button>}
        </div>
      </div>
      {compact && (!phone || !mobileActions) && <nav className="flex shrink-0 border-t bg-background px-2 pb-[env(safe-area-inset-bottom)]" aria-label="Editor panels">
        <Button variant={leftVisible ? "secondary" : "ghost"} className="h-11 flex-1 gap-2" aria-expanded={leftVisible} aria-controls="workflow-panel" onClick={toggleLeft}><PanelLeftOpen className="h-4 w-4" />{panelTitle}</Button>
        <Button variant={rightVisible ? "secondary" : "ghost"} className="h-11 flex-1 gap-2" aria-expanded={rightVisible} aria-controls="objects-panel" onClick={toggleRight}><PanelRightOpen className="h-4 w-4" />All properties</Button>
      </nav>}
    </div>
  </MobileWorkspaceActionsContext.Provider>;
}
