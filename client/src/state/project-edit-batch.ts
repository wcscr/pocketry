import { updateCompartmentSettings } from "@shared/gridfinity/compartments";
import { arbitrarySizePatch, binLengthMm, binWidthMm, gridCellsForMm } from "@shared/gridfinity/bin-size";
import { changeBinGridPitchPreservingSize } from "@shared/gridfinity/grid-pitch";
import type { ProjectEdit } from "@shared/gridfinity/project-edits";
import type { ProjectDoc } from "@shared/gridfinity/project";
import { surfaceTextOutline, tryPlaceSurfaceTextOnTab } from "@/lib/gridfinity/surface-text";
import { surfaceTextObstacles, tryPlaceSurfaceTextOnSurface } from "@/lib/gridfinity/surface-text-placement";
import { createParametricBasicShape, type ParametricBasicPocketSpec } from "@/lib/gridfinity/basic-shape";
import { extendLocalFont } from "@/lib/gridfinity/local-font";
import { DEFAULT_LABEL_TAB_RECESS_MM, defaultLabelTabWall } from "@shared/gridfinity/label-tab";
import { labelTabSurfaces } from "@shared/gridfinity/label-tab-surfaces";
import { activeSnapLabelSettings } from "@shared/gridfinity/snap-label";
import { hasSmoothBase } from "@shared/gridfinity/peg-bottom";
import { surfaceTextSchema, surfaceTextSurface } from "@shared/gridfinity/surface-text";
import { sameJsonData } from "@shared/json-data-equal";
import { retainTransformOrigins } from "@shared/gridfinity/transform-origins";
import { hasRigidPocket } from "@shared/gridfinity/rigid-pocket";
import { pocketDepthChangePatch } from "@shared/gridfinity/pocket-depth-change";
import { hasBorderConnection } from "@shared/gridfinity/validate";
import { autoArrangeLayout } from "@/lib/gridfinity/autoplace";
import {
  clampFingerHoleToBin,
  effectiveFingerHoleBottomFilletMm,
  effectiveFingerHoleTopFilletMm,
  effectivePocketBottomFilletMm,
  effectivePocketSectionBottomFilletMm,
  effectivePocketTopFilletMm,
  fingerHoleSchema,
  hasFlatFingerHoleBottom,
  hasPocketFloor,
  hasSolidFillCutouts,
  isElongatedFingerHole,
  maximumFingerHoleBottomFilletMm,
  maximumPocketOpeningRadiusMm,
  minimumFingerHoleLengthMm,
  parseCutoutPlacement,
  pocketDepths,
  type CutoutPlacement,
  type DepthSpec,
  type FingerHole,
  type TracedShape,
} from "@shared/gridfinity/cutout";
import type { BinSpec, BinSpecInput } from "@shared/gridfinity/types";
import {
  binReducer,
  commitBinDoc,
  getCommittedBinDoc,
  INITIAL_BIN_STATE,
  type BinState,
} from "./bin-reducer";

export interface ProjectEditBatchOptions {
  /** Resolve an `add_svg_pocket` edit into a calibrated `TracedShape`. */
  resolveSvgPocket?: (edit: Extract<ProjectEdit, { type: "add_svg_pocket" }>) => Promise<TracedShape>;
}

function formatFingerLimitMm(value: number): number {
  return Math.round(value * 1000) / 1000;
}

/** Reject automated finger-access edits whose edge radii the exporter would silently clamp or ignore. */
function assertFingerHoleEdgeRadii(
  hole: FingerHole,
  { checkTop, checkBottom, explicitBottom }: { checkTop: boolean; checkBottom: boolean; explicitBottom: boolean },
): void {
  const problems: string[] = [];
  if (checkTop) {
    const effectiveTop = effectiveFingerHoleTopFilletMm(hole);
    if (hole.topFilletMm > effectiveTop) {
      problems.push(`topFilletMm (${hole.topFilletMm} mm) cannot exceed ${formatFingerLimitMm(effectiveTop)} mm for this depth`);
    }
  }
  if (!hasFlatFingerHoleBottom(hole)) {
    if (explicitBottom && hole.bottomFilletMm > 0) {
      problems.push("bottomFilletMm applies only to flat-bottom kinds (straight, oblong-straight, flat-ended-straight)");
    }
  } else if (checkBottom) {
    const effectiveBottom = effectiveFingerHoleBottomFilletMm(hole);
    if (hole.bottomFilletMm > effectiveBottom) {
      problems.push(
        `bottomFilletMm (${hole.bottomFilletMm} mm) cannot exceed ${formatFingerLimitMm(maximumFingerHoleBottomFilletMm(hole))} mm for this depth and opening size`,
      );
    }
  }
  if (problems.length > 0) {
    throw new Error(`Finger access ${problems.join("; ")}.`);
  }
}

/** Reject automated pocket edits whose edge radii the exporter would silently clamp or ignore. */
function assertPocketEdgeRadii(
  spec: BinSpec,
  cutout: CutoutPlacement,
  shape: Pick<TracedShape, "outlineMm"> | undefined,
  { checkTop, checkBottom, explicitBottom, explicitEdge }: {
    checkTop: boolean;
    checkBottom: boolean;
    explicitBottom: boolean;
    explicitEdge: boolean;
  },
): void {
  if (cutout.role === "hole") return;
  if (cutout.profileBottom) {
    if (explicitEdge && (cutout.cornerRoundMm > 0 || cutout.topFilletMm > 0 || cutout.bottomFilletMm > 0)) {
      throw new Error("Profile-bottom pockets do not support cornerRoundMm, topFilletMm, or bottomFilletMm.");
    }
    return;
  }
  const problems: string[] = [];
  if (checkTop) {
    const effectiveTop = effectivePocketTopFilletMm(spec, cutout, shape);
    if (cutout.topFilletMm > effectiveTop + 1e-6) {
      problems.push(`topFilletMm (${cutout.topFilletMm} mm) cannot exceed ${formatFingerLimitMm(effectiveTop)} mm for this depth`);
    }
  }
  if (!hasPocketFloor(cutout)) {
    if (explicitBottom && cutout.bottomFilletMm > 0) {
      problems.push("bottomFilletMm applies only to pockets with a floor, not through cuts");
    }
  } else if (checkBottom) {
    const effectiveBottom = effectivePocketBottomFilletMm(spec, cutout, shape);
    if (cutout.bottomFilletMm > effectiveBottom + 1e-6) {
      problems.push(`bottomFilletMm (${cutout.bottomFilletMm} mm) cannot exceed ${formatFingerLimitMm(effectiveBottom)} mm for this depth`);
    }
  }
  if (problems.length > 0) {
    throw new Error(`Pocket ${problems.join("; ")}.`);
  }
}

