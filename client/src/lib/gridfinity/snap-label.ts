import { hardwareSymbol } from "@shared/gridfinity/hardware-symbols";
import type { CrossSection, Manifold } from "manifold-3d";
import { ringBounds } from "@shared/geometry/rings";
import { labelTabSurfaces, labelTabWritingArea, type LabelTabSurface } from "@shared/gridfinity/label-tab-surfaces";
import type { BinSpec } from "@shared/gridfinity/types";
import type { ValidationIssue } from "@shared/gridfinity/validate";
import { wallSlantOutlineMm } from "@shared/gridfinity/wall-slant";
import { activeSnapLabelFace, activeSnapLabelSettings, SNAP_LABEL_PART_ISSUE_CODE, SNAP_LABEL_RAISED_HEIGHT_MM, SNAP_LABEL_SOCKET_ISSUE_CODE, snapLabelTabKeys, snapLabelText, type SnapLabelFace } from "@shared/gridfinity/snap-label";
import type { Kernel } from "@/lib/manifold/runtime";
import { buildExposedLabelTabFace } from "./label-tab";
import { roundedRectPolygon } from "./profiles";
import { surfaceTextOutline } from "./surface-text";

/** Cullenect v2 retaining profile, adapted from Cullen J Webb's MIT-licensed
 * OpenSCAD/Cullenect.scad (d6dc0bb2). See NOTICE. The label width is editable
 * so a shelf narrower than the standard 36 mm label can still use the latch. */
export const SNAP_LABEL_HEIGHT_MM = 11;
export const SNAP_LABEL_DEPTH_MM = 1.2;
const RIB_WIDTH_MM = 0.2;
const RIB_HEIGHT_MM = 0.4;
const RIB_BOTTOM_MM = 0.2;
const SHELF_MARGIN_MM = 0.8;
const BACKING_MM = 0.8;
const MAX_INSET_TEXT_DEPTH_MM = 0.3;

export interface SnapLabelPart { text: string; solid: Manifold; textSolid?: Manifold; widthMm: number; tabKey?: string }
interface SnapLabelVolumes { solid: Manifold; textSolid?: Manifold }

function section(kernel: Kernel, width: number, height: number): CrossSection {
  return kernel.arena.track(new kernel.CrossSection([roundedRectPolygon(width, height, 0.5, 64)]));
}

function place(kernel: Kernel, solid: Manifold, x: number, y: number, z: number, angle: number): Manifold {
  return kernel.arena.track(kernel.arena.track(solid.rotate([0, 0, angle])).translate([x, y, z]));
}

function labelBase(kernel: Kernel, width: number): Manifold {
  const { arena, Manifold } = kernel;
  const full = section(kernel, width, SNAP_LABEL_HEIGHT_MM);
  const waist = section(kernel, width - 0.4, SNAP_LABEL_HEIGHT_MM - 0.4);
  return arena.track(Manifold.union([
    arena.track(full.extrude(0.2)),
    arena.track(waist.extrude(SNAP_LABEL_DEPTH_MM - 0.2)),
    arena.track(arena.track(full.extrude(SNAP_LABEL_DEPTH_MM - 0.8)).translate([0, 0, 0.8])),
  ]));
}

function socketCutter(kernel: Kernel, width: number, clearance: number): Manifold {
  const { arena, Manifold } = kernel;
  const cavityWidth = width + clearance, cavityHeight = SNAP_LABEL_HEIGHT_MM + clearance;
  const cavity = arena.track(section(kernel, cavityWidth, cavityHeight).extrude(SNAP_LABEL_DEPTH_MM + 0.02));
  const ribs = [-cavityHeight / 2, cavityHeight / 2 - RIB_WIDTH_MM].map(y =>
    arena.track(arena.track(Manifold.cube([cavityWidth, RIB_WIDTH_MM, RIB_HEIGHT_MM]))
      .translate([-cavityWidth / 2, y, RIB_BOTTOM_MM])));
  return arena.track(cavity.subtract(arena.track(Manifold.union(ribs))));
}

