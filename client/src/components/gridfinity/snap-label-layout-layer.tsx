import { labelTabSurfaces } from "@shared/gridfinity/label-tab-surfaces";
import { activeSnapLabelSettings, removeSnapLabel, snapLabelTabKeys, snapLabelTextInLayout, snapLabelTextOffset,
  type SnapLabelSettings } from "@shared/gridfinity/snap-label";
import { normalizeSurfaceTextRotation } from "@shared/gridfinity/surface-text";
import { useBin } from "@/state/bin-store";
import { SurfaceTextLayer } from "./surface-text-layer";

export interface SnapLabelLayoutSelection {
  index: number | null;
  select: (index: number | null, edit?: boolean) => void;
}

export function SnapLabelLayoutLayer({ selection, interactive, edgeBandColor, inverseScale, invalidIds }: {
  selection: SnapLabelLayoutSelection;
  interactive: boolean;
  edgeBandColor?: string;
  inverseScale: number;
  invalidIds?: ReadonlySet<string>;
}): JSX.Element | null {
  const { spec, selectedSurfaceTextId, dispatch } = useBin();
  const tab = spec.labelTab, snap = activeSnapLabelSettings(spec);
  if (!tab || !snap?.labels.length) return null;
  const shelves = labelTabSurfaces(spec);
  const keys = snapLabelTabKeys(snap, shelves);
  const selectedIndex = selectedSurfaceTextId ? null : selection.index;
  const labels = shelves.flatMap(shelf => {
    const index = selectedIndex !== null && keys[selectedIndex] === shelf.key ? selectedIndex : keys.indexOf(shelf.key);
    return index < 0 ? [] : [{ ...snapLabelTextInLayout(snap, index, shelf), name: snap.labels[index] || `Label ${index + 1}` }];
  });
  const indexOf = (id: string) => Number(id.slice("snap-label-".length));
  const select = (id: string | null, edit = false) => {
    selection.select(id === null ? null : indexOf(id), edit);
  };
  const patch = (change: Partial<SnapLabelSettings>, transient: boolean, historyLabel: string) =>
    dispatch({ type: "PATCH_SPEC", patch: { labelTab: { ...tab, snap: { ...snap, ...change } } }, transient, historyLabel });
  return <SurfaceTextLayer interactive={interactive} inverseScale={inverseScale} edgeBandColor={edgeBandColor} invalidIds={invalidIds}
    onSelect={id => select(id, true)} adapter={{
      labels,
      selectedId: selectedIndex === null ? null : `snap-label-${selectedIndex}`,
      select,
      write: (label, transient, historyLabel) => {
        const index = indexOf(label.id);
        const shelf = shelves.find(item => item.key === keys[index]);
        if (!shelf) return;
        const snapHistoryLabel = historyLabel.replace("surface text", "snap-in lettering");
        if (historyLabel === "Rotate surface text") {
          const rotation = normalizeSurfaceTextRotation(label.rotationDeg - shelf.rotationDeg);
          patch({ tabKeys: keys, textRotationsDeg: snap.labels.map((_, i) => i === index ? rotation : snap.textRotationsDeg?.[i] ?? null) },
            transient, snapHistoryLabel);
        } else {
          const point = snapLabelTextOffset(label.position, shelf);
          const clamp = (value: number) => Math.max(-672, Math.min(672, Number(value.toFixed(2))));
          const offset = { x: clamp(point.x), y: clamp(point.y) };
          patch({ tabKeys: keys, lettering: snap.labels.map((_, i) => i === index ? { ...snap.lettering?.[i], offset } : snap.lettering?.[i] ?? {}) },
            transient, snapHistoryLabel);
        }
      },
      remove: id => {
        patch(removeSnapLabel(snap, keys, indexOf(id)), false, "Remove snap-in label");
        select(null);
      },
    }} />;
}
