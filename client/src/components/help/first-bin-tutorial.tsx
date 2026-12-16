import { CirclePlay } from "lucide-react";

/** Leave the workspace open and only contact YouTube when the viewer follows the link. */
export function FirstBinTutorial(): JSX.Element {
  return (
    <a
      href="https://youtu.be/0zuNKlrABJk"
      target="_blank"
      rel="noopener noreferrer"
      className="group flex min-h-11 w-fit items-center gap-2 rounded-sm text-sm text-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
    >
      <CirclePlay aria-hidden="true" className="h-5 w-5 shrink-0" />
      <span className="flex flex-wrap items-baseline gap-x-2">
        <span className="font-medium underline underline-offset-4 group-hover:no-underline">TUTORIAL: Your first Gridfinity bin</span>
        <span className="text-xs text-muted-foreground">YouTube · 10:41</span>
      </span>
      <span className="sr-only"> (opens in a new tab)</span>
    </a>
  );
}
