import { defaultPocketFloorThicknessMm } from "@shared/gridfinity/cutout";
import { useRef, useState, type KeyboardEvent } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { BASIC_POCKET_LABELS, pocketDraftStatus, quickPocketDraft, type BasicPocketDraft, type BasicPocketShape } from "@/lib/gridfinity/basic-shape";
import { useBin } from "@/state/bin-store";
import { useKeyboardViewport } from "@/hooks/use-keyboard-viewport";
import { HollowPocketHint } from "./hollow-pocket";
import { usePlaceBasicPocket } from "./use-basic-pocket";

function decimal(text: string) {
  const normalized = text.trim().replace(",", ".");
  return /^(?:\d+(?:\.\d*)?|\.\d+)$/.test(normalized) ? Number(normalized) : NaN;
}

// Some keyboards deliver Enter for the Next action and implicitly submit the form.
function advanceField(event: KeyboardEvent<HTMLInputElement>, next: HTMLInputElement | null) {
  if (event.key !== "Enter" || event.nativeEvent.isComposing || !next) return;
  event.preventDefault();
  next.focus();
  next.select();
}

export function BasicPocketDialog({ kind, initial, onClose, onDraw }: {
  kind: BasicPocketShape; initial?: BasicPocketDraft; onClose: () => void; onDraw: (draft: BasicPocketDraft) => void;
}) {
  const { spec } = useBin();
  const place = usePlaceBasicPocket();
  const keyboard = useKeyboardViewport();
  const titleRef = useRef<HTMLHeadingElement>(null);
  const lengthRef = useRef<HTMLInputElement>(null);
  const depthRef = useRef<HTMLInputElement>(null);
  const [width, setWidth] = useState("30");
  const [length, setLength] = useState("50");
  const [mode, setMode] = useState(initial?.depth.mode ?? "mm");
  const [depth, setDepth] = useState(() => String(initial?.depth.mode === "mm" ? initial.depth.value
    : Number(Math.min(12, pocketDraftStatus(spec, quickPocketDraft(spec)).maximum).toFixed(3))));
  const [floor, setFloor] = useState(() => String(initial?.depth.mode === "remaining"
    ? initial.depth.floorThicknessMm : defaultPocketFloorThicknessMm(spec)));
  const w = decimal(width), l = kind === "rectangle" ? decimal(length) : w;
  const draft: BasicPocketDraft = { depth: mode === "mm" ? { mode, value: decimal(depth) } : { mode, floorThicknessMm: decimal(floor) } };
  const status = pocketDraftStatus(spec, draft);
  const sizeValid = [w, l].every(value => value >= 1 && value <= 2000);
  const add = () => {
    if (spec.fill !== "solid" || !sizeValid || !status.valid) return;
    if (place(kind, kind === "circle" ? { x: 0, y: 0 } : { x: -w / 2, y: -l / 2 },
      { x: w / 2, y: kind === "circle" ? 0 : l / 2 }, draft)) onClose();
  };
  return <Dialog open onOpenChange={open => { if (!open) onClose(); }}>
    <DialogContent className="max-w-sm" onOpenAutoFocus={event => { event.preventDefault(); titleRef.current?.focus(); }}
      style={keyboard ? { top: keyboard.top + keyboard.height / 2, maxHeight: Math.max(1, keyboard.height - 32) } : undefined}>
      <DialogHeader><DialogTitle ref={titleRef} tabIndex={-1} className="outline-none">Add {BASIC_POCKET_LABELS[kind].toLowerCase()} pocket</DialogTitle>
        <DialogDescription>Enter dimensions or draw on the canvas.</DialogDescription></DialogHeader>
      <form className="space-y-3" onSubmit={event => { event.preventDefault(); add(); }}>
        {spec.fill !== "solid" ? <><p role="status" className="text-sm">Pockets need a solid interior. Choose Solid for pockets first.</p>
          <HollowPocketHint onClose={onClose} /></> : <>
        <div className="flex gap-2">
          <label className="min-w-0 flex-1 space-y-1 text-sm">{kind === "circle" ? "Diameter" : kind === "square" ? "Side" : "Width"} (mm)
            <Input inputMode="decimal" enterKeyHint="next" onKeyDown={event => advanceField(event, lengthRef.current ?? depthRef.current)}
              value={width} onChange={event => setWidth(event.target.value)} /></label>
          {kind === "rectangle" && <label className="min-w-0 flex-1 space-y-1 text-sm">Length (mm)
            <Input ref={lengthRef} inputMode="decimal" enterKeyHint="next" onKeyDown={event => advanceField(event, depthRef.current)}
              value={length} onChange={event => setLength(event.target.value)} /></label>}
        </div>
        {!sizeValid && <p role="status" className="text-xs text-destructive">Use dimensions from 1 to 2000 mm to place in center.</p>}
        <div role="group" aria-label="Depth rule" className="flex gap-1">
          <Button type="button" variant={mode === "mm" ? "secondary" : "outline"} aria-pressed={mode === "mm"}
            className="min-h-11 flex-1 px-2" onClick={() => setMode("mm")}>Cut depth</Button>
          <Button type="button" variant={mode === "remaining" ? "secondary" : "outline"} aria-pressed={mode === "remaining"}
            className="min-h-11 flex-1 px-2" onClick={() => setMode("remaining")}>Leave floor</Button>
        </div>
        <label className="block space-y-1 text-sm">{mode === "mm" ? "Depth" : "Floor"} (mm)
          <Input ref={depthRef} inputMode="decimal" enterKeyHint="done" value={mode === "mm" ? depth : floor}
            onChange={event => (mode === "mm" ? setDepth : setFloor)(event.target.value)} /></label>
        <p role="status" className={status.valid ? "text-sm" : "text-xs text-destructive"}>{status.summary}</p>
        <Button type="submit" className="min-h-11 w-full" disabled={!sizeValid || !status.valid}>Place in center</Button>
        <div className="space-y-1">
          <Button type="button" variant="outline" className="min-h-11 w-full" disabled={!status.valid}
            onClick={() => onDraw(draft)}>Draw on canvas</Button>
          <p className="text-xs text-muted-foreground">Drag to set the size. Only the depth rule carries over.</p>
        </div>
        <Button type="button" variant="ghost" className="min-h-11 w-full" onClick={onClose}>Cancel</Button>
        </>}
      </form>
    </DialogContent>
  </Dialog>;
}

