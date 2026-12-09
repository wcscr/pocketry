import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { strFromU8, unzipSync } from "fflate";
import { writeThreeMf } from "../mesh/threemf";
import { writeBinarySTL } from "../export/stl-writer";
import { expectPrintableTopology } from "../mesh/mesh-contract.test-helpers";
import { afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { parseBinSpec } from "@shared/gridfinity/types";
import { validateBinSpec } from "@shared/gridfinity/validate";
import { Arena } from "@/lib/manifold/arena";
import type { Manifold } from "manifold-3d";
import { createKernel, loadManifold, type Kernel, type ManifoldToplevel } from "@/lib/manifold/runtime";
import { buildBase } from "./base";
import { buildBin, buildBinWithCutouts, EXPORT_QUALITY, PREVIEW_QUALITY } from "./bin";
import { extractPrintableMeshData } from "../mesh/mesh-data";

const notchedPreset = () => ({ lip: "standard" as const, lipNotches: true });

let wasm: ManifoldToplevel, arena: Arena, kernel: Kernel;
beforeAll(async () => { wasm = await loadManifold(); });
beforeEach(() => { arena = new Arena(); kernel = createKernel(wasm, arena); });
afterEach(() => arena.dispose());
const volumeAt = (solid: Manifold, x: number, y: number, z: number) => {
  const probe = arena.track(arena.track(wasm.Manifold.cube([.02, .02, .02])).translate([x - .01, y - .01, z - .01]));
  return arena.track(solid.intersect(probe)).volume();
};

describe("notched stacking lip", () => {
  it.each([PREVIEW_QUALITY, EXPORT_QUALITY])("retains a connected printable bin and receives every native foot (%j)", quality => {
    const spec = parseBinSpec({ gridX: 2, gridY: 1, heightUnits: 3, fill: "none", ...notchedPreset() });
    const built = buildBin(kernel, spec, quality);
    const rim = 21;
    expect(built.solid.boundingBox().max[2]).toBeCloseTo(24.551471862576143, 6);
    expect(built.solid.decompose().map(s => arena.track(s))).toHaveLength(1);
    for (const x of [-21, 21]) {
      const foot = arena.track(buildBase(kernel, { gridX: 1, gridY: 1 }, quality.circularSegments).translate([x, 0, rim]));
      expect(arena.track(built.solid.intersect(foot)).volume()).toBeLessThan(1e-5);
    }
    // The long perimeter edge is relieved at the cell midpoint and retains a web at the grid line.
    expect(volumeAt(built.solid, -21, 19.45, rim + 3.2)).toBe(0);
    expect(volumeAt(built.solid, 0, 19.45, rim + 3.2)).toBeCloseTo(.000008, 8);
    expect(extractPrintableMeshData(kernel, built.solid).indices.length).toBeGreaterThan(0);
    expect(validateBinSpec(spec).ok).toBe(true);
  });
});

it("leaves the central cell of a 3×3 hollow bin open at the stacking plane", () => {
  const spec = parseBinSpec({ gridX: 3, gridY: 3, heightUnits: 3, fill: "none", ...notchedPreset() });
  const { solid } = buildBin(kernel, spec, EXPORT_QUALITY);
  const interior = arena.track(arena.track(wasm.Manifold.cube([42, 42, 1])).translate([-21, -21, 23.5]));
  expect(arena.track(solid.intersect(interior)).volume()).toBe(0);
  expect(volumeAt(solid, 21, 61.45, 24.2)).toBeCloseTo(.000008, 8);
});

it("exports a notched bin with non-overlapping floor and rim materials", () => {
  const spec = parseBinSpec({ gridX: 2, gridY: 1, heightUnits: 3, fill: "none", ...notchedPreset() });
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
  const threeMf = writeThreeMf(objects, { assemble: true, title: "Notched 2x1x3 qualification" });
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
  if (process.env.POCKETRY_NOTCHED_ARTIFACT_DIR) {
    mkdirSync(process.env.POCKETRY_NOTCHED_ARTIFACT_DIR, { recursive: true });
    writeFileSync(join(process.env.POCKETRY_NOTCHED_ARTIFACT_DIR, "notched-2x1x3.3mf"), threeMf);
    writeFileSync(join(process.env.POCKETRY_NOTCHED_ARTIFACT_DIR, "notched-2x1x3.stl"), new Uint8Array(stl));
  }
});

it("exports ordinary geometry whenever the saved notch preference is dormant or off", () => {
  const legacy = parseBinSpec({ gridX: 1, gridY: 1, heightUnits: 3 });
  const flush = parseBinSpec({ ...legacy, lip: "none" });
  const half = parseBinSpec({ ...legacy, gridPitch: "half" });
  const quarter = parseBinSpec({ ...legacy, gridPitch: "quarter" });
  const arbitrary = parseBinSpec({ ...legacy, arbitrarySizeMm: { width: 60, length: 40 }, flatBottom: true });
  for (const a of [legacy, flush, half, quarter, arbitrary]) {
    const b = parseBinSpec({ ...a, lipNotches: a !== legacy });
    const before = buildBin(kernel, a, PREVIEW_QUALITY).solid, after = buildBin(kernel, b, PREVIEW_QUALITY).solid;
    expect(arena.track(before.subtract(after)).volume()).toBe(0);
    expect(arena.track(after.subtract(before)).volume()).toBe(0);
  }
});
