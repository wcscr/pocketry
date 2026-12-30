import { isExperimentalArtwork } from "@/lib/project/experimental-features";
import { useExperimentalFeatures } from "@/state/experimental-features";
import { useShapeLibrary } from "@/state/shape-library";
import { seatCenter } from "@/lib/gridfinity/artwork-placement";
import { ArtworkLibrary, SaveArtwork } from "./artwork-library";
import { artworkColor } from "@shared/gridfinity/artwork";
import { MobileObjectHeading, useOpenObject } from "./mobile-object-navigation";
import { useMobileObjectTools } from "./mobile-object-tools-context";
import { activeSnapLabelSettings } from "@shared/gridfinity/snap-label";
import { useBinObjectContextMenu } from "./object-context-menu";
import { contextMenuPoint, usesNativeEditingMenu } from "@/components/ui/pointer-context-menu";
import { HelpHint } from "@/components/ui/help-hint";
import { PropertySurface } from "@/components/layout/property-surface";
import { cn } from "@/lib/utils";
import { AddObjectButton } from "./add-object-button";
import { useAddSurfaceText } from "./use-add-surface-text";
import { useSelectionInspector } from "./selection-inspector-context";
import { useId, useState } from "react";
import { EditableObjectName, ObjectActions, ObjectName } from "./object-list-controls";
import { Pencil, Trash2 } from "lucide-react";
import { surfaceTextName, surfaceTextSurface, surfaceTextSymbolGap, type SurfaceText } from "@shared/gridfinity/surface-text";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { DraftNumberInput } from "@/components/ui/draft-number-input";
import { SurfaceTextFontPicker } from "./surface-text-font-picker";
import { SurfaceTextSymbolPicker } from "./surface-text-symbol-picker";
import { useSurfaceTextWording } from "./use-surface-text-wording";
import { labelTabSurfaces, surfaceTextTabKey } from "@shared/gridfinity/label-tab-surfaces";
import { LabelLocationPicker, LabelPositionFields, labelRowColumns } from "./label-placement-controls";
import { useBin } from "@/state/bin-store";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { LabelRecovery, useLabelLocation } from "./label-recovery";

type SurfaceTextNumberKey = "widthMm" | "sizeMm" | "symbolSizeMm" | "symbolGapMm" | "symbolRotationDeg" | "heightMm" | "rotationDeg";

function numberPatch(label: SurfaceText, key: SurfaceTextNumberKey, value: number): Partial<SurfaceText> {
  // An older mixed label inherits text size until its first size edit. Freeze
  // that existing symbol size in the same undo transaction as a text resize.
  return { [key]: value, ...(key === "sizeMm" && label.symbol && label.symbolSizeMm === undefined
    ? { symbolSizeMm: label.sizeMm } : {}) };
}

