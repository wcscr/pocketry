import { hasRigidPocket } from "@shared/gridfinity/rigid-pocket";
import { hasPocketTilt } from "@shared/gridfinity/pocket-orientation";
import type { ProjectDoc } from "@shared/gridfinity/project";
import type { SurfaceText } from "@shared/gridfinity/surface-text";

/** Ordinary raised and inset lettering, including hardware symbols, stays editable. */
export function isExperimentalArtwork(label: SurfaceText): boolean {
  return !!(label.artwork || label.pocket || label.style === "deboss" || label.ink);
}

/** Include undo/redo designs so their tools are available when restored too.
 * Peg fixtures have public Beta controls and do not require Experimental. */
export function projectUsesExperimentalFeatures(project: ProjectDoc): boolean {
  return [project, ...(project.history?.stack.map(entry => entry.doc) ?? [])].some(doc =>
    doc.spec.surfaceTexts.some(isExperimentalArtwork) || doc.spec.wallSlant !== null || !!doc.spec.recessedBorder?.enabled ||
    doc.cutouts.some(cutout => cutout.designLink || cutout.placementGroup || (!hasRigidPocket(cutout) && (hasPocketTilt(cutout) || (cutout.zOffsetMm ?? 0) !== 0))) ||
    doc.fingerHoles.some(hole => hole.designLink || hole.placementGroup),
  );
}
