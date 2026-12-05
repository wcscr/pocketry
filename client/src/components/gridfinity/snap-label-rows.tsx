import { hardwareSymbol } from "@shared/gridfinity/hardware-symbols";
import { useEffect, useRef, useState } from "react";
import { Ellipsis, Trash2 } from "lucide-react";
import { addSnapLabel, removeSnapLabel, SNAP_LABEL_MAX_COUNT, SNAP_LABEL_MAX_TEXT_LENGTH, snapLabelTabKeys, snapLabelTextRotation, type SnapLabelLettering, type SnapLabelSettings } from "@shared/gridfinity/snap-label";
import type { LabelTabSurface } from "@shared/gridfinity/label-tab-surfaces";
import { Button } from "@/components/ui/button";
import { DraftNumberInput } from "@/components/ui/draft-number-input";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { LabelLocationPicker, LabelPositionFields, labelRowColumns } from "./label-placement-controls";
import { SurfaceTextSymbolPicker } from "./surface-text-symbol-picker";
import { cn } from "@/lib/utils";
export { labelTabName as snapSocketName } from "./label-placement-controls";

function SnapLabelRow({ index, text, socket, sockets, rotationDeg, lettering, selected, onWordingChange, onSocketChange,
  onRotate, onLetteringChange, onRemove, onPosition, onSelect }: {
  index: number;
  text: string;
  socket: string;
  sockets: string[];
  rotationDeg: number;
  lettering: SnapLabelLettering;
  selected: boolean;
  onLetteringChange: (patch: Partial<SnapLabelLettering>, transient?: boolean) => void;
  onPosition: () => void;
  onSelect: () => void;
  onWordingChange: (text: string, clearSymbol?: boolean) => void;
  onSocketChange: (socket: string) => void;
  onRotate: (degrees: number, transient?: boolean) => void;
  onRemove: () => void;
}): JSX.Element {
  const [draft, setDraft] = useState(text);
  const [optionsOpen, setOptionsOpen] = useState(false);
  useEffect(() => setDraft(text), [text, socket]);
  const wordingId = `snap-label-wording-${index}`;
  const errorId = `${wordingId}-error`;
  const trimmed = draft.trim();
  const invalid = trimmed.length > SNAP_LABEL_MAX_TEXT_LENGTH;
  const number = index + 1;
  return <fieldset className="min-w-0">
    <legend className="sr-only">Label {number}</legend>
    <div className={cn(labelRowColumns, "rounded-md", selected && "bg-cyan-500/10")}>
      <span aria-hidden="true" className="w-4 text-center text-xs tabular-nums text-muted-foreground">{number}</span>
      <LabelLocationPicker id={`snap-label-socket-${index}`} label={`Socket for label ${number}`}
        location={socket} locations={sockets} onChange={onSocketChange} />
      <Input id={wordingId} className="h-9 min-w-0 px-2" aria-label={`Label ${number} wording`} placeholder={lettering.symbol ? hardwareSymbol(lettering.symbol).name : "Blank"}
        value={draft} aria-invalid={invalid || undefined} aria-describedby={invalid ? errorId : undefined}
        onFocus={onSelect}
        onChange={event => setDraft(event.target.value)}
        onBlur={() => {
          if (invalid) return;
          setDraft(trimmed);
          if (trimmed !== text) onWordingChange(trimmed);
        }}
        onKeyDown={event => {
          if (event.key === "Enter" && !event.nativeEvent.isComposing) {
            event.preventDefault();
            event.currentTarget.blur();
          }
        }} />
      <Popover open={optionsOpen} onOpenChange={open => { if (open) onSelect(); setOptionsOpen(open); }}>
        <PopoverTrigger asChild>
          <Button type="button" variant="ghost" size="icon" className="h-9 w-9 [@media(pointer:coarse)]:h-11 [@media(pointer:coarse)]:w-11" aria-label={`Label ${number} options`}>
            <Ellipsis className="h-4 w-4" />
          </Button>
        </PopoverTrigger>
        <PopoverContent align="end" className="w-64 max-w-[calc(100vw-2rem)] space-y-2 p-2" aria-label={`Label ${number} options`}>
          <Label className="flex items-center gap-2 text-xs">
            <span>Rotation</span>
            <DraftNumberInput aria-label={`Label ${number} text rotation (°)`} className="h-8 min-w-0"
              min={-180} max={180} step={5} displayPrecision={2} value={rotationDeg}
              onValueChange={degrees => onRotate(degrees, true)} onValueCommit={degrees => onRotate(degrees)} />
            <span>°</span>
          </Label>
          <LabelPositionFields position={lettering.offset ?? { x: 0, y: 0 }} offset
            onChange={(offset, transient) => onLetteringChange({ offset }, transient)} />
          <SurfaceTextSymbolPicker id={`snap-label-symbol-${index}`} symbol={lettering.symbol} rotationDeg={lettering.symbolRotationDeg}
            canRemove onChange={symbol => onLetteringChange({ symbol })} />
          <Button type="button" variant="outline" size="sm" className="w-full" disabled={!sockets.includes(socket)}
            onClick={() => { setOptionsOpen(false); onPosition(); }}>Position in Layout</Button>
          <Button type="button" variant="ghost" size="sm" aria-label={`Make label ${number} blank`} className="w-full justify-start"
            disabled={!draft && !text && !lettering.symbol} onClick={() => {
              setDraft(""); onWordingChange("", true); setOptionsOpen(false);
            }}>Make blank</Button>
          <Button type="button" variant="ghost" size="sm" aria-label={`Remove label ${number}`} className="w-full justify-start"
            onClick={() => { setOptionsOpen(false); onRemove(); }}><Trash2 className="mr-2 h-4 w-4" />Remove</Button>
        </PopoverContent>
      </Popover>
    </div>
    {invalid && <p id={errorId} role="alert" className="text-xs text-destructive">
      Use {SNAP_LABEL_MAX_TEXT_LENGTH} characters or fewer. The last saved wording will print.
    </p>}
  </fieldset>;
}

