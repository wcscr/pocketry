import { activeSnapLabelSettings, SNAP_LABEL_MAX_COUNT } from "@shared/gridfinity/snap-label";
import { useExperimentalFeatures } from "@/state/experimental-features";
import { createContext, useContext, useEffect, useRef, useState } from "react";
import { ArtworkLibrary } from "./artwork-library";
import { SvgPocketDialog } from "./svg-pocket-dialog";
import { BasicPocketDialog } from "./basic-pocket-dialog";
import { HollowPocketDialog } from "./hollow-pocket";
import { ChevronDown, ScanLine, CircleDot, Circle, RectangleHorizontal, Square, Type, Upload } from "lucide-react";
import { AddObjectButton } from "./add-object-button";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { BASIC_POCKET_LABELS, type BasicPocketDraft, type BasicPocketShape } from "@/lib/gridfinity/basic-shape";
import { useBin } from "@/state/bin-store";
import { usePanelState } from "@/components/layout/panel-context";
import { useHasTouchInput, useIsMobile } from "@/hooks/use-mobile";
import { useAddSurfaceText } from "./use-add-surface-text";
import { useAddFingerAccess } from "./use-add-finger-access";

/** The open designer owns the destination for every Add menu. */
export const AddLastTrace = createContext<(() => void) | null>(null);

/** Pocket picker with optional object actions for the compact toolbar. */
export function AddPocketMenu({ label = "Add pocket", className, onStart, testId = "button-add-pocket", includeFingerAccess = false, iconOnly = false }: {
  label?: string; className?: string; onStart?: () => void; testId?: string; includeFingerAccess?: boolean; iconOnly?: boolean;
}): JSX.Element {
  const { spec, dispatch } = useBin();
  const addLastTrace = useContext(AddLastTrace);
  const addSurfaceText = useAddSurfaceText(onStart);
  const { enabled: experimentalEnabled } = useExperimentalFeatures();
  const snap = spec.fill === "none" ? activeSnapLabelSettings(spec) : undefined;
  const atTextLimit = snap ? !experimentalEnabled || snap.labels.length >= SNAP_LABEL_MAX_COUNT : spec.surfaceTexts.length >= 32;
  const { setPanelOpen } = usePanelState();
  const isMobile = useIsMobile();
  const addFingerAccess = useAddFingerAccess(onStart);
  const hasTouch = useHasTouchInput();
  const keyboardChoice = useRef(false);
  const [logoOpen, setLogoOpen] = useState(false);
  useEffect(() => { if (!experimentalEnabled) setLogoOpen(false); }, [experimentalEnabled]);
  const [svgOpen, setSvgOpen] = useState(false);
  const [needsSolid, setNeedsSolid] = useState(false);
  const [dimensionKind, setDimensionKind] = useState<BasicPocketShape | null>(null);
  const draw = (kind: BasicPocketShape, drawDraft?: BasicPocketDraft) => {
    onStart?.();
    dispatch({ type: "SET_EDITOR_MODE", editorMode: `draw-${kind}`, drawDraft });
    dispatch({ type: "SET_VIEW_MODE", viewMode: "2d" });
    if (isMobile) setPanelOpen(false);
  };
  return <><DropdownMenu>
    <DropdownMenuTrigger asChild>
      <AddObjectButton className={className} data-testid={testId} title={label}>
        <span className={iconOnly ? "sr-only" : undefined}>{label}</span>{includeFingerAccess && !iconOnly && <ChevronDown className="h-4 w-4" aria-hidden />}
      </AddObjectButton>
    </DropdownMenuTrigger>
    {/* Release the menu's pointer lock before a newly opened dialog can
        be cancelled, even when the user responds immediately. */}
    <DropdownMenuContent align="start" className="data-[state=closed]:!animate-none"
      onKeyDownCapture={event => { keyboardChoice.current = event.key === "Enter" || event.key === " "; }}
      onPointerDownCapture={() => { keyboardChoice.current = false; }}>
      {(["rectangle", "square", "circle"] as const).map((kind: BasicPocketShape) => {
        const Icon = kind === "circle" ? Circle : kind === "square" ? Square : RectangleHorizontal;
        return <DropdownMenuItem key={kind} className="[@media(pointer:coarse)]:min-h-11" onSelect={() => {
          if (spec.fill !== "solid") { setNeedsSolid(true); return; }
          if (isMobile || hasTouch || keyboardChoice.current) {
            onStart?.();
            setDimensionKind(kind);
          } else draw(kind);
        }}><Icon className="mr-2 h-4 w-4" />{BASIC_POCKET_LABELS[kind]}{includeFingerAccess ? " pocket" : ""}</DropdownMenuItem>;
      })}
      <DropdownMenuSeparator />
      <DropdownMenuItem className="[@media(pointer:coarse)]:min-h-11" disabled={!addLastTrace}
        onSelect={() => {
          if (spec.fill !== "solid") { setNeedsSolid(true); return; }
          onStart?.();
          addLastTrace?.();
          if (isMobile) setPanelOpen(false);
        }}>
        <ScanLine className="mr-2 h-4 w-4" />Add last trace
      </DropdownMenuItem>
      <DropdownMenuItem className="[@media(pointer:coarse)]:min-h-11" onSelect={() => { onStart?.(); setSvgOpen(true); }}>
        <Upload className="mr-2 h-4 w-4" />Import SVG pocket
      </DropdownMenuItem>
      {includeFingerAccess && <>
        <DropdownMenuSeparator />
        <DropdownMenuItem className="[@media(pointer:coarse)]:min-h-11" onSelect={addFingerAccess}>
          <CircleDot className="mr-2 h-4 w-4" />Finger access
        </DropdownMenuItem>
        <DropdownMenuItem className="[@media(pointer:coarse)]:min-h-11" disabled={atTextLimit} onSelect={() => addSurfaceText()}>
          <Type className="mr-2 h-4 w-4" />Surface text
        </DropdownMenuItem>
        {experimentalEnabled && spec.fill === "solid" && <DropdownMenuItem className="[@media(pointer:coarse)]:min-h-11" disabled={atTextLimit} onSelect={() => setLogoOpen(true)}>
          <Upload className="mr-2 h-4 w-4" />SVG logo
        </DropdownMenuItem>}
      </>}
    </DropdownMenuContent>
  </DropdownMenu>
    {experimentalEnabled && logoOpen && <ArtworkLibrary onClose={() => setLogoOpen(false)}
      onPlace={(artwork, widthMm) => addSurfaceText({ artwork, widthMm })} />}
    {needsSolid && <HollowPocketDialog onClose={() => setNeedsSolid(false)} />}
    {svgOpen && <SvgPocketDialog onClose={() => { setSvgOpen(false); if (isMobile) setPanelOpen(false); }} />}
    {dimensionKind && <BasicPocketDialog key={dimensionKind} kind={dimensionKind}
      onClose={() => { setDimensionKind(null); if (isMobile) setPanelOpen(false); }}
      onDraw={draft => { draw(dimensionKind, draft); setDimensionKind(null); }} />}
  </>;
}
