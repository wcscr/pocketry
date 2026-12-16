import type { ObjectOrigin } from "./mobile-object-navigation";
import { createContext, useContext, type MutableRefObject } from "react";
import type { InspectorTool } from "./selection-inspector-context";

/** Phone transforms share a dock outside the canvas in both editor layouts. */
export const MobileObjectToolsContext = createContext<{
  tool: InspectorTool;
  origin: MutableRefObject<ObjectOrigin | null>;
  setTool: (tool: InspectorTool) => void;
  controls: HTMLDivElement | null;
  setControls: (controls: HTMLDivElement | null) => void;
} | null>(null);

export const useMobileObjectTools = () => useContext(MobileObjectToolsContext);
