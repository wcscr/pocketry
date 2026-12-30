import { takePrintablesReminder } from "@/lib/printables";

/** Printables' own star link leads to the app's Makes & Comments tab. */
export function PrintablesRatingLink() {
  return (
    <a
      href="https://www.printables.com/app/kR9b4Zp-pocketry-gridfinity-bins-from-tool-photos/comments"
      target="_blank"
      rel="noopener noreferrer"
      className="mt-1 block w-fit underline underline-offset-4"
    >
      Rate Pocketry on Printables <span aria-hidden>↗</span><span className="sr-only"> (opens in a new tab)</span>
    </a>
  );
}

/** Give the optional link a little longer in the existing dismissible toast. */
export function modelExportNotice(description: string) {
  return takePrintablesReminder()
    ? { title: "Saved", description: <>{description}<PrintablesRatingLink /></>, duration: 10000 }
    : { title: "Saved", description };
}
