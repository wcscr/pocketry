import { createContext, useContext } from "react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";

/** The Add menu can live in a panel, the canvas or a mobile toolbar. All
 * entry points use the same focus-only route as a loaded hollow-bin issue. */
export const GoToInterior = createContext<() => void>(() => {});

export function HollowPocketHint({ onClose }: { onClose: () => void }) {
  const navigate = useContext(GoToInterior);
  return <Button type="button" className="min-h-11 w-full" onClick={() => { onClose(); navigate(); }}>Go to Interior</Button>;
}

export function HollowPocketDialog({ onClose }: { onClose: () => void }) {
  return <Dialog open onOpenChange={open => { if (!open) onClose(); }}>
    <DialogContent className="max-w-sm">
      <DialogHeader>
        <DialogTitle>Pockets need a solid interior</DialogTitle>
        <DialogDescription>In Construction, choose Solid for pockets under Interior. Then use Add again.</DialogDescription>
      </DialogHeader>
      <HollowPocketHint onClose={onClose} />
      <Button variant="outline" className="min-h-11" onClick={onClose}>Cancel</Button>
    </DialogContent>
  </Dialog>;
}
