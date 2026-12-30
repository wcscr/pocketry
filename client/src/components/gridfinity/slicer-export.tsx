import { useEffect, useRef, useState } from "react";
import { ExternalLink, Printer } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { PrintablesRatingLink } from "./printables-rating";
import { takePrintablesReminder } from "@/lib/printables";
import { downloadBlob } from "@/lib/download";
import { slicerFileName, supportsPrusaSlicer, uploadToPrusa, type SlicerTarget } from "@/lib/export/prusa-import";

interface SlicerProps {
  disabled: boolean;
  format: "STL" | "3MF";
  painted?: boolean;
  description: string;
  floorWarning?: boolean;
  buildModel: () => Promise<Blob>;
}

const destinations = { prusaslicer: "PrusaSlicer", easyprint: "EasyPrint" };

/** Keep remote destinations separate from the local download and editable backup controls. */
export function SlicerExport(props: SlicerProps) {
  const [target, setTarget] = useState<SlicerTarget | null>(null);
  const trigger = useRef<HTMLButtonElement | null>(null);
  function choose(destination: SlicerTarget, button: HTMLButtonElement) {
    trigger.current = button;
    setTarget(destination);
  }
  return <div className="space-y-2 border-t pt-2" role="group" aria-label={`Open in a slicer — ${props.description}`}>
    <p className="text-sm font-medium">Open in a slicer</p>
    <div className="flex gap-2">
      {supportsPrusaSlicer(navigator) && <Button className="flex-1 px-1" variant="outline" size="sm"
        disabled={props.disabled} onClick={event => choose("prusaslicer", event.currentTarget)}>
        <Printer aria-hidden /><span className="sr-only">Open in </span>PrusaSlicer
      </Button>}
      <Button className="flex-1 px-1" variant="outline" size="sm"
        disabled={props.disabled} onClick={event => choose("easyprint", event.currentTarget)}>
        <ExternalLink aria-hidden /><span className="sr-only">Print with </span>EasyPrint
      </Button>
    </div>
    <p className="text-xs text-muted-foreground">Uploads your {props.format} to Prusa after confirmation.</p>
    {target && <SlicerDialog {...props} target={target} onClose={() => setTarget(null)}
      restoreFocus={() => trigger.current?.focus({ preventScroll: true })} />}
  </div>;
}

type Transfer =
  | { phase: "confirm" | "preparing" }
  | { phase: "uploading"; percent: number }
  | { phase: "failed"; message: string; model?: Blob }
  | { phase: "ready"; model: Blob; href: string; expires: number; showRating: boolean };

