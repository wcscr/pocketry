import { useCallback, useEffect, useMemo } from "react";
import { defaultPocketFloorThicknessMm, type CutoutPlacement } from "@shared/gridfinity/cutout";
import { hasBorderConnection } from "@shared/gridfinity/validate";
import { standardCellSpan } from "@shared/gridfinity/standard";
import { AlertDialog, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogHeader, AlertDialogTitle } from "@/components/ui/alert-dialog";
import { Button } from "@/components/ui/button";
import { useToast } from "@/hooks/use-toast";
import { autoArrangeLayout, autoPlaceFresh, autoPlaceIncremental, type AutoPlaceResult } from "@/lib/gridfinity/autoplace";
import { INITIAL_BIN_SPEC, useBin } from "@/state/bin-store";
import { useShapeLibrary } from "@/state/shape-library";

/** The page mounts this only after restoring the intended destination. Leave
 * arrivals in the recoverable queue and out of autosave until a choice is made. */
export function PendingTracePlacement({ keepBinSize }: { keepBinSize: boolean }) {
  const { spec, cutouts, fingerHoles, history, dispatch } = useBin();
  const library = useShapeLibrary();
  const { toast } = useToast();
  const plan = useMemo(() => {
    const shapes = library.shapes.filter(shape => library.pendingIds.includes(shape.id)
      && !cutouts.some(cutout => cutout.shapeId === shape.id));
    if (!shapes.length) return null;

    const shapesById = new Map(library.shapes.map(shape => [shape.id, shape]));
    const options = { spec, lip: spec.lip, gridPitch: spec.gridPitch, gridX: spec.gridX, gridY: spec.gridY,
      existing: cutouts, shapesById, placements: library.pendingPlacements };
    const current = autoPlaceIncremental(shapes, { ...options, keepBinSize: true });
    const rectangularGrid = !spec.arbitrarySizeMm && spec.footprint.kind === "rectangle";
    const ask = current.overflow && rectangularGrid && !hasBorderConnection(spec, cutouts, shapesById);
    // Preserve fresh-bin sizing for an unlocked empty bin. Never replace a
    // custom footprint or an exact millimeter size with a rectangular grid.
    const fresh = !cutouts.length && !fingerHoles.length && rectangularGrid && !keepBinSize
      && spec.gridX === INITIAL_BIN_SPEC.gridX && spec.gridY === INITIAL_BIN_SPEC.gridY
      && spec.gridPitch === INITIAL_BIN_SPEC.gridPitch;
    const placed = fresh ? autoPlaceFresh(shapes, spec.lip, spec.gridPitch, library.pendingPlacements, spec)
      : ask ? autoPlaceIncremental(shapes, options) : current;
    const withDepth = (cutout: CutoutPlacement): CutoutPlacement => {
      const chosen = library.pendingDepths[cutout.shapeId];
      const colored = { ...cutout, colorFloorAxis: "insertion" as const };
      if (library.pendingPlacements[cutout.shapeId]?.role === "hole") return { ...colored, role: "hole",
        depth: { mode: "through" }, cornerRoundMm: 0, topFilletMm: 0, bottomFilletMm: 0 };
      return { ...colored, depth: !chosen || chosen.mode === "unset" || chosen.mode === "to-floor"
        ? { mode: "remaining", floorThicknessMm: defaultPocketFloorThicknessMm(spec) } : chosen };
    };
    const layout = (result: AutoPlaceResult) => ({ ...result, cutouts: [...cutouts, ...result.cutouts.map(withDepth)] });
    const original = layout(placed);
    // Repacking is opt-in. A retained hole must already have its role when
    // arranging so it moves with the pocket it intersects.
    let arrange: AutoPlaceResult | null = null;
    if (ask && ![...cutouts, ...fingerHoles].some(item => item.placementGroup)) {
      const pack = (fixed: boolean) => autoArrangeLayout(original.cutouts, shapesById, spec.lip,
        spec.gridPitch, fingerHoles, spec, fixed ? spec : undefined, "rectangle");
      const sameSize = pack(true);
      if (sameSize && !sameSize.overflow) arrange = sameSize;
      else {
        const packed = pack(false);
        const multiple = original.cutouts.filter(item => item.role !== "hole").length > 1;
        if (packed && !packed.overflow && (placed.overflow || multiple
          || packed.gridX * packed.gridY < placed.gridX * placed.gridY)) arrange = packed;
      }
    }
    return { shapes, ask, original, arrange, manual: ask ? layout(current) : null };
  }, [library, spec, cutouts, fingerHoles, keepBinSize]);

  const place = useCallback((result: AutoPlaceResult) => {
    if (!library.consumePending().length) return;
    const selected = result.cutouts.find(item => library.pendingIds.includes(item.shapeId) && item.role !== "hole");
    // Solid fill, new objects and any approved change to the existing layout
    // belong to the same history entry.
    dispatch({ type: "REPLACE_LAYOUT", gridX: result.gridX, gridY: result.gridY, cutouts: result.cutouts,
      specPatch: { fill: "solid" }, historyLabel: library.pendingIds.length === 1 ? "Add tool pocket" : "Add traced objects" });
    if (selected) dispatch({ type: "SELECT_CUTOUT", id: selected.id });
    if (result.overflow) toast({
      title: "Tool does not fit",
      description: spec.arbitrarySizeMm ? "The bin size is fixed. Edit the millimeter dimensions or use Fit bin to contents."
        : "Move the highlighted tools or adjust the bin size.", variant: "destructive",
    });
  }, [library, spec.arbitrarySizeMm, dispatch, toast]);

  useEffect(() => {
    if (!plan) library.consumePending();
    else if (!plan.ask) place(plan.original);
  }, [plan, library, place]);

  if (!plan?.manual) return null;
  const { original, arrange, manual, shapes } = plan;
  // A trace redirected from another project can share geometry with this
  // project's undo or redo history. Cancel only the incoming copy.
  const cancel = () => shapes.forEach(shape => library.removeShape(shape.id, {
    keepGeometry: history.stack.some(entry => entry.doc.cutouts.some(item => item.shapeId === shape.id)),
  }));
  const size = ({ gridX, gridY }: Pick<AutoPlaceResult, "gridX" | "gridY">) =>
    `${standardCellSpan(gridX, spec.gridPitch)} × ${standardCellSpan(gridY, spec.gridPitch)}`;
  const fits = !original.overflow || !!arrange;
  return <AlertDialog open onOpenChange={open => { if (!open) cancel(); }}>
    <AlertDialogContent className="max-w-md">
      <AlertDialogHeader>
        <AlertDialogTitle>{fits ? "Make room for the new trace?" : "Trace is too large"}</AlertDialogTitle>
        <AlertDialogDescription>
          The trace doesn’t fit the current {size(spec)} cell layout.
          {keepBinSize && " “Keep bin size fixed” is on. A resize applies only this once."}
          {!fits && " No available layout fits. Check the scale in Trace."}
          {arrange && " Arranging can move and rotate all pockets, including those traced together."}
          {arrange && fingerHoles.length > 0 && " Finger access stays in place."}
        </AlertDialogDescription>
      </AlertDialogHeader>
      <div className="grid gap-2">
        {arrange && <Button className="h-auto min-h-11 whitespace-normal" onClick={() => place(arrange)} data-testid="trace-arrange">
          {size(arrange) === size(spec) ? "Arrange in current bin" : `Resize & arrange · ${size(arrange)}`}
        </Button>}
        {!original.overflow && <Button className="h-auto min-h-11 whitespace-normal" variant={arrange ? "outline" : "default"}
          onClick={() => place(original)} data-testid="trace-resize">
          {arrange ? "Resize & keep layout" : "Resize & arrange"} · {size(original)}
        </Button>}
        <Button className="h-auto min-h-11 whitespace-normal" variant="outline" onClick={() => place(manual)} data-testid="trace-keep-size">
          Keep size & adjust manually
        </Button>
        <AlertDialogCancel className="mt-0 min-h-11">Cancel</AlertDialogCancel>
      </div>
    </AlertDialogContent>
  </AlertDialog>;
}
