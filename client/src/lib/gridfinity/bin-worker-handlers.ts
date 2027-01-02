import { binHeightMm } from "@shared/gridfinity/standard";
import { LID_ROOF_MM, recessedBorder } from "@shared/gridfinity/recessed-border";
import { buildLidParts } from "./lid-materials";
import { SNAP_LABEL_PART_ISSUE_CODE } from "@shared/gridfinity/snap-label";
import { binMaterialsSchema } from "@shared/gridfinity/materials";
import { hasCompartments } from "@shared/gridfinity/compartments";
import { pegBottomExtensionMm } from "@shared/gridfinity/peg-bottom";
import { hasRigidPocket } from "@shared/gridfinity/rigid-pocket";
import { validateLayout } from "@shared/gridfinity/validate";
import { hasPocketTilt } from "@shared/gridfinity/pocket-orientation";
import type { ManifoldToplevel } from "manifold-3d";

import {
  cutoutPlacementSchema,
  fingerHoleSchema,
  tracedShapeSchema,
  resolvePocketDepth,
} from "@shared/gridfinity/cutout";
import { parseBinSpec } from "@shared/gridfinity/types";

import { Arena } from "@/lib/manifold/arena";
import { createKernel } from "@/lib/manifold/kernel";
import { extractMeshData, extractPrintableMeshData } from "@/lib/mesh/mesh-data";
import { objectEdges } from "@/lib/mesh/object-edges";
import type { HandlerContext, HandlerMap } from "@/lib/worker/host";
import { WorkerCancelledError } from "@/lib/worker/protocol";

import {
  applySectionCut,
  buildBinWithCutouts,
  MULTICOLOR_FLOOR_MAX_THICKNESS_MM,
  MULTICOLOR_MIN_THICKNESS_MM,
  MULTICOLOR_RIM_MAX_THICKNESS_MM,
  MULTICOLOR_BORDER_MAX_WIDTH_MM,
  type BinMaterialParts,
  type BinLayout,
} from "./bin";
import { buildFitCheckSolid, buildSurfaceFitCheckSolid } from "./fit-check";
import { resolvedPocketGeometry } from "./pocket-geometry";
import { resolvedProfileFootprint } from "./profile-bottom";
import {
  BUILD_BIN_METHOD,
  BUILD_FIT_CHECK_METHOD,
  BUILD_SURFACE_FIT_CHECK_METHOD,
  RESOLVE_POCKET_GEOMETRY_METHOD,
  type ResolvePocketGeometryRequest,
  type PocketGeometry,
  type BuildBinRequest,
  type BuildBinResult,
  type BuildFitCheckRequest,
  type BuildFitCheckResult,
  type BuildSurfaceFitCheckRequest,
  type BuildSurfaceFitCheckResult,
} from "./worker-api";

function parseMaterialThickness(
  value: number | undefined,
  label: string,
  maxThicknessMm: number,
): number | undefined {
  if (value === undefined) return undefined;
  if (
    !Number.isFinite(value) ||
    value < MULTICOLOR_MIN_THICKNESS_MM ||
    value > maxThicknessMm
  ) {
    throw new Error(
      `${label} must be between ${MULTICOLOR_MIN_THICKNESS_MM} and ${maxThicknessMm} mm`,
    );
  }
  return value;
}

/**
 * The geometry worker's method table — the first geometry actually bound to
 * the worker RPC. Factored out of the worker entry so the handlers can be
 * exercised under Vitest in Node with the real WASM, no thread involved.
 *
 * Each build runs in its own {@link Arena}, disposed in `finally`, so a
 * worker that lives all session cannot accumulate WASM handles. Cancellation
 * is cooperative and checked between the expensive stages; manifold calls
 * themselves are uninterruptible, which is why the supersede window matters
 * more than mid-CSG aborts.
 */
