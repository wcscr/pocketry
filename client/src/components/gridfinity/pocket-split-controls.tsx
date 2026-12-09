import { hasPocketTilt } from "@shared/gridfinity/pocket-orientation";
import type { CutoutPlacement } from "@shared/gridfinity/cutout";
import { ChevronDown } from "lucide-react";
import { Button } from "@/components/ui/button";
import { useBin } from "@/state/bin-store";

/** Split is part of one pocket, so it needs no extra list or placement tools. */
export function PocketSplitControls({ cutout, removeDisabledReason }: { cutout: CutoutPlacement; removeDisabledReason?: string | null }): JSX.Element {
  const { editorMode, dispatch } = useBin();
  const begin = () => {
    dispatch({ type: "SET_VIEW_MODE", viewMode: "2d" });
    dispatch({ type: "SET_EDITOR_MODE", editorMode: "split" });
  };
  return <details className="group/split border-t pt-1 text-xs" data-testid="pocket-split-settings"
    open={!!cutout.split || editorMode === "split" || undefined}>
    <summary className="flex cursor-pointer items-center justify-between gap-2 py-2 font-medium">
      <span>{cutout.role === "hole" ? "Split hole" : "Split pocket"}{cutout.split && <span className="ml-2 text-[10px] font-normal text-muted-foreground">Two sections</span>}</span>
      <ChevronDown className="h-3.5 w-3.5 shrink-0 transition-transform group-open/split:rotate-180" />
    </summary>
    <div className="space-y-2 pb-2" aria-label={cutout.role === "hole" ? "Hole sections" : "Pocket sections"}>
    <div className="flex flex-wrap gap-1">
      <Button type="button" size="sm" variant="outline" onClick={begin} disabled={editorMode === "split" || hasPocketTilt(cutout)} title={hasPocketTilt(cutout) ? "Reset to X–Y plane before drawing the split." : undefined}>
        {cutout.split ? "Redraw split" : cutout.role === "hole" ? "Split hole" : "Split pocket"}
      </Button>
      {cutout.split && <Button type="button" size="sm" variant="ghost" disabled={!!removeDisabledReason}
        title={cutout.role === "hole" ? "Restore the original whole-hole depth" : "Restore the original whole-pocket depth"}
        onClick={() => {
          dispatch({ type: "UPDATE_CUTOUT", id: cutout.id, patch: { split: undefined }, historyLabel: cutout.role === "hole" ? "Remove hole split" : "Remove pocket split" });
          dispatch({ type: "SET_EDITOR_MODE", editorMode: "placement" });
        }}>Remove split</Button>}
      {editorMode === "split" && <Button type="button" size="sm" variant="ghost"
        onClick={() => dispatch({ type: "SET_EDITOR_MODE", editorMode: "placement" })}>Cancel split</Button>}
    </div>
    {removeDisabledReason && <p className="text-muted-foreground">Removing the split restores the original depth. {removeDisabledReason}</p>}
    </div>
  </details>;
}