/** A fresh dialog owns each consent, in-flight upload and temporary link. */
function SlicerDialog({ target, disabled, description, format, painted, floorWarning, buildModel, onClose, restoreFocus }:
  SlicerProps & { target: SlicerTarget; onClose: () => void; restoreFocus: () => void }) {
  const [transfer, setTransfer] = useState<Transfer>({ phase: "confirm" });
  const active = useRef<AbortController | null>(null);
  const web = target === "easyprint";
  const name = destinations[target];
  const finished = transfer.phase === "ready" || transfer.phase === "failed";
  const download = finished ? transfer.model : undefined;

  function close() {
    active.current?.abort();
    onClose();
  }

  // A page restored from the back/forward cache must not resume a transfer.
  useEffect(() => {
    window.addEventListener("pagehide", close);
    return () => window.removeEventListener("pagehide", close);
  }, [close]);
  useEffect(() => () => active.current?.abort(), []);

  useEffect(() => {
    if (transfer.phase !== "ready") return;
    const timer = window.setTimeout(() => setTransfer({
      phase: "failed", message: "The temporary link expired. Close and start a new transfer.", model: transfer.model,
    }), transfer.expires - Date.now());
    return () => window.clearTimeout(timer);
  }, [transfer]);

  async function send() {
    if (active.current || disabled) return;
    const controller = new AbortController();
    active.current = controller;
    const { signal } = controller;
    setTransfer({ phase: "preparing" });
    let model: Blob | undefined;
    let href: string;
    try {
      model = await buildModel();
      if (signal.aborted) return;
      setTransfer({ phase: "uploading", percent: 0 });
      href = await uploadToPrusa(target, model, signal, percent => {
        if (!signal.aborted) setTransfer({ phase: "uploading", percent });
      });
    } catch (error) {
      if (!signal.aborted) setTransfer({
        phase: "failed", model, message: error instanceof Error ? error.message : "Unable to prepare or upload this model.",
      });
      return;
    }
    if (signal.aborted) return;
    // A browser can block a new tab or custom protocol without reporting failure.
    // Always retain a user-activated link and local download for this same model.
    setTransfer({
      phase: "ready", model, href, expires: Date.now() + 30 * 60_000,
      showRating: format === "3MF" && takePrintablesReminder(),
    });
    const link = document.createElement("a");
    link.href = href;
    link.rel = "noopener noreferrer";
    if (web) link.target = "_blank";
    link.click();
  }

  return <Dialog open onOpenChange={open => { if (!open) close(); }}>
    <DialogContent className="max-w-md grid-cols-1"
      onCloseAutoFocus={event => { event.preventDefault(); restoreFocus(); }}>
      <DialogHeader>
        <DialogTitle>Open in {name}?</DialogTitle>
        <DialogDescription className="break-words">{description} {format === "STL" ? "· STL" : painted ? "Painted 3MF" : "One-color 3MF"}</DialogDescription>
      </DialogHeader>
      {transfer.phase === "confirm" && <div className="space-y-3 text-sm">
        <p>{format === "STL" ? "Pocketry will upload only this fit-check STL to Prusa."
          : "Pocketry will upload your 3MF, including any lettering on the model, to Prusa."}{" "}
          Your original photos and editable Pocketry project stay on your device.</p>
        <p>{web ? "EasyPrint opens in a new tab and requires a Prusa account. Imported projects may stay in your account."
          : "Your browser may ask to open the installed PrusaSlicer app."}</p>
        {painted && <p>Check color assignments and select your filaments in {name}.</p>}
        {floorWarning && <p className="rounded-md bg-amber-500/10 p-2 text-amber-900 dark:text-amber-100" role="status">
          Floor color may show on the underside. Review the canvas warnings before printing.
        </p>}
        <p className="text-xs text-muted-foreground">The transfer link expires after 30 minutes.
          Prusa deletes the temporary file within a day.{" "}
          <a className="underline" href="https://slicer.printables.com/developers/import" target="_blank" rel="noopener noreferrer">Prusa transfer details</a>
        </p>
      </div>}
      {transfer.phase === "preparing" && <p role="status">Preparing {format}…</p>}
      {transfer.phase === "uploading" && <div role="status">
        Uploading to Prusa… {transfer.percent}%
        <progress aria-label="Upload progress" className="w-full" value={transfer.percent} max={100} />
      </div>}
      {transfer.phase === "failed" && <p className="text-sm text-destructive" role="alert">{transfer.message}</p>}
      {transfer.phase === "ready" && <div className="space-y-3 text-sm">
        <p role="status">{format} uploaded. If {name} didn’t open, try the link below or download the model.</p>
        <Button asChild className="w-full">
          <a href={transfer.href} target={web ? "_blank" : undefined} rel="noopener noreferrer"
            onClick={event => { if (Date.now() >= transfer.expires) event.preventDefault(); }}>
            Open again in {name}<ExternalLink aria-hidden />
          </a>
        </Button>
      </div>}
      {download && <Button variant="outline" onClick={() => downloadBlob(download, slicerFileName(download))}>
        Download {format} instead
      </Button>}
      {transfer.phase === "ready" && transfer.showRating && <PrintablesRatingLink />}
      <DialogFooter className="gap-2">
        <Button variant="ghost" onClick={close}>{finished ? "Close" : "Cancel"}</Button>
        {transfer.phase === "confirm" && <Button disabled={disabled} onClick={() => void send()}>Upload and open</Button>}
      </DialogFooter>
    </DialogContent>
  </Dialog>;
}
