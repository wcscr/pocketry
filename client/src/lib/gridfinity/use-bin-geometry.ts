import type { ValidationIssue } from "@shared/gridfinity/validate";
import { withoutFontSources } from "@shared/gridfinity/project-font-sources";
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";

import type { BufferGeometry } from "three";

import type {
  CutoutPlacement,
  FingerHole,
  TracedShape,
} from "@shared/gridfinity/cutout";
import type { BinSpec } from "@shared/gridfinity/types";
import type { SurfaceText } from "@shared/gridfinity/surface-text";
import type { SurfaceFitCheckStyle } from "@shared/gridfinity/fit-check";

import { toBufferGeometry } from "@/lib/mesh/to-buffer-geometry";
import { createWorkerClient, type WorkerClient } from "@/lib/worker/client";
import { WorkerCancelledError } from "@/lib/worker/protocol";

import {
  MULTICOLOR_FLOOR_THICKNESS_MM,
  MULTICOLOR_RIM_THICKNESS_MM,
  MULTICOLOR_BORDER_WIDTH_MM,
  type BuildQuality,
} from "./bin";
import { needsProgressivePreview } from "./preview-policy";
import type { CutoutBuildReport } from "./cutouts";
import {
  BUILD_BIN_METHOD,
  BUILD_FIT_CHECK_METHOD,
  BUILD_SURFACE_FIT_CHECK_METHOD,
  type BuildBinRequest,
  type BuildBinResult,
  type BuildBinSection,
  type BuildBinStats,
  type BuildFitCheckRequest,
  type BuildFitCheckResult,
  type BuildSurfaceFitCheckRequest,
  type BuildSurfaceFitCheckResult,
} from "./worker-api";

export interface BinGeometryLayout {
  shapes: TracedShape[];
  cutouts: CutoutPlacement[];
  fingerHoles: FingerHole[];
}

/** Batch the first input; subsequent edits cannot postpone this deadline. */
const PREVIEW_THROTTLE_MS = 32;
/** Start expensive rounding only after input has settled and the draft finished. */
const REFINEMENT_IDLE_MS = 300;

type PreviewQueue = {
  running: boolean;
  pending: (() => Promise<void>) | null;
  timer: ReturnType<typeof setTimeout> | undefined;
};
const newPreviewQueue = (): PreviewQueue => ({ running: false, pending: null, timer: undefined });

export interface BinGeometryState {
  /** Latest built preview. Owned by the hook: disposed when replaced. */
  geometry: BufferGeometry | null;
  /** Pocket-floor material volume for the latest preview tier. */
  pocketFloorGeometry: BufferGeometry | null;
  /** Stacking-rim material volume for the latest preview tier. */
  stackingRimGeometry: BufferGeometry | null;
  /** Independent printable label-face material. */
  labelBackgroundGeometry: BufferGeometry | null;
  raisedTopGeometry: BufferGeometry | null;
  recessFloorGeometry: BufferGeometry | null;
  lidGeometry: BufferGeometry | null;
  lidBandGeometry?: BufferGeometry | null;
  lidPreviewError?: string;
  installedSnapLabelGeometry: BufferGeometry | null;
  installedSnapLabelTextGeometry: BufferGeometry | null;
  /** Independent label meshes, owned and disposed by this hook. */
  artworkMetrics?: BuildBinResult["artworkMetrics"];
  textGeometries: { label: SurfaceText; geometry: BufferGeometry }[];
  /** True when the preview contains a pocket-floor or hollow-bin floor color volume. */
  hasPocketFloor: boolean;
  /** True when the preview contains a rim or flush border material volume. */
  hasStackingRim: boolean;
  /** Spec that produced `geometry`; remains stable while a replacement builds. */
  builtSpec: BinSpec | null;
  /** Last detailed statistics; check statsAreStale before treating them as current. */
  stats: BuildBinStats | null;
  statsAreStale: boolean;
  /** Per-cutout build reports from the latest preview (emptied sections). */
  cutoutReports: CutoutBuildReport[];
  /** Solid warnings belong to the current detailed model, never a draft. */
  validationIssues: ValidationIssue[];
  /** The displayed geometry is simplified, even if refinement failed. */
  previewIsDraft: boolean;
  building: boolean;
  /** 0..1 as reported by the worker while building. */
  progress: number;
  error: string | null;
  /** Retry the current preview without creating a design/history edit. */
  retryPreview: () => void;
  /**
   * One-off build at a different quality — the export path. Runs on its own
   * supersede channel so it never cancels the live preview.
   */
  buildOnce: (
    quality: BuildQuality,
    options?: {
      omitArtworkIds?: readonly string[];
      pocketFloorMaterialThicknessMm?: number;
      stackingRimMaterialThicknessMm?: number;
      raisedTopThicknessMm?: number;
      recessFloorThicknessMm?: number;
      labelBackgroundMaterialThicknessMm?: number;
      borderWidthMm?: number;
      colorDividerTops?: boolean;
      colorSubBinLabelFrontEdges?: boolean;
    },
  ) => Promise<BuildBinResult>;
  /** Builds a standalone filled outline for an inexpensive print-fit check. */
  buildFitCheck: (
    shape: TracedShape,
    cutout: CutoutPlacement,
    depthMm: number,
    quality: BuildQuality,
  ) => Promise<BuildFitCheckResult>;
  /** Builds the complete pocket-layout surface as a thin printable plate. */
  buildSurfaceFitCheck: (
    thicknessMm: number,
    quality: BuildQuality,
    style?: SurfaceFitCheckStyle,
  ) => Promise<BuildSurfaceFitCheckResult>;
}