/** Reject clearance/cornerRoundMm edits that collapse the pocket opening to empty during export. */
function assertPocketOpeningSurvives(
  cutout: CutoutPlacement,
  shape: Pick<TracedShape, "outlineMm"> | undefined,
): void {
  if (cutout.role === "hole" || cutout.profileBottom || !shape) return;
  if (cutout.cornerRoundMm <= 0 && cutout.clearanceMm >= 0) return;
  const availableRadius = maximumPocketOpeningRadiusMm(shape, cutout);
  if (availableRadius <= 1e-4) {
    throw new Error(`Pocket clearanceMm (${cutout.clearanceMm} mm) collapses the opening for this outline.`);
  }
  if (cutout.cornerRoundMm > 0 && cutout.cornerRoundMm >= availableRadius - 1e-4) {
    throw new Error(
      `Pocket cornerRoundMm (${cutout.cornerRoundMm} mm) collapses the opening (must be smaller than ${formatFingerLimitMm(availableRadius)} mm for this outline and clearance).`,
    );
  }
}

/** Apply the supported semantic edits through the same operations used by the
 * designer. An invalid command returns no edited document or history. */
export async function applyProjectEditBatch(
  project: ProjectDoc,
  edits: readonly ProjectEdit[],
  options?: ProjectEditBatchOptions,
) {
  const baseline = binReducer(INITIAL_BIN_STATE, { type: "HYDRATE", ...project });
  let state = baseline;
  const shapes = [...project.shapes];
  const originalShapeIds = new Set(project.shapes.map(shape => shape.id));
  const shapesById = new Map(shapes.map(shape => [shape.id, shape]));
  const usedShapeIds = new Set<string>(shapes.map(shape => shape.id));
  const usedPocketIds = new Set<string>([
    ...baseline.cutouts.map(cutout => cutout.id),
    ...baseline.history.stack.flatMap(entry => entry.doc.cutouts.map(cutout => cutout.id)),
  ]);
  const usedFingerIds = new Set<string>([
    ...baseline.fingerHoles.map(hole => hole.id),
    ...baseline.history.stack.flatMap(entry => entry.doc.fingerHoles.map(hole => hole.id)),
  ]);
  const usedLabelIds = new Set<string>([
    ...baseline.spec.surfaceTexts.map(label => label.id),
    ...baseline.history.stack.flatMap(entry => entry.doc.spec.surfaceTexts.map(label => label.id)),
  ]);
  const fillHeightAdjustedIds = new Set<string>();
  const baselineOrExplicitDepth = new Map<string, readonly DepthSpec[]>(
    baseline.cutouts.map(cutout => [cutout.id, pocketDepths(cutout)]),
  );
  const assertNoAlteredFingerHoles = (beforeState: BinState, afterState: BinState) => {
    const altered = beforeState.fingerHoles.flatMap(before => {
      const after = afterState.fingerHoles.find(hole => hole.id === before.id);
      if (!after) return [];
      return (
        after.kind !== before.kind
        || after.diameterMm !== before.diameterMm
        || after.depthMm !== before.depthMm
        || after.lengthMm !== before.lengthMm
      ) ? [before.id] : [];
    });
    if (altered.length > 0) {
      throw new Error(
        `Updating bin settings would alter existing finger access (${altered.join(", ")}). Update or remove them first.`,
      );
    }
  };
  const assertNoClampedPocketFillets = (beforeState: BinState, afterState: BinState) => {
    const clamped = beforeState.cutouts.flatMap(before => {
      const after = afterState.cutouts.find(pocket => pocket.id === before.id);
      if (!after || after.role === "hole" || after.profileBottom) return [];
      const shape = shapesById.get(after.shapeId);
      const topBefore = effectivePocketTopFilletMm(beforeState.spec, before, shape);
      const topAfter = effectivePocketTopFilletMm(afterState.spec, after, shape);
      const topClamped = after.topFilletMm > topAfter + 1e-6 && topAfter < topBefore - 1e-6;
      const beforeDepths = pocketDepths(before);
      const afterDepths = pocketDepths(after);
      const bottomClamped = afterDepths.some((depth, sectionIndex) => {
        if (!hasRigidPocket(after) && depth.mode === "through") return false;
        const beforeDepth = beforeDepths[sectionIndex] ?? beforeDepths[0];
        const bottomBefore = effectivePocketSectionBottomFilletMm(beforeState.spec, before, beforeDepth, shape, sectionIndex);
        const bottomAfter = effectivePocketSectionBottomFilletMm(afterState.spec, after, depth, shape, sectionIndex);
        return after.bottomFilletMm > bottomAfter + 1e-6 && bottomAfter < bottomBefore - 1e-6;
      });
      return topClamped || bottomClamped ? [before.id] : [];
    });
    if (clamped.length > 0) {
      throw new Error(
        `Updating bin settings would clamp edge fillets on existing pockets (${clamped.join(", ")}). Lower topFilletMm/bottomFilletMm or adjust pocket depth first.`,
      );
    }
  };
  for (const [index, edit] of edits.entries()) {
    try {
      switch (edit.type) {
        case "set_bin_spec": {
          const settings = edit.settings;
          const changesGrid = settings.gridX !== undefined || settings.gridY !== undefined;
          if (changesGrid && state.spec.footprint.kind === "custom") {
            throw new Error("Cannot change gridX or gridY on a custom-footprint bin; edit the footprint in Pocketry.");
          }
          if (state.spec.pegBottom !== null && settings.flatBottom !== undefined) {
            throw new Error("Cannot change bottom type on an ULTIM8 peg-bottom fixture; edit it in Pocketry.");
          }
          const nextFill = settings.fill ?? state.spec.fill;
          if (settings.fill === "none" && hasSolidFillCutouts(state.cutouts, state.fingerHoles)) {
            throw new Error("Remove existing pockets and finger access before switching to a hollow bin.");
          }
          if (settings.fillHeightPercent !== undefined && nextFill !== "solid") {
            throw new Error("fillHeightPercent requires a solid-fill bin.");
          }
          if (settings.adjustFixedPocketDepths !== undefined && nextFill !== "solid") {
            throw new Error("adjustFixedPocketDepths requires a solid-fill bin.");
          }
          if (settings.wallThicknessMm !== undefined && nextFill !== "none") {
            throw new Error("wallThicknessMm applies to hollow bins.");
          }

          const { adjustFixedPocketDepths: requestedAdjustFixed, ...specSettings } = settings;
          const patch: Partial<BinSpecInput> = { ...specSettings };

          if (settings.arbitrarySizeMm !== undefined && settings.arbitrarySizeMm !== null) {
            if (state.spec.footprint.kind !== "rectangle") {
              throw new Error("Arbitrary sizes require a rectangular footprint.");
            }
            if (changesGrid || settings.gridPitch !== undefined) {
              throw new Error("Do not mix gridX, gridY, or gridPitch with arbitrarySizeMm.");
            }
            if (settings.flatBottom === false && state.spec.pegBottom === null) {
              throw new Error("Arbitrary sizes require flatBottom: true.");
            }
            if (settings.magnetHoles || settings.screwHoles || settings.magnetCrushRibs) {
              throw new Error("Magnet and screw holes apply only to Gridfinity feet, not arbitrary-size bins.");
            }
            if (state.spec.arbitrarySizeMm === null && state.spec.pegBottom === null) {
              const autoPatch = arbitrarySizePatch(state.spec);
              if (!autoPatch) throw new Error("Arbitrary sizes require a rectangular footprint.");
              Object.assign(patch, autoPatch, {
                arbitrarySizeMm: settings.arbitrarySizeMm,
                ...(settings.flatBottom !== undefined
                  ? { flatBottom: settings.flatBottom, autoFlatBottom: false }
                  : {}),
              });
            }
          } else if (settings.arbitrarySizeMm === null) {
            if (state.spec.arbitrarySizeMm !== null) {
              const targetPitch = settings.gridPitch ?? state.spec.gridPitch;
              const widthMm = binWidthMm(state.spec);
              const lengthMm = binLengthMm(state.spec);
              const resolvedGridX = settings.gridX ?? gridCellsForMm(widthMm, targetPitch);
              const resolvedGridY = settings.gridY ?? gridCellsForMm(lengthMm, targetPitch);
              if (resolvedGridX === null && resolvedGridY === null) {
                throw new Error(`Current exact-millimeter dimensions (${widthMm} × ${lengthMm} mm) do not match an exact ${targetPitch}-pitch Gridfinity grid; provide gridX and gridY explicitly.`);
              }
              if (resolvedGridX === null) {
                throw new Error(`Current width (${widthMm} mm) does not match an exact ${targetPitch}-pitch Gridfinity grid; provide gridX explicitly.`);
              }
              if (resolvedGridY === null) {
                throw new Error(`Current length (${lengthMm} mm) does not match an exact ${targetPitch}-pitch Gridfinity grid; provide gridY explicitly.`);
              }
              const nextHeightUnits = settings.heightUnits ?? state.spec.heightUnits;
              if (nextHeightUnits < 1 || Math.abs(nextHeightUnits * 2 - Math.round(nextHeightUnits * 2)) > 1e-7) {
                throw new Error("Current heightUnits does not match a Gridfinity 0.5u height of at least 1u; provide heightUnits explicitly.");
              }
              Object.assign(patch, {
                gridX: resolvedGridX,
                gridY: resolvedGridY,
                gridPitch: targetPitch,
                arbitrarySizeMm: null,
                flatBottom: settings.flatBottom ?? (state.spec.autoFlatBottom ? false : state.spec.flatBottom),
                autoFlatBottom: false,
              });
            }
          } else if (state.spec.arbitrarySizeMm !== null) {
            if (changesGrid || settings.gridPitch !== undefined) {
              throw new Error("Cannot change gridX, gridY, or gridPitch on an exact-millimeter bin; pass arbitrarySizeMm: null to return to a grid, or update arbitrarySizeMm.");
            }
            if (settings.flatBottom === false && state.spec.pegBottom === null) {
              throw new Error("Arbitrary sizes require flatBottom: true; pass arbitrarySizeMm: null to return to Gridfinity feet.");
            }
          }

          const nextArbitrary = patch.arbitrarySizeMm !== undefined ? patch.arbitrarySizeMm : state.spec.arbitrarySizeMm;
          if (
            nextArbitrary === null
            && state.spec.arbitrarySizeMm === null
            && settings.gridPitch !== undefined
            && settings.gridPitch !== state.spec.gridPitch
            && !changesGrid
          ) {
            const pitchPatch = changeBinGridPitchPreservingSize(state.spec, settings.gridPitch);
            if (!pitchPatch) {
              throw new Error(`Cannot change gridPitch to "${settings.gridPitch}" while preserving current bin size; pass gridX and gridY explicitly.`);
            }
            Object.assign(patch, pitchPatch);
          }

          const nextPitch = patch.gridPitch ?? state.spec.gridPitch;
          const nextFlatBottom = patch.flatBottom !== undefined ? patch.flatBottom : state.spec.flatBottom;
          const nextSmoothBase = hasSmoothBase({ flatBottom: nextFlatBottom, pegBottom: state.spec.pegBottom });

          if (settings.magnetHoles === true || settings.screwHoles === true || settings.magnetCrushRibs === true) {
            if (nextSmoothBase) {
              throw new Error("Magnet and screw holes apply only to Gridfinity feet, not flat-bottom or peg-bottom bins.");
            }
            if (nextPitch !== "full") {
              throw new Error("Magnet and screw holes require the full 42 mm grid pitch.");
            }
          }
          if (nextSmoothBase || nextPitch !== "full") {
            if (settings.magnetHoles === undefined) patch.magnetHoles = false;
            if (settings.magnetCrushRibs === undefined) patch.magnetCrushRibs = false;
            if (settings.screwHoles === undefined) patch.screwHoles = false;
          }
          const nextMagnetHoles = patch.magnetHoles !== undefined ? patch.magnetHoles : state.spec.magnetHoles;
          if (!nextMagnetHoles && settings.magnetCrushRibs === undefined && state.spec.magnetCrushRibs) {
            patch.magnetCrushRibs = false;
          }
          if (settings.magnetCrushRibs === true && !nextMagnetHoles) {
            throw new Error("magnetCrushRibs requires magnetHoles: true.");
          }

          const beforeState = state;
          let nextState = state;
          if (requestedAdjustFixed !== undefined && requestedAdjustFixed !== nextState.spec.adjustFixedPocketDepths) {
            if (nextState.spec.fill === "solid") {
              nextState = binReducer(nextState, { type: "SET_ADJUST_FIXED_POCKET_DEPTHS", enabled: requestedAdjustFixed });
              if (nextState.editError) throw new Error(nextState.editError);
            } else {
              patch.adjustFixedPocketDepths = requestedAdjustFixed;
            }
          }
          if (Object.keys(patch).length > 0) {
            nextState = binReducer(nextState, { type: "PATCH_SPEC", patch });
            if (nextState.editError) throw new Error(nextState.editError);
          }
          assertNoAlteredFingerHoles(beforeState, nextState);
          assertNoClampedPocketFillets(beforeState, nextState);
          if (settings.fillHeightPercent !== undefined || requestedAdjustFixed !== undefined) {
            for (const after of nextState.cutouts) {
              const before = beforeState.cutouts.find(pocket => pocket.id === after.id);
              if (before && !sameJsonData(pocketDepths(before), pocketDepths(after))) {
                fillHeightAdjustedIds.add(after.id);
              }
            }
          }
          state = nextState;
          break;
        }
        case "set_compartments":
          if (state.spec.fill !== "none") throw new Error("Compartment edits require a hollow bin.");
          state = binReducer(state, { type: "PATCH_SPEC", patch: {
            compartments: updateCompartmentSettings(state.spec.compartments, edit.settings),
          } });
          break;
        case "add_svg_pocket": {
          if (state.spec.fill !== "solid") throw new Error("Adding a pocket requires a solid-fill bin.");
          if (!options?.resolveSvgPocket) throw new Error("SVG pocket imports require a connected library workspace.");
          const shape = await options.resolveSvgPocket(edit);
          if (!shapesById.has(shape.id)) {
            shapes.push(shape);
            shapesById.set(shape.id, shape);
            usedShapeIds.add(shape.id);
          }
          const stem = shape.id.replace(/^svg-/, "").slice(0, 12) || "svg";
          let pocketId = `pocket-${stem}`;
          for (let suffix = 2; usedPocketIds.has(pocketId); suffix++) {
            pocketId = `pocket-${stem}-${suffix}`;
          }
          usedPocketIds.add(pocketId);
          const cutout = parseCutoutPlacement({
            id: pocketId,
            shapeId: shape.id,
            name: edit.name ?? edit.svgRef.replace(/\.[sS][vV][gG]$/, ""),
            position: edit.positionMm ?? { x: 0, y: 0 },
            rotationDeg: edit.rotationDeg ?? 0,
            clearanceMm: edit.clearanceMm ?? 0.3,
            depth: edit.depth,
            // Preserve calibrated SVG profile all the way to the pocket floor; rounding remains an explicit edit.
            cornerRoundMm: edit.cornerRoundMm ?? 0,
            topFilletMm: edit.topFilletMm ?? 0,
            bottomFilletMm: edit.bottomFilletMm ?? 0,
          });
          assertPocketEdgeRadii(state.spec, cutout, shape, {
            checkTop: true,
            checkBottom: true,
            explicitBottom: edit.bottomFilletMm !== undefined,
            explicitEdge: edit.cornerRoundMm !== undefined || edit.topFilletMm !== undefined || edit.bottomFilletMm !== undefined,
          });
          assertPocketOpeningSurvives(cutout, shape);
          state = binReducer(state, {
            type: "ADD_PLACED",
            gridX: state.spec.gridX,
            gridY: state.spec.gridY,
            ...(state.spec.footprint.kind === "custom" ? { footprint: state.spec.footprint } : {}),
            cutouts: [cutout],
            preserveDepth: true,
          });
          baselineOrExplicitDepth.set(pocketId, pocketDepths(cutout));
          break;
        }
        case "add_basic_pocket": {
          if (state.spec.fill !== "solid") throw new Error("Adding a pocket requires a solid-fill bin.");
          let shapeSpec: ParametricBasicPocketSpec;
          if (edit.shape === "circle") {
            if (edit.diameterMm === undefined) throw new Error('Circle basic pocket requires diameterMm.');
            if (edit.widthMm !== undefined || edit.lengthMm !== undefined || edit.cornerRadiusMm !== undefined) {
              throw new Error('Circle basic pocket accepts diameterMm, not widthMm, lengthMm, or cornerRadiusMm.');
            }
            shapeSpec = { shape: "circle", diameterMm: edit.diameterMm };
          } else if (edit.shape === "rectangle") {
            if (edit.widthMm === undefined || edit.lengthMm === undefined) {
              throw new Error('Rectangle basic pocket requires widthMm and lengthMm.');
            }
            if (edit.diameterMm !== undefined || edit.cornerRadiusMm !== undefined) {
              throw new Error('Rectangle basic pocket accepts widthMm and lengthMm, not diameterMm or cornerRadiusMm.');
            }
            shapeSpec = { shape: "rectangle", widthMm: edit.widthMm, lengthMm: edit.lengthMm };
          } else {
            if (edit.widthMm === undefined || edit.lengthMm === undefined || edit.cornerRadiusMm === undefined) {
              throw new Error('Rounded-rectangle basic pocket requires widthMm, lengthMm, and cornerRadiusMm.');
            }
            if (edit.diameterMm !== undefined) {
              throw new Error('Rounded-rectangle basic pocket accepts widthMm, lengthMm, and cornerRadiusMm, not diameterMm.');
            }
            shapeSpec = {
              shape: "rounded-rectangle",
              widthMm: edit.widthMm,
              lengthMm: edit.lengthMm,
              cornerRadiusMm: edit.cornerRadiusMm,
            };
          }
          const slug = edit.shape === "rounded-rectangle" ? "rrect" : edit.shape === "rectangle" ? "rect" : "circle";
          let shapeN = 1;
          while (usedShapeIds.has(`basic-${slug}-${shapeN}`)) shapeN++;
          const shapeId = `basic-${slug}-${shapeN}`;
          const shape = createParametricBasicShape(shapeSpec, shapeId, edit.name);
          let pocketN = 1;
          while (usedPocketIds.has(`pocket-basic-${slug}-${pocketN}`)) pocketN++;
          const pocketId = `pocket-basic-${slug}-${pocketN}`;
          const cutout = parseCutoutPlacement({
            id: pocketId,
            shapeId,
            ...(edit.name !== undefined ? { name: edit.name } : {}),
            position: edit.positionMm ?? { x: 0, y: 0 },
            rotationDeg: edit.rotationDeg ?? 0,
            aspectRatioLocked: edit.shape === "circle",
            // Preserve authored mm dimensions unless clearance or edge rounding is explicitly requested.
            clearanceMm: edit.clearanceMm ?? 0,
            cornerRoundMm: edit.cornerRoundMm ?? 0,
            topFilletMm: edit.topFilletMm ?? 0,
            bottomFilletMm: edit.bottomFilletMm ?? 0,
            depth: edit.depth,
          });
          assertPocketEdgeRadii(state.spec, cutout, shape, {
            checkTop: true,
            checkBottom: true,
            explicitBottom: edit.bottomFilletMm !== undefined,
            explicitEdge: edit.cornerRoundMm !== undefined || edit.topFilletMm !== undefined || edit.bottomFilletMm !== undefined,
          });
          assertPocketOpeningSurvives(cutout, shape);
          usedShapeIds.add(shapeId);
          usedPocketIds.add(pocketId);
          shapes.push(shape);
          shapesById.set(shape.id, shape);
          state = binReducer(state, {
            type: "ADD_PLACED",
            gridX: state.spec.gridX,
            gridY: state.spec.gridY,
            ...(state.spec.footprint.kind === "custom" ? { footprint: state.spec.footprint } : {}),
            cutouts: [cutout],
            preserveDepth: true,
          });
          baselineOrExplicitDepth.set(pocketId, pocketDepths(cutout));
          break;
        }
        case "arrange_layout": {
          if (state.spec.fill !== "solid") throw new Error("Arranging pockets requires a solid-fill bin.");
          if (state.cutouts.length === 0) throw new Error("Add at least one pocket before arranging the layout.");
          if ([...state.cutouts, ...state.fingerHoles].some(object => object.placementGroup)) {
            throw new Error("Ungroup objects before auto-arranging the layout.");
          }
          if (state.spec.footprint.kind === "custom" && edit.keepBinSize !== true) {
            throw new Error("Custom footprints require keepBinSize: true when arranging pockets, or edit the footprint in Pocketry.");
          }
          if (state.spec.arbitrarySizeMm !== null && edit.keepBinSize === false) {
            throw new Error("Exact-millimeter bins cannot auto-resize via arrange_layout; set keepBinSize: true or update arbitrarySizeMm.");
          }
          const fixed = edit.keepBinSize === true || state.spec.arbitrarySizeMm !== null || state.spec.footprint.kind === "custom";
          if (hasBorderConnection(state.spec, state.cutouts, shapesById)) {
            throw new Error("Auto-arrange is paused for pockets connected to the recessed border. Move pockets manually.");
          }
          const arranged = autoArrangeLayout(
            state.cutouts,
            shapesById,
            state.spec.lip,
            state.spec.gridPitch,
            state.fingerHoles,
            state.spec,
            fixed ? state.spec : undefined,
          );
          if (!arranged) throw new Error("Could not arrange pockets because a pocket outline is missing.");
          if (arranged.overflow) {
            throw new Error(
              fixed
                ? "Pockets do not fit inside the current bin size; pass keepBinSize: false or enlarge the bin."
                : "Pockets do not fit within the maximum Gridfinity bin size.",
            );
          }
          const nextState = binReducer(state, {
            type: "REPLACE_LAYOUT",
            operation: "auto-arrange",
            cutouts: arranged.cutouts,
            gridX: arranged.gridX,
            gridY: arranged.gridY,
            footprint: fixed ? state.spec.footprint : { kind: "rectangle" },
            historyLabel: "Auto-arrange tool pockets",
          });
          if (nextState.editError) throw new Error(nextState.editError);
          assertNoAlteredFingerHoles(state, nextState);
          assertNoClampedPocketFillets(state, nextState);
          state = nextState;
          break;
        }
        case "update_pocket": {
          const existing = state.cutouts.find(pocket => pocket.id === edit.pocketId);
          if (!existing) throw new Error("No pocket has the supplied ID.");
          if (edit.settings.depth !== undefined && existing.split) {
            throw new Error("Use Pocketry to edit individual sections of a split pocket.");
          }
          const shape = shapesById.get(existing.shapeId);
          const depthPatch = edit.settings.depth !== undefined
            ? {
                ...(shape ? pocketDepthChangePatch(state.spec, shape, existing, edit.settings.depth) : { depth: edit.settings.depth }),
                depthPending: undefined,
                // An explicit depth replaces even a paused match, just as in the editor.
                matchBorderDepth: undefined,
              }
            : {};
          const patch: Partial<CutoutPlacement> = {
            ...(edit.settings.name !== undefined ? { name: edit.settings.name } : {}),
            ...(edit.settings.positionMm !== undefined ? { position: edit.settings.positionMm } : {}),
            ...(edit.settings.rotationDeg !== undefined ? { rotationDeg: edit.settings.rotationDeg } : {}),
            ...(edit.settings.mirrored !== undefined ? { mirrored: edit.settings.mirrored } : {}),
            ...(edit.settings.clearanceMm !== undefined ? { clearanceMm: edit.settings.clearanceMm } : {}),
            ...(edit.settings.cornerRoundMm !== undefined ? { cornerRoundMm: edit.settings.cornerRoundMm } : {}),
            ...(edit.settings.topFilletMm !== undefined ? { topFilletMm: edit.settings.topFilletMm } : {}),
            ...(edit.settings.bottomFilletMm !== undefined ? { bottomFilletMm: edit.settings.bottomFilletMm } : {}),
            ...depthPatch,
          };
          const checkTop = edit.settings.topFilletMm !== undefined || edit.settings.depth !== undefined;
          const checkBottom = edit.settings.bottomFilletMm !== undefined || edit.settings.depth !== undefined;
          const explicitBottom = edit.settings.bottomFilletMm !== undefined;
          const explicitEdge = edit.settings.cornerRoundMm !== undefined || edit.settings.topFilletMm !== undefined || edit.settings.bottomFilletMm !== undefined;
          const checksOpening = edit.settings.cornerRoundMm !== undefined || edit.settings.clearanceMm !== undefined;
          const candidate: CutoutPlacement = { ...existing, ...patch, id: existing.id };
          assertPocketEdgeRadii(state.spec, candidate, shape, { checkTop, checkBottom, explicitBottom, explicitEdge });
          if (checksOpening) assertPocketOpeningSurvives(candidate, shape);
          const nextState = binReducer(state, { type: "UPDATE_CUTOUT", id: edit.pocketId, patch });
          if (nextState.editError) throw new Error(nextState.editError);
          if (existing.designLink && (checkTop || checkBottom || explicitEdge || checksOpening)) {
            for (const updated of nextState.cutouts) {
              if (updated.id === existing.id || updated.designLink?.id !== existing.designLink.id) continue;
              const linkedShape = shapesById.get(updated.shapeId);
              if (checkTop || checkBottom || explicitEdge) {
                assertPocketEdgeRadii(nextState.spec, updated, linkedShape, {
                  checkTop, checkBottom, explicitBottom, explicitEdge,
                });
              }
              if (checksOpening) assertPocketOpeningSurvives(updated, linkedShape);
            }
          }
          if (edit.settings.depth !== undefined) {
            for (const updated of nextState.cutouts) {
              if (updated.id === existing.id || (existing.designLink && updated.designLink?.id === existing.designLink.id)) {
                fillHeightAdjustedIds.delete(updated.id);
                baselineOrExplicitDepth.set(updated.id, pocketDepths(updated));
              }
            }
          }
          state = nextState;
          break;
        }
        case "remove_pocket": {
          if (!state.cutouts.some(pocket => pocket.id === edit.pocketId)) throw new Error("No pocket has the supplied ID.");
          state = binReducer(state, { type: "REMOVE_CUTOUT", id: edit.pocketId });
          fillHeightAdjustedIds.delete(edit.pocketId);
          baselineOrExplicitDepth.delete(edit.pocketId);
          break;
        }
        case "add_finger_access": {
          if (state.spec.fill !== "solid") throw new Error("Adding finger access requires a solid-fill bin.");
          let n = 1;
          while (usedFingerIds.has(`finger-${n}`)) n++;
          const fingerId = `finger-${n}`;
          usedFingerIds.add(fingerId);
          const kind = edit.kind ?? "straight";
          const diameterMm = edit.diameterMm ?? 18;
          const depthMm = edit.depthMm ?? (kind === "scoop" ? Math.min(12, diameterMm / 2) : 12);
          const hole = fingerHoleSchema.parse({
            id: fingerId,
            ...(edit.name !== undefined ? { name: edit.name } : {}),
            center: edit.centerMm,
            kind,
            diameterMm,
            depthMm,
            ...(edit.lengthMm !== undefined ? { lengthMm: edit.lengthMm } : {}),
            rotationDeg: edit.rotationDeg ?? 0,
            topFilletMm: edit.topFilletMm ?? 0,
            bottomFilletMm: edit.bottomFilletMm ?? 0,
          });
          if (hole.kind === "scoop" && hole.depthMm > hole.diameterMm / 2) {
            throw new Error(`Round scoop depthMm cannot exceed its radius (${hole.diameterMm / 2} mm). Use kind "deep-scoop" for deeper cuts.`);
          }
          if (isElongatedFingerHole(hole) && hole.lengthMm !== undefined && hole.lengthMm < minimumFingerHoleLengthMm(hole)) {
            throw new Error(`Elongated finger access lengthMm must be at least ${minimumFingerHoleLengthMm(hole)} mm for this kind and diameter.`);
          }
          const clamped = clampFingerHoleToBin(hole, state.spec);
          if (clamped !== hole) {
            throw new Error("Finger access dimensions exceed the current bin limits.");
          }
          assertFingerHoleEdgeRadii(hole, { checkTop: true, checkBottom: true, explicitBottom: true });
          state = binReducer(state, { type: "ADD_FINGER_HOLE", hole });
          break;
        }
        case "update_finger_access": {
          const existing = state.fingerHoles.find(hole => hole.id === edit.fingerId);
          if (!existing) throw new Error("No finger access has the supplied ID.");
          const patch: Partial<FingerHole> = {
            ...(edit.settings.name !== undefined ? { name: edit.settings.name } : {}),
            ...(edit.settings.centerMm !== undefined ? { center: edit.settings.centerMm } : {}),
            ...(edit.settings.kind !== undefined ? { kind: edit.settings.kind } : {}),
            ...(edit.settings.diameterMm !== undefined ? { diameterMm: edit.settings.diameterMm } : {}),
            ...(edit.settings.depthMm !== undefined ? { depthMm: edit.settings.depthMm } : {}),
            ...(edit.settings.lengthMm !== undefined ? { lengthMm: edit.settings.lengthMm } : {}),
            ...(edit.settings.rotationDeg !== undefined ? { rotationDeg: edit.settings.rotationDeg } : {}),
            ...(edit.settings.topFilletMm !== undefined ? { topFilletMm: edit.settings.topFilletMm } : {}),
            ...(edit.settings.bottomFilletMm !== undefined ? { bottomFilletMm: edit.settings.bottomFilletMm } : {}),
          };
          const candidate = fingerHoleSchema.parse({ ...existing, ...patch, id: existing.id });
          const checksBounds = edit.settings.diameterMm !== undefined
            || edit.settings.depthMm !== undefined
            || edit.settings.lengthMm !== undefined
            || edit.settings.kind !== undefined
            || edit.settings.rotationDeg !== undefined;
          if (checksBounds && candidate.kind === "scoop" && candidate.depthMm > candidate.diameterMm / 2) {
            throw new Error(`Round scoop depthMm cannot exceed its radius (${candidate.diameterMm / 2} mm). Use kind "deep-scoop" for deeper cuts.`);
          }
          if (checksBounds && isElongatedFingerHole(candidate) && candidate.lengthMm !== undefined
              && candidate.lengthMm < minimumFingerHoleLengthMm(candidate)) {
            throw new Error(`Elongated finger access lengthMm must be at least ${minimumFingerHoleLengthMm(candidate)} mm for this kind and diameter.`);
          }
          if (checksBounds && clampFingerHoleToBin(candidate, state.spec) !== candidate) {
            throw new Error("Finger access dimensions exceed the current bin limits.");
          }
          const checkTop = edit.settings.topFilletMm !== undefined
            || edit.settings.depthMm !== undefined
            || edit.settings.diameterMm !== undefined
            || edit.settings.kind !== undefined;
          const checkBottom = edit.settings.bottomFilletMm !== undefined
            || edit.settings.depthMm !== undefined
            || edit.settings.diameterMm !== undefined
            || edit.settings.lengthMm !== undefined
            || edit.settings.kind !== undefined;
          assertFingerHoleEdgeRadii(candidate, {
            checkTop,
            checkBottom,
            explicitBottom: edit.settings.bottomFilletMm !== undefined,
          });
          const nextState = binReducer(state, { type: "UPDATE_FINGER_HOLE", id: edit.fingerId, patch });
          if (nextState.editError) throw new Error(nextState.editError);
          if (checksBounds) {
            const updated = nextState.fingerHoles.find(hole => hole.id === edit.fingerId);
            if (updated && (
              updated.kind !== candidate.kind
              || updated.diameterMm !== candidate.diameterMm
              || updated.depthMm !== candidate.depthMm
              || updated.lengthMm !== candidate.lengthMm
            )) {
              throw new Error("Finger access dimensions exceed the current bin limits (including linked finger access).");
            }
          }
          state = nextState;
          break;
        }
        case "remove_finger_access": {
          if (!state.fingerHoles.some(hole => hole.id === edit.fingerId)) throw new Error("No finger access has the supplied ID.");
          state = binReducer(state, { type: "REMOVE_FINGER_HOLE", id: edit.fingerId });
          break;
        }
        case "set_pocket_clearance": {
          const existing = state.cutouts.find(pocket => pocket.id === edit.pocketId);
          if (!existing) throw new Error("No pocket has the supplied ID.");
          const candidate: CutoutPlacement = { ...existing, clearanceMm: edit.clearanceMm };
          assertPocketOpeningSurvives(candidate, shapesById.get(existing.shapeId));
          const nextState = binReducer(state, { type: "UPDATE_CUTOUT", id: edit.pocketId, patch: { clearanceMm: edit.clearanceMm } });
          if (nextState.editError) throw new Error(nextState.editError);
          if (existing.designLink) {
            for (const updated of nextState.cutouts) {
              if (updated.id === existing.id || updated.designLink?.id !== existing.designLink.id) continue;
              assertPocketOpeningSurvives(updated, shapesById.get(updated.shapeId));
            }
          }
          state = nextState;
          break;
        }
        case "set_label_tab": {
          if (state.spec.pegBottom !== null) {
            throw new Error("Label tabs are not supported on ULTIM8 peg-bottom fixtures.");
          }
          const settings = edit.settings;
          if (settings.enabled === false) {
            if (Object.keys(settings).some(key => key !== "enabled")) {
              throw new Error("Do not pass other label-tab settings when disabling the label tab.");
            }
            state = binReducer(state, { type: "PATCH_SPEC", patch: { labelTab: null } });
            break;
          }
          if (settings.scope === "compartments" && state.spec.fill !== "none") {
            throw new Error('Sub-bin label tabs (scope: "compartments") require a hollow bin.');
          }
          const autoWall = defaultLabelTabWall(state.spec);
          const restoredSnapTab = !state.spec.labelTab ? state.spec.disabledSnapLabelTab : undefined;
          const base = state.spec.labelTab ?? restoredSnapTab ?? {
            wall: autoWall,
            autoWall: true,
            scope: state.spec.fill === "none" ? "compartments" as const : "outer" as const,
            width: "full" as const,
            recessMm: DEFAULT_LABEL_TAB_RECESS_MM,
            frontRim: true,
          };
          const wallPatch = settings.wall === undefined
            ? (restoredSnapTab && restoredSnapTab.autoWall && !restoredSnapTab.edge ? { wall: autoWall } : {})
            : settings.wall === "auto"
              ? { wall: autoWall, autoWall: true, edge: null }
              : { wall: settings.wall, autoWall: false, edge: null };
          const nextTab = {
            ...base,
            ...wallPatch,
            ...(settings.width !== undefined ? { width: settings.width } : {}),
            ...(settings.widthMm !== undefined ? { widthMm: settings.widthMm } : {}),
            ...(settings.depthMm !== undefined ? { depthMm: settings.depthMm } : {}),
            ...(settings.recessMm !== undefined ? { recessMm: settings.recessMm } : {}),
            ...(settings.frontRim !== undefined ? { frontRim: settings.frontRim } : {}),
            ...(settings.scope !== undefined ? { scope: settings.scope } : {}),
          };
          state = binReducer(state, {
            type: "PATCH_SPEC",
            patch: {
              labelTab: nextTab,
              ...(restoredSnapTab ? { disabledSnapLabelTab: undefined } : {}),
            },
          });
          break;
        }
        case "add_label": {
          if (state.spec.surfaceTexts.length >= 32) {
            throw new Error("A bin can have at most 32 surface labels.");
          }
          if (edit.surface === "bin" && state.spec.fill === "none") {
            throw new Error("Hollow bins place labels on label tabs, not the bin surface.");
          }
          const snapActive = activeSnapLabelSettings(state.spec) !== undefined;
          const wantsTab = edit.surface === "label-tab" || (edit.surface === undefined && state.spec.fill === "none");
          if (wantsTab && snapActive) {
            throw new Error("This bin uses snap-in label sockets on its label tabs; fixed surface labels cannot be placed on snap-in label tabs.");
          }
          const tabs = labelTabSurfaces(state.spec);
          if (wantsTab && tabs.length === 0) {
            throw new Error("Enable a usable label tab (set_label_tab) before adding a label-tab label.");
          }
          let labelN = 1;
          while (usedLabelIds.has(`label-${labelN}`)) labelN++;
          const labelId = `label-${labelN}`;
          const fresh = surfaceTextSchema.parse({
            id: labelId,
            ...(edit.name !== undefined ? { name: edit.name } : {}),
            text: edit.text ?? "",
            ...(edit.symbol !== undefined ? { symbol: edit.symbol } : {}),
            ...(edit.symbolRotationDeg !== undefined ? { symbolRotationDeg: edit.symbolRotationDeg } : {}),
            ...(edit.symbolSizeMm !== undefined ? { symbolSizeMm: edit.symbolSizeMm } : {}),
            ...(edit.symbolGapMm !== undefined ? { symbolGapMm: edit.symbolGapMm } : {}),
            ...(edit.surface !== undefined ? { surface: edit.surface } : {}),
            ...(edit.style !== undefined ? { style: edit.style } : {}),
            position: edit.positionMm ?? { x: 0, y: 0 },
            font: edit.font ?? "helvetiker",
            sizeMm: edit.sizeMm ?? 6,
            heightMm: edit.heightMm ?? 0.5,
            rotationDeg: edit.rotationDeg ?? 0,
          });
          // Validate glyphs and visible outline before auto-placing.
          surfaceTextOutline(fresh);
          let placed = fresh;
          if (edit.positionMm === undefined) {
            const preserveRotation = edit.rotationDeg !== undefined;
            if (wantsTab) {
              const onTab = tryPlaceSurfaceTextOnTab(state.spec, fresh, { preserveRotation });
              if (!onTab) {
                throw new Error("Could not auto-place label on a free label tab. Pass positionMm, reduce sizeMm, or free a tab.");
              }
              placed = onTab;
            } else if (edit.surface === "bin" || snapActive) {
              const onSurface = tryPlaceSurfaceTextOnSurface(state.spec, fresh, surfaceTextObstacles(state.spec, state.cutouts, shapes, state.fingerHoles));
              if (!onSurface) {
                throw new Error("Could not auto-place label on a clear area of the bin surface. Pass positionMm, reduce sizeMm, or make room.");
              }
              placed = onSurface;
            } else {
              const onTab = tryPlaceSurfaceTextOnTab(state.spec, fresh, { preserveRotation });
              const candidate = onTab ?? tryPlaceSurfaceTextOnSurface(state.spec, fresh, surfaceTextObstacles(state.spec, state.cutouts, shapes, state.fingerHoles));
              if (!candidate) {
                throw new Error("Could not auto-place label on a free label tab or clear area of the bin surface. Pass positionMm, reduce sizeMm, or make room.");
              }
              placed = candidate;
            }
          }
          const parsed = surfaceTextSchema.parse(placed);
          surfaceTextOutline(parsed);
          usedLabelIds.add(labelId);
          state = binReducer(state, {
            type: "PATCH_SPEC",
            patch: { surfaceTexts: [...state.spec.surfaceTexts, parsed] },
            historyLabel: "Add surface text",
          });
          break;
        }
        case "update_label": {
          const existing = state.spec.surfaceTexts.find(item => item.id === edit.labelId);
          if (!existing) throw new Error("No surface label has the supplied ID.");
          const settings = edit.settings;
          if (settings.surface === "bin" && state.spec.fill === "none") {
            throw new Error("Hollow bins place labels on label tabs, not the bin surface.");
          }
          if (settings.surface === "label-tab" && surfaceTextSurface(state.spec, existing) !== "label-tab" && activeSnapLabelSettings(state.spec) !== undefined) {
            throw new Error("This bin uses snap-in label sockets on its label tabs; fixed surface labels cannot be placed on snap-in label tabs.");
          }
          if (settings.surface === "label-tab" && labelTabSurfaces(state.spec).length === 0) {
            throw new Error("Enable a usable label tab (set_label_tab) before moving a label onto a label tab.");
          }
          const nextText = settings.text ?? existing.text;
          const nextFont = settings.font
            ?? (typeof existing.font === "string"
              ? existing.font
              : settings.text !== undefined
                ? await extendLocalFont(existing.font, nextText)
                : existing.font);
          const candidate = {
            ...existing,
            text: nextText,
            font: nextFont,
            ...(settings.name !== undefined ? { name: settings.name ?? undefined } : {}),
            ...(settings.symbol !== undefined ? { symbol: settings.symbol ?? undefined } : {}),
            ...(settings.symbolRotationDeg !== undefined ? { symbolRotationDeg: settings.symbolRotationDeg ?? undefined } : {}),
            ...(settings.symbolSizeMm !== undefined ? { symbolSizeMm: settings.symbolSizeMm ?? undefined } : {}),
            ...(settings.symbolGapMm !== undefined ? { symbolGapMm: settings.symbolGapMm ?? undefined } : {}),
            ...(settings.surface !== undefined ? { surface: settings.surface } : {}),
            ...(settings.style !== undefined ? { style: settings.style } : {}),
            ...(settings.positionMm !== undefined ? { position: settings.positionMm } : {}),
            ...(settings.sizeMm !== undefined ? { sizeMm: settings.sizeMm } : {}),
            ...(settings.heightMm !== undefined ? { heightMm: settings.heightMm } : {}),
            ...(settings.rotationDeg !== undefined ? { rotationDeg: settings.rotationDeg } : {}),
          };
          let parsed = surfaceTextSchema.parse(candidate);
          surfaceTextOutline(parsed);
          if (settings.surface !== undefined && settings.surface !== surfaceTextSurface(state.spec, existing) && settings.positionMm === undefined) {
            const specWithoutCurrent = {
              ...state.spec,
              surfaceTexts: state.spec.surfaceTexts.filter(item => item.id !== existing.id),
            };
            const moved = settings.surface === "label-tab"
              ? tryPlaceSurfaceTextOnTab(specWithoutCurrent, parsed, { preserveRotation: settings.rotationDeg !== undefined })
              : tryPlaceSurfaceTextOnSurface(specWithoutCurrent, parsed, surfaceTextObstacles(specWithoutCurrent, state.cutouts, shapes, state.fingerHoles));
            if (!moved) {
              throw new Error(
                settings.surface === "label-tab"
                  ? "Could not auto-place label on a free label tab. Pass positionMm, reduce sizeMm, or free a tab."
                  : "Could not auto-place label on a clear area of the bin surface. Pass positionMm, reduce sizeMm, or make room.",
              );
            }
            parsed = surfaceTextSchema.parse(moved);
            surfaceTextOutline(parsed);
          }
          state = binReducer(state, {
            type: "PATCH_SPEC",
            patch: {
              surfaceTexts: state.spec.surfaceTexts.map(item => item.id === existing.id ? parsed : item),
            },
            historyLabel: "Edit surface text",
          });
          break;
        }
        case "remove_label": {
          if (!state.spec.surfaceTexts.some(item => item.id === edit.labelId)) {
            throw new Error("No surface label has the supplied ID.");
          }
          state = binReducer(state, {
            type: "PATCH_SPEC",
            patch: {
              surfaceTexts: state.spec.surfaceTexts.filter(item => item.id !== edit.labelId),
            },
            historyLabel: "Remove surface text",
          });
          break;
        }
        case "set_label_text": {
          const label = state.spec.surfaceTexts.find(item => item.id === edit.labelId);
          if (!label) throw new Error("No surface label has the supplied ID.");
          if (label.text === edit.text) break;
          const font = typeof label.font === "string" ? label.font : await extendLocalFont(label.font, edit.text);
          const next = surfaceTextSchema.parse({ ...label, text: edit.text, font });
          surfaceTextOutline(next);
          state = binReducer(state, {
            type: "COMMIT_SURFACE_TEXT_WORDING", id: label.id, expectedText: label.text,
            expectedHistory: state.history, text: next.text, font: next.font,
          });
          break;
        }
        case "set_materials": {
          const { textColor, ...materialPatch } = edit.settings;
          if ("textColor" in edit.settings) {
            state = binReducer(state, { type: "PATCH_SPEC", patch: { textColor } });
          }
          if (Object.keys(materialPatch).length > 0) {
            state = binReducer(state, { type: "PATCH_MATERIALS", patch: materialPatch });
          }
          break;
        }
      }
      if (state.editError) throw new Error(state.editError);
    } catch (cause) {
      return {
        error: {
          index,
          message: cause instanceof Error ? cause.message : "The edit could not be applied.",
          cause,
        },
      } as const;
    }
  }
  const doc = getCommittedBinDoc(state);
  const adjustedPocketIds = doc.cutouts
    .filter(cutout => fillHeightAdjustedIds.has(cutout.id) && !sameJsonData(baselineOrExplicitDepth.get(cutout.id), pocketDepths(cutout)))
    .map(cutout => cutout.id);
  const referencedShapeIds = new Set(doc.cutouts.map(cutout => cutout.shapeId));
  const retainedShapes = shapes.filter(shape => originalShapeIds.has(shape.id) || referencedShapeIds.has(shape.id));
  const materialsChanged = !sameJsonData(baseline.materials, state.materials);
  const shapesChanged = retainedShapes.length !== project.shapes.length;
  if (sameJsonData(doc, getCommittedBinDoc(baseline)) && !materialsChanged && !shapesChanged) {
    return { project, adjustedPocketIds } as const;
  }

  // Start with the pre-batch stack so partial changes never add undo steps or
  // trim older history. Use the normal commit path for retention and undo.
  const applied = commitBinDoc(baseline, doc, "Apply local automation edits", {}, materialsChanged ? state.materials : undefined);
  const result: ProjectDoc = {
    ...project,
    shapes: retainedShapes,
    ...getCommittedBinDoc(applied),
    materials: project.materials || materialsChanged ? state.materials : undefined,
    history: applied.history,
    transformOrigins: retainTransformOrigins(state.transformOrigins, applied.history.stack.map(entry => entry.doc)),
  };
  return { project: result, adjustedPocketIds } as const;
}
