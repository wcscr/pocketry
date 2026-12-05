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
