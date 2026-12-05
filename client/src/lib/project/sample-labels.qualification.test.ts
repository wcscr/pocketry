import { expect, it } from "vitest";
import { strFromU8, unzipSync } from "fflate";
import { withKernel } from "@/lib/manifold/runtime";
import { buildBinWithCutouts, EXPORT_QUALITY } from "@/lib/gridfinity/bin";
import { surfaceTextZ } from "@/lib/gridfinity/surface-text";
import { extractPrintableMeshData } from "@/lib/mesh/mesh-data";
import { writeThreeMf } from "@/lib/mesh/threemf";
import { context, getHandler, nonManifoldEdgeCount } from "@/lib/gridfinity/bin-worker-handlers.test-support";
import { prepareModelExport, writeSnapLabelModel } from "./model-export";
import { labeledSamples, loadLabeledSample } from "./sample-labels.test-support";

it.each(labeledSamples)("keeps $slug labels supported and exportable in the downloadable project and bundled library", async ({ slug, wording }) => {
  const {project} = loadLabeledSample(slug);
  await withKernel(kernel => {
    const result = buildBinWithCutouts(kernel, project.spec, {
      shapesById: new Map(project.shapes.map(shape => [shape.id, shape])),
      cutouts: project.cutouts, fingerHoles: project.fingerHoles,
    }, EXPORT_QUALITY);
    expect(result.validationIssues.filter(issue => issue.severity === "error")).toEqual([]);
    expect(result.textParts).toHaveLength(wording.length);
    expect(result.solid.status()).toBe("NoError");
    expect(result.solid.decompose().map(part => kernel.arena.track(part))).toHaveLength(1);
    for (const part of result.textParts) {
      expect(part.solid.status()).toBe("NoError");
      expect(part.solid.boundingBox().min[2]).toBeCloseTo(surfaceTextZ(project.spec), 6);
      expect(kernel.arena.track(part.solid.intersect(result.bodySolid)).volume()).toBeCloseTo(0, 6);
    }
    const bytes = writeThreeMf([
      { name: "Bin", mesh: extractPrintableMeshData(kernel, result.bodySolid) },
      ...result.textParts.map(part => ({
        name: `Text: ${part.label.text}`,
        mesh: extractPrintableMeshData(kernel, part.solid),
        material: { name: "Text", displayColor: project.spec.textColor as `#${string}` },
      })),
    ], { assemble: true });
    const model = strFromU8(unzipSync(bytes)["3D/3dmodel.model"]);
    for (const text of wording) expect(model).toContain(`name="Text: ${text.replaceAll("'", "&apos;")}"`);
    expect(model.match(/<component /g)).toHaveLength(wording.length + 1);
    expect(model.match(/<item /g)).toHaveLength(1);
    expect(model).toContain(project.spec.textColor!.toUpperCase());
  });
}, 30000);

it("exports the metric-screw-bin sample with one printable inset and blank alternate per socket", async () => {
  const { project } = loadLabeledSample("metric-screw-bin");
  const model = prepareModelExport(project, "3mf-multicolor");
  const { value } = await getHandler()(model.buildRequest, context());
  expect(value.validationIssues).toEqual([]);
  const labels = value.snapLabelMeshes!;
  expect(labels).toHaveLength(12);
  for (const [index, inset] of labels.slice(0, 6).entries()) {
    const blank = labels[index + 6];
    expect(blank).toMatchObject({ text: "", tabKey: inset.tabKey });
    expect(blank.textMesh).toBeUndefined();
    expect(nonManifoldEdgeCount(blank.mesh)).toBe(0);
    expect(nonManifoldEdgeCount(inset.mesh)).toBe(0);
    expect(nonManifoldEdgeCount(inset.textMesh!)).toBe(0);
    const heights = inset.textMesh!.positions.filter((_, vertexIndex) => vertexIndex % 3 === 2);
    expect(Math.min(...heights)).toBeCloseTo(0, 5);
  }
  const binXml = strFromU8(unzipSync(model.serialize(value))["3D/3dmodel.model"]);
  expect(binXml.match(/<item /g)).toHaveLength(1);
  const labelsXml = strFromU8(unzipSync(writeSnapLabelModel(labels, "#000000"))["3D/3dmodel.model"]);
  expect(labelsXml.match(/<item /g)).toHaveLength(12);
}, 30000);