/**
 * Live bin geometry over the worker pipeline: spec in, `BufferGeometry` out,
 * with an interactive worker and a separate detail/export worker. Each preview
 * lane retains one physical RPC and one replaceable pending request.
 */
export function useBinGeometry(
  spec: BinSpec,
  quality: BuildQuality,
  layout?: BinGeometryLayout,
  /** Preview-only section cut; exports via `buildOnce` are never cut. */
  section?: BuildBinSection | null,
  /** Material-band choices create exact non-overlapping preview solids. */
  previewMaterials: {
    pocketFloorThicknessMm?: number;
    stackingRimThicknessMm?: number;
    labelBackgroundThicknessMm?: number;
    borderWidthMm?: number;
    colorDividerTops?: boolean;
    colorSubBinLabelFrontEdges?: boolean;
  } = {},
  /** Live gesture values for preview only; exports still use the committed arguments above. */
  livePreview?: {
    suspended?: boolean;
    spec: BinSpec;
    layout: BinGeometryLayout;
    includeInstalledSnapLabels?: boolean;
    /** Stable only during one transient gesture; omit for commits/project changes. */
    gesture?: object;
  },
): BinGeometryState {
  const previewSpec = livePreview?.spec ?? spec;
  const previewLayout = livePreview?.layout ?? layout;
  const includeInstalledSnapLabels = livePreview?.includeInstalledSnapLabels === true;
  const clientRef = useRef<WorkerClient | null>(null);
  const interactiveClientRef = useRef<WorkerClient | null>(null);
  const previewQueueRef = useRef<PreviewQueue>(newPreviewQueue());
  const refinementQueueRef = useRef<PreviewQueue>(newPreviewQueue());
  const inputRef = useRef({ key: "", gesture: undefined as object | undefined, epoch: 0 });
  const sequenceRef = useRef(0);
  const displayedSequenceRef = useRef(0);
  const displayedRequestKeyRef = useRef<string | null>(null);
  const previousKeysRef = useRef<{ model: string; unrounded: string; cavity: string } | null>(null);
  const detailedCostsRef = useRef(new Map<string, number>());
  const geometryRef = useRef<BufferGeometry | null>(null);
  const pocketFloorGeometryRef = useRef<BufferGeometry | null>(null);
  const stackingRimGeometryRef = useRef<BufferGeometry | null>(null);
  const raisedTopRef = useRef<BufferGeometry | null>(null);
  const recessFloorRef = useRef<BufferGeometry | null>(null);
  const [raisedTopGeometry, setRaisedTop] = useState<BufferGeometry | null>(null);
  const [recessFloorGeometry, setRecessFloor] = useState<BufferGeometry | null>(null);
  const labelBackgroundGeometryRef = useRef<BufferGeometry | null>(null);
  const lidRef = useRef<BufferGeometry | null>(null);
  const lidBandRef = useRef<BufferGeometry | null>(null);
  const [lidGeometry, setLidGeometry] = useState<BufferGeometry | null>(null);
  const [lidBandGeometry, setLidBandGeometry] = useState<BufferGeometry | null>(null);
  const [lidPreviewError, setLidPreviewError] = useState<string>();
  const installedSnapLabelGeometryRef = useRef<BufferGeometry | null>(null);
  const installedSnapLabelTextGeometryRef = useRef<BufferGeometry | null>(null);
  const [labelBackgroundGeometry, setLabelBackgroundGeometry] = useState<BufferGeometry | null>(null);
  const [installedSnapLabelGeometry, setInstalledSnapLabelGeometry] = useState<BufferGeometry | null>(null);
  const [installedSnapLabelTextGeometry, setInstalledSnapLabelTextGeometry] = useState<BufferGeometry | null>(null);
  const textGeometryRef = useRef<BufferGeometry[]>([]);

  const [geometry, setGeometry] = useState<BufferGeometry | null>(null);
  const [pocketFloorGeometry, setPocketFloorGeometry] =
    useState<BufferGeometry | null>(null);
  const [stackingRimGeometry, setStackingRimGeometry] =
    useState<BufferGeometry | null>(null);
  const [hasPocketFloor, setHasPocketFloor] = useState(false);
  const [artworkMetrics, setArtworkMetrics] = useState<BuildBinResult["artworkMetrics"]>();
  const [textGeometries, setTextGeometries] = useState<BinGeometryState["textGeometries"]>([]);
  const [hasStackingRim, setHasStackingRim] = useState(false);
  const [builtSpec, setBuiltSpec] = useState<BinSpec | null>(null);
  const [stats, setStats] = useState<BuildBinStats | null>(null);
  const [statsAreStale, setStatsAreStale] = useState(false);
  const [cutoutReports, setCutoutReports] = useState<CutoutBuildReport[]>([]);
  const [validationIssues, setValidationIssues] = useState<ValidationIssue[]>([]);
  const [previewIsDraft, setPreviewIsDraft] = useState(false);
  const [building, setBuilding] = useState(true);
  const [progress, setProgress] = useState(0);
  const [retryVersion, setRetryVersion] = useState(0);
  const retryPreview = useCallback(() => { previousKeysRef.current = null; setRetryVersion(v => v + 1); }, []);
  const [error, setError] = useState<string | null>(null);

  const ensureClient = useCallback((): WorkerClient => {
    clientRef.current ??= createWorkerClient(
      () =>
        new Worker(new URL("./bin.worker.ts", import.meta.url), {
          type: "module", name: "pocketry-detail",
        }),
    );
    return clientRef.current;
  }, []);

  // At most two lazy workers. Detailed previews share the export worker;
  // interactive requests never wait behind either detailed builds or exports.
  const ensureInteractiveClient = useCallback((): WorkerClient => {
    interactiveClientRef.current ??= createWorkerClient(
      () => new Worker(new URL("./bin.worker.ts", import.meta.url), { type: "module", name: "pocketry-interactive" }),
    );
    return interactiveClientRef.current;
  }, []);

  // Plain-data value key so the effect ignores object identity churn.
  // Shape geometry is deliberately excluded: shapes are immutable by id in
  // the library, so id + pointCount fingerprints them.
  const modelInputs = useMemo(
    () =>
      ({
        spec: withoutFontSources(previewSpec),
        segments: quality.circularSegments,
        fingerHoleChordTolerance: quality.fingerHoleChordToleranceMm,
        budget: quality.cutoutVertexBudget,
        filletStep: quality.filletProfileStepMm,
        cutouts: previewLayout?.cutouts ?? [],
        fingerHoles: previewLayout?.fingerHoles ?? [],
        shapeKeys: previewLayout?.shapes.map((shape) => `${shape.id}:${shape.pointCount}`) ?? [],
        pocketFloorThicknessMm:
          previewMaterials.pocketFloorThicknessMm ??
          MULTICOLOR_FLOOR_THICKNESS_MM,
        stackingRimThicknessMm:
          previewMaterials.stackingRimThicknessMm ??
          MULTICOLOR_RIM_THICKNESS_MM,
        borderWidthMm: previewMaterials.borderWidthMm ?? MULTICOLOR_BORDER_WIDTH_MM,
        colorDividerTops: previewMaterials.colorDividerTops ?? false,
        colorSubBinLabelFrontEdges: previewMaterials.colorSubBinLabelFrontEdges ?? false,
        labelBackgroundThicknessMm: previewMaterials.labelBackgroundThicknessMm,
        includeInstalledSnapLabels,
      }),
    [
      previewSpec,
      quality.circularSegments,
      quality.fingerHoleChordToleranceMm,
      quality.cutoutVertexBudget,
      quality.filletProfileStepMm,
      previewLayout,
      previewMaterials.pocketFloorThicknessMm,
      previewMaterials.stackingRimThicknessMm,
      previewMaterials.borderWidthMm,
      previewMaterials.colorDividerTops,
      previewMaterials.colorSubBinLabelFrontEdges,
      previewMaterials.labelBackgroundThicknessMm,
      includeInstalledSnapLabels,
    ],
  );

  const modelKey = useMemo(() => JSON.stringify(modelInputs), [modelInputs]);
  const requestKey = JSON.stringify([modelKey, section ?? null]);
  const gesture = livePreview?.gesture;
  // Layout effects invalidate the publication boundary before worker replies.
  // Returning to the same history entry starts a new epoch, so an old gesture
  // can never revive after undo, project replacement, or a completed gesture.
  useLayoutEffect(() => {
    const previous = inputRef.current;
    inputRef.current = { key: requestKey, gesture,
      epoch: previous.epoch + (previous.gesture !== gesture ? 1 : 0) };
  }, [requestKey, gesture]);

  useEffect(() => {
    if (livePreview?.suspended) return;
    let stale = false;
    let interactiveSettled = false;
    let idleReady = false;
    let refinementRequested = false;
    let detailedPublished = false;
    // Capture queue ownership for this worker lifetime, including StrictMode.
    const interactiveQueue = previewQueueRef.current;
    const refinementQueue = refinementQueueRef.current;
    const sequence = ++sequenceRef.current;
    const epoch = inputRef.current.epoch;
    const unroundedKey = JSON.stringify({ ...modelInputs,
      cutouts: previewLayout?.cutouts.map(c => ({ ...c, topFilletMm: 0, bottomFilletMm: 0 })) ?? [] });
    const cavityKey = JSON.stringify({ ...modelInputs,
      pocketFloorThicknessMm: undefined, stackingRimThicknessMm: undefined, borderWidthMm: undefined, colorDividerTops: undefined, colorSubBinLabelFrontEdges: undefined, labelBackgroundThicknessMm: undefined,
      includeInstalledSnapLabels: undefined,
      cutouts: previewLayout?.cutouts.map(c => ({ ...c, colorCoverage: undefined, colorFloorAxis: undefined })) ?? [] });
    const previous = previousKeysRef.current;
    const sectionOnly = previous?.model === modelKey;
    const materialOnly = previous?.cavity === cavityKey && previous.model !== modelKey;
    const roundingOnly = previous?.unrounded === unroundedKey && previous.model !== modelKey;
    previousKeysRef.current = { model: modelKey, unrounded: unroundedKey, cavity: cavityKey };
    // Cost is reused for positional edits, but not across changed dimensions,
    // depth/rounding settings, materials, quality, or shape identities.
    const costKey = JSON.stringify({ ...modelInputs,
      cutouts: previewLayout?.cutouts.map(c => ({ ...c, position: undefined, rotationDeg: undefined })) ?? [] });
    // A color-only edit does not need an unrounded cavity preview. Keep the
    // complete previous partition visible, then replace every material once.
    // Building/publishing a draft here repaints the same faces twice and also
    // makes unchanged edges jump between sharp and rounded geometry.
    const needsRefinement = !sectionOnly && !materialOnly && needsProgressivePreview(
      previewSpec, previewLayout, quality, detailedCostsRef.current.get(costKey),
    );
    setBuilding(true);
    setProgress(0);
    setError(null);
    setStatsAreStale(true);
    setCutoutReports([]);
    setValidationIssues([]);

    const request: BuildBinRequest = {
      spec: withoutFontSources(previewSpec),
      quality,
      layout:
        previewLayout && (previewLayout.cutouts.length > 0 || previewLayout.fingerHoles.length > 0)
          ? { shapes: previewLayout.shapes, cutouts: previewLayout.cutouts, fingerHoles: previewLayout.fingerHoles }
          : undefined,
      section: section ?? undefined,
      pocketFloorMaterialThicknessMm:
        previewMaterials.pocketFloorThicknessMm ?? MULTICOLOR_FLOOR_THICKNESS_MM,
      stackingRimMaterialThicknessMm:
        previewMaterials.stackingRimThicknessMm ?? MULTICOLOR_RIM_THICKNESS_MM,
      borderWidthMm: previewMaterials.borderWidthMm ?? MULTICOLOR_BORDER_WIDTH_MM,
      colorDividerTops: previewMaterials.colorDividerTops ?? false,
      colorSubBinLabelFrontEdges: previewMaterials.colorSubBinLabelFrontEdges ?? false,
      labelBackgroundMaterialThicknessMm: previewMaterials.labelBackgroundThicknessMm,
      previewInstalledSnapLabels: includeInstalledSnapLabels || undefined,
      previewInsetLid: previewSpec.recessedBorder?.lid ? true : undefined,
    };

    const publish = (result: BuildBinResult, draft: boolean, interactive = false) => {
      const current = inputRef.current;
      const obsolete = stale || current.key !== requestKey;
      const intermediate = obsolete && interactive && gesture !== undefined &&
        current.gesture === gesture && current.epoch === epoch;
      if ((obsolete && !intermediate) || sequence < displayedSequenceRef.current || (draft && detailedPublished)) return;
      displayedSequenceRef.current = sequence;
      displayedRequestKeyRef.current = requestKey;
      const next = toBufferGeometry(result.materialMeshes?.body ?? result.bodyMesh ?? result.mesh);
      const nextPocketFloor = result.materialMeshes?.pocketFloors
        ? toBufferGeometry(result.materialMeshes.pocketFloors) : null;
      const nextStackingRim = result.materialMeshes?.stackingRim
        ? toBufferGeometry(result.materialMeshes.stackingRim) : null;
      const nextLabelBackground = result.materialMeshes?.labelBackground
        ? toBufferGeometry(result.materialMeshes.labelBackground) : null;
      const nextLid = result.lidMesh ? toBufferGeometry(result.lidMesh) : null;
      const nextLidBand = result.lidBandMesh ? toBufferGeometry(result.lidBandMesh) : null;
      const nextInstalledSnapLabels = result.installedSnapLabelMesh ? toBufferGeometry(result.installedSnapLabelMesh) : null;
      const nextInstalledSnapLabelText = result.installedSnapLabelTextMesh ? toBufferGeometry(result.installedSnapLabelTextMesh) : null;
      const nextTexts = (result.textMeshes ?? []).map(part => ({ label: part.label, geometry: toBufferGeometry(part.mesh) }));
      geometryRef.current?.dispose();
      pocketFloorGeometryRef.current?.dispose();
      stackingRimGeometryRef.current?.dispose();
      raisedTopRef.current?.dispose();
      recessFloorRef.current?.dispose();
      labelBackgroundGeometryRef.current?.dispose();
      lidRef.current?.dispose();
      lidBandRef.current?.dispose();
      installedSnapLabelGeometryRef.current?.dispose();
      installedSnapLabelTextGeometryRef.current?.dispose();
      textGeometryRef.current.forEach(part => part.dispose());
      textGeometryRef.current = nextTexts.map(part => part.geometry);
      geometryRef.current = next;
      pocketFloorGeometryRef.current = nextPocketFloor;
      stackingRimGeometryRef.current = nextStackingRim;
      raisedTopRef.current = result.materialMeshes?.raisedTop ? toBufferGeometry(result.materialMeshes.raisedTop) : null;
      recessFloorRef.current = result.materialMeshes?.recessFloor ? toBufferGeometry(result.materialMeshes.recessFloor) : null;
      setRaisedTop(raisedTopRef.current);
      setRecessFloor(recessFloorRef.current);
      labelBackgroundGeometryRef.current = nextLabelBackground;
      lidRef.current = nextLid;
      lidBandRef.current = nextLidBand;
      setLidGeometry(nextLid);
      setLidBandGeometry(nextLidBand);
      setLidPreviewError(result.lidPreviewError);
      installedSnapLabelGeometryRef.current = nextInstalledSnapLabels;
      installedSnapLabelTextGeometryRef.current = nextInstalledSnapLabelText;
      setLabelBackgroundGeometry(nextLabelBackground);
      setInstalledSnapLabelGeometry(nextInstalledSnapLabels);
      setInstalledSnapLabelTextGeometry(nextInstalledSnapLabelText);
      setGeometry(next);
      setPocketFloorGeometry(nextPocketFloor);
      setStackingRimGeometry(nextStackingRim);
      setArtworkMetrics(result.artworkMetrics);
      setTextGeometries(nextTexts);
      setHasPocketFloor(nextPocketFloor !== null);
      setHasStackingRim(nextStackingRim !== null);
      setBuiltSpec(previewSpec);
      setPreviewIsDraft(draft);
      // Approximate volumes and collapse reports must not masquerade as the
      // final model. Keep exports independent of displayed preview geometry.
      if (!draft && !intermediate) {
        setStats(result.stats);
        setStatsAreStale(false);
        setCutoutReports(result.cutoutReports ?? []);
        setValidationIssues(result.validationIssues ?? []);
      }
      if (!intermediate) {
        setError(null);
        setBuilding(draft);
        setProgress(draft ? 0 : 1);
      }
      if (!draft) detailedPublished = true;
    };

    const clearObsoleteGeometry = () => {
      // A current draft remains useful after refinement fails. An older bin
      // beside the current selection outline looks like a misplaced duplicate.
      if (displayedRequestKeyRef.current === requestKey) return;
      displayedRequestKeyRef.current = null;
      geometryRef.current?.dispose();
      pocketFloorGeometryRef.current?.dispose();
      stackingRimGeometryRef.current?.dispose();
      raisedTopRef.current?.dispose();
      recessFloorRef.current?.dispose();
      labelBackgroundGeometryRef.current?.dispose();
      lidRef.current?.dispose();
      lidBandRef.current?.dispose();
      installedSnapLabelGeometryRef.current?.dispose();
      installedSnapLabelTextGeometryRef.current?.dispose();
      textGeometryRef.current.forEach(part => part.dispose());
      geometryRef.current = null;
      pocketFloorGeometryRef.current = null;
      stackingRimGeometryRef.current = null;
      raisedTopRef.current = null;
      recessFloorRef.current = null;
      labelBackgroundGeometryRef.current = null;
      lidRef.current = null;
      lidBandRef.current = null;
      installedSnapLabelGeometryRef.current = null;
      installedSnapLabelTextGeometryRef.current = null;
      textGeometryRef.current = [];
      setGeometry(null);
      setPocketFloorGeometry(null);
      setStackingRimGeometry(null);
      setRaisedTop(null);
      setRecessFloor(null);
      setLabelBackgroundGeometry(null);
      setLidGeometry(null);
      setLidBandGeometry(null);
      setLidPreviewError(undefined);
      setInstalledSnapLabelGeometry(null);
      setInstalledSnapLabelTextGeometry(null);
      setArtworkMetrics(undefined);
      setTextGeometries([]);
      setHasPocketFloor(false);
      setHasStackingRim(false);
      setBuiltSpec(null);
      setPreviewIsDraft(false);
    };

    const rememberCost = (result: BuildBinResult) => {
      if (section) return;
      const costs = detailedCostsRef.current;
      if (costs.size >= 16 && !costs.has(costKey)) costs.delete(costs.keys().next().value!);
      costs.set(costKey, result.stats.buildMs);
    };
    const enqueue = (queue: PreviewQueue, job: () => Promise<void>) => {
      if (queue.running) queue.pending = job;
      else void job();
    };
    const drain = (queue: PreviewQueue) => {
      queue.running = false;
      const next = queue.pending;
      queue.pending = null;
      if (next) void next();
    };
    const refine = async () => {
      refinementQueue.running = true;
      try {
        const result = await ensureClient().call<BuildBinResult>(BUILD_BIN_METHOD, request, {
          channel: "preview",
          onProgress: (value) => { if (!stale) setProgress(value); },
        });
        rememberCost(result);
        publish(result, false);
      } catch (cause: unknown) {
        if (stale || cause instanceof WorkerCancelledError) return;
        clearObsoleteGeometry();
        setError(`Detailed preview failed: ${cause instanceof Error ? cause.message : String(cause)}`);
        setBuilding(false);
      } finally {
        drain(refinementQueue);
      }
    };
    const maybeRefine = () => {
      if (stale || !needsRefinement || !interactiveSettled || !idleReady || refinementRequested) return;
      refinementRequested = true;
      enqueue(refinementQueue, refine);
    };
    const buildInteractive = async () => {
      interactiveQueue.running = true;
      try {
        const result = await ensureInteractiveClient().call<BuildBinResult>(
          BUILD_BIN_METHOD,
          needsRefinement ? { ...request, previewDraft: roundingOnly ? "rounded" : true } : request,
          {
            channel: "preview",
            onProgress: (value) => { if (!stale) setProgress(value); },
          },
        );
        if (!needsRefinement) rememberCost(result);
        publish(result, needsRefinement, true);
      } catch (cause: unknown) {
        if (stale || cause instanceof WorkerCancelledError) return;
        // A draft is optional. If it fails, try the authored detailed geometry
        // before reporting an error; a failed simple build has no fallback.
        if (!needsRefinement) {
          clearObsoleteGeometry();
          setError(cause instanceof Error ? cause.message : String(cause));
          setBuilding(false);
        }
      } finally {
        interactiveSettled = true;
        drain(interactiveQueue);
        maybeRefine();
      }
    };
    // Throttle, rather than restart a debounce on every pointer event: a
    // continuous 60/120 Hz drag must still produce drafts. Once a job is in
    // flight, its completion immediately drains the newest pending edit.
    interactiveQueue.pending = buildInteractive;
    if (!interactiveQueue.running && interactiveQueue.timer === undefined) {
      interactiveQueue.timer = setTimeout(() => {
        interactiveQueue.timer = undefined;
        const next = interactiveQueue.pending;
        interactiveQueue.pending = null;
        if (next) void next();
      }, PREVIEW_THROTTLE_MS);
    }
    const idleTimer = needsRefinement ? setTimeout(() => {
      idleReady = true;
      maybeRefine();
    }, REFINEMENT_IDLE_MS) : undefined;

    return () => {
      stale = true;
      clearTimeout(idleTimer);
      if (interactiveQueue.pending === buildInteractive) interactiveQueue.pending = null;
      if (refinementQueue.pending === refine) refinementQueue.pending = null;
    };
    // requestKey encodes spec + quality + layout by value.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [requestKey, retryVersion, ensureClient, ensureInteractiveClient, livePreview?.suspended]);

  // Tear the worker down with the workspace.
  useEffect(
    () => () => {
      inputRef.current = { key: "", gesture: undefined, epoch: inputRef.current.epoch + 1 };
      previousKeysRef.current = null;
      displayedRequestKeyRef.current = null;
      previewQueueRef.current.pending = null;
      clearTimeout(previewQueueRef.current.timer);
      previewQueueRef.current = newPreviewQueue();
      refinementQueueRef.current.pending = null;
      refinementQueueRef.current = newPreviewQueue();
      interactiveClientRef.current?.dispose();
      interactiveClientRef.current = null;
      clientRef.current?.dispose();
      clientRef.current = null;
      geometryRef.current?.dispose();
      geometryRef.current = null;
      pocketFloorGeometryRef.current?.dispose();
      pocketFloorGeometryRef.current = null;
      stackingRimGeometryRef.current?.dispose();
      raisedTopRef.current?.dispose();
      recessFloorRef.current?.dispose();
      labelBackgroundGeometryRef.current?.dispose();
      lidRef.current?.dispose();
      lidBandRef.current?.dispose();
      installedSnapLabelGeometryRef.current?.dispose();
      installedSnapLabelTextGeometryRef.current?.dispose();
      stackingRimGeometryRef.current = null;
      raisedTopRef.current = null;
      recessFloorRef.current = null;
      labelBackgroundGeometryRef.current = null;
      lidRef.current = null;
      lidBandRef.current = null;
      installedSnapLabelGeometryRef.current = null;
      installedSnapLabelTextGeometryRef.current = null;
      textGeometryRef.current.forEach(part => part.dispose());
      textGeometryRef.current = [];
    },
    [],
  );

  const buildOnce = useCallback(
    (
      exportQuality: BuildQuality,
      options: {
        omitArtworkIds?: readonly string[];
        pocketFloorMaterialThicknessMm?: number;
        stackingRimMaterialThicknessMm?: number;
        raisedTopThicknessMm?: number;
        recessFloorThicknessMm?: number;
        labelBackgroundMaterialThicknessMm?: number;
        borderWidthMm?: number;
        colorDividerTops?: boolean;
        colorSubBinLabelFrontEdges?: boolean;
      } = {},
    ): Promise<BuildBinResult> => {
      const request: BuildBinRequest = {
        spec: withoutFontSources(options.omitArtworkIds?.length ? {...spec, surfaceTexts:spec.surfaceTexts.filter(l => !options.omitArtworkIds!.includes(l.id))} : spec),
        quality: exportQuality,
        exportTopology: true,
        layout:
          layout && (layout.cutouts.length > 0 || layout.fingerHoles.length > 0)
            ? {
                shapes: layout.shapes,
                cutouts: layout.cutouts,
                fingerHoles: layout.fingerHoles,
              }
            : undefined,
        pocketFloorMaterialThicknessMm:
          options.pocketFloorMaterialThicknessMm,
        stackingRimMaterialThicknessMm:
          options.stackingRimMaterialThicknessMm,
        raisedTopThicknessMm: options.raisedTopThicknessMm,
        recessFloorThicknessMm: options.recessFloorThicknessMm,
        borderWidthMm: options.borderWidthMm,
        colorDividerTops: options.colorDividerTops,
        colorSubBinLabelFrontEdges: options.colorSubBinLabelFrontEdges,
        labelBackgroundMaterialThicknessMm: options.labelBackgroundMaterialThicknessMm,
      };
      return ensureClient().call<BuildBinResult>(BUILD_BIN_METHOD, request, {
        channel: "export",
      });
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [requestKey, ensureClient, spec, layout],
  );

  const buildFitCheck = useCallback(
    (
      shape: TracedShape,
      cutout: CutoutPlacement,
      depthMm: number,
      exportQuality: BuildQuality,
    ): Promise<BuildFitCheckResult> => {
      const request: BuildFitCheckRequest = {
        shape,
        cutout,
        depthMm,
        quality: exportQuality,
      };
      return ensureClient().call<BuildFitCheckResult>(BUILD_FIT_CHECK_METHOD, request, {
        channel: "fit-check-export",
      });
    },
    [ensureClient],
  );

  const buildSurfaceFitCheck = useCallback(
    (
      thicknessMm: number,
      exportQuality: BuildQuality,
      style: SurfaceFitCheckStyle = "full",
    ): Promise<BuildSurfaceFitCheckResult> => {
      if (
        !layout ||
        (layout.cutouts.length === 0 && layout.fingerHoles.length === 0)
      ) {
        return Promise.reject(
          new Error("Add at least one tool pocket before exporting a surface fit test."),
        );
      }
      const request: BuildSurfaceFitCheckRequest = {
        spec: withoutFontSources(spec),
        layout: {
          shapes: layout.shapes,
          cutouts: layout.cutouts,
          fingerHoles: layout.fingerHoles,
        },
        thicknessMm,
        style,
        quality: exportQuality,
      };
      return ensureClient().call<BuildSurfaceFitCheckResult>(
        BUILD_SURFACE_FIT_CHECK_METHOD,
        request,
        { channel: "surface-fit-check-export" },
      );
    },
    // A commit can change export inputs without changing the live preview key.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [requestKey, ensureClient, spec, layout],
  );

  return {
    geometry,
    artworkMetrics,
    textGeometries,
    pocketFloorGeometry,
    stackingRimGeometry,
    labelBackgroundGeometry,
    raisedTopGeometry,
    recessFloorGeometry,
    lidGeometry,
    lidBandGeometry,
    lidPreviewError,
    installedSnapLabelGeometry,
    installedSnapLabelTextGeometry,
    hasPocketFloor,
    hasStackingRim,
    builtSpec,
    stats,
    statsAreStale,
    cutoutReports,
    validationIssues,
    previewIsDraft,
    building,
    progress,
    error,
    retryPreview,
    buildOnce,
    buildFitCheck,
    buildSurfaceFitCheck,
  };
}