/** Works in the shared toolbar and in the standalone canvas. */
export function BasicPocketToolbar({ onCancel }: { onCancel: () => void }) {
  const { editorMode, drawDraft, dispatch, spec } = useBin();
  const [open, setOpen] = useState(false);
  const kind = editorMode === "draw-rectangle" ? "rectangle" : editorMode === "draw-square" ? "square"
    : editorMode === "draw-circle" ? "circle" : null;
  if (!kind) return null;
  const current = drawDraft ?? quickPocketDraft(spec);
  const status = pocketDraftStatus(spec, current);
  return <div className="flex min-w-0 flex-1 items-center gap-1 text-xs">
    <div className="min-w-0 flex-1 leading-tight" role="status">
      <strong className="block">Draw {kind}</strong>
      <span className={status.valid ? undefined : "text-destructive"}>{status.summary}</span>
    </div>
    <Button size="sm" variant="outline" className="min-h-11 shrink-0 px-2" onClick={() => setOpen(true)}>Enter dimensions</Button>
    <Button size="sm" className="min-h-11 shrink-0 px-2" aria-label="Cancel drawing" onClick={onCancel}>Cancel</Button>
    {open && <BasicPocketDialog key={kind} kind={kind} initial={current} onClose={() => setOpen(false)}
      onDraw={draft => {
        dispatch({ type: "SET_EDITOR_MODE", editorMode, drawDraft: draft });
        setOpen(false);
      }} />}
  </div>;
}
