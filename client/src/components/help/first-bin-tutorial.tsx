import { CirclePlay } from "lucide-react";

/** Leave the workspace open and only contact YouTube when the viewer follows the link. */
export function FirstBinTutorial(): JSX.Element {
  return (
    <div className="space-y-1">
      <VideoLink href="https://www.youtube.com/shorts/VySyX1KOaI4" duration="0:28"
        title="SHORT: From a photo to a custom Gridfinity bin" />
      <VideoLink href="https://youtu.be/0zuNKlrABJk" duration="10:41"
        title="FULL TUTORIAL: Your first Gridfinity bin" />
    </div>
  );
}

function VideoLink({ href, title, duration }: { href: string; title: string; duration: string }): JSX.Element {
  return (
    <a
      href={href}
      target="_blank"
      rel="noopener noreferrer"
      className="group flex min-h-11 w-fit items-center gap-2 rounded-sm py-1 text-sm text-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
    >
      <CirclePlay aria-hidden="true" className="h-5 w-5 shrink-0" />
      <span className="flex flex-wrap items-baseline gap-x-2 gap-y-1">
        <span className="text-balance font-medium underline underline-offset-4 group-hover:no-underline">{title}</span>
        <span className="text-xs text-muted-foreground">YouTube · {duration}</span>
      </span>
      <span className="sr-only"> (opens in a new tab)</span>
    </a>
  );
}