/** Edit label and socket together while retaining the saved parallel-array format. */
export function SnapLabelRows({ snap, surfaces, selectedIndex, onChange, onPosition, onSelect }: {
  snap: SnapLabelSettings;
  surfaces: readonly LabelTabSurface[];
  selectedIndex: number | null;
  onPosition: (index: number) => void;
  onSelect: (index: number | null) => void;
  onChange: (patch: Partial<SnapLabelSettings>, transient?: boolean) => void;
}): JSX.Element {
  const sockets = surfaces.map(surface => surface.key);
  const tabKeys = snapLabelTabKeys(snap, surfaces);
  const freeSocket = sockets.find(key => !tabKeys.includes(key));
  const selectedSocket = selectedIndex === null ? undefined : tabKeys[selectedIndex];
  const lettering = snap.labels.map((_, index) => snap.lettering?.[index] ?? {});
  const focusNewRow = useRef(false);
  useEffect(() => {
    if (!focusNewRow.current) return;
    focusNewRow.current = false;
    document.getElementById(`snap-label-wording-${snap.labels.length - 1}`)?.focus();
  }, [snap.labels.length]);

  return <div className="space-y-2">
    {snap.labels.map((text, index) => <SnapLabelRow key={index} index={index} text={text} socket={tabKeys[index]} sockets={sockets}
      rotationDeg={snapLabelTextRotation(snap, index, surfaces.find(surface => surface.key === tabKeys[index]))} lettering={lettering[index]} selected={selectedIndex === index}
      onWordingChange={(wording, clearSymbol) => onChange({
        labels: snap.labels.map((label, i) => i === index ? wording : label), tabKeys,
        ...(clearSymbol && snap.lettering ? { lettering: lettering.map((entry, i) => i === index ? { offset: entry.offset } : entry) } : {}),
      })}
      onSocketChange={socket => onChange({ tabKeys: tabKeys.map((key, i) => i === index ? socket : key) })}
      onRotate={(degrees, transient) => onChange({
        textRotationsDeg: snap.labels.map((_, i) => i === index ? degrees : snap.textRotationsDeg?.[i] ?? null),
      }, transient)}
      onLetteringChange={(patch, transient) => onChange({
        lettering: lettering.map((entry, i) => i === index ? { ...entry, ...patch } : entry),
      }, transient)}
      onSelect={() => onSelect(index)} onPosition={() => onPosition(index)}
      onRemove={() => {
        onChange(removeSnapLabel(snap, tabKeys, index));
        if (selectedIndex === index) onSelect(null);
        else if (selectedIndex !== null && selectedIndex > index) onSelect(selectedIndex - 1);
      }} />)}
    <Button type="button" variant="outline" size="sm" disabled={!sockets.length || snap.labels.length >= SNAP_LABEL_MAX_COUNT}
      onClick={() => {
        const patch = addSnapLabel(snap, surfaces, selectedSocket);
        if (patch) { focusNewRow.current = true; onChange(patch); }
      }}>{sockets.length && !freeSocket ? "Add alternate" : "Add label"}</Button>
    {snap.labels.length >= SNAP_LABEL_MAX_COUNT && <p className="text-xs text-muted-foreground">
      This bin has the maximum of {SNAP_LABEL_MAX_COUNT} printable labels.
    </p>}
  </div>;
}
