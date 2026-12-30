import { isExperimentalArtwork } from "@/lib/project/experimental-features";
import { useShapeLibrary } from "@/state/shape-library";
import { placeSurfaceTextOnSurface, surfaceTextObstacles } from "@/lib/gridfinity/surface-text-placement";
import { labelTabSurfaces } from "@shared/gridfinity/label-tab-surfaces";
import { surfaceTextName } from "@shared/gridfinity/surface-text";
import type { ValidationIssue } from "@shared/gridfinity/validate";
import { Button } from "@/components/ui/button";
import { labelRecovery, relocateLabel, type LabelLocation } from "@/lib/gridfinity/label-location";
import { useBin } from "@/state/bin-store";
import { LabelLocationPicker } from "./label-placement-controls";

export function useLabelLocation() {
  const { history, dispatch, spec, cutouts, fingerHoles } = useBin();
  const { shapes } = useShapeLibrary();
  return (id: string, location: LabelLocation) => {
    const surfaceTexts = relocateLabel(history, id, location);
    if (!surfaceTexts) return;
    const index = spec.surfaceTexts.findIndex(label => label.id === id);
    if (location.surface === "bin" && spec.surfaceTexts[index]?.pocket) {
      const target = { ...spec, surfaceTexts: spec.surfaceTexts.filter(label => label.id !== id) };
      surfaceTexts[index] = placeSurfaceTextOnSurface(target, surfaceTexts[index],
        surfaceTextObstacles(target, cutouts, shapes, fingerHoles));
    }
    dispatch({ type: "PATCH_SPEC", patch: { surfaceTexts }, expectedHistory: history,
      historyLabel: location.surface === "bin" && location.restore ? "Restore text to bin surface" : "Move surface text" });
    dispatch({ type: "SELECT_SURFACE_TEXT", id });
  };
}

export function LabelRecovery({ id, includeName = false }: { id: string; includeName?: boolean }): JSX.Element | null {
  const { history, experimentalEditing } = useBin();
  const move = useLabelLocation();
  const recovery = labelRecovery(history, id);
  // A list row already owns the compact location picker.
  if (!recovery || (!includeName && recovery === "choose")) return null;
  const spec = history.stack[history.index].doc.spec;
  const label = spec.surfaceTexts.find(label => label.id === id)!;
  if (!experimentalEditing && isExperimentalArtwork(label)) return null;
  const name = surfaceTextName(label);
  return <div className="col-span-full flex min-w-0 flex-wrap items-center gap-1 px-1 pb-1 text-xs">
    {includeName && <span className="min-w-0 break-words font-medium">{name}</span>}
    {recovery === "restore"
      ? <Button type="button" size="sm" variant="outline" className="text-xs [@media(pointer:coarse)]:min-h-11"
          onClick={() => move(id, { surface: "bin", restore: true })}>Restore to bin surface</Button>
      : <LabelLocationPicker label={"Choose location for " + name} placeholder="Choose location"
          locations={["bin", ...labelTabSurfaces(spec).map(surface => surface.key)]}
          onChange={key => move(id, key === "bin" ? { surface: "bin" } : { surface: "label-tab", key })} />}
  </div>;
}

export function ArtworkFix({ issue }: {issue:ValidationIssue}) {
  const {spec,dispatch}=useBin();
  const label=spec.surfaceTexts.find(l=>l.id===issue.surfaceTextIds?.[0]);
  if (!label) return null;
  const k=issue.artworkFitScale;
  const depth=Math.floor((label.heightMm+(issue.remainingMm??0)-1.2+1e-6)*100)/100;
  const adjust=(patch:Partial<typeof label>)=>dispatch({type:"PATCH_SPEC",
    patch:{surfaceTexts:spec.surfaceTexts.map(l=>l===label?{...label,...patch}:l)},historyLabel:"Adjust artwork"});
  if (issue.remainingMm!==undefined && depth>=0.2) return <Button size="sm" variant="outline"
    onClick={()=>adjust({heightMm:depth})}>Reduce depth to {depth} mm</Button>;
  if (k) return <Button size="sm" variant="outline"
    onClick={()=>adjust(label.widthMm?{widthMm:label.widthMm*k}:{sizeMm:label.sizeMm*k})}>Fit to surface</Button>;
  return null;
}

export function labelIssueActions(issue: ValidationIssue) {
  return issue.severity === "error" && issue.surfaceTextIds?.map(id => <LabelRecovery key={id} id={id} includeName />);
}