/** Build every socket against the finished bin. Failed shelves block export rather
 * than silently dropping a retaining cut when the user edits the bin size. */
export function buildSnapSockets(kernel: Kernel, spec: BinSpec, body: Manifold): {
  body: Manifold; issues: ValidationIssue[]; socketKeys: ReadonlySet<string>;
} {
  const snap = activeSnapLabelSettings(spec);
  const socketKeys = new Set<string>();
  if (!snap) return { body, issues: [], socketKeys };
  const { arena, Manifold } = kernel;
  const surfaces = labelTabSurfaces(spec);
  const issues: ValidationIssue[] = [];
  if (!surfaces.length) {
    return { body, socketKeys, issues: [{ code: SNAP_LABEL_SOCKET_ISSUE_CODE, severity: "error",
      message: "Snap-in labels need a usable label tab. Increase the tab depth or bin height." }] };
  }
  const cutters: Manifold[] = [];
  for (const surface of surfaces) {
    const bounds = ringBounds(surface.ring);
    if (!bounds) continue;
    const x = (bounds.minX + bounds.maxX) / 2, y = (bounds.minY + bounds.maxY) / 2;
    const clearance = snap.clearanceByTab?.[surface.key] ?? snap.clearanceMm;
    const width = snap.widthMm + clearance, height = SNAP_LABEL_HEIGHT_MM + clearance;
    const z = surface.z - SNAP_LABEL_DEPTH_MM;
    const outer = arena.track(new kernel.CrossSection([surface.ring.map(p => [p.x, p.y] as [number, number])], "NonZero"));
    const clip = arena.track(new kernel.CrossSection([surface.clip.map(p => [p.x, p.y] as [number, number])], "NonZero"));
    const usable = arena.track(outer.intersect(clip));
    const margin = arena.track(arena.track(section(kernel, width + 2 * SHELF_MARGIN_MM,
      height + 2 * SHELF_MARGIN_MM).rotate(surface.rotationDeg)).translate([x, y]));
    const outsideMm2 = arena.track(margin.subtract(usable)).area();
    const backing = place(kernel, arena.track(section(kernel, width, height)
      .extrude(SNAP_LABEL_DEPTH_MM + BACKING_MM)), x, y, z - BACKING_MM, surface.rotationDeg);
    const missingBackingMm3 = arena.track(backing.subtract(body)).volume();
    if (outsideMm2 > 1e-5 || missingBackingMm3 > 0.001) {
      issues.push({ code: SNAP_LABEL_SOCKET_ISSUE_CODE, severity: "error",
        message: `Snap socket ${surface.key} does not fit its shelf with ${SHELF_MARGIN_MM} mm edge and ${BACKING_MM} mm backing. Increase tab depth or bin height, or reduce label width.` });
      continue;
    }
    cutters.push(place(kernel, socketCutter(kernel, snap.widthMm, clearance), x, y, z, surface.rotationDeg));
    socketKeys.add(surface.key);
  }
  return { body: cutters.length ? arena.track(body.subtract(arena.track(Manifold.union(cutters)))) : body, issues, socketKeys };
}

