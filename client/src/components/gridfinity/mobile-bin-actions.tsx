import { simplePocketSize } from "@/lib/gridfinity/basic-shape";
import { clearanceSummary } from "@/lib/gridfinity/clearance-summary";
import { ObjectName } from "./object-list-controls";
import { Fragment, useEffect } from "react";
import { arbitrarySizePatch } from "@shared/gridfinity/bin-size";
import { fingerMagnetDepthHint, refinedFingerDepthLimit, refinedMagnetsActive } from "@shared/gridfinity/refined-magnet-compatibility";
import { hasRigidPocket } from "@shared/gridfinity/rigid-pocket";
import { surfaceTextName } from "@shared/gridfinity/surface-text";
import { MAX_HEIGHT_UNITS } from "@shared/gridfinity/types";
import { SurfaceTextQuickControls, SurfaceTextTransformControls } from "./surface-text-controls";
import { useMobileObjectTools } from "./mobile-object-tools-context";
import { SlidersHorizontal } from "lucide-react";
import { effectiveFingerHoleDepthMm, fingerHoleSizeLimits, pocketName, type DepthSpec } from "@shared/gridfinity/cutout";
import { useBin } from "@/state/bin-store";
import { useShapeLibrary } from "@/state/shape-library";
import { MobileAdjustmentTray } from "@/components/layout/mobile-adjustment-tray";
import { useMobileWorkspaceActions } from "@/components/layout/mobile-workspace-actions";
import { useSelectionInspector } from "./selection-inspector-context";
import { Button } from "@/components/ui/button";
import { LabelledSlider } from "@/components/trace/labelled-slider";

