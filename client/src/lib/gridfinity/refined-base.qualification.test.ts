import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { strFromU8, unzipSync } from "fflate";
import { writeThreeMf } from "../mesh/threemf";
import { writeBinarySTL } from "../export/stl-writer";
import { expectPrintableTopology } from "../mesh/mesh-contract.test-helpers";
import { afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { DEFAULT_REFINED_MAGNETS } from "@shared/gridfinity/construction";
import { parseBinSpec } from "@shared/gridfinity/types";
import { Arena } from "@/lib/manifold/arena";
import { createKernel, loadManifold, type Kernel, type ManifoldToplevel } from "@/lib/manifold/runtime";
import { refinedMagnetCutter } from "./refined-base";
import { buildBase } from "./base";
import { buildBin, buildBinWithCutouts, EXPORT_QUALITY, PREVIEW_QUALITY } from "./bin";
import { holeOptionsFromSpec } from "./holes";
import { extractPrintableMeshData } from "../mesh/mesh-data";

const refinedMagnetPreset = () => ({ magnetHoles: true, magnetStyle: "refined" as const, refinedMagnet: { ...DEFAULT_REFINED_MAGNETS } });

let wasm: ManifoldToplevel, arena: Arena, kernel: Kernel;
beforeAll(async () => { wasm = await loadManifold(); });
beforeEach(() => { arena = new Arena(); kernel = createKernel(wasm, arena); });
afterEach(() => arena.dispose());
const volumeAt = (solid: ReturnType<typeof refinedMagnetCutter>, x: number, y: number, z: number) => {
  const probe = arena.track(arena.track(wasm.Manifold.cube([.02, .02, .02])).translate([x - .01, y - .01, z - .01]));
  return arena.track(solid.intersect(probe)).volume();
};

describe("refined side-entry magnets", () => {
  it("has a retained 0.4 mm skin, 2.2 mm cavity, side entry and independent extraction relief", () => {
    const cutter = refinedMagnetCutter(kernel, { ...DEFAULT_REFINED_MAGNETS, easyRelease: "off" }, 64);
    expect(cutter.boundingBox().min[2]).toBeCloseTo(.4, 6);
    expect(cutter.boundingBox().max[2]).toBeCloseTo(2.6, 6);
    expect(volumeAt(cutter, 0, 0, .2)).toBe(0);
    expect(volumeAt(cutter, 0, 0, 1)).toBeCloseTo(.000008, 8);
    expect(volumeAt(cutter, 7, 0, 1)).toBeCloseTo(.000008, 8);
    expect(volumeAt(cutter, -4, 0, .2)).toBe(0);
    const release = refinedMagnetCutter(kernel, DEFAULT_REFINED_MAGNETS, 64);
    expect(volumeAt(release, -4, 0, .2)).toBeCloseTo(.000008, 8);
    expect(volumeAt(release, 0, 0, .2)).toBe(0);
    expect(release.status()).toBe("NoError");
  });
  it.each(["right", "left"] as const)("uses four outer corners and keeps middle sockets solid, %s entry", sideAccess => {
    const spec = parseBinSpec({ gridX: 3, gridY: 2, heightUnits: 3, ...refinedMagnetPreset(),
      refinedMagnet: { ...DEFAULT_REFINED_MAGNETS, sideAccess, easyRelease: "off" } });
    const base = buildBase(kernel, spec, 64, holeOptionsFromSpec(spec));
    for (const [sx, sy] of [[1,1],[-1,1],[-1,-1],[1,-1]]) {
      const x = 55 * sx, y = 34 * sy;
      expect(volumeAt(base, x, y, .2)).toBeCloseTo(.000008, 8);
      expect(volumeAt(base, x, y, 1)).toBe(0);
      const angle = (sx === 1 ? sy === 1 ? 90 : 0 : sy === 1 ? 180 : 270) - (sideAccess === "left" ? 90 : 0);
      const dx = Math.cos(angle * Math.PI / 180), dy = Math.sin(angle * Math.PI / 180);
      expect(volumeAt(base, x + 4 * dx, y + 4 * dy, 1)).toBe(0);
    }
    expect(volumeAt(base, 13, 34, 1)).toBeCloseTo(.000008, 8);
    expect(base.decompose().map(s => arena.track(s))).toHaveLength(1);
  });
  it("supports all-cell mounting, custom convex corners and friction ribs", () => {
    const settings = { ...DEFAULT_REFINED_MAGNETS, cornerOnly: false, easyRelease: "off" as const, crushDepthMm: .15 };
    const grid = parseBinSpec({ gridX: 2, gridY: 2, heightUnits: 3, ...refinedMagnetPreset(), refinedMagnet: settings,
      footprint: { kind: "custom", cells: [{ x: 0, y: 0 }, { x: 1, y: 0 }, { x: 0, y: 1 }] } });
    const base = buildBase(kernel, grid, 64, holeOptionsFromSpec(grid));
    expect(base.status()).toBe("NoError");
    expect(extractPrintableMeshData(kernel, base).indices.length).toBeGreaterThan(0);
    const plain = refinedMagnetCutter(kernel, { ...settings, crushDepthMm: 0 }, 128);
    const ribbed = refinedMagnetCutter(kernel, settings, 128);
    expect(plain.volume() - ribbed.volume()).toBeGreaterThan(1);
  });

});

it("exports a refined-magnet bin with non-overlapping floor and rim materials", () => {
  const spec = parseBinSpec({ gridX: 2, gridY: 1, heightUnits: 3, fill: "none", ...refinedMagnetPreset() });
  const built = buildBinWithCutouts(kernel, spec, null, EXPORT_QUALITY,
    { floorInsertThicknessMm: .6, rimInsertThicknessMm: .8 });
  const parts = built.materialParts!;
  expect(parts.pocketFloors).not.toBeNull();
  expect(parts.stackingRim).not.toBeNull();
  const solids = [parts.body, parts.pocketFloors!, parts.stackingRim!];
  for (let i = 0; i < solids.length; i++) for (let j = i + 1; j < solids.length; j++) {
    expect(arena.track(solids[i].intersect(solids[j])).volume()).toBeLessThan(1e-6);
  }
  const combined = arena.track(wasm.Manifold.union(solids));
  expect(arena.track(combined.subtract(built.solid)).volume()).toBeLessThan(1e-6);
  expect(arena.track(built.solid.subtract(combined)).volume()).toBeLessThan(1e-6);
  const objects = solids.map((solid, index) => ({ name: ["Body", "Floor", "Rim"][index],
    mesh: extractPrintableMeshData(kernel, solid),
    material: { name: ["Body", "Floor", "Rim"][index], displayColor: (["#405060", "#e0d0c0", "#40a0d0"] as const)[index] } }));
  const threeMf = writeThreeMf(objects, { assemble: true, title: "Refined 2x1x3 qualification" });
  const xml = strFromU8(unzipSync(threeMf)["3D/3dmodel.model"]);
  const serialized = [...xml.matchAll(/<mesh>([\s\S]*?)<\/mesh>/g)];
  expect(serialized).toHaveLength(3);
  serialized.forEach(([_, contents], index) => {
    const positions = new Float32Array([...contents.matchAll(/<vertex x="([^"]+)" y="([^"]+)" z="([^"]+)"/g)].flatMap(([, x, y, z]) => [Number(x), Number(y), Number(z)]));
    const indices = new Uint32Array([...contents.matchAll(/<triangle v1="(\d+)" v2="(\d+)" v3="(\d+)"/g)].flatMap(([, a, b, c]) => [Number(a), Number(b), Number(c)]));
    expect(positions).toEqual(objects[index].mesh.positions);
    expect(indices).toEqual(objects[index].mesh.indices);
    expectPrintableTopology({ positions, indices, normals: null }, objects[index].name);
  });
  const mesh = extractPrintableMeshData(kernel, built.solid);
  const stl = writeBinarySTL(mesh);
  expect(new DataView(stl).getUint32(80, true)).toBe(mesh.indices.length / 3);
  const serializedVertices = new Float32Array(mesh.indices.length * 3);
  const expectedVertices = new Float32Array(mesh.indices.length * 3);
  const stlView = new DataView(stl);
  for (let i = 0; i < mesh.indices.length; i++) for (let axis = 0; axis < 3; axis++) {
    serializedVertices[i * 3 + axis] = stlView.getFloat32(84 + Math.floor(i / 3) * 50 + 12 + (i % 3) * 12 + axis * 4, true);
    expectedVertices[i * 3 + axis] = mesh.positions[mesh.indices[i] * 3 + axis];
  }
  expect(serializedVertices).toEqual(expectedVertices);
  expectPrintableTopology(mesh, "STL source");
  if (process.env.POCKETRY_REFINED_ARTIFACT_DIR) {
    mkdirSync(process.env.POCKETRY_REFINED_ARTIFACT_DIR, { recursive: true });
    writeFileSync(join(process.env.POCKETRY_REFINED_ARTIFACT_DIR, "refined-2x1x3.3mf"), threeMf);
    writeFileSync(join(process.env.POCKETRY_REFINED_ARTIFACT_DIR, "refined-2x1x3.stl"), new Uint8Array(stl));
  }
});

it("preserves legacy bores and inactive mounting settings", () => {
  const legacy = parseBinSpec({ gridX: 1, gridY: 1, heightUnits: 3, magnetHoles: true, lip: "none" });
  const standard = parseBinSpec({ ...legacy, magnetStyle: "standard" });
  const original = buildBin(kernel, legacy, PREVIEW_QUALITY).solid;
  const explicit = buildBin(kernel, standard, PREVIEW_QUALITY).solid;
  expect(arena.track(original.subtract(explicit)).volume()).toBe(0);
  expect(arena.track(explicit.subtract(original)).volume()).toBe(0);
  for (const bottom of [{ flatBottom: true }, { pegBottom: { diameterMm: 4.8, lengthMm: 4, underside: "flat" as const } }]) {
    const active = parseBinSpec({ ...legacy, ...bottom, magnetStyle: "refined", refinedMagnet: DEFAULT_REFINED_MAGNETS });
    const inactive = parseBinSpec({ ...active, magnetHoles: false });
    expect(buildBin(kernel, active, PREVIEW_QUALITY).solid.volume()).toBeCloseTo(buildBin(kernel, inactive, PREVIEW_QUALITY).solid.volume(), 6);
  }
});
