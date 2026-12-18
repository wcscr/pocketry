import { useRef, useState, type RefObject } from "react";
import { Box, Boxes, Paintbrush } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { ProjectBackupOption } from "./export-confirmation-dialog";

const formats = [
  { name: "One color", key: "3mf", id: "single-color", Icon: Box },
  { name: "Multicolor", key: "3mf-prusa", id: "multicolor", Icon: Paintbrush },
  { name: "Separate parts", key: "3mf-multicolor", id: "separate-parts", Icon: Boxes },
] as const;
export type ThreeMfFormat = typeof formats[number]["key"];

/** Mount per export so saving an editable copy always requires an explicit choice. */
export function ThreeMfDialog({ trigger, dimensions, hasText, parts, floorWarning, disabled, onClose, onExport }: {
  trigger: RefObject<HTMLButtonElement>;
  dimensions: string;
  hasText: boolean;
  parts: string | null;
  floorWarning: boolean;
  disabled: boolean;
  onClose: () => void;
  onExport: (format: ThreeMfFormat, includeProject: boolean) => void;
}) {
  const title = useRef<HTMLHeadingElement>(null);
  const [includeProject, setIncludeProject] = useState(false);
  const descriptions: Record<ThreeMfFormat, string> = {
    "3mf": (hasText ? "Body and separate text parts use the body color." : "One model using the body color.")
      + (parts ? " This discards the other colors." : ""),
    "3mf-prusa": parts
      ? "One painted model. Check filament matches in Bambu Studio. In PrusaSlicer, open as a project for colors, then select your printer and print settings."
      : "Add surface text or choose a label background, floor, rim or border color in Materials & Colors.",
    "3mf-multicolor": parts
      ? `Separate ${parts} for slicer assignment. Each part keeps its name. Bambu Studio may assign one filament to all parts.`
      : "Keep named parts to assign filaments manually.",
  };
  return <Dialog open onOpenChange={open => { if (!open) onClose(); }}>
    <DialogContent className="flex min-w-0 flex-col gap-0 overflow-hidden p-0 sm:max-w-lg"
      onOpenAutoFocus={event => { event.preventDefault(); title.current?.focus({ preventScroll: true }); }}
      onCloseAutoFocus={event => { event.preventDefault(); trigger.current?.focus({ preventScroll: true }); }}>
      <DialogHeader className="shrink-0 px-4 pb-2 pt-4 pr-12">
        <DialogTitle tabIndex={-1} ref={title}>Choose a 3MF format</DialogTitle>
      </DialogHeader>
      <div className="min-h-0 space-y-3 overflow-y-auto overscroll-contain px-4 pb-4 sm:px-5">
        <DialogDescription>{dimensions}</DialogDescription>
        <ul data-format-overview className="flex flex-wrap gap-x-3 gap-y-1 text-xs font-medium [@media(min-width:640px)_and_(min-height:750px)]:hidden"
          aria-label="Format overview">
          {formats.map(({ key, name, Icon }) => <li key={key} className="flex items-start gap-1">
            <Icon aria-hidden className="mt-0.5 h-3.5 w-3.5 shrink-0" />{name}
          </li>)}
        </ul>
        <ProjectBackupOption checked={includeProject} onChange={setIncludeProject} />
        {floorWarning && <div id="export-floor-warning" className="rounded-md border border-amber-500/40 bg-amber-500/10 p-2.5 text-xs text-amber-900 dark:text-amber-100" role="status" data-testid="export-floor-color-warning">
          <p className="font-semibold">Floor color may show on the underside.</p>
          <p>Review the canvas warnings. A shallower pocket or thinner color layer can keep the color inside the bin.</p>
        </div>}
        <ul className="space-y-2">
          {formats.map(({ key, name, id, Icon }) => {
            const description = "export-" + id + "-description";
            return <li key={key}>
              <Button variant="outline" className="h-auto min-h-11 w-full items-start justify-start whitespace-normal px-3 py-2.5 text-left"
                aria-label={name} aria-describedby={[description,
                  key !== "3mf" && floorWarning && "export-floor-warning"].filter(Boolean).join(" ")}
                disabled={disabled || (key !== "3mf" && !parts)}
                data-testid={"button-export-" + id + "-3mf"} onClick={() => { onClose(); onExport(key, includeProject); }}>
                <Icon className="mt-0.5 h-4 w-4 shrink-0" aria-hidden />
                <span className="min-w-0 flex-1">
                  <span className="block text-sm font-semibold">{name}</span>
                  <span id={description} className="block text-[13px] font-normal leading-snug">{descriptions[key]}</span>
                </span>
              </Button>
            </li>;
          })}
        </ul>
      </div>
      <div className="shrink-0 border-t px-3 py-1 text-right">
        <Button variant="ghost" className="min-h-11 w-full sm:w-auto" onClick={onClose}>Cancel</Button>
      </div>
    </DialogContent>
  </Dialog>;
}
