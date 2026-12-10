import { DEFAULT_REFINED_MAGNETS } from "@shared/gridfinity/construction";
import type { BinSpec, BinSpecInput } from "@shared/gridfinity/types";
import { DraftNumberInput } from "@/components/ui/draft-number-input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Switch } from "@/components/ui/switch";

/** Mounting controls hosted by the existing Base & mounting construction group. */
export function RefinedMagnetControls({ spec, disabledReason, onChange }: {
  spec: BinSpec; disabledReason: string | null; onChange: (patch: Partial<BinSpecInput>, transient?: boolean, historyLabel?: string) => void;
}): JSX.Element {
  const settings = spec.refinedMagnet ?? DEFAULT_REFINED_MAGNETS;
  const patchSettings = (patch: Partial<typeof settings>, transient = false) =>
    onChange({ refinedMagnet: { ...settings, ...patch } }, transient, "Edit refined magnets");
  return <div className="space-y-3" aria-label="Magnet construction">
    <div className="flex items-center gap-2">
      <Label htmlFor="bin-magnet-style" className="shrink-0 text-xs">Magnet style</Label>
      <Select value={spec.magnetStyle ?? "standard"} onValueChange={value => onChange({
        magnetStyle: value as "standard" | "refined",
      }, false, "Change magnet style")}>
        <SelectTrigger id="bin-magnet-style" aria-label="Magnet style" aria-describedby={disabledReason ? "refined-magnet-reason" : undefined} className="h-8 flex-1"><SelectValue /></SelectTrigger>
        <SelectContent><SelectItem value="standard">Standard bottom entry</SelectItem><SelectItem value="refined" disabled={!!disabledReason}>Refined side entry</SelectItem></SelectContent>
      </Select>
    </div>
    {disabledReason && <p id="refined-magnet-reason" role="status" className="text-xs text-muted-foreground">{disabledReason}</p>}
    {spec.magnetHoles && spec.magnetStyle === "refined" && <div className="space-y-2" aria-label="Refined magnet settings">
      {([
        ["diameterMm", "Magnet diameter", 4, 8, .05],
        ["thicknessMm", "Magnet thickness", 1, 3.5, .05],
        ["captiveHeightMm", "Retaining skin", .2, 1.2, .05],
        ["crushDepthMm", "Refined crush depth", 0, .3, .01],
      ] as const).map(([key, label, min, max, step]) => <div className="flex items-center justify-between gap-2" key={key}>
        <Label htmlFor={`refined-magnet-${key}`} className="text-xs">{label}</Label>
        <span className="flex items-center gap-1 text-xs text-muted-foreground"><DraftNumberInput className="h-8 w-16"
          id={`refined-magnet-${key}`} aria-label={`${label} in millimeters`} value={settings[key]} min={min} max={max} step={step} displayPrecision={2}
          onValueChange={value => patchSettings({ [key]: value }, true)} onValueCommit={value => patchSettings({ [key]: value })} />mm</span>
      </div>)}
      <div className="flex items-center gap-2">
        <Label htmlFor="refined-magnet-side" className="shrink-0 text-xs">Side entry</Label>
        <Select value={settings.sideAccess} onValueChange={sideAccess => patchSettings({ sideAccess: sideAccess as "left" | "right" })}>
          <SelectTrigger id="refined-magnet-side" aria-label="Magnet side entry" className="h-8 flex-1"><SelectValue /></SelectTrigger>
          <SelectContent><SelectItem value="right">Right</SelectItem><SelectItem value="left">Left</SelectItem></SelectContent>
        </Select>
      </div>
      <div className="flex items-center justify-between gap-2"><Label htmlFor="refined-magnet-corners" className="text-xs">Corner magnets only</Label>
        <Switch id="refined-magnet-corners" aria-label="Corner magnets only" checked={settings.cornerOnly} onCheckedChange={cornerOnly => patchSettings({ cornerOnly })} /></div>
      <div className="flex items-center justify-between gap-2"><Label htmlFor="refined-magnet-release" className="text-xs">Magnet removal relief</Label>
        <Switch id="refined-magnet-release" aria-label="Magnet removal relief" checked={settings.easyRelease === "auto"}
          onCheckedChange={enabled => patchSettings({ easyRelease: enabled ? "auto" : "off" })} /></div>
      <p className="text-[11px] text-muted-foreground">6 × 2 mm magnet defaults: 0.1 mm height allowance is added. Sideways retention relies on fit. Push each magnet fully in to seat it.</p>
    </div>}
  </div>;
}
