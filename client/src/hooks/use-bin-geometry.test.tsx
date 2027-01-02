import React from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { parseBinSpec } from "@shared/gridfinity/types";
import { parseCutoutPlacement, type TracedShape } from "@shared/gridfinity/cutout";
import { PREVIEW_QUALITY, EXPORT_QUALITY } from "@/lib/gridfinity/bin";
import { useBinGeometry, type BinGeometryState } from "@/lib/gridfinity/use-bin-geometry";
import type { BuildBinRequest, BuildBinResult, BuildFitCheckRequest, BuildSurfaceFitCheckRequest } from "@/lib/gridfinity/worker-api";
import type { ClientMessage, WorkerMessage } from "@/lib/worker/protocol";

type Call = Extract<ClientMessage, { kind: "call" }>;
class TestWorker extends EventTarget {
  static instances: TestWorker[] = [];
  sent: ClientMessage[] = [];
  constructor(_url: URL, readonly options: WorkerOptions) { super(); TestWorker.instances.push(this); }
  postMessage(message: ClientMessage) { this.sent.push(structuredClone(message)); }
  terminate = vi.fn();
  get calls(): Call[] { return this.sent.filter((m): m is Call => m.kind === "call"); }
  reply(message: WorkerMessage) { this.dispatchEvent(new MessageEvent("message", { data: message })); }
  finish(index: number, result = resultFor(index + 1)) {
    this.reply({ kind: "result", id: this.calls[index].id, payload: result });
  }
  fail(index: number) {
    this.reply({ kind: "error", id: this.calls[index].id, error: { name: "Error", message: "Bad geometry" } });
  }
}
function resultFor(id: number): BuildBinResult {
  return {
    mesh: { positions: new Float32Array([id, 0, 0, id + 1, 0, 0, id, 1, 0]),
      normals: new Float32Array([0, 0, 1, 0, 0, 1, 0, 0, 1]), indices: new Uint32Array([0, 1, 2]) },
    stats: { triangles: 1, volumeMm3: id, buildMs: 1 }, cutoutReports: [],
  };
}
const shape: TracedShape = { id: "tool", name: "Tool", sourceMmPerPx: 1, pointCount: 4,
  bboxMm: { minX: -5, minY: -5, maxX: 5, maxY: 5 },
  outlineMm: [{ outer: [{ x: -5, y: -5 }, { x: 5, y: -5 }, { x: 5, y: 5 }, { x: -5, y: 5 }], holes: [] }] };
const cutout = parseCutoutPlacement({ id: "pocket", shapeId: shape.id, position: { x: 0, y: 0 }, bottomFilletMm: 0 });
const layout = { shapes: [shape], cutouts: [cutout], fingerHoles: [] };
const spec = (heightUnits: number) => parseBinSpec({ gridX: 1, gridY: 1, heightUnits });

