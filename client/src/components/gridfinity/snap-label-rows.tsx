import { useEffect, useRef, useState } from "react";
import { Ellipsis, Trash2 } from "lucide-react";
import { SNAP_LABEL_MAX_COUNT, SNAP_LABEL_MAX_TEXT_LENGTH, type SnapLabelSettings } from "@shared/gridfinity/snap-label";
import type { LabelTabSurface } from "@shared/gridfinity/label-tab-surfaces";
import { Button } from "@/components/ui/button";
import { DraftNumberInput } from "@/components/ui/draft-number-input";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";

export function snapSocketName(key: string): string {
  const match = /^r(\d+)c(\d+)$/.exec(key);
  return match ? `Row ${Number(match[1]) + 1}, column ${Number(match[2]) + 1}` : "Outer wall";
}

function compactSocketName(key: string): string {
  const match = /^r(\d+)c(\d+)$/.exec(key);
  return match ? `R${Number(match[1]) + 1} C${Number(match[2]) + 1}` : "Outer";
}

function SnapLabelRow({ index, text, socket, sockets, rotationDeg, onWordingChange, onSocketChange, onRotate, onRemove }: {
  index: number;
  text: string;
  socket: string;
  sockets: string[];
  rotationDeg: number;
  onWordingChange: (text: string) => void;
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
    <div className="grid min-w-0 grid-cols-[auto_4.5rem_minmax(0,1fr)_2.25rem] items-center gap-1">
      <span aria-hidden="true" className="w-4 text-center text-xs tabular-nums text-muted-foreground">{number}</span>
      <Select value={socket} disabled={!sockets.length} onValueChange={onSocketChange}>
        <SelectTrigger id={`snap-label-socket-${index}`} aria-label={`Socket for label ${number}`}
          title={snapSocketName(socket)} className="h-9 gap-0.5 px-1.5 text-xs">
          <SelectValue>{compactSocketName(socket)}</SelectValue>
        </SelectTrigger>
        <SelectContent>
          {socket && !sockets.includes(socket) && <SelectItem value={socket} disabled>{snapSocketName(socket)} (missing)</SelectItem>}
          {sockets.map(key => <SelectItem key={key} value={key}>{snapSocketName(key)}</SelectItem>)}
        </SelectContent>
      </Select>
      <Input id={wordingId} className="h-9 min-w-0 px-2" aria-label={`Label ${number} wording`} placeholder="Blank"
        value={draft} aria-invalid={invalid || undefined} aria-describedby={invalid ? errorId : undefined}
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
      <Popover open={optionsOpen} onOpenChange={setOptionsOpen}>
        <PopoverTrigger asChild>
          <Button type="button" variant="ghost" size="icon" className="h-9 w-9" aria-label={`Label ${number} options`}>
            <Ellipsis className="h-4 w-4" />
          </Button>
        </PopoverTrigger>
        <PopoverContent align="end" className="w-48 space-y-2 p-2" aria-label={`Label ${number} options`}>
          <Label className="flex items-center gap-2 text-xs">
            <span>Rotation</span>
            <DraftNumberInput aria-label={`Label ${number} text rotation (°)`} className="h-8 min-w-0"
              min={-180} max={180} step={5} displayPrecision={2} value={rotationDeg}
              onValueChange={degrees => onRotate(degrees, true)} onValueCommit={degrees => onRotate(degrees)} />
            <span>°</span>
          </Label>
          <Button type="button" variant="ghost" size="sm" aria-label={`Make label ${number} blank`} className="w-full justify-start"
            disabled={!draft && !text} onClick={() => { setDraft(""); onWordingChange(""); setOptionsOpen(false); }}>Make blank</Button>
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
export function SnapLabelRows({ snap, surfaces, onChange }: {
  snap: SnapLabelSettings;
  surfaces: readonly LabelTabSurface[];
  onChange: (patch: Partial<SnapLabelSettings>, transient?: boolean) => void;
}): JSX.Element {
  const sockets = surfaces.map(surface => surface.key);
  const tabKeys = snap.labels.map((_, index) => snap.tabKeys?.[index] ?? sockets[index % sockets.length] ?? "outer");
  const focusNewRow = useRef(false);
  useEffect(() => {
    if (!focusNewRow.current) return;
    focusNewRow.current = false;
    document.getElementById(`snap-label-wording-${snap.labels.length - 1}`)?.focus();
  }, [snap.labels.length]);

  return <div className="space-y-2">
    {snap.labels.map((text, index) => <SnapLabelRow key={index} index={index} text={text} socket={tabKeys[index]} sockets={sockets}
      rotationDeg={snap.textRotationsDeg?.[index] ?? 0}
      onWordingChange={wording => onChange({ labels: snap.labels.map((label, i) => i === index ? wording : label), tabKeys })}
      onSocketChange={socket => onChange({ tabKeys: tabKeys.map((key, i) => i === index ? socket : key) })}
      onRotate={(degrees, transient) => onChange({
        textRotationsDeg: snap.labels.map((_, i) => i === index ? degrees : snap.textRotationsDeg?.[i] ?? 0),
      }, transient)}
      onRemove={() => onChange({
        labels: snap.labels.filter((_, i) => i !== index),
        tabKeys: tabKeys.filter((_, i) => i !== index),
        textRotationsDeg: snap.textRotationsDeg?.filter((_, i) => i !== index),
      })} />)}
    <Button type="button" variant="outline" size="sm" disabled={!sockets.length || snap.labels.length >= SNAP_LABEL_MAX_COUNT}
      onClick={() => {
        const socket = sockets.find(key => !tabKeys.includes(key)) ?? sockets[0];
        focusNewRow.current = true;
        onChange({ labels: [...snap.labels, ""], tabKeys: [...tabKeys, socket] });
      }}>Add label</Button>
    {snap.labels.length >= SNAP_LABEL_MAX_COUNT && <p className="text-xs text-muted-foreground">
      This bin has the maximum of {SNAP_LABEL_MAX_COUNT} printable labels.
    </p>}
  </div>;
}