/** Small, live controls use the same reducer and history commits as full settings. */
export function MobileBinActions({ open, onOpenChange, onMore, onExport, onWorkflow }: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onMore: (section: string) => void;
  onExport: () => void;
  onWorkflow?: () => void;
}) {
  const bin = useBin();
  const isJig = !!bin.spec.pegBottom;
  const workspace = useMobileWorkspaceActions();
  const inspector = useSelectionInspector();
  const mobileTools = useMobileObjectTools();
  const text = bin.spec.surfaceTexts.find(item => item.id === bin.selectedSurfaceTextId);
  const { shapes } = useShapeLibrary();
  const cutout = bin.cutouts.find(item => item.id === bin.selectedCutoutId);
  const finger = bin.fingerHoles.find(item => item.id === bin.selectedFingerHoleId);
  const fingerSizeLimits = finger ? fingerHoleSizeLimits(finger, bin.spec) : null;
  const magnetDepthLimit = finger && refinedMagnetsActive(bin.spec) ? refinedFingerDepthLimit(bin.spec, finger) : null;
  const shape = shapes.find(item => item.id === cutout?.shapeId);
  const size = cutout && shape && bin.selection.length === 1 ? simplePocketSize(bin.spec, shape, cutout) : null;
  const selectionTitle = bin.selection.length > 1 ? `${bin.selection.length} objects selected` : text ? surfaceTextName(text) : cutout ? pocketName(cutout, shape) : finger ? finger.name ?? "Finger access" : isJig ? "Fixture" : "Bin";
  const activeTool = mobileTools && mobileTools.tool !== "properties" && bin.editorMode === "placement" && (bin.selection.length > 0 || text) ? mobileTools.tool : null;
  const canvasTool = activeTool === "translate" || activeTool === "rotate";
  const toolTitle = `${activeTool === "translate" ? "Move" : activeTool === "rotate" ? "Rotate" : activeTool === "arrange" ? "Arrange" : "Link"} · ${selectionTitle}`;
  // Choosing an on-canvas tool must not shrink the canvas. Numeric values are
  // opt-in each time; Arrange and Link still need their command controls.
  useEffect(() => { onOpenChange(false); }, [activeTool, onOpenChange]);
  const resetTool = () => { if (mobileTools?.tool !== "properties") mobileTools?.setTool("properties"); };
  const openProperties = () => {
    onOpenChange(false);
    if (mobileTools) mobileTools.origin.current = null;
    if (!bin.selection.length && !text && (workspace || onWorkflow)) {
      resetTool();
      (workspace?.toggleWorkflow ?? onWorkflow)?.();
      return;
    }
    mobileTools?.setTool("properties");
    if (inspector && (bin.selection.length || text)) { inspector.setTool("properties"); inspector.openInspector(); }
    else onMore(text ? "bin-settings-text" : cutout ? "bin-settings-pockets" : finger ? "bin-settings-finger-holes" : "bin-settings-size");
  };
  const depth = cutout?.split ? cutout.split.depths[bin.selectedPocketSection] : cutout?.depth;
  const updateDepth = (next: DepthSpec, transient: boolean) => {
    if (!cutout) return;
    const depths = cutout.split ? [...cutout.split.depths] as [DepthSpec, DepthSpec] : null;
    if (depths) depths[bin.selectedPocketSection] = next;
    bin.dispatch({ type: "UPDATE_CUTOUT", id: cutout.id,
      patch: cutout.split && depths ? { split: { ...cutout.split, depths } } : { depth: next },
      transient, historyLabel: cutout.split ? "Change section depth" : cutout.role === "hole" ? "Change kept depth" : "Change pocket depth" });
  };
  const updateFingerDepth = (depthMm: number, transient: boolean) => {
    if (!finger) return;
    bin.dispatch({
      type: "UPDATE_FINGER_HOLE",
      id: finger.id,
      patch: { depthMm, kind: finger.kind === "scoop" ? "deep-scoop" : finger.kind },
      transient,
      historyLabel: "Change finger access depth",
    });
  };
  const updateClearance = (clearanceMm: number, transient: boolean) => {
    if (cutout) bin.dispatch({ type: "UPDATE_CUTOUT", id: cutout.id, patch: { clearanceMm }, transient, historyLabel: cutout.role === "hole" ? "Change hole offset" : "Change pocket clearance" });
  };
  const mm = (value: number) => `${value.toFixed(1)} mm`;
  return <div>
    {!open && (!activeTool || canvasTool) && <p className="mb-1 truncate text-[11px] text-muted-foreground" aria-live="polite"><ObjectName name={activeTool ? toolTitle : selectionTitle} />{!activeTool && size && <span className="block">{size}</span>}</p>}
    {activeTool && (!canvasTool || open) && <MobileAdjustmentTray className="max-h-[200px] [&_input]:text-base" title={toolTitle}
      onClose={() => { if (!canvasTool) resetTool(); onOpenChange(false); }} moreLabel="All settings" onMore={openProperties}>
      {text && (activeTool === "translate" || activeTool === "rotate") ? <SurfaceTextTransformControls mode={activeTool} /> :
        <div ref={mobileTools!.setControls} className="[&_button]:min-h-11 [&_input:not([type=checkbox])]:min-h-11 [&_select]:min-h-11" data-testid="mobile-object-tool-controls" />}
    </MobileAdjustmentTray>}
    {open && !activeTool && <MobileAdjustmentTray title={selectionTitle === "Bin" ? "Adjust bin" : selectionTitle === "Fixture" ? "Adjust fixture" : selectionTitle}
      onClose={() => onOpenChange(false)} moreLabel="All settings" onMore={openProperties}>
      {text ? <SurfaceTextQuickControls /> : bin.selection.length > 1 ? <p className="text-xs">Use All settings to edit geometry and manage groups.</p> : finger && fingerSizeLimits ? <>
        {magnetDepthLimit !== null && <p role="status" className="text-xs">{fingerMagnetDepthHint(magnetDepthLimit)}</p>}
        {(magnetDepthLimit === null || magnetDepthLimit >= 1) && <LabelledSlider id="quick-finger-depth" label="Finger access depth" value={effectiveFingerHoleDepthMm(finger)} min={1} max={Math.min(fingerSizeLimits.depthMm, magnetDepthLimit ?? Infinity)} step={0.5} format={mm} touchTarget onChange={depthMm => updateFingerDepth(depthMm, true)} onCommit={depthMm => updateFingerDepth(depthMm, false)} />}
      </> : cutout?.depthPending ? <p className="text-xs">Depth needed. Choose Set depth beside the bin.</p> : cutout && depth ? <Fragment key={`${cutout.id}-${bin.selectedPocketSection}-${depth.mode}`}>
        {cutout.split && <div className="mb-2 flex gap-2" role="group" aria-label="Section to edit">
          {([0, 1] as const).map(section => <Button key={section} className="min-h-11 flex-1" variant={bin.selectedPocketSection === section ? "secondary" : "outline"}
            aria-pressed={bin.selectedPocketSection === section} onClick={() => bin.dispatch({ type: "SELECT_CUTOUT", id: cutout.id, section })}>Section {section === 0 ? "A" : "B"}</Button>)}
        </div>}
        <div className="grid grid-cols-2 gap-4">
          {depth.mode === "through" ? <p className="text-xs">{cutout.role === "hole" ? hasRigidPocket(cutout) ? "Keeps the original volume. Change kept depth in All settings." : "Keeps material through the bin. Change kept depth in All settings." : "Through pocket. Change depth mode in All settings."}</p> :
            <LabelledSlider id="quick-pocket-depth" label={cutout.role === "hole" ? depth.mode === "remaining" ? "Bottom height" : "Kept depth" : depth.mode === "remaining" ? "Floor thickness" : "Pocket depth"}
              value={depth.mode === "remaining" ? depth.floorThicknessMm : depth.value} min={depth.mode === "remaining" ? 0 : 1}
              max={Math.max(7, bin.spec.heightUnits * 7)} step={0.5} format={mm} touchTarget
              onChange={value => updateDepth(depth.mode === "remaining" ? { ...depth, floorThicknessMm: value } : { mode: "mm", value }, true)}
              onCommit={value => updateDepth(depth.mode === "remaining" ? { ...depth, floorThicknessMm: value } : { mode: "mm", value }, false)} />}
          <LabelledSlider id="quick-pocket-clearance" label={cutout.role === "hole" ? "Hole offset" : "Extra clearance"} value={cutout.clearanceMm} min={-2} max={2} step={0.1} format={mm} touchTarget
            onChange={value => updateClearance(value, true)} onCommit={value => updateClearance(value, false)} />
        </div>
        {shape && <p className="mt-2 text-xs text-muted-foreground">{clearanceSummary(shape, cutout)}</p>}
        {cutout.role === "hole" && <p className="mt-2 text-xs text-muted-foreground">Positive offset keeps more material and reduces the surrounding pocket opening. Negative offset keeps less.</p>}
      </Fragment> : <>
        {isJig ? <LabelledSlider id="quick-bin-height" label="Body thickness" value={bin.spec.heightUnits * 7} min={bin.spec.footprint.kind === "rectangle" ? 2 : 7} max={MAX_HEIGHT_UNITS * 7} step={bin.spec.footprint.kind === "rectangle" ? 0.5 : 3.5} format={mm} touchTarget
          onChange={value => bin.dispatch({ type: "PATCH_SPEC", patch: { ...arbitrarySizePatch(bin.spec), heightUnits: value / 7, ...(value < 7 ? { lip: "none" } : {}) }, transient: true })}
          onCommit={value => bin.dispatch({ type: "PATCH_SPEC", patch: { ...arbitrarySizePatch(bin.spec), heightUnits: value / 7, ...(value < 7 ? { lip: "none" } : {}) } })} /> : <LabelledSlider id="quick-bin-height" label="Bin height" value={bin.spec.heightUnits} min={1} max={MAX_HEIGHT_UNITS} step={0.5} format={value => `${value} units`} touchTarget
          onChange={heightUnits => bin.dispatch({ type: "PATCH_SPEC", patch: { heightUnits }, transient: true })}
          onCommit={heightUnits => bin.dispatch({ type: "PATCH_SPEC", patch: { heightUnits } })} />}
      </>}
    </MobileAdjustmentTray>}
    <div className="flex gap-2">
      {!open && (!activeTool || canvasTool) && <Button variant="outline" className="min-h-11 min-w-0 flex-1 whitespace-normal px-1 text-xs" onClick={openProperties}>All settings</Button>}
      <Button variant="outline" className="min-h-11 min-w-0 flex-1 px-2" onClick={() => {
        workspace?.showCanvas();
        if (activeTool && !canvasTool) { resetTool(); onOpenChange(false); }
        else onOpenChange(!open);
      }} aria-expanded={open || !!activeTool && !canvasTool}>Adjust</Button>
      <Button className="min-h-11 min-w-0 flex-1 px-2" onClick={() => { resetTool(); onExport(); }}>Export</Button>
    </div>
  </div>;
}
