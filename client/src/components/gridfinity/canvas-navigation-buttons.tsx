import { Hand, Maximize2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";

const buttonClass = "h-11 w-11 rounded-none border-b md:h-9 md:w-9 [@media(pointer:coarse)]:min-h-11 [@media(pointer:coarse)]:min-w-11";

/** Keep pan and fit in the same order immediately above the ruler in both views. */
export function CanvasNavigationButtons({ panLabel, panning, onPan, fitLabel, onFit, fitTestId }: {
  panLabel: string;
  panning: boolean;
  onPan: () => void;
  fitLabel: string;
  onFit: () => void;
  fitTestId?: string;
}) {
  return <>
    <Button type="button" variant="ghost" size="icon"
      className={cn(buttonClass, panning && "bg-accent text-accent-foreground ring-1 ring-inset ring-primary/40")}
      aria-label={panLabel} aria-pressed={panning} title={panning ? "Stop panning" : panLabel} onClick={onPan}>
      <Hand className="h-4 w-4" aria-hidden />
    </Button>
    <Button type="button" variant="ghost" size="icon" className={buttonClass}
      aria-label={fitLabel} title={fitLabel} data-testid={fitTestId} onClick={onFit}>
      <Maximize2 className="h-4 w-4" aria-hidden />
    </Button>
  </>;
}
