import { useEffect, useRef, useState } from "react";
import { SNAP_LABEL_MAX_COUNT, SNAP_LABEL_MAX_TEXT_LENGTH } from "@shared/gridfinity/snap-label";
import type { LabelTabSurface } from "@shared/gridfinity/label-tab-surfaces";
import type { BinSpec } from "@shared/gridfinity/types";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";

type Snap = NonNullable<NonNullable<BinSpec["labelTab"]>["snap"]>;

export function snapSocketName(key: string): string {
  const match = /^r(\d+)c(\d+)$/.exec(key);
  return match ? `Row ${Number(match[1]) + 1}, column ${Number(match[2]) + 1}` : "Outer wall";
}

function SnapLabelRow({ index, text, socket, sockets, onWordingChange, onSocketChange, onRemove }: {
  index: number;
  text: string;
  socket: string;
  sockets: string[];
  onWordingChange: (text: string) => void;
  onSocketChange: (socket: string) => void;
  onRemove: () => void;
}): JSX.Element {
  const [draft, setDraft] = useState(text);
  useEffect(() => setDraft(text), [text, socket]);
  const wordingId = `snap-label-wording-${index}`;
  const errorId = `${wordingId}-error`;
  const trimmed = draft.trim();
  const invalid = trimmed.length > SNAP_LABEL_MAX_TEXT_LENGTH;
  const number = index + 1;
  return <fieldset className="min-w-0 space-y-2 rounded-md border p-2.5">
    <legend className="px-1 text-xs font-medium">Label {number}</legend>
    <div className="flex min-w-0 items-end gap-2">
      <div className="min-w-0 flex-1">
        <Label htmlFor={wordingId} className="text-xs">Wording</Label>
        <Input id={wordingId} className="h-8" aria-label={`Label ${number} wording`} placeholder="Blank label"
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
      </div>
      <Button type="button" variant="ghost" size="sm" aria-label={`Make label ${number} blank`}
        disabled={!draft && !text} onClick={() => { setDraft(""); onWordingChange(""); }}>Blank</Button>
    </div>
    {invalid && <p id={errorId} role="alert" className="text-xs text-destructive">
      Use {SNAP_LABEL_MAX_TEXT_LENGTH} characters or fewer. The last saved wording will print.
    </p>}
    <div className="flex min-w-0 flex-wrap items-end gap-2">
      <div className="min-w-0 flex-1">
        <Label htmlFor={`snap-label-socket-${index}`} className="text-xs">Socket</Label>
        <Select value={socket} disabled={!sockets.length} onValueChange={onSocketChange}>
          <SelectTrigger id={`snap-label-socket-${index}`} aria-label={`Socket for label ${number}`} className="h-8">
            <SelectValue placeholder="Choose a socket" />
          </SelectTrigger>
          <SelectContent>
            {socket && !sockets.includes(socket) && <SelectItem value={socket} disabled>{snapSocketName(socket)} (missing)</SelectItem>}
            {sockets.map(key => <SelectItem key={key} value={key}>{snapSocketName(key)}</SelectItem>)}
          </SelectContent>
        </Select>
      </div>
      <Button type="button" variant="ghost" size="sm" aria-label={`Remove label ${number}`} onClick={onRemove}>Remove</Button>
    </div>
  </fieldset>;
}

/** Edit label and socket together while retaining the saved parallel-array format. */
export function SnapLabelRows({ snap, surfaces, onChange }: {
  snap: Snap;
  surfaces: readonly LabelTabSurface[];
  onChange: (patch: Partial<Snap>) => void;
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
      onWordingChange={wording => onChange({ labels: snap.labels.map((label, i) => i === index ? wording : label), tabKeys })}
      onSocketChange={socket => onChange({ tabKeys: tabKeys.map((key, i) => i === index ? socket : key) })}
      onRemove={() => onChange({ labels: snap.labels.filter((_, i) => i !== index), tabKeys: tabKeys.filter((_, i) => i !== index) })} />)}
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
