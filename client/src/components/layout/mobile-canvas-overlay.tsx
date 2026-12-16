import { createContext, useContext, type ReactNode } from "react";
import { createPortal } from "react-dom";

export const MobileCanvasOverlayContext = createContext<HTMLDivElement | null>(null);

/** The owning workspace supplies a toolbar or status slot outside the drawing surface. */
export function MobileCanvasOverlay({ children }: { children: ReactNode }) {
  const target = useContext(MobileCanvasOverlayContext);
  return target ? createPortal(children, target) : null;
}
