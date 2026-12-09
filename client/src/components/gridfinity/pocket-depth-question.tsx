import { useEffect, useId, useRef, useState, type ReactNode } from "react";
import { useLocation } from "wouter";
import { refinedMagnetPocketConflict, refinedMagnetsActive, THROUGH_MAGNET_CONFLICT, THROUGH_MAGNET_HINT } from "@shared/gridfinity/refined-magnet-compatibility";
import { defaultPocketFloorThicknessMm, pocketName, resolvePocketDepth, type DepthSpec } from "@shared/gridfinity/cutout";
import type { BinSpec } from "@shared/gridfinity/types";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { useBin, type PendingPocketDepthDraft } from "@/state/bin-store";
import { useShapeLibrary } from "@/state/shape-library";
import { useTrace } from "@/state/trace-store";
import { usePanelState } from "@/components/layout/panel-context";
import { useMobileWorkspaceActions } from "@/components/layout/mobile-workspace-actions";
import { useIsMobile } from "@/hooks/use-mobile";

const EMPTY_DRAFT: PendingPocketDepthDraft = { value: "", mode: "mm", all: false };

/** Resolve a saved pocket without committing draft input to geometry/history. */
export function PocketDepthQuestion({ spec, name, count = 1, throughMagnetConflict, draft, onDraftChange, onSave, onLater, onEditBinHeight }: {
  spec: BinSpec;
  name: string;
  count?: number;
  throughMagnetConflict?: string | null;
  draft: PendingPocketDepthDraft;
  onDraftChange: (draft: PendingPocketDepthDraft) => void;
  onSave: (depth: DepthSpec, all: boolean) => void;
  onLater?: () => void;
  onEditBinHeight?: () => void;
}) {
  const guidanceId = useId();
  const { value, mode, all } = draft;
  const throughDisabledReason = refinedMagnetsActive(spec) ? throughMagnetConflict : null;
  const depth = Number(value.trim().replace(",", "."));
  const floor = defaultPocketFloorThicknessMm(spec);
  const top = resolvePocketDepth(spec, { mode: "through" }).infillTopZ;
  const maximum = Math.min(120, Math.floor((top - floor) * 10) / 10);
  const valid = mode === "through" ? !throughDisabledReason : (mode === "remaining" ? maximum > 0
    : value.trim() !== "" && Number.isFinite(depth) && depth >= 1 && depth <= maximum);
  const needsHeight = mode !== "through" && (maximum < 1
    || mode === "mm" && Number.isFinite(depth) && depth > maximum && depth <= 120);
  const chosen: DepthSpec = mode === "mm" ? { mode, value: depth }
    : mode === "remaining" ? { mode, floorThicknessMm: floor } : { mode };
  const fraction = mode === "through" ? 1 : mode === "remaining" ? Math.max(0, maximum / top)
    : valid ? depth / top : 0.45;
  return <form className="space-y-2" onSubmit={event => { event.preventDefault(); if (valid) onSave(chosen, all); }}>
    <div>
      <h2 className="text-sm font-semibold">How deep should this pocket be?</h2>
      <p className="truncate text-xs text-muted-foreground" title={name}>{name}{count > 1 ? ` · ${count} pockets need depth` : ""}</p>
    </div>
    <div className="flex items-center gap-3">
      <div className="min-w-0 flex-1">
        <label className="flex items-center gap-2 text-sm">
          <span className="sr-only">Pocket depth (mm)</span>
          <Input aria-label="Pocket depth (mm)" inputMode="decimal" className="h-11 w-24" value={value} placeholder="Depth" disabled={mode !== "mm"} aria-invalid={mode === "mm" && value !== "" && !valid}
            aria-describedby={guidanceId} onChange={event => onDraftChange({ ...draft, value: event.target.value })} />
          <span>mm</span>
        </label>
        <p id={guidanceId} className="mt-1 text-xs text-muted-foreground" aria-live="polite">
          {mode === "through" ? "Cuts through the bottom. The surface underneath must support the tool."
            : mode === "remaining" && maximum > 0 ? `Keeps a ${floor} mm floor above the bin underside.`
            : maximum < 1 ? "Increase the bin height to leave room for a pocket."
            : value !== "" && !valid ? `Enter a depth from 1 to ${maximum} mm${needsHeight ? ", or increase the bin height" : ""}.`
            : "A 12 mm-thick tool in an 8 mm-deep pocket sticks out 4 mm above the bin surface."}
        </p>
        {needsHeight && onEditBinHeight && <Button type="button" variant="outline" size="sm" className="mt-1 min-h-10" onClick={onEditBinHeight}>Edit bin height</Button>}
      </div>
      <svg viewBox="0 0 100 60" className="h-14 w-24 shrink-0 text-primary [@media(max-height:500px)_and_(min-width:560px)]:hidden" role="img" aria-label={mode === "through" ? "Side view of a through pocket with no bottom" : "Side view of pocket depth"}>
        <g fill="currentColor" opacity="0.2" stroke="currentColor" data-testid="pocket-depth-material">
          {mode === "through" ? <><rect x="5" y="5" width="20" height="50" /><rect x="75" y="5" width="20" height="50" /></>
            : <path d={`M5 5 H25 V${5 + 48 * Math.min(1, Math.max(0, fraction))} H75 V5 H95 V55 H5 Z`} />}
        </g>
        <path d={`M50 5 V${mode === "through" ? 55 : 5 + 48 * Math.min(1, Math.max(0, fraction))}`} stroke="currentColor" strokeWidth="2" strokeDasharray={!valid ? "3 2" : undefined} />
        <path d="M25 5 H75" stroke="currentColor" strokeDasharray="2 2" />
      </svg>
    </div>
      <div className="grid grid-cols-3 gap-1" role="group" aria-label="Pocket depth options">
        {([ ["mm", "Fixed depth"], ["remaining", "Keep floor thickness"], ["through", "Through — no bottom"] ] as const).map(([choice, label]) =>
          <Button key={choice} type="button" size="sm" className="h-auto min-h-11 whitespace-normal px-2 py-1 text-xs leading-tight" variant={mode === choice ? "secondary" : "outline"}
            disabled={choice === "through" && !!throughDisabledReason} aria-pressed={mode === choice} onClick={() => onDraftChange({ ...draft, mode: choice })}>{label}</Button>)}
      </div>
    {!throughDisabledReason && mode === "through" && throughMagnetConflict === THROUGH_MAGNET_CONFLICT &&
      <p role="status" className="text-xs text-muted-foreground">{THROUGH_MAGNET_HINT}</p>}
    {throughDisabledReason && <p role="status" className="text-xs text-muted-foreground">{throughDisabledReason}</p>}
    {count > 1 && <label className="flex min-h-8 items-center gap-2 text-xs">
      <input type="checkbox" checked={all} onChange={event => onDraftChange({ ...draft, all: event.target.checked })} />
      Use this depth for all {count} pockets
    </label>}
    <div className="flex items-center gap-2">
      <Button type="submit" size="sm" className="min-h-10 flex-1" disabled={!valid}>Done</Button>
      {onLater && <Button type="button" size="sm" className="min-h-10" variant="ghost" onClick={onLater}>Set later</Button>}
    </div>
  </form>;
}