export function createBinWorkerHandlers(
  loadRuntime: () => Promise<ManifoldToplevel>,
): HandlerMap {
  const buildBinHandler = async (
    payload: BuildBinRequest,
    context: HandlerContext,
  ) => {
    const spec = parseBinSpec(payload.spec);
    const colorDividerTops = binMaterialsSchema.shape.colorDividerTops.parse(payload.colorDividerTops);
    const colorSubBinLabelFrontEdges = binMaterialsSchema.shape.colorSubBinLabelFrontEdges.parse(payload.colorSubBinLabelFrontEdges);
    const floorMaterialThicknessMm = parseMaterialThickness(
      payload.pocketFloorMaterialThicknessMm,
      "Pocket-floor material thickness",
      MULTICOLOR_FLOOR_MAX_THICKNESS_MM,
    );
    const labelBackgroundThicknessMm = parseMaterialThickness(
      payload.labelBackgroundMaterialThicknessMm,
      "Label-background material thickness",
      MULTICOLOR_FLOOR_MAX_THICKNESS_MM,
    );
    const rimMaterialThicknessMm = parseMaterialThickness(
      payload.stackingRimMaterialThicknessMm,
      "Stacking-rim material thickness",
      MULTICOLOR_RIM_MAX_THICKNESS_MM,
    );
    const borderWidthMm = parseMaterialThickness(
      payload.borderWidthMm,
      "Top-border color width",
      MULTICOLOR_BORDER_MAX_WIDTH_MM,
    );
    // Re-validate the layout at the boundary, exactly like the spec.
    let layout: BinLayout | null = null;
    if (
      payload.layout &&
      (payload.layout.cutouts.length > 0 || payload.layout.fingerHoles.length > 0)
    ) {
      const shapes = payload.layout.shapes.map((shape) =>
        tracedShapeSchema.parse(shape),
      );
      layout = {
        shapesById: new Map(shapes.map((shape) => [shape.id, shape])),
        cutouts: payload.layout.cutouts.map((cutout) =>
          cutoutPlacementSchema.parse(cutout),
        ),
        fingerHoles: payload.layout.fingerHoles.map((hole) =>
          fingerHoleSchema.parse(hole),
        ),
      };
      // Only the preview approximation drops rounding. Validate the authored
      // settings first, and never alter export requests or the saved layout.
      if (payload.previewDraft === true && payload.exportTopology !== true) {
        layout.cutouts = layout.cutouts.map((cutout) => ({
          ...cutout,
          topFilletMm: 0,
          bottomFilletMm: 0,
        }));
      }
    }
    context.progress(0.05);

    const wasm = await loadRuntime();
    if (context.signal.aborted) throw new WorkerCancelledError();

    const arena = new Arena();
    try {
      const kernel = createKernel(wasm, arena);
      const started = performance.now();
      if (payload.exportTopology && layout?.cutouts.some(c => c.depthPending || c.profileBottom || hasRigidPocket(c) || hasPocketTilt(c) || (c.zOffsetMm ?? 0) !== 0)) {
        const errors = validateLayout(spec, layout.cutouts, layout.shapesById, layout.fingerHoles).filter(issue => issue.severity === "error");
        if (errors.length) throw new Error(errors.map(issue => issue.message).join("\n"));
      }
      const { solid, bodySolid: binSolid, textParts, artworkMetrics, snapLabelParts, installedSnapLabels, materialParts, cutoutReports, validationIssues } = buildBinWithCutouts(
        kernel,
        spec,
        layout,
        payload.previewDraft === "rounded" && payload.exportTopology !== true
          ? { ...payload.quality, circularSegments: 16, filletProfileStepMm: Math.max(2, payload.quality.filletProfileStepMm ?? 0.5) }
          : payload.quality,
        {
          floorInsertThicknessMm: floorMaterialThicknessMm,
          raisedTopThicknessMm: parseMaterialThickness(payload.raisedTopThicknessMm, "Raised top", MULTICOLOR_RIM_MAX_THICKNESS_MM),
          recessFloorThicknessMm: parseMaterialThickness(payload.recessFloorThicknessMm, "Recess floor", MULTICOLOR_FLOOR_MAX_THICKNESS_MM),
          labelBackgroundThicknessMm,
          rimInsertThicknessMm: rimMaterialThicknessMm,
          borderWidthMm,
          colorDividerTops,
          colorSubBinLabelFrontEdges,
          previewInstalledSnapLabels: payload.previewInstalledSnapLabels === true && !payload.exportTopology,
        },
      );
      const errors = validationIssues.filter(issue => issue.severity === "error");
      const binErrors = errors.filter(issue => issue.code !== SNAP_LABEL_PART_ISSUE_CODE);
      if (payload.exportTopology && binErrors.length) {
        throw new Error(binErrors.map(issue => issue.message).join("\n"));
      }
      if (payload.exportTopology && cutoutReports.some(report => report.emptied)) {
        throw new Error("A pocket collapsed under its clearance or corner-rounding settings. Reduce cornerRoundMm or adjust clearanceMm before exporting.");
      }
      const labelsForExport = payload.exportTopology && !errors.some(issue => issue.code === SNAP_LABEL_PART_ISSUE_CODE)
        ? snapLabelParts : [];
      context.progress(0.7);
      if (context.signal.aborted) throw new WorkerCancelledError();

      // Stats describe the real bin; the section cut below is view-only.
      const volumeMm3 = solid.volume();
      const section =
        payload.section &&
        (payload.section.axis === "x" || payload.section.axis === "y") &&
        Number.isFinite(payload.section.offsetMm)
          ? payload.section
          : null;
      const displayed = section ? applySectionCut(kernel, solid, section) : solid;
      const includePreviewNormals = payload.exportTopology !== true;
      const displayedPart = (part: BinMaterialParts["body"]) =>
        section ? applySectionCut(kernel, part, section) : part;
      const displayedMaterialParts = materialParts
        ? {
            body: displayedPart(materialParts.body),
            raisedTop: materialParts.raisedTop && displayedPart(materialParts.raisedTop),
            recessFloor: materialParts.recessFloor && displayedPart(materialParts.recessFloor),
            pocketFloors: materialParts.pocketFloors
              ? displayedPart(materialParts.pocketFloors)
              : null,
            labelBackground: materialParts.labelBackground
              ? displayedPart(materialParts.labelBackground) : null,
            stackingRim: materialParts.stackingRim
              ? displayedPart(materialParts.stackingRim)
              : null,
          }
        : null;
      // Keep material partitions native. Apply the same print orientation to
      // every solid before repairing its serialized Float32 mesh.
      const pegsUp = payload.exportTopology && spec.pegBottom?.underside === "flat";
      const exportLiftMm = payload.exportTopology
        ? (pegsUp ? solid.boundingBox().max[2] : pegBottomExtensionMm(spec)) : 0;
      const orientPart = (part: BinMaterialParts["body"]) => {
        const oriented = pegsUp ? arena.track(part.rotate([180, 0, 0])) : part;
        return exportLiftMm ? arena.track(oriented.translate([0, 0, exportLiftMm])) : oriented;
      };
      const extractPart = (part: BinMaterialParts["body"], normals = includePreviewNormals) =>
        payload.exportTopology
          ? extractPrintableMeshData(kernel, orientPart(part))
          : extractMeshData(kernel, part, { normals });
      const mesh = extractPart(displayed,
        // The preview displays the material body when a partition exists.
        // Keep the aggregate topology/stats without shading an unused mesh.
        includePreviewNormals && materialParts === null && textParts.length === 0,
      );
      const materialMeshes = displayedMaterialParts
        ? {
            // Preview the complete body under the color volumes. Separately
            // triangulated CSG partitions can leave subpixel cracks at the
            // slanted tab/border seam while orbiting. Export still receives
            // the disjoint printable body.
            // Hollow compartments have tangent scoop/floor faces; use the
            // disjoint material body to avoid overlay z-fighting there.
            body: extractPart(payload.exportTopology || (spec.fill === "none" && hasCompartments(spec))
              ? displayedMaterialParts.body : displayedPart(binSolid)),
            ...(displayedMaterialParts.raisedTop && !displayedMaterialParts.raisedTop.isEmpty()
              ? { raisedTop: extractPart(displayedMaterialParts.raisedTop) } : {}),
            ...(displayedMaterialParts.recessFloor && !displayedMaterialParts.recessFloor.isEmpty()
              ? { recessFloor: extractPart(displayedMaterialParts.recessFloor) } : {}),
            ...(displayedMaterialParts.pocketFloors &&
            !displayedMaterialParts.pocketFloors.isEmpty()
              ? {
                  pocketFloors: extractPart(displayedMaterialParts.pocketFloors),
                }
              : {}),
            ...(displayedMaterialParts.labelBackground && !displayedMaterialParts.labelBackground.isEmpty()
              ? { labelBackground: extractPart(displayedMaterialParts.labelBackground) } : {}),
            ...(displayedMaterialParts.stackingRim &&
            !displayedMaterialParts.stackingRim.isEmpty()
              ? {
                  stackingRim: extractPart(displayedMaterialParts.stackingRim),
                }
              : {}),
          }
        : undefined;
      context.progress(0.9);

      // Auto faces can have different widths and asymmetric clipped outlines.
      let nextLabelX = 0;
      const labelPositions = labelsForExport.map(part => {
        const box = part.solid.boundingBox();
        const x = nextLabelX - box.min[0];
        nextLabelX += box.max[0] - box.min[0] + 5;
        return x;
      });
      const labelCenterX = (nextLabelX - 5) / 2;
      const insetSnapLettering = spec.labelTab?.snap?.textStyle === "inset";
      const installedPreview = installedSnapLabels ? displayedPart(installedSnapLabels.solid) : null;
      const installedText = installedSnapLabels?.textSolid ? displayedPart(installedSnapLabels.textSolid) : null;

      // The STL is printed roof down. Flip it into the bin frame before
      // sectioning so a Y cut and the engraved artwork both face correctly.
      const lid = spec.recessedBorder?.lid;
      const cover: Pick<BuildBinResult, "lidMesh" | "lidBandMesh" | "lidPreviewError"> = {};
      const border = recessedBorder(spec);
      if (payload.previewInsetLid && !payload.exportTopology && lid && border?.hasBand) {
        try {
          const { body, band } = buildLidParts(kernel, spec, rimMaterialThicknessMm);
          const roofZ = binHeightMm(spec.heightUnits) + border.rise + lid.headroomMm + LID_ROOF_MM;
          const seat = (part: typeof body) => {
            const inverted = arena.track(part.rotate([180, 0, 0]));
            const seated = displayedPart(arena.track(inverted.translate([0, 0, roofZ])));
            return seated.isEmpty() ? undefined : extractPrintableMeshData(kernel, seated);
          };
          const lidMesh = seat(body);
          const lidBandMesh = band ? seat(band) : undefined;
          Object.assign(cover, { lidMesh, lidBandMesh });
        } catch (cause) {
          // Invalid lid settings must never prevent inspecting the bin itself.
          cover.lidPreviewError = cause instanceof Error ? cause.message : "Could not preview the inset lid.";
        }
      }
      const value: BuildBinResult = {
        mesh,
        ...cover,
        ...(installedPreview && !installedPreview.isEmpty() ? { installedSnapLabelMesh: extractPart(installedPreview) } : {}),
        ...(installedText && !installedText.isEmpty() ? { installedSnapLabelTextMesh: extractPart(installedText) } : {}),
        ...(labelsForExport.length ? {
          snapLabelMeshes: labelsForExport.map((part, index) => {
            // Seat the flush color inlay on the build plate with its carrier.
            const faceDown = insetSnapLettering && part.textSolid !== undefined;
            const liftMm = faceDown ? part.solid.boundingBox().max[2] : 0;
            const position: [number, number, number] = [labelPositions[index] - labelCenterX, 0, liftMm];
            const mesh = (solid: typeof part.solid) => {
              const oriented = faceDown ? arena.track(solid.rotate([180, 0, 0])) : solid;
              return extractPrintableMeshData(kernel, arena.track(oriented.translate(position)));
            };
            return { text: part.text, tabKey: part.tabKey, mesh: mesh(part.solid),
              ...(part.textSolid ? { textMesh: mesh(part.textSolid) } : {}) };
          }),
        } : {}),
        ...(textParts.length ? {
          ...(payload.exportTopology || !materialMeshes ? {
            bodyMesh: extractPart(payload.exportTopology ? binSolid : displayedPart(binSolid)),
          } : {}),
          textMeshes: textParts.map(part => ({
            label: part.label, z: pegsUp ? exportLiftMm - part.z : part.z + exportLiftMm,
            // Flat shading avoids normal-generation failures on nearly
            // coincident font contours without rebuilding the rounded solid.
            mesh: extractPrintableMeshData(kernel,
              orientPart(payload.exportTopology ? part.solid : displayedPart(part.solid))),
          })),
        } : {}),
        materialMeshes,
        stats: {
          triangles: mesh.indices.length / 3,
          volumeMm3,
          buildMs: performance.now() - started,
        },
        cutoutReports,
        ...(artworkMetrics.length ? { artworkMetrics } : {}),
        validationIssues,
      };
      const transfer: Transferable[] = [mesh.positions.buffer, mesh.indices.buffer];
      for (const extra of [value.bodyMesh, value.lidMesh, value.lidBandMesh, value.installedSnapLabelMesh, value.installedSnapLabelTextMesh,
        ...(value.textMeshes?.map(part => part.mesh) ?? []),
        ...(value.snapLabelMeshes?.flatMap(part => [part.mesh, part.textMesh]) ?? [])]) {
        if (extra) {
          transfer.push(extra.positions.buffer, extra.indices.buffer);
          if (extra.normals) transfer.push(extra.normals.buffer);
        }
      }
      if (mesh.normals) transfer.push(mesh.normals.buffer);
      if (materialMeshes) {
        transfer.push(
          materialMeshes.body.positions.buffer,
          materialMeshes.body.indices.buffer,
        );
        if (materialMeshes.body.normals) {
          transfer.push(materialMeshes.body.normals.buffer);
        }
        for (const part of [materialMeshes.raisedTop, materialMeshes.recessFloor]) {
          if (!part) continue;
          transfer.push(part.positions.buffer, part.indices.buffer);
          if (part.normals) transfer.push(part.normals.buffer);
        }
        if (materialMeshes.pocketFloors) {
          transfer.push(
            materialMeshes.pocketFloors.positions.buffer,
            materialMeshes.pocketFloors.indices.buffer,
          );
          if (materialMeshes.pocketFloors.normals) {
            transfer.push(materialMeshes.pocketFloors.normals.buffer);
          }
        }
        if (materialMeshes.labelBackground) {
          const mesh = materialMeshes.labelBackground;
          transfer.push(mesh.positions.buffer, mesh.indices.buffer);
          if (mesh.normals) transfer.push(mesh.normals.buffer);
        }
        if (materialMeshes.stackingRim) {
          transfer.push(
            materialMeshes.stackingRim.positions.buffer,
            materialMeshes.stackingRim.indices.buffer,
          );
          if (materialMeshes.stackingRim.normals) {
            transfer.push(materialMeshes.stackingRim.normals.buffer);
          }
        }
      }
      return { value, transfer };
    } finally {
      arena.dispose();
    }
  };

  const buildFitCheckHandler = async (
    payload: BuildFitCheckRequest,
    context: HandlerContext,
  ) => {
    const shape = tracedShapeSchema.parse(payload.shape);
    const cutout = cutoutPlacementSchema.parse(payload.cutout);
    context.progress(0.05);

    const wasm = await loadRuntime();
    if (context.signal.aborted) throw new WorkerCancelledError();

    const arena = new Arena();
    try {
      const kernel = createKernel(wasm, arena);
      const started = performance.now();
      const solid = buildFitCheckSolid(
        kernel,
        shape,
        cutout,
        payload.depthMm,
        payload.quality,
      );
      context.progress(0.7);
      if (context.signal.aborted) throw new WorkerCancelledError();

      const volumeMm3 = solid.volume();
      const mesh = extractPrintableMeshData(kernel, solid);
      context.progress(0.9);
      const value: BuildFitCheckResult = {
        mesh,
        stats: {
          triangles: mesh.indices.length / 3,
          volumeMm3,
          buildMs: performance.now() - started,
        },
      };
      const transfer: Transferable[] = [mesh.positions.buffer, mesh.indices.buffer];
      if (mesh.normals) transfer.push(mesh.normals.buffer);
      return { value, transfer };
    } finally {
      arena.dispose();
    }
  };

  const buildSurfaceFitCheckHandler = async (
    payload: BuildSurfaceFitCheckRequest,
    context: HandlerContext,
  ) => {
    const spec = parseBinSpec(payload.spec);
    const shapes = payload.layout.shapes.map((shape) =>
      tracedShapeSchema.parse(shape),
    );
    const layout: BinLayout = {
      shapesById: new Map(shapes.map((shape) => [shape.id, shape])),
      cutouts: payload.layout.cutouts.map((cutout) =>
        cutoutPlacementSchema.parse(cutout),
      ),
      fingerHoles: payload.layout.fingerHoles.map((hole) =>
        fingerHoleSchema.parse(hole),
      ),
    };
    const unfinished = validateLayout(spec, layout.cutouts, layout.shapesById, layout.fingerHoles)
      .filter(issue => issue.code === "pocket-depth-needed");
    if (unfinished.length) throw new Error(unfinished.map(issue => issue.message).join("\n"));
    context.progress(0.05);

    const wasm = await loadRuntime();
    if (context.signal.aborted) throw new WorkerCancelledError();

    const arena = new Arena();
    try {
      const kernel = createKernel(wasm, arena);
      const started = performance.now();
      const solid = buildSurfaceFitCheckSolid(
        kernel,
        spec,
        layout,
        payload.thicknessMm,
        payload.quality,
        payload.style,
      );
      context.progress(0.7);
      if (context.signal.aborted) throw new WorkerCancelledError();

      const volumeMm3 = solid.volume();
      const mesh = extractPrintableMeshData(kernel, solid);
      context.progress(0.9);
      const pieces = payload.style !== "outline" && spec.recessedBorder?.enabled
        ? solid.decompose().map(piece => arena.track(piece)) : undefined;
      const value: BuildSurfaceFitCheckResult = {
        ...(pieces && { pieceCount: pieces.filter(piece => piece.volume() > 0).length }),
        mesh,
        stats: {
          triangles: mesh.indices.length / 3,
          volumeMm3,
          buildMs: performance.now() - started,
        },
      };
      const transfer: Transferable[] = [mesh.positions.buffer, mesh.indices.buffer];
      if (mesh.normals) transfer.push(mesh.normals.buffer);
      return { value, transfer };
    } finally {
      arena.dispose();
    }
  };

  const resolvePocketGeometryHandler = async (payload: ResolvePocketGeometryRequest, context: HandlerContext) => {
    const spec = parseBinSpec(payload.spec);
    const pockets = payload.pockets.map(pocket => ({ shape: tracedShapeSchema.parse(pocket.shape), cutout: cutoutPlacementSchema.parse(pocket.cutout) }));
    const wasm = await loadRuntime();
    if (context.signal.aborted) throw new WorkerCancelledError();
    const arena = new Arena();
    try {
      const kernel = createKernel(wasm, arena);
      const value: PocketGeometry[] = pockets.map(({ shape, cutout }) => {
        if (context.signal.aborted) throw new WorkerCancelledError();
        if (hasRigidPocket(cutout)) {
          const geometry = resolvedPocketGeometry(kernel, shape, cutout, spec);
          return { ...geometry, edges: objectEdges(geometry.mesh) };
        }
        return { full: resolvedProfileFootprint(kernel, shape.outlineMm, cutout),
          opening: resolvedProfileFootprint(kernel, shape.outlineMm, cutout, resolvePocketDepth(spec, cutout.depth).infillTopZ) };
      });
      const transfer: Transferable[] = value.flatMap(part => part.mesh
        ? [part.mesh.positions.buffer, part.mesh.indices.buffer, ...(part.mesh.normals ? [part.mesh.normals.buffer] : [])] : []);
      return { value, transfer };
    } finally {
      arena.dispose();
    }
  };

  return {
    [BUILD_BIN_METHOD]: buildBinHandler,
    [BUILD_FIT_CHECK_METHOD]: buildFitCheckHandler,
    [BUILD_SURFACE_FIT_CHECK_METHOD]: buildSurfaceFitCheckHandler,
    [RESOLVE_POCKET_GEOMETRY_METHOD]: resolvePocketGeometryHandler,
  } satisfies HandlerMap;
}
