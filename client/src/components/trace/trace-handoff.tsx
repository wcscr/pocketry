import { clearanceSummary } from "@/lib/gridfinity/clearance-summary";
import { useRef } from "react";
import { useLocation } from "wouter";
import { exportScale } from "@/lib/export/scale";
import { traceObjects } from "@/lib/gridfinity/trace-objects";
import { normalizeTracedShapeWithPlacement } from "@/lib/gridfinity/traced-shape";
import { useShapeLibrary, type PendingDestination } from "@/state/shape-library";
import { hasPendingManualCalibration, useTrace } from "@/state/trace-store";
import { useProjectActivity } from "@/state/project-activity";
import { useToast } from "@/hooks/use-toast";

/** Both workspaces copy the current calibrated draft, including its editable
 * curves, separate holes and photo spacing. Each request gets fresh ids. */
export function useQueueTrace() {
  const trace = useTrace();
  const library = useShapeLibrary();
  const { toast } = useToast();
  const scale = exportScale(trace.calibration, trace.imageSize.height);
  const ready = !!scale.mmPerPx && trace.outline.length > 0
    && !trace.pendingAutoCalibration && !hasPendingManualCalibration(trace) && !trace.processing;
  const queueTrace = (target?: PendingDestination) => {
    if (!ready) return false;
    const names = new Set(library.shapes.map(shape => shape.name));
    let number = 1;
    const parts = traceObjects(trace.outline, trace.curves);
    let holeNumber = 1;
    const shapes = parts.map(part => {
      while (names.has(`Tool ${number}`)) number++;
      while (names.has(`Hole ${holeNumber}`)) holeNumber++;
      const name = part.role === "hole" ? `Hole ${holeNumber++}` : `Tool ${number++}`;
      const normalized = normalizeTracedShapeWithPlacement(part.outline, scale, name, part.curves);
      return normalized ? { ...normalized, role: part.role } : null;
    });
    if (shapes.some(shape => !shape)) {
      toast({
        title: "Could not add outline to bin",
        description: "One or more contours are too small or collapsed to form a valid pocket. Adjust the outline or remove tiny contours and try again.",
        variant: "destructive",
      });
      return false;
    }
    for (const entry of shapes) {
      if (!entry) continue;
      const shape = { ...entry.shape, traceMarginMm: trace.margin ?? 0 };
      if (shapes.length > 1) library.addShape(shape, { mode: "to-floor" }, target,
        { batchId: shapes[0]!.shape.id, center: entry.center, ...(entry.role ? { role: entry.role } : {}) });
      else library.addShape(shape, { mode: "to-floor" }, target);
    }
    return true;
  };
  return { ready, queueTrace };
}

/** Navigate only for a handoff started in Trace. */
export function useTraceHandoff(onCanvasInteraction?: () => void) {
  const trace = useQueueTrace();
  const destination = useProjectActivity();
  const [, navigate] = useLocation();
  const adding = useRef(false);
  const ready = trace.ready && destination?.status !== "loading" && destination?.status !== "error";
  const addToBin = () => {
    if (!ready || adding.current) return;
    const target = destination ? { key: destination.destinationKey ?? `project:${destination.activeProjectId}`, name: destination.name ?? "Untitled project" } : undefined;
    if (!trace.queueTrace(target)) return;
    adding.current = true;
    onCanvasInteraction?.();
    navigate("/bin");
  };
  return { ready, addToBin,
    destinationName: destination?.name ?? "Untitled project", destinationStatus: destination?.status };
}

export type TraceHandoff = ReturnType<typeof useTraceHandoff>;

/** Explain the destination and the photo-relative placement without extra choices. */
export function TraceHandoffOptions({ handoff }: { handoff: TraceHandoff }) {
  const { outline, margin } = useTrace();
  return <div className="space-y-1 text-xs text-muted-foreground">
    <p className="truncate" title={handoff.destinationName}>
      {handoff.destinationStatus === "loading" ? "Reading destination…"
        : handoff.destinationStatus === "error" ? "Open Bin to resolve the project storage problem."
        : <>Adding to: {handoff.destinationName}</>}
    </p>
    {!!outline.length && <p>{clearanceSummary({ traceMarginMm: margin ?? 0 }, { clearanceMm: 0, scaleX: 1, scaleY: 1 })}</p>}
    <div className="space-y-1 [@media(max-height:700px)_and_(max-width:1023px)]:sr-only">
      <p>Pockets and holes stay separate and editable in Bin.</p>
      <p>Positions from the photo are preserved, including overlaps.</p>
    </div>
  </div>;
}