/** Label edits live in the bin spec, so persistence and undo use the existing document path. */
export function SurfaceTextControls({ remainingMm, onPositionText }: { remainingMm?: number; onPositionText: () => void }): JSX.Element {
  const { spec, selectedSurfaceTextId, dispatch } = useBin();
  const { enabled } = useExperimentalFeatures();
  const inspector = useSelectionInspector();
  const openObject = useOpenObject();
  const openObjectMenu = useBinObjectContextMenu();
  const addText = useAddSurfaceText(onPositionText);
  const move = useLabelLocation();
  const [renamingId, setRenamingId] = useState<string | null>(null);
  const update = (labels: SurfaceText[], historyLabel: string, transient = false) =>
    dispatch({ type: "PATCH_SPEC", patch: { surfaceTexts: labels }, historyLabel, transient });
  const snapMode = !!activeSnapLabelSettings(spec);
  const canAddFixedText = !snapMode || spec.fill === "solid";
  const labels = spec.surfaceTexts;
  if (!canAddFixedText && labels.length === 0) return <></>;
  const shelves = labelTabSurfaces(spec);
  const shelfKeys = shelves.map(surface => surface.key);
  return <div className="space-y-3">
    <div className="space-y-1" aria-label="Choose surface text to edit">
      {labels.map((label, index) => {
        const name = surfaceTextName(label);
        const locked = !enabled && isExperimentalArtwork(label);
        const onTab = surfaceTextSurface(spec, label) === "label-tab";
        const locations = [...(spec.fill === "solid" ? ["bin"] : []), ...(!snapMode || onTab ? shelfKeys : [])];
        const startRenaming = () => {
          if (!inspector) dispatch({ type: "SELECT_SURFACE_TEXT", id: label.id });
          setRenamingId(label.id);
        };
        return <div key={label.id} className={cn(labelRowColumns, "rounded-md border text-xs",
        label.id === selectedSurfaceTextId ? "border-cyan-500/50 bg-cyan-500/10" : "border-transparent hover:bg-accent")}
        data-testid={`surface-text-row-${label.id}`} onContextMenu={event => { if (!locked && !usesNativeEditingMenu(event.target) && openObjectMenu?.({ kind: "text", id: label.id }, contextMenuPoint(event))) event.preventDefault(); }}>
        <span aria-hidden="true" className="w-4 text-center text-xs tabular-nums text-muted-foreground">{index + 1}</span>
        {locked || label.pocket ? <span className="px-1">{label.pocket ? "Floor" : onTab ? "Tab" : "Bin"}</span> : <LabelLocationPicker label={`Location for ${name}`}
          placeholder={spec.fill === "solid" ? "Choose location" : "Place"}
          location={onTab ? surfaceTextTabKey(spec, label, shelves) : "bin"}
          locations={locations} onChange={key => move(label.id, key === "bin" ? { surface: "bin" } : { surface: "label-tab", key })} />}
        {!locked && renamingId === label.id ? <EditableObjectName key={label.id} kind="surface-text" name={name}
          onRename={name => update(spec.surfaceTexts.map(item => item.id === label.id ? { ...item, name } : item), "Rename surface text")}
          onDone={() => setRenamingId(null)} /> : <button type="button" className="flex min-h-8 min-w-0 flex-1 items-center gap-2 rounded px-2 py-1 text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring [@media(pointer:coarse)]:min-h-11"
          aria-label={`${name} — edit surface text properties`} title={locked ? "Enable experimental features to edit" : "Double-click to rename"} onDoubleClick={locked ? undefined : startRenaming} aria-pressed={label.id === selectedSurfaceTextId}
          aria-controls="surface-text-properties" data-object-id={label.id} data-testid={`button-select-surface-text-${label.id}`}
          onClick={event => { dispatch({ type: "SELECT_SURFACE_TEXT", id: label.id }); openObject("text", label.id, event.currentTarget); }}>
          <ObjectName name={name} />
        </button>}
        {!locked && <ObjectActions name={name} compact>
        <Button size="icon" variant="ghost" className="h-8 w-8 shrink-0" aria-label={`Rename ${name}`} onClick={startRenaming}><Pencil className="h-3.5 w-3.5" /></Button>
        <Button size="icon" variant="ghost" className="h-8 w-8 shrink-0" aria-label={`Remove ${name}`}
          onClick={() => update(spec.surfaceTexts.filter(item => item.id !== label.id), "Remove surface text")}><Trash2 className="h-3.5 w-3.5" /></Button>
        </ObjectActions>}
        {onTab && spec.fill === "solid" && <LabelRecovery id={label.id} />}
      </div>; })}
    </div>
    {canAddFixedText && <AddObjectButton className="w-full" disabled={labels.length >= 32} onClick={()=>addText()} data-testid="button-add-surface-text">Add text</AddObjectButton>}
    {enabled && spec.fill==="solid" && <ArtworkLibrary disabled={labels.length>=32} onPlace={(artwork,widthMm)=>addText({artwork,widthMm})}/>}
    {!inspector && <SurfaceTextProperties remainingMm={remainingMm} />}
    {labels.length > 0 && <div className="flex items-center gap-1">
      <Button size="sm" variant="outline" className="flex-1" onClick={onPositionText}>Position text in Layout</Button>
      <HelpHint label="surface text exports">Choose Save 3MF → Multicolor for color or Separate parts for named labels. STL joins raised artwork to the bin. Engravings stay open. Flush insets lose their contrast in STL.</HelpHint>
    </div>}
  </div>;
}

function SavedArtworkNotice() {
  const { setEnabled } = useExperimentalFeatures();
  return <div className="space-y-1 p-2 text-xs">
    <p>Saved artwork is read-only. It stays in previews and exports.</p>
    <Button variant="link" size="sm" className="h-auto whitespace-normal p-0 text-xs"
      onClick={() => setEnabled(true)}>Enable experimental features to edit artwork</Button>
  </div>;
}

