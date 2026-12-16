import { SNAP_LABEL_PART_ISSUE_CODE, SNAP_LABEL_SOCKET_ISSUE_CODE } from "@shared/gridfinity/snap-label";
import type { ValidationIssue } from "@shared/gridfinity/validate";

export const solidInteriorTarget = { id: "bin-settings-construction", label: "Go to Interior", focusId: "bin-solid-fill" };

/** A single placement may be reported by both the layout and solid checks.
 * A change to the measured distance isn't a new problem or a new announcement. */
export function issueKey(issue: ValidationIssue): string {
  const sorted = (ids?: string[]) => [...(ids ?? [])].sort();
  return JSON.stringify([issue.code, issue.severity, sorted(issue.cutoutIds), sorted(issue.fingerHoleIds),
    sorted(issue.surfaceTextIds), issue.snapLabel?.index, issue.snapLabel?.control]);
}

export function distinctIssues(issues: readonly ValidationIssue[]): ValidationIssue[] {
  const groups = new Map<string, { issue: ValidationIssue; messages: Set<string> }>();
  for (const issue of issues) {
    const key = issueKey(issue);
    const group = groups.get(key);
    if (group) group.messages.add(issue.message);
    else groups.set(key, { issue, messages: new Set([issue.message]) });
  }
  return [...groups.values()].map(({ issue, messages }) => messages.size === 1 ? issue : { ...issue, message: [...messages].join(" ") });
}

export function issueAction(issue: ValidationIssue, holeIds?: ReadonlySet<string>): string {
  const target = issueSettingsTarget(issue.code, issue.snapLabel);
  if (target) return target.label;
  if (issue.cutoutIds?.length) {
    const retained = issue.cutoutIds.filter(id => holeIds?.has(id)).length;
    if (issue.code === "pocket-depth-needed") return retained ? "Set hole depth" : "Set pocket depth";
    return issue.cutoutIds.length > 1
      ? `Show ${retained === issue.cutoutIds.length ? "holes" : retained ? "objects" : "pockets"} · click to switch`
      : retained ? "Edit hole" : "Edit pocket";
  }
  if (issue.fingerHoleIds?.length) return "Edit finger access";
  if (issue.surfaceTextIds?.length) return issue.code === "surface-text-thin-strokes" ? "Edit text or symbol" : "Position text in Layout";
  return "Open bin settings";
}

/** Settings that directly fix a model issue, before falling back to an object editor. */
export function issueSettingsTarget(code: string, snapLabel?: ValidationIssue["snapLabel"]): { id: string; label: string; focusId?: string } | null {
  switch (code) {
    case "cutouts-require-solid-fill":
      return solidInteriorTarget;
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
