import { describe, expect, it } from "vitest";
import type { Outline } from "../../shared/geometry/types";
import { applyContourEdits, serializeOutlineVertices } from "./contour-edits";

function rectOutline(x0: number, y0: number, x1: number, y1: number): Outline {
  return [{
    outer: [
      { x: x0, y: y0 },
      { x: x1, y: y0 },
      { x: x1, y: y1 },
      { x: x0, y: y1 },
    ],
    holes: [],
  }];
}

describe("saved SVG input limits", () => {
  it("retains many small holes within the total vertex budget", async () => {
    const holes = Array.from({ length: 65 }, (_, i) => {
      const x = 3 * i + 1;
      return [{ x, y: 1 }, { x, y: 2 }, { x: x + 1, y: 1 }];
    });
    const shape = { outer: [{ x: 0, y: 0 }, { x: 200, y: 0 }, { x: 200, y: 10 }, { x: 0, y: 10 }], holes };
    const edited = await applyContourEdits([shape], [], { mmPerPx: 1 });
    expect(edited.outline[0].holes).toHaveLength(65);
  });
});

describe("applyContourEdits", () => {
  it("supports replace_span (including wrap-around and empty erase), delete_vertices, move_vertex, and insert_vertex", async () => {
    // 8-vertex rectangle with a spurious 20 px lobe at vertices 3 and 4 along the bottom edge.
    const base: Outline = [{
      outer: [
        { x: 100, y: 100 }, // 0
        { x: 200, y: 100 }, // 1
        { x: 200, y: 160 }, // 2
        { x: 165, y: 185 }, // 3 (lobe)
        { x: 135, y: 185 }, // 4 (lobe)
        { x: 100, y: 160 }, // 5
      ],
      holes: [],
    }];

    // Erase the lobe (indices 3..4) cleanly by passing points: []
    const erased = await applyContourEdits(
      base,
      [{ type: "replace_span", contourIndex: 0, fromIndex: 3, toIndex: 4, points: [] }],
      { mmPerPx: 0.25 },
    );
    expect(erased.crossesItself).toBe(false);
    expect(erased.outline[0].outer).toHaveLength(4);
    expect(Math.max(...erased.outline[0].outer.map(p => p.y))).toBe(160);

    // Replace wrap-around span (fromIndex: 5 -> toIndex: 0) with a chamfered corner
    const wrapped = await applyContourEdits(
      base,
      [{
        type: "replace_span",
        contourIndex: 0,
        fromIndex: 5,
        toIndex: 0,
        points: [{ x: 105, y: 155 }, { x: 105, y: 105 }],
      }],
      { mmPerPx: 0.25 },
    );
    expect(wrapped.crossesItself).toBe(false);
    expect(wrapped.outline[0].outer).toHaveLength(6);

    // Insert, move, and delete vertices in one batch
    const tweaked = await applyContourEdits(
      rectOutline(100, 100, 200, 200),
      [
        { type: "insert_vertex", contourIndex: 0, afterIndex: 0, point: { x: 150, y: 95 } },
        { type: "move_vertex", contourIndex: 0, index: 1, point: { x: 150, y: 90 } },
        { type: "delete_vertices", contourIndex: 0, indices: [1] },
      ],
      { mmPerPx: 0.25 },
    );
    expect(tweaked.outline[0].outer).toHaveLength(4);
    expect(serializeOutlineVertices(tweaked.outline)[0].outer.map(v => v.i)).toEqual([0, 1, 2, 3]);
  });

  it("supports add_contour, set_contour_role (pocket <-> hole), remove_contour, apply_symmetry, and simplify", async () => {
    const base = rectOutline(100, 100, 300, 300);
    // Add an interior hole contour, promote it back to pocket, then convert back to hole.
    const withHole = await applyContourEdits(
      base,
      [
        {
          type: "add_contour",
          role: "hole",
          points: [
            { x: 150, y: 150 },
            { x: 250, y: 150 },
            { x: 250, y: 250 },
            { x: 150, y: 250 },
          ],
        },
      ],
      { mmPerPx: 0.25 },
    );
    expect(withHole.outline).toHaveLength(1);
    expect(withHole.outline[0].holes).toHaveLength(1);

    const promoted = await applyContourEdits(
      withHole.outline,
      [{ type: "set_contour_role", contourIndex: 0, holeIndex: 0, role: "pocket" }],
      { mmPerPx: 0.25 },
    );
    expect(promoted.outline).toHaveLength(2);
    expect(promoted.outline[0].holes).toHaveLength(0);

    const removed = await applyContourEdits(
      promoted.outline,
      [{ type: "remove_contour", contourIndex: 1 }],
      { mmPerPx: 0.25 },
    );
    expect(removed.outline).toHaveLength(1);

    // Slightly asymmetric shape -> apply_symmetry("average") + simplify
    const asym: Outline = [{
      outer: [
        { x: 100, y: 100 },
        { x: 150, y: 99 },
        { x: 204, y: 100 },
        { x: 204, y: 200 },
        { x: 200, y: 300 },
        { x: 100, y: 300 },
        { x: 100, y: 200 },
      ],
      holes: [],
    }];
    const symmetric = await applyContourEdits(
      asym,
      [
        { type: "apply_symmetry", contourIndex: 0, side: "average", alignUpright: true },
        { type: "simplify", contourIndex: 0, toleranceMm: 0.5 },
      ],
      { mmPerPx: 0.25 },
    );
    expect(symmetric.crossesItself).toBe(false);
    expect(symmetric.outline[0].outer.length).toBeGreaterThanOrEqual(4);
  });

  it("flags self-intersections and rejects invalid indices or ring collapse", async () => {
    // Bowtie crossing: (100,100)->(220,220) crosses (200,100)->(100,200) at (150,150).
    const bowtie = await applyContourEdits(
      rectOutline(100, 100, 200, 200),
      [
        { type: "move_vertex", contourIndex: 0, index: 1, point: { x: 220, y: 220 } },
        { type: "move_vertex", contourIndex: 0, index: 2, point: { x: 200, y: 100 } },
      ],
      { mmPerPx: 0.25 },
    );
    expect(bowtie.crossesItself).toBe(true);
    expect(bowtie.warnings.some(w => /crosses or touches/i.test(w))).toBe(true);

    // Rejects deleting down to < 3 vertices.
    await expect(applyContourEdits(
      rectOutline(100, 100, 200, 200),
      [{ type: "delete_vertices", contourIndex: 0, indices: [0, 1] }],
      { mmPerPx: 0.25 },
    )).rejects.toThrow(/fewer than 3 vertices/);

    // Rejects removing the only remaining contour.
    await expect(applyContourEdits(
      rectOutline(100, 100, 200, 200),
      [{ type: "remove_contour", contourIndex: 0 }],
      { mmPerPx: 0.25 },
    )).rejects.toThrow(/only remaining contour/);

    // Rejects out-of-range contourIndex.
    await expect(applyContourEdits(
      rectOutline(100, 100, 200, 200),
      [{ type: "move_vertex", contourIndex: 3, index: 0, point: { x: 110, y: 110 } }],
      { mmPerPx: 0.25 },
    )).rejects.toThrow(/out of range/);

    // Rejects moving a triangle vertex onto the opposing edge (zero-area non-crossing pocket).
    await expect(applyContourEdits(
      [{ outer: [{ x: 100, y: 100 }, { x: 155, y: 100 }, { x: 125, y: 130 }], holes: [] }],
      [{ type: "move_vertex", contourIndex: 0, index: 2, point: { x: 125, y: 100 } }],
      { mmPerPx: 0.25 },
    )).rejects.toMatchObject({ code: "validation", message: expect.stringMatching(/zero-area/i) });

    // Rejects collapsing a hole ring to zero area.
    await expect(applyContourEdits(
      [{
        outer: [{ x: 0, y: 0 }, { x: 200, y: 0 }, { x: 200, y: 200 }, { x: 0, y: 200 }],
        holes: [[{ x: 50, y: 50 }, { x: 90, y: 50 }, { x: 70, y: 80 }]],
      }],
      [{ type: "move_vertex", contourIndex: 0, holeIndex: 0, index: 2, point: { x: 70, y: 50 } }],
      { mmPerPx: 0.25 },
    )).rejects.toMatchObject({ code: "validation", message: expect.stringMatching(/zero-area/i) });

    // Symmetric self-intersecting bowtie (zero net signed area) still previews with crossesItself: true so it can be repaired.
    const symmetricBowtie = await applyContourEdits(
      [{ outer: [{ x: 0, y: 0 }, { x: 100, y: 0 }, { x: 100, y: 100 }, { x: 0, y: 100 }], holes: [] }],
      [{ type: "move_vertex", contourIndex: 0, index: 1, point: { x: 100, y: 100 } }, { type: "move_vertex", contourIndex: 0, index: 2, point: { x: 100, y: 0 } }],
      { mmPerPx: 0.25 },
    );
    expect(symmetricBowtie.crossesItself).toBe(true);
  });
});
