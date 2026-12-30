import type { Manifold } from "manifold-3d";
import type { SurfaceText } from "@shared/gridfinity/surface-text";
import type { BinSpec } from "@shared/gridfinity/types";
import { pocketAxis } from "@shared/gridfinity/pocket-orientation";
import { resolveBorderCutout } from "@shared/gridfinity/recessed-border";
import { pocketSectionOutlines, resolvePlacedPocketDepth } from "@shared/gridfinity/cutout";
import type { Kernel } from "@/lib/manifold/runtime";
import type { BinLayout, BuildQuality } from "./bin";
import { buildCutoutCutters } from "./cutouts";

/** Work in a frame with the seat at z=0. Undo the tilt about the pocket's
 * heading, leaving its heading in the XY coordinates of the mark. */
export function artworkFloor(
  kernel: Kernel,
  spec: BinSpec,
  layout: BinLayout | null,
  quality: BuildQuality,
  label: SurfaceText,
  body: Manifold,
) {
  const target = label.pocket!;
  const source = layout?.cutouts.find((c) => c.id === target.id);
  const shape = source && layout?.shapesById.get(source.shapeId);
  if (!layout || !source || !shape || source.role || source.depthPending || spec.fill !== "solid")
    throw new Error("Restore the pocket or choose another surface.");
  const p = resolveBorderCutout(spec, source);
  const depth = p.split?.depths[target.section] ?? (target.section === 0 ? p.depth : undefined);
  const region = pocketSectionOutlines(p, shape)[target.section];
  const axis = pocketAxis(p);
  if (!region || !depth || p.profileBottom || axis.z < 0.01)
    throw new Error("Choose an exposed planar pocket floor.");
  const { arena, Manifold } = kernel;
  const resolved = resolvePlacedPocketDepth(spec, depth, region, p);
  if (resolved.floorZ === null) throw new Error("A through cut has no floor. Choose another surface.");
  const cutters = buildCutoutCutters(kernel, layout.shapesById, [p], spec, quality).cutters;
  if (!cutters.length) throw new Error("This pocket has no exposed floor.");
  const cutter = cutters.length === 1 ? cutters[0] : arena.track(Manifold.union(cutters));
  const rx = p.tilt?.xDeg ?? 0,
    ry = p.tilt?.yDeg ?? 0,
    rz = p.rotationDeg;
  const flat = (s: Manifold) =>
    !rx && !ry
      ? s
      : arena.track(
          arena
            .track(arena.track(arena.track(s.rotate([0, 0, -rz])).rotate([0, -ry, 0])).rotate([-rx, 0, 0]))
            .rotate([0, 0, rz]),
        );
  const lift = (s: Manifold) =>
    !rx && !ry
      ? s
      : arena.track(arena.track(arena.track(s.rotate([0, 0, -rz])).rotate([rx, ry, 0])).rotate([0, 0, rz]));
  const cavity = flat(cutter);
  let level = resolved.floorZ;
  if (p.elevationMm !== undefined || p.insertionMode) {
    // Rigid sources share the lowest vertex as the placement origin, even
    // when the cutter is rounded or contains two seats of different depth.
    const depths = (p.split?.depths ?? [p.depth]).map((d) =>
      d.mode === "mm"
        ? d.value
        : (d.sourceDepthMm ??
          (d.mode === "remaining" ? resolved.infillTopZ - d.floorThicknessMm : resolved.infillTopZ)),
    );
    level = cavity.boundingBox().min[2] + Math.max(...depths) - depths[target.section];
  } else if (rx || ry) {
    level =
      axis.x * p.position.x +
      axis.y * p.position.y +
      axis.z * (resolved.infillTopZ + (p.zOffsetMm ?? 0)) -
      resolved.axialDepthMm!;
  }
  const { x, y } = label.position;
  const z = (level - axis.x * x - axis.y * y) / axis.z;
  const local = (s: Manifold) => flat(arena.track(s.translate([-x, -y, -z])));
  const area = arena.track(local(cutter).slice(0.0001));
  return { z, area, body: local(body), world: (solid: Manifold) => arena.track(lift(solid).translate([x, y, z])) };
}