/** Mounted independently of the list so collapsing it keeps the selected editor available. */
export function SurfaceTextProperties({ remainingMm }: { remainingMm?: number }): JSX.Element | null {
  const mobile = useMobileObjectTools();
  const { spec, selectedSurfaceTextId, dispatch } = useBin();
  const inspector = useSelectionInspector();
  const selected = spec.surfaceTexts.find(label => label.id === selectedSurfaceTextId);
  const update = (labels: SurfaceText[], historyLabel: string, transient = false) =>
    dispatch({ type: "PATCH_SPEC", patch: { surfaceTexts: labels }, historyLabel, transient });
  const { enabled } = useExperimentalFeatures();
  if (selected && !enabled && isExperimentalArtwork(selected)) return <SavedArtworkNotice />;
  if (selected && (inspector?.tool === "translate" || inspector?.tool === "rotate")) return <SurfaceTextTransformControls mode={inspector.tool} />;
  return selected ? <PropertySurface id="surface-text-properties" tone="cyan" aria-label="Surface text properties">
    {mobile && !inspector && <MobileObjectHeading kind="text" name={surfaceTextName(selected)} />}
    <TextEditor remainingMm={remainingMm} key={selected.id} label={selected} index={spec.surfaceTexts.indexOf(selected)}
      onChange={(patch, transient) => update(spec.surfaceTexts.map(item => item.id === selected.id ? { ...item, ...patch } : item), "Edit surface text", transient)}
      onRemove={() => update(spec.surfaceTexts.filter(item => item.id !== selected.id), "Remove surface text")} />
  </PropertySurface> : null;
}

/** The phone tray keeps size and relief close at hand; wording and placement stay in their editors. */
export function SurfaceTextQuickControls(): JSX.Element | null {
  const { spec, selectedSurfaceTextId, dispatch } = useBin();
  const selected = spec.surfaceTexts.find(label => label.id === selectedSurfaceTextId);
  const { enabled } = useExperimentalFeatures();
  if (!selected) return null;
  if (!enabled && isExperimentalArtwork(selected)) return <SavedArtworkNotice />;
  const symbolOnly = !!selected.symbol && !selected.text.trim();
  const heightLabel = selected.style === "inset" ? "Inset depth" : selected.style==="deboss" ? "Engraving depth" : "Raised height";
  const update = (key: "widthMm" | "sizeMm" | "symbolSizeMm" | "heightMm", value: number, transient = false) => dispatch({
    type: "PATCH_SPEC", historyLabel: "Edit surface text", transient,
    patch: { surfaceTexts: spec.surfaceTexts.map(label => label.id === selected.id ? { ...label, ...numberPatch(label, key, value) } : label) },
  });
  return <div key={selected.id} className="grid grid-cols-2 gap-2" data-testid="surface-text-quick-controls">
    <Label className="block min-w-0 space-y-1 text-xs"><span className="block">{selected.artwork ? "Logo width" : symbolOnly ? "Symbol size" : "Text size"} · mm</span>
      <span className="grid">
      <DraftNumberInput aria-label={`${selected.artwork ? "Logo width" : symbolOnly ? "Symbol size" : "Text size"} (mm)`} className="h-11 w-full text-base"
        value={selected.widthMm ?? (symbolOnly ? selected.symbolSizeMm ?? selected.sizeMm : selected.sizeMm)} min={selected.artwork?0.2:2} max={selected.artwork?672:40} step={0.5} displayPrecision={2}
        onValueChange={value => update(selected.artwork?"widthMm":symbolOnly ? "symbolSizeMm" : "sizeMm", value, true)}
        onValueCommit={value => update(selected.artwork?"widthMm":symbolOnly ? "symbolSizeMm" : "sizeMm", value)} />
      </span>
    </Label>
    <Label className="block min-w-0 space-y-1 text-xs"><span className="block">{heightLabel} · mm</span>
      <span className="grid">
      <DraftNumberInput aria-label={`${heightLabel} (mm)`} className="h-11 w-full text-base" value={selected.heightMm} min={0.2} max={5} step={0.2} displayPrecision={2}
        onValueChange={value => update("heightMm", value, true)} onValueCommit={value => update("heightMm", value)} />
      </span>
    </Label>
  </div>;
}

