import { useSyncExternalStore } from "react";
import { ExternalLink, Star } from "lucide-react";
import { Button } from "@/components/ui/button";
import { dismissPrintablesRating, showPrintablesRating, subscribePrintablesRating } from "@/lib/printables";

/** Keep the invitation beside the model controls when the visitor returns from a slicer. */
export function PrintablesRatingCard() {
  const visible = useSyncExternalStore(subscribePrintablesRating, showPrintablesRating, () => false);
  if (!visible) return null;

  return (
    <section aria-label="Rate Pocketry" className="rounded-md border border-orange-500/40 bg-orange-500/5 p-3 pb-1">
      <h3 className="flex items-center gap-2 text-sm font-semibold">
        <Star aria-hidden className="h-4 w-4 shrink-0 fill-orange-400/20 text-orange-600 dark:text-orange-400" />
        Enjoying Pocketry?
      </h3>
      <p className="mb-3 mt-1 text-xs leading-relaxed text-muted-foreground">
        Your feedback helps other makers discover Pocketry.
      </p>
      <Button asChild size="sm" className="h-auto min-h-9 w-full whitespace-normal bg-orange-700 px-2 py-2 text-center text-white hover:bg-orange-800">
        <a
          href="https://www.printables.com/app/kR9b4Zp-pocketry-gridfinity-bins-from-tool-photos/comments"
          target="_blank" rel="noopener noreferrer"
          onClick={() => dismissPrintablesRating("never")}
          onAuxClick={event => { if (event.button === 1) dismissPrintablesRating("never"); }}
        >
          Rate Pocketry on Printables <ExternalLink aria-hidden />
          <span className="sr-only"> (opens in a new tab)</span>
        </a>
      </Button>
      <div className="mt-1 flex flex-wrap items-center justify-evenly text-muted-foreground">
        <Button variant="ghost" size="sm" className="px-2 text-xs" onClick={() => dismissPrintablesRating("later")}>
          Maybe later
        </Button>
        <Button variant="ghost" size="sm" className="px-2 text-xs" onClick={() => dismissPrintablesRating("never")}>
          Don't ask again
        </Button>
      </div>
    </section>
  );
}