describe("bin preview worker lifecycle", () => {
  let root: Root;
  let host: HTMLDivElement;
  let state: BinGeometryState;
  const Probe = ({ args }: { args: Parameters<typeof useBinGeometry> }) => {
    state = useBinGeometry(...args); return null;
  };
  const render = async (height: number, strict = false, extra: { 3?: Parameters<typeof useBinGeometry>[3]; 4?: Parameters<typeof useBinGeometry>[4] } = {}) => {
    const args: Parameters<typeof useBinGeometry> = [spec(height), PREVIEW_QUALITY, layout, extra[3], extra[4]];
    await React.act(async () => root.render(strict ? <React.StrictMode><Probe args={args} /></React.StrictMode> : <Probe args={args} />));
  };
  const tick = async (ms = 32) => { await React.act(async () => vi.advanceTimersByTimeAsync(ms)); };
  const worker = () => TestWorker.instances.filter(w => w.options.name === "pocketry-interactive").at(-1)!;
  const detailWorker = () => TestWorker.instances.filter(w => w.options.name === "pocketry-detail").at(-1)!;
  const roundedLayout = { ...layout, shapes: [{ ...shape, pointCount: 100 }], cutouts: [{ ...cutout, topFilletMm: 1, bottomFilletMm: 2 }] };
  const renderRounded = async (height: number, strict = false) => {
    const args: Parameters<typeof useBinGeometry> = [spec(height), PREVIEW_QUALITY, roundedLayout];
    await React.act(async () => root.render(strict ? <React.StrictMode><Probe args={args} /></React.StrictMode> : <Probe args={args} />));
  };
  const reply = async (action: () => void) => { await React.act(async () => action()); };
  beforeEach(() => {
    vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
    vi.stubGlobal("Worker", TestWorker);
    vi.useFakeTimers(); TestWorker.instances = [];
    host = document.createElement("div"); document.body.append(host); root = createRoot(host);
  });
  afterEach(() => {
    React.act(() => root.unmount()); host.remove(); vi.useRealTimers(); vi.unstubAllGlobals();
  });

  it("releases the preview lid when replacing a covered design with an open bin", async () => {
    const input = parseBinSpec({ ...spec(4), fill: "solid", lip: "none",
      recessedBorder: { enabled: true, widthMm: 5, depthMm: 5, fullDepth: false, edgeWidthMm: 3,
        lid: { headroomMm: 29, clearanceMm: 0.35 } } });
    await React.act(async () => root.render(<Probe args={[input, PREVIEW_QUALITY, layout]} />));
    await tick();
    expect((worker().calls[0].payload as BuildBinRequest).previewInsetLid).toBe(true);
    await reply(() => worker().finish(0, { ...resultFor(1), lidMesh: resultFor(2).mesh, lidBandMesh: resultFor(3).mesh }));
    const dispose = vi.spyOn(state.lidGeometry!, "dispose");
    const disposeBand = vi.spyOn(state.lidBandGeometry!, "dispose");
    await render(3);
    await tick();
    await reply(() => worker().finish(1));
    expect(dispose).toHaveBeenCalledTimes(1);
    expect(state.lidGeometry).toBeNull();
    expect(disposeBand).toHaveBeenCalledTimes(1);
    expect(state.lidBandGeometry).toBeNull();
  });

  it("keeps portable sources in the editor but out of preview keys and all geometry requests", async () => {
    const source = { data: "A".repeat(1_000_000), byteLength: 750_000 };
    const input = parseBinSpec({ ...spec(3), surfaceTexts: [{ id: "text", text: "A", position: { x: 0, y: 0 },
      font: { kind: "local", name: "Portable", resolution: 1000, source,
        glyphs: { A: { ha: 500, o: "m 0 0 l 500 0 l 500 500 z" } } },
    }] });
    const native = JSON.stringify;
    const spy = vi.spyOn(JSON, "stringify").mockImplementation((value, replacer, space) => {
      if (value?.spec?.surfaceTexts?.[0]?.font?.source) throw new Error("Source bytes in geometry key");
      return native(value, replacer, space);
    });
    try {
      await React.act(async () => root.render(<Probe args={[input, PREVIEW_QUALITY, layout]} />));
      await tick();
      const preview = worker().calls[0].payload as BuildBinRequest;
      expect(preview.spec.surfaceTexts?.[0].font).toMatchObject({ kind: "local", glyphs: { A: { ha: 500 } } });
      expect(preview.spec.surfaceTexts?.[0].font).not.toHaveProperty("source");
      expect(input.surfaceTexts[0].font).toHaveProperty("source.data", source.data);
      let exported!: Promise<BuildBinResult>;
      let surface!: ReturnType<BinGeometryState["buildSurfaceFitCheck"]>;
      await React.act(async () => {
        exported = state.buildOnce(EXPORT_QUALITY);
        surface = state.buildSurfaceFitCheck(1, EXPORT_QUALITY);
      });
      for (const call of detailWorker().calls) {
        expect((call.payload as BuildBinRequest).spec.surfaceTexts?.[0].font).not.toHaveProperty("source");
      }
      await reply(() => { detailWorker().finish(0); detailWorker().finish(1); });
      await Promise.all([exported, surface]);
    } finally { spy.mockRestore(); }
  });

  it("batches initial edits and keeps only the newest pending preview without cancellation", async () => {
    await render(2); await tick(16); await render(3); await tick();
    expect(worker().calls).toHaveLength(1);
    expect((worker().calls[0].payload as BuildBinRequest).spec.heightUnits).toBe(3);
    await render(4); await tick(); await render(5); await tick();
    expect(worker().calls).toHaveLength(1);
    expect(worker().sent.some(m => m.kind === "cancel")).toBe(false);
    await reply(() => worker().finish(0));
    expect(state!.geometry).toBeNull(); expect(state!.building).toBe(true);
    expect(worker().calls).toHaveLength(2);
    expect((worker().calls[1].payload as BuildBinRequest).spec.heightUnits).toBe(5);
    await reply(() => worker().finish(1));
    expect(state!.builtSpec?.heightUnits).toBe(5); expect(state!.building).toBe(false);
  });

  it("ignores stale results and progress while immediately starting the newest queued edit", async () => {
    await render(2); await tick(); await render(3); await tick(16);
    await reply(() => {
      worker().reply({ kind: "progress", id: worker().calls[0].id, value: 0.9 });
      worker().finish(0);
    });
    expect(state!.progress).toBe(0); expect(state!.building).toBe(true); expect(state!.geometry).toBeNull();
    expect(worker().calls).toHaveLength(2);
    expect((worker().calls[1].payload as BuildBinRequest).spec.heightUnits).toBe(3);
  });

  it("drops a previously queued job immediately when a newer edit arrives", async () => {
    await render(2); await tick(); await render(3); await tick(); await render(4);
    await reply(() => worker().finish(0));
    expect(worker().calls).toHaveLength(2);
    expect((worker().calls[1].payload as BuildBinRequest).spec.heightUnits).toBe(4);
  });

  it("handles A to B to A undo without publishing the older A job", async () => {
    await render(2); await tick(); await render(3); await tick(); await render(2); await tick();
    await reply(() => worker().finish(0, resultFor(99)));
    expect(state!.geometry).toBeNull();
    expect(worker().calls).toHaveLength(2);
    await reply(() => worker().finish(1, resultFor(2)));
    expect(state!.stats?.volumeMm3).toBe(2); expect(state!.builtSpec?.heightUnits).toBe(2);
  });

  it("recovers after current and stale handler errors without stranding pending work", async () => {
    await render(2); await tick(); await reply(() => worker().fail(0));
    expect(state!.error).toBe("Bad geometry"); expect(state!.building).toBe(false);
    await render(3); await tick(); await render(4); await tick();
    await reply(() => worker().fail(1));
    expect(worker().calls).toHaveLength(3); expect(state!.building).toBe(true);
    await reply(() => worker().finish(2));
    expect(state!.error).toBeNull(); expect(state!.builtSpec?.heightUnits).toBe(4);
  });

  it("keeps the previous geometry until a current replacement is ready and disposes it once", async () => {
    await render(2); await tick(); await reply(() => worker().finish(0));
    const first = state!.geometry!; const dispose = vi.spyOn(first, "dispose");
    await render(3); await tick(); await render(4); await tick();
    await reply(() => worker().finish(1)); expect(state!.geometry).toBe(first); expect(dispose).not.toHaveBeenCalled();
    await reply(() => worker().finish(2)); expect(dispose).toHaveBeenCalledTimes(1); expect(state!.geometry).not.toBe(first);
  });

  it("clears an obsolete bin and all material meshes when the current design fails, then recovers", async () => {
    const label = parseBinSpec({ gridX: 1, gridY: 1, heightUnits: 3, surfaceTexts: [{ id: "label", text: "A", position: { x: 0, y: 0 } }] }).surfaceTexts[0];
    const old = { ...resultFor(1), materialMeshes: { body: resultFor(2).mesh,
      pocketFloors: resultFor(3).mesh, stackingRim: resultFor(4).mesh, labelBackground: resultFor(6).mesh },
      textMeshes: [{ label, z: 21, mesh: resultFor(5).mesh }] };
    await render(2); await tick(); await reply(() => worker().finish(0, old));
    const meshes = [state!.geometry!, state!.pocketFloorGeometry!, state!.stackingRimGeometry!, state!.labelBackgroundGeometry!, state!.textGeometries[0].geometry];
    const disposals = meshes.map(mesh => vi.spyOn(mesh, "dispose"));
    await render(3); await tick();
    expect(state!.geometry).toBe(meshes[0]);
    await reply(() => worker().fail(1));
    expect(state!.geometry).toBeNull(); expect(state!.builtSpec).toBeNull();
    expect(state!.pocketFloorGeometry).toBeNull(); expect(state!.stackingRimGeometry).toBeNull(); expect(state!.labelBackgroundGeometry).toBeNull();
    expect(state!.textGeometries).toEqual([]);
    expect(state!.hasPocketFloor).toBe(false); expect(state!.hasStackingRim).toBe(false);
    expect(state!.statsAreStale).toBe(true); expect(state!.error).toBe("Bad geometry");
    disposals.forEach(dispose => expect(dispose).toHaveBeenCalledOnce());
    await render(4); await tick(); await reply(() => worker().finish(2, resultFor(9)));
    expect(state!.error).toBeNull(); expect(state!.builtSpec?.heightUnits).toBe(4);
    expect(state!.geometry!.getAttribute("position").getX(0)).toBe(9);
    disposals.forEach(dispose => expect(dispose).toHaveBeenCalledOnce());
  });

  it("clears the old design if both the new draft and detailed preview fail", async () => {
    await render(2); await tick(); await reply(() => worker().finish(0));
    const old = state!.geometry!; const dispose = vi.spyOn(old, "dispose");
    await renderRounded(3); await tick(); await reply(() => worker().fail(1));
    expect(state!.geometry).toBe(old); expect(state!.building).toBe(true);
    await tick(268); await reply(() => detailWorker().fail(0));
    expect(state!.geometry).toBeNull(); expect(state!.builtSpec).toBeNull();
    expect(state!.error).toContain("Detailed preview failed");
    expect(dispose).toHaveBeenCalledOnce();
  });

  it("uses separate body and text previews and disposes replaced and removed labels", async () => {
    const label = parseBinSpec({ gridX: 2, gridY: 2, heightUnits: 3,
      surfaceTexts: [{ id: "label", text: "METRIC", position: { x: 0, y: 0 } }],
    }).surfaceTexts[0];
    const labeled = { ...resultFor(1), bodyMesh: resultFor(2).mesh,
      textMeshes: [{ label, z: 21, mesh: resultFor(3).mesh }] };
    await render(2); await tick(); await reply(() => worker().finish(0, labeled));
    expect(state!.geometry!.getAttribute("position").getX(0)).toBe(2);
    expect(state!.textGeometries[0].label.text).toBe("METRIC");
    expect(state!.textGeometries[0].geometry.getAttribute("position").getX(0)).toBe(3);
    const dispose = vi.spyOn(state!.textGeometries[0].geometry, "dispose");
    await render(3); await tick();
    expect(dispose).not.toHaveBeenCalled();
    await reply(() => worker().finish(1, labeled));
    expect(dispose).toHaveBeenCalledOnce();
    const removed = vi.spyOn(state!.textGeometries[0].geometry, "dispose");
    await render(4); await tick(); await reply(() => worker().finish(2));
    expect(state!.textGeometries).toEqual([]);
    expect(removed).toHaveBeenCalledOnce();
  });

  it("keeps each export payload while previews and project state change", async () => {
    await render(2, false, { 3: { axis: "x", offsetMm: 0 } }); await tick();
    let normal!: ReturnType<BinGeometryState["buildOnce"]>;
    let fit!: ReturnType<BinGeometryState["buildFitCheck"]>;
    let surface!: ReturnType<BinGeometryState["buildSurfaceFitCheck"]>;
    await React.act(async () => {
      normal = state!.buildOnce(EXPORT_QUALITY, { pocketFloorMaterialThicknessMm: 0.8 });
      fit = state!.buildFitCheck(shape, cutout, 8, EXPORT_QUALITY);
      surface = state!.buildSurfaceFitCheck(0.8, EXPORT_QUALITY, "full");
    });
    await render(3); await tick(); await render(4); await tick();
    expect(worker().calls).toHaveLength(1);
    expect(detailWorker().calls).toHaveLength(3);
    const preview = worker().calls[0];
    const [exported, fitCall, surfaceCall] = detailWorker().calls;
    expect(preview.method).toBe("buildBin");
    expect(exported.payload as BuildBinRequest).toMatchObject({ spec: { heightUnits: 2 }, quality: EXPORT_QUALITY, exportTopology: true, pocketFloorMaterialThicknessMm: 0.8 });
    expect((exported.payload as BuildBinRequest).section).toBeUndefined();
    expect(fitCall.method).toBe("buildFitCheck");
    expect(fitCall.payload as BuildFitCheckRequest).toMatchObject({ shape, cutout, depthMm: 8 });
    expect(surfaceCall.method).toBe("buildSurfaceFitCheck");
    expect(surfaceCall.payload as BuildSurfaceFitCheckRequest).toMatchObject({ spec: { heightUnits: 2 }, thicknessMm: 0.8, style: "full" });
    await reply(() => worker().finish(0)); expect(worker().calls).toHaveLength(2);
    await reply(() => { detailWorker().finish(0, resultFor(11)); detailWorker().finish(1, resultFor(12)); detailWorker().finish(2, resultFor(13)); worker().finish(1); });
    expect((await normal).stats.volumeMm3).toBe(11); expect((await fit).stats.volumeMm3).toBe(12); expect((await surface).stats.volumeMm3).toBe(13);
    expect(state!.builtSpec?.heightUnits).toBe(4);
  });

  it("captures the newest section and material settings", async () => {
    await render(2); await tick();
    await render(2, false, { 3: { axis: "y", offsetMm: 4 }, 4: { pocketFloorThicknessMm: 0.8 } }); await tick();
    await render(2, false, { 3: { axis: "x", offsetMm: -5 }, 4: { pocketFloorThicknessMm: 1.2 } }); await tick();
    await reply(() => worker().finish(0));
    expect(worker().calls[1].payload).toMatchObject({ section: { axis: "x", offsetMm: -5 }, pocketFloorMaterialThicknessMm: 1.2 });
  });

  it("rebuilds for border-width-only edits and passes the chosen width to export", async () => {
    const renderWidth = async (borderWidthMm: number) => {
      await React.act(async () => root.render(<Probe args={[
        { ...spec(2), lip: "none" }, PREVIEW_QUALITY, layout, null,
        { borderWidthMm, stackingRimThicknessMm: 2.5 },
      ]} />));
    };
    await renderWidth(0.95); await tick(); await reply(() => worker().finish(0));
    await renderWidth(4); await tick();
    expect(worker().calls).toHaveLength(2);
    expect(worker().calls[1].payload).toMatchObject({ borderWidthMm: 4, stackingRimMaterialThicknessMm: 2.5 });
    await reply(() => worker().finish(1));
    let exported!: Promise<BuildBinResult>;
    await React.act(async () => { exported = state.buildOnce(EXPORT_QUALITY, { borderWidthMm: 4, stackingRimMaterialThicknessMm: 2.5 }); });
    expect(detailWorker().calls[0].payload).toMatchObject({ borderWidthMm: 4, stackingRimMaterialThicknessMm: 2.5, exportTopology: true });
    await reply(() => detailWorker().finish(0));
    await exported;
  });

  it.each(["colorDividerTops", "colorSubBinLabelFrontEdges"] as const)("rebuilds material regions when %s changes and sends it to export", async flag => {
    await render(3, false, { 4: { [flag]: false } }); await tick(); await reply(() => worker().finish(0));
    await render(3, false, { 4: { [flag]: true } }); await tick();
    expect(worker().calls).toHaveLength(2);
    expect(worker().calls[1].payload).toMatchObject({ [flag]: true });
    await reply(() => worker().finish(1));
    let exported!: Promise<BuildBinResult>;
    await React.act(async () => { exported = state.buildOnce(EXPORT_QUALITY, { [flag]: true, stackingRimMaterialThicknessMm: 1.25 }); });
    expect(detailWorker().calls[0].payload).toMatchObject({ [flag]: true, exportTopology: true });
    await reply(() => detailWorker().finish(0)); await exported;
  });

  it("does not restart pending work after unmount or an old worker reply", async () => {
    await render(2); await tick(); await render(3); await tick(); const old = worker();
    await React.act(async () => root.render(null));
    expect(old.terminate).toHaveBeenCalledTimes(1);
    await render(4); await tick(); const current = worker(); expect(current).not.toBe(old);
    await reply(() => old.finish(0)); expect(current.calls).toHaveLength(1); expect(state!.geometry).toBeNull();
    await reply(() => current.finish(0)); expect(state!.builtSpec?.heightUnits).toBe(4);
    expect(old.calls).toHaveLength(1);
  });

  it("creates one scheduled worker after StrictMode effect replay", async () => {
    await render(2, true); await tick(); expect(TestWorker.instances).toHaveLength(1); expect(worker().calls).toHaveLength(1);
    await render(3, true); await tick(); await reply(() => worker().finish(0)); await reply(() => worker().finish(1));
    expect(state!.builtSpec?.heightUnits).toBe(3);
  });

  it.each(["error", "messageerror"])("releases a failed worker on %s and drains the latest preview on a new worker", async type => {
    await render(2); await tick(); await render(3); await tick(); const old = worker();
    let exported!: Promise<BuildBinResult>;
    await React.act(async () => { exported = state!.buildOnce(EXPORT_QUALITY); });
    const exportWorker = detailWorker();
    await reply(() => old.dispatchEvent(new Event(type)));
    expect(old.terminate).toHaveBeenCalledTimes(1);
    expect(exportWorker.terminate).not.toHaveBeenCalled();
    await reply(() => exportWorker.finish(0, resultFor(42)));
    expect((await exported).stats.volumeMm3).toBe(42);
    expect(worker()).not.toBe(old); expect(worker().calls).toHaveLength(1);
    await reply(() => worker().finish(0)); expect(state!.builtSpec?.heightUnits).toBe(3); expect(state!.error).toBeNull();
  });

  it("surfaces worker failure for the current request and retries only on a later edit", async () => {
    await render(2); await tick(); await reply(() => worker().dispatchEvent(new Event("error")));
    expect(state!.building).toBe(false); expect(state!.error).toContain("stopped unexpectedly");
    expect(TestWorker.instances).toHaveLength(1);
    await render(3); await tick(); expect(TestWorker.instances).toHaveLength(2);
    await reply(() => worker().finish(0)); expect(state!.error).toBeNull();
  });

  it("publishes a draft promptly, then the authored detail after input settles", async () => {
    await renderRounded(3); await tick();
    expect(worker().calls[0].payload).toMatchObject({ previewDraft: true, quality: PREVIEW_QUALITY,
      layout: { cutouts: [{ topFilletMm: 1, bottomFilletMm: 2 }] } });
    const draft = resultFor(10);
    draft.cutoutReports = [{ id: cutout.id, emptied: true }];
    await reply(() => worker().finish(0, draft));
    expect(state!.geometry).not.toBeNull();
    expect(state!.previewIsDraft).toBe(true);
    expect(state!.stats).toBeNull();
    expect(state!.cutoutReports).toEqual([]);
    expect(state!.building).toBe(true);
    const dispose = vi.spyOn(state!.geometry!, "dispose");
    await tick(267); expect(detailWorker()).toBeUndefined();
    await tick(1); expect(detailWorker().calls).toHaveLength(1);
    expect((detailWorker().calls[0].payload as BuildBinRequest).previewDraft).toBeUndefined();
    expect(detailWorker().calls[0].payload).toMatchObject({ layout: roundedLayout });
    await reply(() => detailWorker().finish(0, resultFor(20)));
    expect(state!.previewIsDraft).toBe(false); expect(state!.building).toBe(false);
    expect(state!.stats?.volumeMm3).toBe(20); expect(dispose).toHaveBeenCalledOnce();
    // Retain exact previous statistics, explicitly marked out of date.
    await renderRounded(4); expect(state!.stats?.volumeMm3).toBe(20);
    expect(state!.statsAreStale).toBe(true);
  });

  it("waits for a slow draft to finish before spending CPU on its refinement", async () => {
    await renderRounded(3); await tick(500);
    expect(TestWorker.instances).toHaveLength(1);
    await reply(() => worker().finish(0));
    expect(detailWorker().calls).toHaveLength(1);
  });

  it("publishes solid warnings only from the current detailed model", async () => {
    const withWarning = (id: number): BuildBinResult => ({ ...resultFor(id), validationIssues: [
      { code: "pocket-wall-breach", severity: "error", message: `Wall breach ${id}`, cutoutIds: [cutout.id] },
    ] });
    await renderRounded(2); await tick();
    await reply(() => worker().finish(0, withWarning(10)));
    expect(state!.validationIssues).toEqual([]);
    await tick(268);
    await renderRounded(3); await tick();
    await reply(() => worker().finish(1, withWarning(20)));
    await tick(268);
    // Neither a simplified cavity nor a late detailed result is authoritative.
    await reply(() => detailWorker().finish(0, withWarning(30)));
    expect(state!.validationIssues).toEqual([]);
    await reply(() => detailWorker().finish(1, withWarning(40)));
    expect(state!.validationIssues).toEqual(withWarning(40).validationIssues);
    await renderRounded(4);
    expect(state!.validationIssues).toEqual([]);
  });

  it("reports and clears solid warnings for a direct full-detail preview", async () => {
    await render(2); await tick();
    const result = resultFor(10);
    result.validationIssues = [{ code: "pocket-wall-breach", severity: "error", message: "Wall breach", cutoutIds: [cutout.id] }];
    await reply(() => worker().finish(0, result));
    expect(state!.validationIssues).toEqual(result.validationIssues);
    await render(3);
    expect(state!.validationIssues).toEqual([]);
    await tick(); await reply(() => worker().finish(1));
    expect(state!.validationIssues).toEqual([]);
  });

  it("keeps drafts responsive during refinement and discards old detailed results", async () => {
    await renderRounded(2); await tick(); await reply(() => worker().finish(0)); await tick(268);
    const detail = detailWorker();
    await renderRounded(3); await tick(); await reply(() => worker().finish(1, resultFor(30))); await tick(268);
    await renderRounded(4); await tick(); await reply(() => worker().finish(2, resultFor(40))); await tick(268);
    expect(worker().calls).toHaveLength(3); expect(detail.calls).toHaveLength(1);
    const currentDraft = state!.geometry;
    await reply(() => {
      detail.reply({ kind: "progress", id: detail.calls[0].id, value: 0.95 });
      detail.finish(0, resultFor(99));
    });
    expect(state!.geometry).toBe(currentDraft); expect(state!.stats).toBeNull(); expect(state!.progress).toBe(0);
    expect(detail.calls).toHaveLength(2);
    expect((detail.calls[1].payload as BuildBinRequest).spec.heightUnits).toBe(4);
    await reply(() => detail.finish(1, resultFor(400)));
    expect(state!.stats?.volumeMm3).toBe(400); expect(state!.previewIsDraft).toBe(false);
    // A duplicate late draft response cannot downgrade detailed geometry.
    await reply(() => worker().finish(2, resultFor(40)));
    expect(state!.stats?.volumeMm3).toBe(400);
    expect(TestWorker.instances).toHaveLength(2);
  });

  it("drops a pending refinement as soon as editing resumes", async () => {
    await renderRounded(2); await tick(); await reply(() => worker().finish(0)); await tick(268);
    await renderRounded(3); await tick(); await reply(() => worker().finish(1)); await tick(268);
    await renderRounded(4);
    await reply(() => detailWorker().finish(0));
    expect(detailWorker().calls).toHaveLength(1);
    await tick(); await reply(() => worker().finish(2)); await tick(267);
    expect(detailWorker().calls).toHaveLength(1);
    await tick(1); expect((detailWorker().calls[1].payload as BuildBinRequest).spec.heightUnits).toBe(4);
  });

  it("does not refine during a continuous burst of edits", async () => {
    for (const height of [2, 3, 4, 5]) {
      await renderRounded(height); await tick(); await reply(() => worker().finish(height - 2)); await tick(150);
      expect(detailWorker()).toBeUndefined();
    }
    await tick(118); expect(detailWorker().calls).toHaveLength(1);
    expect((detailWorker().calls[0].payload as BuildBinRequest).spec.heightUnits).toBe(5);
  });

  it("does not starve drafts when pointer events arrive faster than the initial batching window", async () => {
    for (const height of [2, 3, 4, 5]) {
      await renderRounded(height); await tick(8);
    }
    expect(worker().calls).toHaveLength(1);
    expect((worker().calls[0].payload as BuildBinRequest).spec.heightUnits).toBe(5);
    for (const height of [6, 7, 8, 9]) {
      await renderRounded(height); await tick(8);
    }
    await reply(() => worker().finish(0));
    expect(worker().calls).toHaveLength(2);
    expect((worker().calls[1].payload as BuildBinRequest).spec.heightUnits).toBe(9);
    await reply(() => worker().finish(1));
    expect(state!.builtSpec?.heightUnits).toBe(9);
    expect(state!.previewIsDraft).toBe(true); expect(detailWorker()).toBeUndefined();
  });

  it("removing rounding uses the interactive worker without waiting for old refinement", async () => {
    await renderRounded(2); await tick(); await reply(() => worker().finish(0)); await tick(268);
    await render(3); await tick(); await reply(() => worker().finish(1, resultFor(30)));
    expect((worker().calls[1].payload as BuildBinRequest).previewDraft).toBeUndefined();
    expect(state!.previewIsDraft).toBe(false); expect(state!.stats?.volumeMm3).toBe(30);
    await reply(() => detailWorker().finish(0, resultFor(99)));
    expect(state!.stats?.volumeMm3).toBe(30);
  });

  it("tries detailed geometry after a draft failure and retains the draft label on detail failure", async () => {
    await renderRounded(2); await tick(); await reply(() => worker().fail(0));
    expect(state!.error).toBeNull(); expect(state!.building).toBe(true);
    await tick(268); await reply(() => detailWorker().finish(0));
    expect(state!.previewIsDraft).toBe(false); expect(state!.error).toBeNull();
    await renderRounded(3); await tick(); await reply(() => worker().finish(1)); await tick(268);
    const draft = state!.geometry;
    await reply(() => detailWorker().fail(1));
    expect(state!.geometry).toBe(draft); expect(state!.previewIsDraft).toBe(true);
    expect(state!.stats?.volumeMm3).toBe(1); expect(state!.statsAreStale).toBe(true); expect(state!.building).toBe(false);
    expect(state!.error).toContain("Detailed preview failed");
  });

  it("retries a crashed detailed worker without changing the model or discarding its draft", async () => {
    await renderRounded(3); await tick(); await reply(() => worker().finish(0)); await tick(268);
    const failed = detailWorker(), originalRequest = failed.calls[0].payload;
    await reply(() => failed.dispatchEvent(new Event("error")));
    expect(state!.error).toContain("worker stopped unexpectedly");
    expect(state!.previewIsDraft).toBe(true);
    await React.act(async () => state!.retryPreview());
    await tick(); await reply(() => worker().finish(1)); await tick(268);
    expect(detailWorker()).not.toBe(failed);
    expect(detailWorker().calls[0].payload).toEqual(originalRequest);
    await reply(() => detailWorker().finish(0, resultFor(77)));
    expect(state!.error).toBeNull(); expect(state!.previewIsDraft).toBe(false);
    expect(state!.stats?.volumeMm3).toBe(77);
  });

  it("retains the current draft if retrying the same design fails in both lanes", async () => {
    await renderRounded(3); await tick(); await reply(() => worker().finish(0)); await tick(268);
    const draft = state!.geometry!; const dispose = vi.spyOn(draft, "dispose");
    await reply(() => detailWorker().fail(0));
    await React.act(async () => state!.retryPreview());
    await tick(); await reply(() => worker().fail(1)); await tick(268); await reply(() => detailWorker().fail(1));
    expect(state!.geometry).toBe(draft); expect(state!.previewIsDraft).toBe(true);
    expect(state!.builtSpec?.heightUnits).toBe(3); expect(dispose).not.toHaveBeenCalled();
  });

  it("exports full authored settings while a draft is displayed", async () => {
    await renderRounded(3); await tick(); await reply(() => worker().finish(0));
    let exported!: Promise<BuildBinResult>;
    await React.act(async () => { exported = state!.buildOnce(EXPORT_QUALITY); });
    expect(detailWorker().calls[0].payload).toMatchObject({ exportTopology: true, quality: EXPORT_QUALITY, layout: roundedLayout });
    expect((detailWorker().calls[0].payload as BuildBinRequest).previewDraft).toBeUndefined();
    await renderRounded(4); await tick(); await reply(() => worker().finish(1));
    await reply(() => detailWorker().finish(0, resultFor(30)));
    expect((await exported).stats.volumeMm3).toBe(30); expect(state!.builtSpec?.heightUnits).toBe(4);
  });

  it("previews live gestures but exports the committed snapshot, including a commit without a preview-key change", async () => {
    const args: Parameters<typeof useBinGeometry> = [spec(2), PREVIEW_QUALITY, roundedLayout,
      undefined, {}, { spec: spec(3), layout: roundedLayout }];
    await React.act(async () => root.render(<Probe args={args} />)); await tick();
    expect((worker().calls[0].payload as BuildBinRequest).spec.heightUnits).toBe(3);
    await reply(() => worker().finish(0)); expect(state!.builtSpec?.heightUnits).toBe(3);
    let first!: Promise<BuildBinResult>;
    await React.act(async () => { first = state!.buildOnce(EXPORT_QUALITY); });
    expect((detailWorker().calls[0].payload as BuildBinRequest).spec.heightUnits).toBe(2);
    await reply(() => detailWorker().finish(0)); await first;
    const committed: Parameters<typeof useBinGeometry> = [...args]; committed[0] = spec(3);
    await React.act(async () => root.render(<Probe args={committed} />));
    let second!: Promise<BuildBinResult>;
    await React.act(async () => { second = state!.buildOnce(EXPORT_QUALITY); });
    expect((detailWorker().calls[1].payload as BuildBinRequest).spec.heightUnits).toBe(3);
    expect(worker().calls).toHaveLength(1);
    await reply(() => detailWorker().finish(1)); await second;
  });

  it.each(["error", "messageerror"])("a refinement worker %s preserves interactive work and recovers pending detail", async type => {
    await renderRounded(2); await tick(); await reply(() => worker().finish(0)); await tick(268);
    const failed = detailWorker();
    await renderRounded(3); await tick(); await reply(() => worker().finish(1)); await tick(268);
    await reply(() => failed.dispatchEvent(new Event(type)));
    expect(worker().terminate).not.toHaveBeenCalled();
    expect(detailWorker()).not.toBe(failed); expect(detailWorker().calls).toHaveLength(1);
    expect(state!.previewIsDraft).toBe(true); expect(state!.error).toBeNull();
    await reply(() => detailWorker().finish(0)); expect(state!.previewIsDraft).toBe(false);
  });

  it("cleans up both lanes and idle timers during unmount and StrictMode replay", async () => {
    await renderRounded(2, true); await tick(); await reply(() => worker().finish(0)); await tick(268);
    await renderRounded(3, true); await tick(); await reply(() => worker().finish(1)); await tick(268);
    const oldWorkers = [...TestWorker.instances];
    await React.act(async () => root.render(null));
    for (const old of oldWorkers) expect(old.terminate).toHaveBeenCalledOnce();
    await renderRounded(4, true); await tick();
    await reply(() => oldWorkers[1].finish(0));
    expect(worker().calls).toHaveLength(1); expect(state!.geometry).toBeNull();
    await reply(() => worker().finish(0)); await tick(268);
    expect(detailWorker().calls).toHaveLength(1);
    expect(oldWorkers[1].calls).toHaveLength(1);
  });

  const renderArgs = async (args: Parameters<typeof useBinGeometry>) => {
    await React.act(async () => root.render(<Probe args={args} />));
  };

  it("builds a simple rounded pocket directly without removing its rounding or waiting for idle", async () => {
    const simple = { ...roundedLayout, shapes: [shape] };
    await renderArgs([spec(3), PREVIEW_QUALITY, simple]); await tick();
    expect((worker().calls[0].payload as BuildBinRequest).previewDraft).toBeUndefined();
    await reply(() => worker().finish(0));
    expect(state!.previewIsDraft).toBe(false); expect(state!.building).toBe(false);
    expect(state!.statsAreStale).toBe(false);
    await tick(500); expect(detailWorker()).toBeUndefined();
  });

  it("adapts a simple model to measured slow builds on subsequent positional edits", async () => {
    const simple = { ...roundedLayout, shapes: [shape] };
    await renderArgs([spec(3), PREVIEW_QUALITY, simple]); await tick();
    const slow = resultFor(10); slow.stats.buildMs = 240;
    await reply(() => worker().finish(0, slow));
    await renderArgs([spec(3), PREVIEW_QUALITY, { ...simple, cutouts: simple.cutouts.map(c => ({ ...c, position: { x: 1, y: 0 } })) }]);
    await tick(); expect((worker().calls[1].payload as BuildBinRequest).previewDraft).toBe(true);
    await reply(() => worker().finish(1));
    expect(state!.stats?.volumeMm3).toBe(10); expect(state!.statsAreStale).toBe(true);
  });

  it("uses measured fast detail to avoid further approximations of the same complex model", async () => {
    await renderRounded(3); await tick(); await reply(() => worker().finish(0)); await tick(268);
    const fast = resultFor(20); fast.stats.buildMs = 95;
    await reply(() => detailWorker().finish(0, fast));
    await renderArgs([spec(3), PREVIEW_QUALITY, { ...roundedLayout, cutouts: roundedLayout.cutouts.map(c => ({ ...c, position: { x: 1, y: 0 } })) }]);
    await tick(); expect((worker().calls[1].payload as BuildBinRequest).previewDraft).toBeUndefined();
    await reply(() => worker().finish(1)); await tick(500);
    expect(detailWorker().calls).toHaveLength(1);
  });

  it("actually publishes successive intermediate previews throughout continuous gestures", async () => {
    const gesture = {};
    const drag = async (height: number) => renderArgs([spec(2), PREVIEW_QUALITY, roundedLayout, undefined, {},
      { spec: spec(height), layout: roundedLayout, gesture }]);
    await renderRounded(2); await tick(); await reply(() => worker().finish(0));
    for (let cycle = 0; cycle < 12; cycle++) {
      await drag(3 + cycle / 2); await tick(32);
      await drag(3.5 + cycle / 2); await tick(8);
      await reply(() => worker().finish(cycle + 1));
      expect(state!.builtSpec?.heightUnits).toBe(3 + cycle / 2);
      expect(state!.building).toBe(true);
    }
    await reply(() => worker().finish(13));
    expect(state!.builtSpec?.heightUnits).toBe(9);
    expect(detailWorker()).toBeUndefined();
  });

  it.each(["commit", "undo", "project"])("does not publish a previous gesture after %s", async boundary => {
    const gesture = {};
    await renderArgs([spec(2), PREVIEW_QUALITY, roundedLayout, undefined, {},
      { spec: spec(3), layout: roundedLayout, gesture }]); await tick();
    const nextHeight = boundary === "undo" ? 2 : 4;
    await renderArgs([spec(nextHeight), PREVIEW_QUALITY, roundedLayout, undefined, {},
      { spec: spec(nextHeight), layout: roundedLayout }]);
    await reply(() => worker().finish(0));
    expect(state!.geometry).toBeNull();
    await reply(() => worker().finish(1));
    expect(state!.builtSpec?.heightUnits).toBe(nextHeight);
  });

  it("does not revive an old gesture after returning to the same history entry", async () => {
    const gesture = {};
    const args: Parameters<typeof useBinGeometry> = [spec(2), PREVIEW_QUALITY, roundedLayout, undefined, {},
      { spec: spec(3), layout: roundedLayout, gesture }];
    await renderArgs(args); await tick();
    await renderRounded(2);
    await renderArgs([spec(2), PREVIEW_QUALITY, roundedLayout, undefined, {},
      { spec: spec(4), layout: roundedLayout, gesture }]);
    await reply(() => worker().finish(0));
    expect(state!.geometry).toBeNull();
    await reply(() => worker().finish(1)); expect(state!.builtSpec?.heightUnits).toBe(4);
  });

  it("previews the edited rounding instead of repeatedly showing the same sharp draft", async () => {
    await renderRounded(3); await tick(); await reply(() => worker().finish(0));
    await renderArgs([spec(3), PREVIEW_QUALITY, { ...roundedLayout,
      cutouts: roundedLayout.cutouts.map(c => ({ ...c, topFilletMm: 3 })) }]); await tick();
    expect(worker().calls[1].payload).toMatchObject({ previewDraft: "rounded",
      layout: { cutouts: [{ topFilletMm: 3, bottomFilletMm: 2 }] } });
  });

  it("preserves rounding for section-only changes without a draft or idle wait", async () => {
    await renderRounded(3); await tick(); await reply(() => worker().finish(0)); await tick(268);
    const slow = resultFor(20); slow.stats.buildMs = 400;
    await reply(() => detailWorker().finish(0, slow));
    await renderArgs([spec(3), PREVIEW_QUALITY, roundedLayout, { axis: "x", offsetMm: 2 }]); await tick();
    expect((worker().calls[1].payload as BuildBinRequest).previewDraft).toBeUndefined();
    expect(state!.previewIsDraft).toBe(false);
    expect(state!.statsAreStale).toBe(true);
    await reply(() => worker().finish(1)); await tick(500);
    expect(detailWorker().calls).toHaveLength(1); expect(state!.statsAreStale).toBe(false);
  });

  it.each(["coverage", "axis", "thickness"])("replaces the complete material partition once for a %s edit", async edit => {
    const withMaterials = (id: number): BuildBinResult => ({ ...resultFor(id), materialMeshes: {
      body: resultFor(id).mesh, pocketFloors: resultFor(id + 1).mesh, stackingRim: resultFor(id + 2).mesh,
    } });
    await renderRounded(3); await tick(); await reply(() => worker().finish(0)); await tick(268);
    const slow = withMaterials(20); slow.stats.buildMs = 400;
    await reply(() => detailWorker().finish(0, slow));
    const previous = [state!.geometry, state!.pocketFloorGeometry, state!.stackingRimGeometry];
    const disposals = previous.map(mesh => vi.spyOn(mesh!, "dispose"));
    const colored = { ...roundedLayout, cutouts: roundedLayout.cutouts.map(c => ({ ...c,
      ...(edit === "coverage" ? { colorCoverage: "interior" as const } : {}),
      ...(edit === "axis" ? { colorFloorAxis: "y" as const } : {}),
    })) };
    await renderArgs([spec(3), PREVIEW_QUALITY, colored, undefined,
      edit === "thickness" ? { pocketFloorThicknessMm: 1 } : undefined]);
    await tick();
    expect((worker().calls[1].payload as BuildBinRequest).previewDraft).toBeUndefined();
    expect([state!.geometry, state!.pocketFloorGeometry, state!.stackingRimGeometry]).toEqual(previous);
    disposals.forEach(dispose => expect(dispose).not.toHaveBeenCalled());
    await reply(() => worker().finish(1, withMaterials(30))); await tick(500);
    expect(detailWorker().calls).toHaveLength(1);
    expect(state!.previewIsDraft).toBe(false);
    expect(state!.building).toBe(false);
    expect([state!.geometry, state!.pocketFloorGeometry, state!.stackingRimGeometry]
      .map(mesh => mesh!.getAttribute("position").getX(0))).toEqual([30, 31, 32]);
    disposals.forEach(dispose => expect(dispose).toHaveBeenCalledOnce());
  });

});