/** Surface-anchored text uses the same XY / Z controls in Layout and 3D. */
export function SurfaceTextTransformControls({ mode }: { mode?: "translate" | "rotate" }): JSX.Element | null {
  const bin = useBin();
  const selected = bin.spec.surfaceTexts.find(label => label.id === bin.selectedSurfaceTextId);
  const { enabled } = useExperimentalFeatures();
  if (!selected) return null;
  if (!enabled && isExperimentalArtwork(selected)) return <SavedArtworkNotice />;
  const tool = mode ?? bin.textTool;
  const update = (patch: Partial<SurfaceText>, transient: boolean) => bin.dispatch({ type: "PATCH_SPEC",
    patch: { surfaceTexts: bin.spec.surfaceTexts.map(label => label.id === selected.id ? { ...label, ...patch } : label) },
    transient, historyLabel: tool === "translate" ? "Move surface text" : "Rotate surface text" });
  return <div className="space-y-3 p-2" data-testid="text-transform-controls">
    <div className="flex flex-wrap gap-1">
      {!mode && (["translate", "rotate"] as const).map(tool => <Button key={tool} size="sm" variant={bin.textTool === tool ? "secondary" : "ghost"} aria-pressed={bin.textTool === tool} onClick={() => bin.dispatch({ type: "SET_TEXT_TOOL", tool })}>{tool === "translate" ? "Move" : "Rotate"}</Button>)}
      <Button size="sm" className="min-h-11" variant={bin.textSnap ? "secondary" : "outline"} aria-pressed={bin.textSnap} onClick={() => bin.dispatch({ type: "SET_TEXT_SNAP", snap: !bin.textSnap })}>Snap · 1 mm / 5°</Button>
    </div>
    {tool === "translate" ? <div className="grid grid-cols-2 gap-2">{(["x", "y"] as const).map(axis => <Label key={axis} className="space-y-1 text-xs">{axis.toUpperCase()} · mm
      <DraftNumberInput aria-label={`Move text ${axis.toUpperCase()}`} className="h-11 w-full" value={selected.position[axis]} displayPrecision={2} min={-672} max={672} step={bin.textSnap ? 1 : "any"}
        onValueChange={value => update({ position: { ...selected.position, [axis]: value } }, true)} onValueCommit={value => update({ position: { ...selected.position, [axis]: value } }, false)} />
    </Label>)}</div> : <Label className="block space-y-1 text-xs">Z · degrees
      <DraftNumberInput aria-label="Rotate text Z" className="h-11 w-full" value={selected.rotationDeg} displayPrecision={2} min={-180} max={180} step={bin.textSnap ? 5 : "any"}
        onValueChange={rotationDeg => update({ rotationDeg }, true)} onValueCommit={rotationDeg => update({ rotationDeg }, false)} />
    </Label>}
    <p className="text-xs text-muted-foreground">Text stays anchored to its surface. Arrange and Link apply to pockets and finger access.</p>
  </div>;
}

