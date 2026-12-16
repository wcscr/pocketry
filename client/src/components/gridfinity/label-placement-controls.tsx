import type { Point } from "@shared/geometry/types";
import { DraftNumberInput } from "@/components/ui/draft-number-input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";

export function labelTabName(key: string): string {
  const match = /^r(\d+)c(\d+)$/.exec(key);
  return match ? `Row ${Number(match[1]) + 1}, column ${Number(match[2]) + 1}` : key === "bin" ? "Bin surface" : "Outer wall";
}

function compactLocation(key: string): string {
  const match = /^r(\d+)c(\d+)$/.exec(key);
  return match ? `R${Number(match[1]) + 1} C${Number(match[2]) + 1}` : key === "bin" ? "Bin" : "Outer";
}

export function LabelLocationPicker({ id, label, location, locations, onChange, placeholder = "Place" }: {
  id?: string;
  label: string;
  location?: string;
  locations: readonly string[];
  placeholder?: string;
  onChange: (location: string) => void;
}): JSX.Element {
  const missing = !!location && !locations.includes(location);
  const title = location ? labelTabName(location) + (missing ? " (missing)" : "") : "Choose a location";
  return <Select value={location ?? ""} disabled={!locations.length} onValueChange={onChange}>
    <SelectTrigger id={id} aria-label={label} title={title}
      className="h-auto min-h-9 min-w-0 gap-0.5 whitespace-normal px-1.5 text-xs leading-tight [&>span]:line-clamp-none [@media(pointer:coarse)]:min-h-11" data-missing-location={missing || undefined}>
      <SelectValue placeholder={placeholder}>{location ? `${compactLocation(location)}${missing ? " !" : ""}` : undefined}</SelectValue>
    </SelectTrigger>
    <SelectContent>
      {missing && <SelectItem value={location!} disabled>{title}</SelectItem>}
      {locations.map(key => <SelectItem key={key} value={key}>{labelTabName(key)}</SelectItem>)}
    </SelectContent>
  </Select>;
}

export function LabelPositionFields({ position, onChange, offset = false }: {
  position: Point;
  onChange: (position: Point, transient?: boolean) => void;
  offset?: boolean;
}): JSX.Element {
  return <div className="grid grid-cols-[repeat(auto-fit,minmax(min(100%,6rem),1fr))] gap-2">
    {(["x", "y"] as const).map(axis => {
      const caption = `${axis.toUpperCase()}${offset ? " offset" : ""}`;
      return <Label key={axis} className="block min-w-0 space-y-1 text-xs">
        <span className="block">{caption}</span>
        <span className="grid grid-cols-[minmax(0,1fr)_auto] items-start gap-1.5">
          <DraftNumberInput aria-label={`${caption} (mm)`} className="h-8 w-full min-w-0" value={position[axis]}
            min={-672} max={672} step={offset ? 0.5 : 1} displayPrecision={2}
            onValueChange={value => onChange({ ...position, [axis]: value }, true)}
            onValueCommit={value => onChange({ ...position, [axis]: value })} />
          <span className="pt-2 text-[11px] text-muted-foreground">mm</span>
        </span>
      </Label>;
    })}
  </div>;
}

export const labelRowColumns = "grid min-w-0 grid-cols-[auto_4.5rem_minmax(0,1fr)_2.25rem] items-center gap-1 [@media(pointer:coarse)]:grid-cols-[auto_4.5rem_minmax(0,1fr)_2.75rem]";
