import type { BinHistory } from "@shared/gridfinity/history";
import { surfaceTextTabKey } from "@shared/gridfinity/label-tab-surfaces";
import { activeSnapLabelSettings } from "@shared/gridfinity/snap-label";
import { surfaceTextSurface, type SurfaceText } from "@shared/gridfinity/surface-text";
import type { BinSpec } from "@shared/gridfinity/types";
import { placeSurfaceTextOnTab } from "./surface-text";

/** Missing shelf anchors still belong to their shelf. Offer an explicit choice,
 * but never suggest that these or snap designs came from the bin surface. */
export function labelRecovery(history: BinHistory, id: string): "restore" | "choose" | null {
  const current = history.stack[history.index].doc.spec;
  const label = current.surfaceTexts.find(item => item.id === id);
  if (!label || current.fill !== "solid" || surfaceTextSurface(current, label) === "bin"
    || (!label.orphanedTab && surfaceTextTabKey(current, label))) return null;

  // Only the nearest transition on the live branch can explain this assignment.
  // Changes to wording or style are fine. An intervening move breaks the proof.
  let nextFill: BinSpec["fill"] = current.fill;
  for (let index = history.index; index >= 0; --index) {
    const spec = history.stack[index].doc.spec;
    const previous = spec.surfaceTexts.find(item => item.id === id);
    if (!previous || previous.orphanedTab || spec.labelTab?.snap || spec.disabledSnapLabelTab?.snap
      || previous.position.x !== label.position.x || previous.position.y !== label.position.y
      || previous.rotationDeg !== label.rotationDeg || surfaceTextTabKey(spec, previous)) return "choose";
    if (surfaceTextSurface(spec, previous) === "bin") return nextFill === "none" ? "restore" : "choose";
    if (spec.fill === "solid" && nextFill === "none") return "choose";
    nextFill = spec.fill;
  }
  return "choose";
}

export type LabelLocation = { surface: "bin"; restore?: boolean } | { surface: "label-tab"; key?: string };

/** Resolve the ID against the committed document, never against a row snapshot. */
export function relocateLabel(history: BinHistory, id: string, location: LabelLocation): SurfaceText[] | null {
  const spec = history.stack[history.index].doc.spec;
  const label = spec.surfaceTexts.find(item => item.id === id);
  if (!label) return null;
  let next: SurfaceText;
  if (location.surface === "bin") {
    if (spec.fill !== "solid" || (location.restore && labelRecovery(history, id) !== "restore")) return null;
    const { orphanedTab: _anchor, pocket: _pocket, ...placed } = label;
    next = { ...placed, surface: "bin" };
  } else {
    if (activeSnapLabelSettings(spec) && surfaceTextSurface(spec, label) !== "label-tab") return null;
    next = placeSurfaceTextOnTab(spec, { ...label, pocket:undefined, surface:"label-tab" }, location.key);
  }
  return spec.surfaceTexts.map(item => item.id === id ? next : item);
}
