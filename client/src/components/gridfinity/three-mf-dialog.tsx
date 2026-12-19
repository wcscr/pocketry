import { useRef, useState, type RefObject } from "react";
import { Box, Boxes, Paintbrush } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { HelpHint } from "@/components/ui/help-hint";
import { ProjectBackupOption } from "./export-confirmation-dialog";

const formats = [
  { name: "One color", key: "3mf", id: "single-color", Icon: Box, summary: "Use only the body color" },
  { name: "Multicolor", key: "3mf-prusa", id: "multicolor", Icon: Paintbrush, summary: "Keep your colors on one model" },
  { name: "Separate parts", key: "3mf-multicolor", id: "separate-parts", Icon: Boxes, summary: "Set part colors in your slicer" },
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
  const enableColors = "Add surface text or choose a label background, floor, rim or border color in Materials & Colors.";
  const hints: Record<ThreeMfFormat, string> = {
    "3mf": hasText
      ? "Text stays separate and uses the body color. This file omits the other colors."
      : "Export one model in the body color. This leaves your project colors unchanged.",
    "3mf-prusa": parts
      ? "Pocketry paints the model for you. Check filament matches in Bambu Studio. In PrusaSlicer, open as a project for colors, then select your printer and print settings."
      : enableColors,
    "3mf-multicolor": parts
      ? `Give ${hasText ? "just the lettering" : "one part"} a different filament without repainting, even when parts share a color. Named parts include ${parts}. Bambu Studio may assign one filament to all parts.`
      : enableColors,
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
        <ProjectBackupOption checked={includeProject} onChange={setIncludeProject} />
        {floorWarning && <div className="flex items-center justify-between rounded-md border border-amber-500/40 bg-amber-500/10 pl-3 text-xs text-amber-900 dark:text-amber-100" data-testid="export-floor-color-warning">
          <p id="export-floor-warning" role="status" className="py-2 font-semibold">Floor color may show on the underside.</p>
          <span className="flex w-11 shrink-0 justify-center">
            <HelpHint label="floor color">Check the canvas warnings. Try a shallower pocket or a thinner color layer to keep the color inside the bin.</HelpHint>
          </span>
        </div>}
        {!parts && <p id="export-enable-colors" className="text-xs text-muted-foreground">Add text or use Materials &amp; Colors to enable color exports.</p>}
        <ul className="space-y-2">
          {formats.map(({ key, name, id, Icon, summary }) => {
            const description = "export-" + id + "-description";
            return <li key={key} className="flex items-center rounded-md border border-input">
              <Button variant="ghost" className="h-auto min-h-11 min-w-0 flex-1 justify-start gap-3 whitespace-normal px-3 py-2 text-left"
                aria-label={name} aria-describedby={[description,
                  key !== "3mf" && !parts && "export-enable-colors",
                  key !== "3mf" && floorWarning && "export-floor-warning"].filter(Boolean).join(" ")}
                disabled={disabled || (key !== "3mf" && !parts)}
                data-testid={"button-export-" + id + "-3mf"} onClick={() => { onClose(); onExport(key, includeProject); }}>
                <Icon className="h-4 w-4 shrink-0" aria-hidden />
                <span className="min-w-0 flex-1">
                  <span className="block text-sm font-semibold">{name}</span>
                  <span id={description} className="block text-[13px] font-normal leading-snug text-muted-foreground">{summary}</span>
                </span>
              </Button>
              <span className="flex w-11 shrink-0 justify-center">
                <HelpHint label={name}>{hints[key]}</HelpHint>
              </span>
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