/** Non-modal: keep the selected outline and the rest of the bin available. */
export function PendingPocketDepthPrompt({ request, fallback, onEditBinHeight }: { request: number; fallback?: ReactNode; onEditBinHeight?: () => void }) {
  const { spec, cutouts, selectedCutoutId, pendingDepthDrafts, dispatch } = useBin();
  const { shapes } = useShapeLibrary();
  const { dispatch: dispatchTrace } = useTrace();
  const { setPanelOpen } = usePanelState();
  const isMobile = useIsMobile();
  const [, navigate] = useLocation();
  const traceAnotherPhoto = () => {
    dispatchTrace({ type: "SOURCE_CLEARED" });
    setPanelOpen(!isMobile);
    navigate("/");
  };
  const [dismissed, setDismissed] = useState<Set<string>>(() => new Set());
  const [finished, setFinished] = useState(false);
  const workspace = useMobileWorkspaceActions();
  const showCanvas = useRef(workspace?.showCanvas);
  showCanvas.current = workspace?.showCanvas;
  const pending = cutouts.filter(cutout => cutout.depthPending);
  const selected = pending.find(cutout => cutout.id === selectedCutoutId);
  useEffect(() => {
    if (request) setDismissed(new Set());
  }, [request]);
  useEffect(() => { if (selected) showCanvas.current?.(); }, [selected?.id, request]);
  if (!selected && pending.length) return <><div className="flex shrink-0 items-center justify-center gap-3 border-t bg-background px-3 py-1 text-xs">
    <span>{pending.length} {pending.length === 1 ? "pocket needs" : "pockets need"} depth</span>
    <Button variant="outline" size="sm" onClick={() => {
      setDismissed(new Set()); dispatch({ type: "SELECT_CUTOUT", id: pending[0].id }); dispatch({ type: "SET_VIEW_MODE", viewMode: "2d" });
    }}>Set depth</Button>
  </div>{fallback}</>;
  if (!selected) return <>{finished && <div className="flex shrink-0 justify-end border-t bg-background px-3 py-1">
    <Button variant="ghost" size="sm" onClick={traceAnotherPhoto}>Trace another photo</Button>
  </div>}{fallback}</>;
  const draft = pendingDepthDrafts[selected.id] ?? EMPTY_DRAFT;
  const targets = draft.all ? pending : pending.filter(cutout => cutout.id === selected.id
    || (selected.designLink && cutout.designLink?.id === selected.designLink.id));
  const throughMagnetConflict = targets.map(cutout =>
    refinedMagnetPocketConflict(spec, { ...cutout, depthPending: undefined, depth: { mode: "through" } },
      shapes.find(shape => shape.id === cutout.shapeId))).find(Boolean);
  const name = pocketName(selected, shapes.find(shape => shape.id === selected.shapeId));
  return <><div className={fallback ? "bg-background p-1" : "max-h-[45dvh] shrink-0 overflow-y-auto border-t bg-background p-3"} data-testid="pending-pocket-depth">
    <div className="mx-auto w-full max-w-md">
      {dismissed.has(selected.id) ? <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs">
        <span className="min-w-0 flex-1 truncate">{name} · Depth needed</span>
        <Button variant="outline" size="sm" onClick={() => setDismissed(new Set())}>Set depth</Button>
        <Button variant="ghost" size="sm" onClick={traceAnotherPhoto}>Trace another photo</Button>
      </div> : <PocketDepthQuestion key={selected.id} spec={spec} name={name} count={pending.length}
        draft={draft} throughMagnetConflict={throughMagnetConflict}
        onDraftChange={draft => dispatch({ type: "SET_PENDING_DEPTH_DRAFT", id: selected.id, draft })}
        onEditBinHeight={onEditBinHeight ? () => {
          setDismissed(previous => new Set([...previous, selected.id]));
          onEditBinHeight();
        } : undefined}
        onLater={() => { setDismissed(new Set(pending.map(cutout => cutout.id))); setFinished(true); }}
        onSave={(depth, all) => {
          // Linked copies receive the same depth in the reducer. Skip those
          // copies when choosing the next unresolved pocket, too.
          dispatch({ type: "UPDATE_OBJECTS", edits: { cutouts: targets.map(cutout => ({ ...cutout, depth, depthPending: undefined, fillHeightReference: undefined })), fingerHoles: [] }, historyLabel: all ? "Set pocket depths" : "Set pocket depth" });
          const next = pending.find(cutout => !targets.includes(cutout) && !dismissed.has(cutout.id));
          if (next) dispatch({ type: "SELECT_CUTOUT", id: next.id });
          else setFinished(true);
        }} />}
    </div>
  </div>{dismissed.has(selected.id) && fallback}</>;
}