function faceSection(kernel: Kernel, spec: BinSpec, surface: LabelTabSurface, face: SnapLabelFace,
  exposedShelf: CrossSection | null): CrossSection {
  const { arena } = kernel;
  if (!exposedShelf) throw new Error(`Tab ${surface.key} has no exposed shelf for the expanded face.`);
  const bounds = ringBounds(surface.ring)!;
  const x = (bounds.minX + bounds.maxX) / 2, y = (bounds.minY + bounds.maxY) / 2;
  const outer = arena.track(new kernel.CrossSection([surface.ring.map(p => [p.x, p.y] as [number, number])], "NonZero"));
  const writing = labelTabWritingArea(spec, surface, face.thicknessMm + SNAP_LABEL_RAISED_HEIGHT_MM);
  if (!writing) throw new Error(`Tab ${surface.key} has no usable area above the shelf.`);
  const clip = arena.track(new kernel.CrossSection([writing.clip.map(p => [p.x, p.y] as [number, number])], "NonZero"));
  const writingArea = arena.track(outer.intersect(clip));
  const usable = arena.track(writingArea.intersect(exposedShelf));
  const safe = face.marginMm ? arena.track(usable.offset(-face.marginMm, "Round", 2, 24)) : usable;
  if (safe.isEmpty()) throw new Error(`Tab ${surface.key} has no room for the requested face margin.`);
  let fitted = safe;
  if (face.mode === "manual") {
    const manual = section(kernel, face.widthMm, face.heightMm);
    const placed = arena.track(arena.track(manual.rotate(surface.rotationDeg)).translate([x, y]));
    const limits = face.marginMm ? arena.track(writingArea.offset(-face.marginMm, "Round", 2, 24)) : writingArea;
    // Keep the dimensional limit for manual faces and trim their corners to
    // the exposed shelf just as Auto does.
    fitted = arena.track(placed.intersect(safe));
    if (fitted.isEmpty() || arena.track(placed.subtract(limits)).area() > 1e-4) {
      throw new Error(`The ${face.widthMm} × ${face.heightMm} mm face does not fit tab ${surface.key} with its ${face.marginMm} mm margin.`);
    }
  }
  return arena.track(arena.track(fitted.translate([-x, -y])).rotate(-surface.rotationDeg));
}

/** Separate, flat-on-bed label solids. A face is assigned to a real shelf; the
 * measured latch profile stays unchanged beneath it. */
