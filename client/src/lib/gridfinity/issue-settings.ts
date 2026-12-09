import { SNAP_LABEL_PART_ISSUE_CODE, SNAP_LABEL_SOCKET_ISSUE_CODE } from "@shared/gridfinity/snap-label";
import type { ValidationIssue } from "@shared/gridfinity/validate";

/** Settings that directly fix a model issue, before falling back to an object editor. */
export function issueSettingsTarget(code: string, snapLabel?: ValidationIssue["snapLabel"]): { id: string; label: string; focusId?: string } | null {
  switch (code) {
    case "cutouts-require-solid-fill":
      return { id: "bin-settings-construction", label: "Turn on solid fill", focusId: "bin-solid-fill" };
    case "label-tab-clipped":
      return { id: "bin-settings-construction", label: "Edit label tab", focusId: "bin-label-tab-depth" };
    case "label-tab-recess":
      return { id: "bin-settings-construction", label: "Edit label tab", focusId: "bin-label-tab-recess" };
    case SNAP_LABEL_SOCKET_ISSUE_CODE:
      return { id: "bin-settings-construction", label: "Edit socket fit", focusId: "snap-label-width" };
    case SNAP_LABEL_PART_ISSUE_CODE: {
      const { index = 0, control = "wording" } = snapLabel ?? {};
      const label = { wording: "Edit label wording", socket: "Choose label socket", face: "Edit face fit" }[control];
      const focusId = {
        wording: `snap-label-wording-${index}`,
        socket: `snap-label-socket-${index}`,
        face: "snap-face-mode",
      }[control];
      return { id: control === "face" ? "bin-settings-construction" : "bin-settings-text", label, focusId };
    }
    case "label-tab-edge-missing":
    case "label-tab-shadow":
    case "surface-text-needs-tab":
      return { id: "bin-settings-construction", label: "Edit label tab", focusId: "bin-label-tab" };
    case "fractional-grid-holes":
      return { id: "bin-settings-size", label: "Change grid pitch", focusId: "bin-grid-pitch" };
    case "floor-color-on-underside":
      return { id: "bin-settings-materials", label: "Edit floor color thickness", focusId: "input-pocket-floor-thickness" };
    case "lip-support-clipped":
    case "no-infill-space":
    case "large-footprint":
      return { id: "bin-settings-size", label: "Edit bin size" };
    default:
      return null;
  }
}