function TextEditor({ label, index, onChange, onRemove, remainingMm }: {
  remainingMm?: number;
  label: SurfaceText; index: number;
  onChange: (patch: Partial<SurfaceText>, transient?: boolean) => void;
  onRemove: () => void;
}): JSX.Element {
  const id = useId();
  const { spec,cutouts,materials,dispatch } = useBin();
  const { shapes } = useShapeLibrary();
  const { enabled } = useExperimentalFeatures();
  const seats = !enabled ? [] : cutouts.filter(c=>!c.role && !c.profileBottom).flatMap((p,i)=>
    (p.split ? [0,1] as const : [0] as const).map(section=>({
      key:"seat-"+i+"-"+section, p, section, name:(p.name || "Pocket "+(i+1))+(p.split ? (section?" · B":" · A"):"")
    })));
  const seat=seats.find(s=>s.p.id===label.pocket?.id && s.section===label.pocket.section);
  const actualColor=artworkColor(label, spec, materials, materials.colorStackingRim?materials.stackingRimColor:materials.binColor, cutouts);
  const { draft, error, change, commit, changeSymbol } = useSurfaceTextWording(label);
  const move = useLabelLocation();
  const numeric = (key: SurfaceTextNumberKey,
    name: string, unit: "mm" | "°", min: number, max: number, step: number, caption = name) =>
    <Label className="block min-w-0 space-y-1 text-xs">
      <span className="block">{caption}</span>
      <span className="grid grid-cols-[minmax(0,1fr)_auto] items-start gap-1.5">
        <DraftNumberInput aria-label={`${name} (${unit})`} className="h-8 w-full min-w-0" value={label[key] ?? (key === "symbolSizeMm" ? label.sizeMm : key === "symbolGapMm" ? surfaceTextSymbolGap(label) : 0)}
          min={min} max={max} step={step} displayPrecision={2}
          onValueChange={value => updateNumber(key, value, true)} onValueCommit={value => updateNumber(key, value)} />
        <span className="pt-2 text-[11px] text-muted-foreground">{unit}</span>
      </span>
    </Label>;
  const updateNumber = (key: SurfaceTextNumberKey, value: number, transient = false) =>
    onChange(numberPatch(label, key, value), transient);
  return <fieldset className="min-w-0 space-y-2" data-testid="surface-text-editor">
    <legend className="sr-only">Text {index + 1}</legend>
    {label.artwork ? <div className="space-y-2">
      <div className="truncate text-xs font-medium">{label.artwork.name}</div>
      {numeric("widthMm","Logo width","mm",0.2,672,0.5)}
      <div className="flex flex-wrap gap-1">
        <ArtworkLibrary replace onPlace={artwork=>onChange({artwork})}/>
        <SaveArtwork art={label.artwork}/>
      </div>
    </div> : <>
    <div className="flex items-center gap-2">
      <Label htmlFor={id} className="shrink-0 text-xs">Text</Label>
      <Input id={id} type="text" value={draft} maxLength={120} className="h-8 min-w-0 flex-1" aria-invalid={!!error}
        onChange={event => change(event.target.value)} onBlur={commit}
        onKeyDown={event => { if (event.key === "Enter") event.currentTarget.blur(); }} />
      <Button size="icon" variant="ghost" className="h-8 w-8 shrink-0 text-muted-foreground hover:text-destructive [@media(pointer:coarse)]:h-11 [@media(pointer:coarse)]:w-11" aria-label={`Remove text ${index + 1}`} onClick={onRemove}><Trash2 className="h-4 w-4" /></Button>
    </div>
    {error && <p role="alert" className="text-xs text-destructive">{error}</p>}
    <div className="grid grid-cols-[repeat(auto-fit,minmax(min(100%,8rem),1fr))] items-end gap-3">
      <SurfaceTextFontPicker label={label} index={index} id={`${id}-font`} onChange={font => onChange({ font })} />
      {numeric("sizeMm", "Text size", "mm", 2, 40, 0.5)}
    </div>
    </>}
    <div className="space-y-2" role="group" aria-label="Label placement and height">
      <div className="flex items-center gap-2">
        <Label htmlFor={`${id}-surface`} className="shrink-0 text-xs">Surface</Label>
        <Select value={label.pocket ? seat?.key ?? "missing" : surfaceTextSurface(spec, label)} disabled={spec.fill === "none"} onValueChange={surface => {
          const next=seats.find(s=>s.key===surface);
          if(next) onChange({surface:"bin",orphanedTab:undefined,pocket:{id:next.p.id,section:next.section,upright:false},position:seatCenter(next.p, next.section, shapes)});
          else if(surface==="bin" || surface==="label-tab") move(label.id, { surface });
        }}>
          <SelectTrigger id={`${id}-surface`} aria-label="Text surface" className="h-8 min-w-0 flex-1 text-xs"><SelectValue /></SelectTrigger>
          <SelectContent>
            {spec.fill === "solid" && <SelectItem value="bin">Bin surface</SelectItem>}
            {label.pocket && !seat && <SelectItem disabled value="missing">Missing floor</SelectItem>}
            {spec.fill==="solid" && seats.map(s=><SelectItem key={s.key} value={s.key}>Floor · {s.name}</SelectItem>)}
            <SelectItem value="label-tab" disabled={!!activeSnapLabelSettings(spec) || (!spec.labelTab && label.surface !== "label-tab")}>Label tabs</SelectItem>
          </SelectContent>
        </Select>
        <HelpHint label="text surface">{enabled && "Choose a planar pocket floor to follow its position and depth. "}Hollow bins place text on label tabs. Bin surface is available with solid fill. Label tabs places text on the horizontal shelves, including with slanted walls. Drag text over a shelf in Layout.</HelpHint>
      </div>
      {label.pocket && <div className="flex flex-wrap items-center gap-2 text-xs">
        <label className="flex items-center gap-2"><input type="checkbox" checked={label.pocket.upright} onChange={e=>onChange({pocket:{...label.pocket!,upright:e.target.checked}})}/>Keep upright</label>
        {seat && <Button type="button" size="sm" variant="outline" onClick={()=>onChange({position:seatCenter(seat.p, seat.section, shapes)})}>Recenter</Button>}
      </div>}
      {spec.fill === "none" && !spec.labelTab && <p className="text-xs text-muted-foreground">Enable label tabs in Construction to support this text.</p>}
      <div className="flex items-center gap-2">
        <Label htmlFor={`${id}-style`} className="shrink-0 text-xs">Lettering</Label>
        <Select value={label.style ?? "raised"} onValueChange={(style: "inset" | "raised" | "deboss") => onChange({ style })}>
          <SelectTrigger id={`${id}-style`} aria-label="Surface text lettering" className="h-8 min-w-0 flex-1 text-xs"><SelectValue /></SelectTrigger>
          <SelectContent>
            <SelectItem value="raised">Raised</SelectItem>
            {enabled && <SelectItem value="deboss">Deboss</SelectItem>}
            <SelectItem value="inset">Inset</SelectItem>
          </SelectContent>
        </Select>
        <HelpHint label="lettering style">{enabled && "Deboss cuts into the surface. "}Inset fills the lettering with the text color up to the surface. Raised embosses it above the surface.</HelpHint>
      </div>
      <div className="grid grid-cols-[repeat(auto-fit,minmax(min(100%,8rem),1fr))] gap-3">
        {numeric("heightMm", label.style === "inset" ? "Inset depth" : label.style==="deboss" ? "Engraving depth" : "Raised height", "mm", 0.2, 5, 0.2)}
        {numeric("rotationDeg", "Label rotation", "°", -180, 180, 5)}
      </div>
      {label.style === "deboss" && remainingMm !== undefined && <p className="text-xs text-muted-foreground">Thinnest material below engraving · {remainingMm.toFixed(2)} mm</p>}
      {enabled && label.style!=="deboss" && <>
        <div className="flex items-center gap-2">
          <Label className="text-xs" htmlFor={id+"-ink"}>Color</Label>
          <Select value={!label.ink?"default":label.ink==="surface"?"surface":"custom"}
            onValueChange={value=>onChange({ink:value==="default"?undefined:value==="surface"?"surface":actualColor})}>
            <SelectTrigger className="h-8 text-xs" id={id+"-ink"}><SelectValue/></SelectTrigger>
            <SelectContent><SelectItem value="default">Default</SelectItem><SelectItem value="surface">Match surface</SelectItem><SelectItem value="custom">Custom</SelectItem></SelectContent>
          </Select>
          {label.ink && label.ink!=="surface" && <input type="color" aria-label="Custom artwork color" value={label.ink} onChange={e=>onChange({ink:e.target.value})}/>}
        </div>
        {label.style==="inset" && actualColor.toLowerCase()===artworkColor({...label, ink:"surface"}, spec, materials, actualColor, cutouts).toLowerCase() &&
          <p className="text-xs text-muted-foreground">This flush inset matches the surface and may be invisible.</p>}
      </>}
      {label.pocket && (label.style??"raised")==="raised" && <div className="space-y-1 text-xs">
        <p>Raised by {label.heightMm} mm. This may affect tool seating.</p>
        <Button type="button" size="sm" variant="outline" onClick={()=>onChange({style:"deboss"})}>Convert to deboss</Button>
        <Button type="button" size="sm" variant="outline" onClick={()=>onChange({style:"inset"})}>Convert to inset</Button>
      </div>}
      <LabelPositionFields position={label.position} onChange={(position, transient) => onChange({ position }, transient)} />
    </div>
    {enabled && <Button type="button" size="sm" variant="outline" disabled={spec.surfaceTexts.length>=32} onClick={()=>{
      const copy={...label,id:crypto.randomUUID(),position:{x:Math.min(672,label.position.x+3),y:Math.max(-672,label.position.y-3)}};
      dispatch({type:"PATCH_SPEC",patch:{surfaceTexts:[...spec.surfaceTexts,copy]},historyLabel:"Duplicate artwork"});
      dispatch({type:"SELECT_SURFACE_TEXT",id:copy.id});
    }}>Duplicate {label.artwork?"logo":"text"}</Button>}
    {!label.artwork && <div className="space-y-2 border-t pt-2" role="group" aria-label="Symbol settings">
      <SurfaceTextSymbolPicker id={`${id}-symbol`} symbol={label.symbol} rotationDeg={label.symbolRotationDeg} canRemove={!!draft.trim()} onChange={changeSymbol} />
      {label.symbol && <div className="grid grid-cols-[repeat(auto-fit,minmax(min(100%,8rem),1fr))] gap-3">
        {numeric("symbolSizeMm", "Symbol size", "mm", 2, 40, 0.5, "Size")}
        {numeric("symbolRotationDeg", "Symbol rotation", "°", -180, 180, 5, "Rotation")}
      </div>}
      {label.symbol && label.text.trim() && numeric("symbolGapMm", "Text gap", "mm", 0, 40, 0.5)}
    </div>}
  </fieldset>;
}