export function buildSnapLabels(kernel: Kernel, spec: BinSpec, body?: Manifold, circularSegments = 64,
  previewSocketKeys?: ReadonlySet<string>): {
  parts: SnapLabelPart[]; issues: ValidationIssue[]; installed: SnapLabelVolumes | null;
} {
  const snap = activeSnapLabelSettings(spec);
  if (!snap) return { parts: [], issues: [], installed: null };
  const { arena, Manifold } = kernel;
  const surfaces = labelTabSurfaces(spec);
  const expandedFace = activeSnapLabelFace(snap);
  const exposed = expandedFace && snap.labels.length ? buildExposedLabelTabFace(kernel, spec, circularSegments) : null;
  // Project the same exposed face used by the bin's shelf color into the
  // installed label's XY plane, even when the wall and shelf tops are level.
  const exposedShelf = exposed && spec.wallSlant
    ? arena.track(new kernel.CrossSection(exposed.face.toPolygons().map(ring =>
      wallSlantOutlineMm(spec, ring.map(([x, y]) => ({ x, y })), exposed.top)
        .map(({ x, y }) => [x, y] as [number, number])), "NonZero"))
    : exposed?.face ?? null;
  const parts: SnapLabelPart[] = [], issues: ValidationIssue[] = [];
  const installedBySocket = new Map<string, SnapLabelVolumes>();
  const keys = snapLabelTabKeys(snap, surfaces);
  for (const [index, wording] of snap.labels.entries()) {
    const symbol = snap.lettering?.[index]?.symbol;
    let control: NonNullable<ValidationIssue["snapLabel"]>["control"] = "socket";
    try {
      const text = wording || (symbol ? hardwareSymbol(symbol).name : "");
      const name = text ? `Snap label “${text}”` : `Blank snap label ${index + 1}`;
      const surface = surfaces.find(tab => tab.key === keys[index]);
      if (!surface) throw new Error(`${name} is assigned to a missing tab. Restore the tab or choose a new location.`);
      control = "face";
      const face = expandedFace ? faceSection(kernel, spec, surface, expandedFace, exposedShelf) : null;
      const base = labelBase(kernel, snap.widthMm);
      const faceThickness = expandedFace?.thicknessMm ?? 0;
      const plate = face ? arena.track(arena.track(face.extrude(faceThickness))
        .translate([0, 0, SNAP_LABEL_DEPTH_MM])) : null;
      const carrier = plate ? arena.track(base.add(plate)) : base;
      let textSolid: Manifold | undefined;
      let solid = carrier;
      let complete = carrier;
      if (text) {
        control = "wording";
        const outline = surfaceTextOutline(snapLabelText(snap, index, surface));
        const rings = outline.flatMap(shape => [shape.outer, ...shape.holes]);
        const letters = arena.track(new kernel.CrossSection(rings.map(ring => ring.map(p =>
          [p.x, p.y] as [number, number])), "NonZero"));
        const bounds = letters.bounds();
        if (face) {
          const safeText = arena.track(face.offset(-0.8, "Round", 2, 24));
          if (safeText.isEmpty() || arena.track(letters.subtract(safeText)).area() > 1e-4) {
            throw new Error(`${name} text does not fit inside the face on tab ${surface.key}.`);
          }
        } else if (bounds.min[0] < -snap.widthMm / 2 + 1 || bounds.max[0] > snap.widthMm / 2 - 1 ||
            bounds.min[1] < -SNAP_LABEL_HEIGHT_MM / 2 + 1 || bounds.max[1] > SNAP_LABEL_HEIGHT_MM / 2 - 1) {
          throw new Error(`${name} is too large for its ${snap.widthMm} mm base.`);
        }
        const topZ = SNAP_LABEL_DEPTH_MM + faceThickness;
        if (snap.textStyle === "inset") {
          // Keep at least half of a thin overhang intact under the lettering.
          const depth = face ? Math.min(MAX_INSET_TEXT_DEPTH_MM, faceThickness / 2) : MAX_INSET_TEXT_DEPTH_MM;
          const cutter = arena.track(arena.track(letters.extrude(depth + 0.01)).translate([0, 0, topZ - depth]));
          textSolid = arena.track(carrier.intersect(cutter));
          solid = arena.track(carrier.subtract(cutter));
        } else {
          textSolid = arena.track(arena.track(letters.extrude(SNAP_LABEL_RAISED_HEIGHT_MM)).translate([0, 0, topZ]));
          const top = plate ? arena.track(plate.add(textSolid)) : textSolid;
          complete = arena.track(base.add(top));
        }
      }
      if (solid.status() !== "NoError" || solid.isEmpty() ||
          (textSolid && (textSolid.status() !== "NoError" || textSolid.isEmpty()))) {
        throw new Error(`Could not build snap label ${index + 1}.`);
      }
      if (complete.status() !== "NoError" || complete.decompose().map(part => arena.track(part)).filter(part => part.volume() > 1e-5).length !== 1) {
        throw new Error(`${name} is not one connected printable part.`);
      }
      const previewSocket = previewSocketKeys?.has(surface.key) && !installedBySocket.has(surface.key);
      if ((face && body) || previewSocket) {
        control = "face";
        const tabBounds = ringBounds(surface.ring)!;
        const seat = (part: Manifold) => place(kernel, part, (tabBounds.minX + tabBounds.maxX) / 2,
          (tabBounds.minY + tabBounds.maxY) / 2, surface.z - SNAP_LABEL_DEPTH_MM, surface.rotationDeg);
        if (face && body && arena.track(seat(complete).intersect(body)).volume() > 0.001) {
          throw new Error(`${name} face collides with the bin at tab ${surface.key}.`);
        }
        if (previewSocket) installedBySocket.set(surface.key, {
          solid: seat(solid), ...(textSolid ? { textSolid: seat(textSolid) } : {}),
        });
      }
      const faceBounds = face?.bounds();
      parts.push({ text, solid, textSolid, widthMm: faceBounds ? faceBounds.max[0] - faceBounds.min[0] : snap.widthMm, tabKey: surface.key });
    } catch (cause) {
      issues.push({ code: SNAP_LABEL_PART_ISSUE_CODE, severity: "error", snapLabel: { index, control },
        message: cause instanceof Error ? cause.message : `Could not build snap label ${index + 1}.` });
    }
  }
  const installedParts = [...installedBySocket.values()];
  const textVolumes = installedParts.flatMap(part => part.textSolid ? [part.textSolid] : []);
  const installed = installedParts.length ? {
    solid: arena.track(Manifold.union(installedParts.map(part => part.solid))),
    ...(textVolumes.length ? { textSolid: arena.track(Manifold.union(textVolumes)) } : {}),
  } : null;
  return { parts, issues, installed };
}
