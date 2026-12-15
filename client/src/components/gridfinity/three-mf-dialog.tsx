import { useRef, useState, type RefObject } from "react";
import { Box, Boxes, Paintbrush, Printer } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { ProjectBackupOption } from "./export-confirmation-dialog";

const formats = [
  { name: "One color", key: "3mf", id: "single-color", Icon: Box },
  { name: "Separate parts", key: "3mf-multicolor", id: "multicolor", Icon: Boxes },
  { name: "Painted model for Bambu", key: "3mf-bambu", id: "bambu", Icon: Paintbrush },
  { name: "Prusa project preview", key: "3mf-prusa", id: "prusa", Icon: Printer },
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
    "3mf-multicolor": parts ? `Separate ${parts} for slicer assignment. Each part keeps its name.`
      : "Add surface text or choose a label background, floor, rim or border color in Materials & Colors to enable color formats.",
    "3mf-bambu": "One painted model. The body, labels and text are no longer separate named parts.",
    "3mf-prusa": "Open as a project in PrusaSlicer 2.9 and 3.0 alpha for filament slots and colors. This is a preview setup. Please select your actual printer and print settings before printing.",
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
        <ul data-format-overview className="grid grid-cols-2 gap-x-3 gap-y-1 text-xs font-medium [@media(min-width:640px)_and_(min-height:750px)]:hidden"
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
            const caveat = key === "3mf-multicolor" && !!parts;
            const description = "export-" + id + "-description";
            return <li key={key}>
              <Button variant="outline" className="h-auto min-h-11 w-full items-start justify-start whitespace-normal px-3 py-2.5 text-left"
                aria-label={name} aria-describedby={[description, caveat && "bambu-multicolor-import-warning",
                  key !== "3mf" && floorWarning && "export-floor-warning"].filter(Boolean).join(" ")}
                disabled={disabled || (key !== "3mf" && !parts)}
                data-testid={"button-export-" + id + "-3mf"} onClick={() => { onClose(); onExport(key, includeProject); }}>
                <Icon className="mt-0.5 h-4 w-4 shrink-0" aria-hidden />
                <span className="min-w-0 flex-1">
                  <span className="block text-sm font-semibold">{name}</span>
                  <span id={description} className="block text-[13px] font-normal leading-snug">{descriptions[key]}</span>
                </span>
              </Button>
              {caveat && <p id="bambu-multicolor-import-warning" data-testid="export-bambu-color-warning"
                className="mt-1 rounded-md border border-amber-500/40 bg-amber-500/10 p-2.5 text-xs leading-relaxed text-amber-900 dark:text-amber-100">
                <strong>Bambu Studio 2.9.1.70</strong> loses colors on separate parts. Choose Painted model for Bambu to keep colors in one model.
                {" "}A fix for separate-part imports is in progress. <a href="https://github.com/wcscr/pocketry/issues/211" target="_blank" rel="noopener noreferrer" className="underline underline-offset-2">Follow the fix</a>.
              </p>}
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
