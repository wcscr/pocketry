import { ringBounds } from "../geometry/rings";
import type { Point } from "../geometry/types";
import type { LabelTabSurface } from "./label-tab-surfaces";
import { normalizeSurfaceTextRotation, surfaceTextSurface, type SurfaceText } from "./surface-text";
import type { BinSpec } from "./types";

export type SnapLabelSettings = NonNullable<NonNullable<BinSpec["labelTab"]>["snap"]>;
export type SnapLabelFace = NonNullable<SnapLabelSettings["face"]>;

export const SNAP_LABEL_MAX_COUNT = 16;
export const SNAP_LABEL_BODY_COLOR = "#ded2bc";
export const SNAP_LABEL_MAX_TEXT_LENGTH = 40;

/** Problems with a separately printed part. Socket errors belong to the bin. */
export const SNAP_LABEL_PART_ISSUE_CODE = "snap-label-text";
export const SNAP_LABEL_SOCKET_ISSUE_CODE = "snap-label-socket";

/** Saved settings without an explicit switch state are enabled as before. */
export function activeSnapLabelSettings(spec: Pick<BinSpec, "labelTab">): SnapLabelSettings | undefined {
  const snap = spec.labelTab?.snap;
  return snap?.enabled === false ? undefined : snap ?? undefined;
}

export function activeSnapLabelFace(snap: SnapLabelSettings): SnapLabelFace | undefined {
  return snap.face?.enabled === false ? undefined : snap.face;
}

export type SnapLabelLettering = NonNullable<SnapLabelSettings["lettering"]>[number];

/** Resolve old label lists once against their authored shelf order. */
export function snapLabelTabKeys(snap: SnapLabelSettings, surfaces: readonly LabelTabSurface[]): string[] {
  return snap.labels.map((_, index) => snap.tabKeys?.[index] ?? surfaces[index % surfaces.length]?.key ?? "outer");
}

export const SNAP_LABEL_RAISED_HEIGHT_MM = 0.4;

/** Angle in the socket's local frame, including the tab's default reading direction. */
export function snapLabelTextRotation(snap: SnapLabelSettings, index: number, surface?: LabelTabSurface): number {
  return snap.textRotationsDeg?.[index] ?? (surface ? surface.textRotationDeg - surface.rotationDeg : 0);
}

export function snapLabelText(snap: SnapLabelSettings, index: number, surface: LabelTabSurface): SurfaceText {
  const { offset, ...symbol } = snap.lettering?.[index] ?? {};
  return {
    ...symbol,
    id: `snap-label-${index}`, text: snap.labels[index], font: "helvetiker-bold",
    sizeMm: activeSnapLabelFace(snap)?.textSizeMm ?? 3.2, heightMm: SNAP_LABEL_RAISED_HEIGHT_MM,
    position: offset ?? { x: 0, y: 0 }, rotationDeg: snapLabelTextRotation(snap, index, surface),
  };
}

/** Translate between the socket-centered writing plane and the bin's Layout. */
export function snapLabelTextInLayout(snap: SnapLabelSettings, index: number, surface: LabelTabSurface): SurfaceText {
  const label = snapLabelText(snap, index, surface);
  const { minX, minY, maxX, maxY } = ringBounds(surface.ring)!;
  const { x, y } = label.position;
  return { ...label, rotationDeg: normalizeSurfaceTextRotation(label.rotationDeg + surface.rotationDeg),
    position: { x: (minX + maxX) / 2 + (surface.rotationDeg ? -y : x), y: (minY + maxY) / 2 + (surface.rotationDeg ? x : y) } };
}

export function snapLabelTextOffset(point: Point, surface: LabelTabSurface): Point {
  const { minX, minY, maxX, maxY } = ringBounds(surface.ring)!;
  const x = point.x - (minX + maxX) / 2, y = point.y - (minY + maxY) / 2;
  return surface.rotationDeg ? { x: y, y: -x } : { x, y };
}

/** Remove the chosen label while keeping each remaining label's full design and assignment. */
export function removeSnapLabel(snap: SnapLabelSettings, tabKeys: readonly string[], index: number): Partial<SnapLabelSettings> {
  const keep = (_: unknown, i: number) => i !== index;
  return { labels: snap.labels.filter(keep), tabKeys: tabKeys.filter(keep),
    textRotationsDeg: snap.textRotationsDeg?.filter(keep), lettering: snap.lettering?.filter(keep) };
}

/** The socket and the fixed writing surface are two modes of the same tab. */
export function isSurfaceTextActive(spec: BinSpec, label: SurfaceText): boolean {
  return !activeSnapLabelSettings(spec) || surfaceTextSurface(spec, label) !== "label-tab";
}

export function addSnapLabel(snap: SnapLabelSettings, surfaces: readonly LabelTabSurface[], alternateKey?: string): Partial<SnapLabelSettings> | null {
  if (!surfaces.length || snap.labels.length >= SNAP_LABEL_MAX_COUNT) return null;
  const keys = snapLabelTabKeys(snap, surfaces);
  const free = surfaces.find(surface => !keys.includes(surface.key));
  const socket = free?.key ?? surfaces.find(surface => surface.key === alternateKey)?.key ?? surfaces[0].key;
  return {
    labels: [...snap.labels, ""], tabKeys: [...keys, socket],
    lettering: snap.lettering?.slice(0, snap.labels.length), textRotationsDeg: snap.textRotationsDeg?.slice(0, snap.labels.length),
  };
}
