import { useRef, useState } from "react";
import type { Outline, Rect } from "@shared/geometry/types";
import { Button } from "@/components/ui/button";
import { Dialog, DialogClose, DialogContent, DialogDescription, DialogHeader, DialogTitle, DialogTrigger } from "@/components/ui/dialog";
import { useTrace, type TraceState } from "@/state/trace-store";

export type EdgeFocusRequest = Pick<TraceState, "sourceRevision" | "outline"> & {
  mode: "edit" | "pan";
  area?: number;
};

const edges = ["left", "top", "right", "bottom"] as const;
export type CropEdge = typeof edges[number];

function contacts(outline: Outline, box: Rect, margin = 0): Set<CropEdge> {
  const sides = new Set<CropEdge>();
  // Both the region and raw points have already been mapped from the
  // detector's cropped, possibly downsampled frame to source photo pixels.
  for (const { outer } of outline) for (const { x, y } of outer) {
    if (x + margin <= box.x + 1) sides.add("left");
    if (y + margin <= box.y + 1) sides.add("top");
    if (x - margin >= box.x + box.width - 1) sides.add("right");
    if (y - margin >= box.y + box.height - 1) sides.add("bottom");
  }
  return sides;
}

/** Only flag actual detections. Adding material or importing a new shape
 * cannot create a new clipping warning. Moving an edge inward clears it. */
export function selectionContacts({ history, region }: Pick<TraceState, "history" | "region">): CropEdge[] {
  const entry = history.stack[history.index];
  const detected = entry?.detectedRegion;
  if (!detected || !region || !entry.detection || !entry.outline.length ||
      detected.x !== region.x || detected.y !== region.y ||
      detected.width !== region.width || detected.height !== region.height) return [];
  const initial = contacts(entry.detection.rawOutline, region);
  const edited = entry.hasManualEdits && entry.refinementBase
    ? contacts(entry.refinementBase, region, entry.baselineMarginPx) : initial;
  return edges.filter(side => initial.has(side) && edited.has(side));
}

export function TraceReview({ sides, onFocus }: {
  sides: CropEdge[];
  onFocus: (request: EdgeFocusRequest) => void;
}) {
  const { dispatch, estimatedEdgeRegions, outline, sourceRevision, calibration } = useTrace();
  const [area, setArea] = useState<number>();
  const [open, setOpen] = useState(false);
  const [accepted, setAccepted] = useState<Outline>();
  const pending = useRef<EdgeFocusRequest>();
  const crop = sides.length > 0 && accepted !== outline;
  const estimated = estimatedEdgeRegions.length > 0;
  if (!crop && !estimated) return null;
  const focus = (mode: EdgeFocusRequest["mode"]) => {
    pending.current = { mode, outline, sourceRevision, area };
    setOpen(false);
  };
  const title = "Outline touches selection edge";
  return <div role="status" data-testid={estimated ? "estimated-edge-notice" : "crop-notice"}
    className="flex min-w-0 flex-1 flex-wrap items-center justify-between gap-x-1 self-stretch bg-amber-500/10 px-2 text-xs font-medium">
    <span className="min-w-0 flex-1 basis-20 leading-tight">{estimated ? "Estimated edge" : title}</span>
    {estimated && <Dialog open={open} onOpenChange={next => { setOpen(next); if (next) setArea(undefined); }}>
      <DialogTrigger asChild><Button variant="ghost" size="sm" className="h-11 shrink-0 px-2 text-xs">Review edge</Button></DialogTrigger>
      <DialogContent className="max-h-[90dvh] overflow-y-auto" onCloseAutoFocus={event => {
        const request = pending.current;
        pending.current = undefined;
        if (!request || request.outline !== outline || request.sourceRevision !== sourceRevision) return;
        event.preventDefault();
        onFocus(request);
      }}>
        <DialogHeader>
          <DialogTitle>Estimated edge</DialogTitle>
          <DialogDescription>An edge hidden by the measurement aid is estimated. Check the contour in amber against the tool. Move points to adjust it, or retake the photo with the aid fully inside the tool. The amber area remains an estimate after editing.</DialogDescription>
        </DialogHeader>
        {estimatedEdgeRegions.length > 1 && <label className="grid gap-1 text-sm">Area to review
          <select className="h-11 rounded-md border bg-background px-2" value={area ?? ""}
            onChange={event => setArea(event.target.value === "" ? undefined : Number(event.target.value))}>
            <option value="">All areas</option>
            {estimatedEdgeRegions.map((_, index) => <option key={index} value={index}>Area {index + 1}</option>)}
          </select>
        </label>}
        <Button className="min-h-11" onClick={() => focus("pan")}>Show estimated area</Button>
        <Button variant="outline" className="min-h-11" onClick={() => focus("edit")}>Edit this edge</Button>
      </DialogContent>
    </Dialog>}
    {crop && <Dialog>
      <DialogTrigger asChild><Button variant="ghost" size="sm" className="h-11 shrink-0 px-2 text-xs"
        title={title}>Review region</Button></DialogTrigger>
      <DialogContent className="max-h-[90dvh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle>{title}</DialogTitle>
          <DialogDescription>Check the highlighted boundary ({sides.join(", ")}). Part of the tool may be outside the selection. If needed, draw a larger box with space around the whole tool.</DialogDescription>
        </DialogHeader>
        <DialogClose asChild><Button className="min-h-11" disabled={!calibration} onClick={() => dispatch({ type: "SET_MODE", mode: "region" })}>Redraw region</Button></DialogClose>
        <Button variant="outline" className="min-h-11" onClick={() => setAccepted(outline)}>Continue with this outline</Button>
      </DialogContent>
    </Dialog>}
  </div>;
}
