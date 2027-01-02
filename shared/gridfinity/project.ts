import { intentionalOverlapsSchema, livePocketPairs } from "./intentional-overlaps";
import { withinImportLimits } from "./import-limits";
import { sameJsonData } from "../json-data-equal";
import { withFontSourceValidationCache } from "./local-font";
import { z } from "zod";

import {
  cutoutPlacementSchema,
  fingerHoleSchema,
  elongatedFingerHoleEndpoints,
  isElongatedFingerHole,
  resolvePocketDepth,
  resolvePlacedPocketDepth,
  tracedShapeSchema,
  transformPointPlacement,
  type FingerHole,
  type CutoutPlacement,
  type DepthSpec,
} from "./cutout";
import { binSpecSchema, type BinSpec } from "./types";
import { binMaterialsSchema } from "./materials";
import { designLinkErrors } from "./design-links";
import { objectGroupErrors } from "./object-groups";
import { retainTransformOrigins, transformOriginsSchema } from "./transform-origins";
import { binHistorySchema } from "./history";
import { hasRigidPocket, migrateProfilePocket } from "./rigid-pocket";
import { hasPocketTilt } from "./pocket-orientation";
import { pocketDepthChangePatch } from "./pocket-depth-change";
import { resolvePocketSplit } from "./pocket-split";
import { POCKETRY_APPLICATION } from "../export-metadata";
import { expandProjectFontSources, serializeProjectDoc } from "./project-font-sources";
import { D_WALL } from "./standard";
export { serializeProjectDoc };

/**
 * The persisted unit of user data: the shape library plus the bin being
 * designed. Versioned from its first commit (the design doc's rule: version
 * the format *before* real user data exists) — bumping `schemaVersion` and
 * adding a migration in `parseProjectDoc` is the upgrade path when persisted
 * feature models change. Version 2 replaces the one-off scoop with typed,
 * straight/scoop geometry for each finger access feature; version 3 adds a per-pocket top
 * edge fillet; version 4 adds nonrectangular cell footprints and boundary-edge
 * label-tab anchors; version 5 adds straight-shaft deep finger scoops; version
 * 6 adds resizable, rotated oblong deep scoops; version 7 promotes finger
 * holes from pocket-relative children to independent, bin-local objects;
 * version 8 adds per-placement X/Y scale and an aspect-ratio-lock preference;
 * version 9 adds top and bottom edge fillets to finger access; version 10 adds
 * optional project names, fixed-size preference, and trace margin provenance.
 * Version 11 removes Lite Base; older projects use the ordinary Gridfinity base.
 * Version 12 adds an optional flat bottom, defaulting off for existing projects.
 * Version 13 adds flat-ended cylindrical finger scoops.
 * Version 14 adds flat-bottom slots and a retained slot-end preference.
 * Version 15 adds optional corner rounding for flat-ended slots (absent is sharp).
 * Version 16 adds an optional boundary and two depths inside one tool pocket.
 * Version 17 preserves committed undo/redo history and its current position.
 * Version 18 identifies basic-shape pockets authored directly in millimetres.
 * Version 19 adds independent pocket names to placements and their history.
 * Version 20 was used by two branches: solid-fill height percentages on main,
 * and optional X/Y pocket tilt on the feature branch. Both fields are optional
 * on input, so either variant migrates without discarding data.
 * Version 21 adds vertical pocket translation for the 3D editor.
 * Version 22 unifies adjustable fill height, tilt and legacy vertical offsets.
 * Version 23 adds explicit linked pocket and thumb-access designs.
 * Version 24 preserves as-drawn transform references independently of undo history.
 * Version 25 retains original pocket depths and the reversible fill-adjustment setting.
 * Unreleased side-profile prototypes also used version 25 and migrate by their fields.
 * Version 26 gives generated pockets a finite solid and unrestricted rigid placement.
 * Version 28 adds editable surface labels. Version 27 is reserved for imported models.
 * Version 29 adds independent surface-text object names.
 * Version 30 preserves user-selected font outlines for portable surface text.
 * Version 31 stores font sources once per project, shared by labels and history.
 * Version 32 adds hollow-wall thickness, defaulting older bins to 0.95 mm.
 * Version 33 adds optional pocket insertion clearance; older pockets stay finite.
 * Version 34 retains unclipped source depth for rigid minimum-floor pockets.
 * Version 35 retains finite through-pocket objects during rigid movement.
 * Version 36 was used by two branches: ULTIM8 peg bottoms and saved project
 * colors/material regions. Both fields are optional, so either variant migrates.
 * Version 37 was used by two branches: optional peg density and traced pockets
 * that still need a depth before printing.
 * Version 38 restores every-hole pegs and repairs unraised surface-through pockets;
 * main also used it for independent retained-material hole objects.
 * Version 39 adds pegs-up flat backing, sparse pegs and arbitrary millimetre sizes;
 * main also used it for local X/Y/Z insertion axes.
 * Version 40 combines ULTIM8 sizes and bottoms with saved project colors.
 * Version 41 combines ULTIM8 projects with main's pending-depth pockets.
 * Version 42 retains appearance changes made by compound commands in undo history.
 * Version 43 combines ULTIM8 settings with independent holes and insertion axes.
 * Version 44 adds pocket color coverage and floor axes (also saved by an earlier
 * version-40 preview branch); both optional-field variants migrate unchanged.
 * Version 45 preserves optional one-axis slanted bin walls.
 * Version 46 adds selection of one opposing wall while leaving the other vertical.
 * Version 47 supports slants up to 89 degrees and clipped support wedges.
 * Version 48 adds automatic hollow-wall thickness; older designs keep fixed walls.
 * A preview branch also used version 48 for placement groups and geometry-only links.
 * Version 49 restores automatic walls for legacy 0.95 mm defaults.
 * Version 50 remembers flat bottoms applied automatically by arbitrary sizing.
 * Version 51 combines placement groups with automatic walls and flat-bottom provenance.
 * Version 52 adds hollow compartments, scoop bottoms, and repeated label tabs.
 * Version 53 adds a retained hollow-bin bottom edge fillet radius.
 * Version 54 adds optional bundled hardware symbols with independent size, rotation, and text gap.
 * Version 55 adds an explicit label-tab surface for raised text; existing labels keep their surface.
 * Version 56 adds configurable label-tab recess; absent keeps older shelves flush.
 * Version 57 adds a label-tab front rim; absent keeps older shelves open.
 * Version 58 adds requested label-tab depth and width; absent keeps standard dimensions.
 * Version 59 adds optional label-background color and its printable depth.
 * Version 60 remembers the original tab of stranded labels until restored or moved.
 * Version 61 preserves editable cubic contour anchors alongside sampled geometry.
 * Version 62 adds saved snap-in label sockets and separately printable labels.
 * Version 63 adds auto/manual expanded label faces and per-label tab assignments.
 * Version 64 adds inset lettering for snap-in labels.
 * Version 65 adds snap-in text rotations and inset surface lettering.
 * Version 66 adds snap-in lettering position and hardware symbols.
 * Version 67 allows individual snap-in labels to retain automatic rotation.
 * Version 68 remembers the optional notches on full-pitch stacking rims.
 * Version 69 adds refined side-entry magnet settings.
 * Version 70 supports the designedWith application stamp in portable backups.
 * Version 71 adds recessed borders, depth matching and independent accent colors.
 * Version 72 adds portable artwork, pocket anchors, engraving and per-item color.
 * Version 73 records intentional overlaps between specific pocket placements.
 * Version 74 adds edge rise, channel chamfers, lid reveals, contact ribs, loaded height and exterior artwork.
 * A preview curve branch also used version 60; its optional curves are retained.
 */

export const PROJECT_SCHEMA_VERSION = 74 as const;

const projectFields = {
  shapes: z.array(tracedShapeSchema),
  spec: binSpecSchema,
  cutouts: z.array(cutoutPlacementSchema),
  fingerHoles: z.array(fingerHoleSchema),
};

const legacyProjectFields = {
  shapes: z.array(tracedShapeSchema),
  spec: binSpecSchema,
  cutouts: z.array(cutoutPlacementSchema),
};

const version7ProjectSchema = z
  .object({
    schemaVersion: z.literal(7),
    ...projectFields,
  })
  .strict();

const version8ProjectSchema = z
  .object({
    schemaVersion: z.literal(8),
    ...projectFields,
  })
  .strict();

const version9ProjectSchema = z.object({ schemaVersion: z.literal(9), ...projectFields }).strict();

const version16ProjectSchema = z
  .object({
    schemaVersion: z.literal(16),
    ...projectFields,
    name: z.string().trim().min(1).max(80).optional(),
    keepBinSize: z.boolean().optional(),
  })
  .strict();

const version17ProjectSchema = version16ProjectSchema.extend({
  schemaVersion: z.literal(17),
  history: binHistorySchema.optional(),
});

const version18ProjectSchema = version17ProjectSchema.extend({
  schemaVersion: z.literal(18),
});

const version19ProjectSchema = version17ProjectSchema.extend({ schemaVersion: z.literal(19) });

const version20ProjectSchema = version17ProjectSchema.extend({ schemaVersion: z.literal(20) });

const version21ProjectSchema = version17ProjectSchema.extend({ schemaVersion: z.literal(21) });

const version22ProjectSchema = version17ProjectSchema.extend({ schemaVersion: z.literal(22) });

const version23ProjectSchema = version17ProjectSchema.extend({ schemaVersion: z.literal(23) });
const version24ProjectSchema = version23ProjectSchema.extend({
  schemaVersion: z.literal(24), transformOrigins: transformOriginsSchema.optional(),
});
const version25ProjectSchema = version24ProjectSchema.extend({ schemaVersion: z.literal(25) });

/** History and the visible design must describe one consistent saved snapshot. */
const validatedProjectDocSchema = version16ProjectSchema.extend({
  schemaVersion: z.literal(PROJECT_SCHEMA_VERSION),
  designedWith: z.strictObject({
    name: z.literal(POCKETRY_APPLICATION.name),
    version: z.string().min(1).max(256),
  }).optional(),
  /** Absent in older designs; the editor applies DEFAULT_BIN_MATERIALS. */
  materials: binMaterialsSchema.optional(),
  intentionalOverlaps: intentionalOverlapsSchema.optional(),
  transformOrigins: transformOriginsSchema.optional(),
  history: binHistorySchema.optional(),
}).superRefine((project, ctx) => {
  for (const message of designLinkErrors(project)) ctx.addIssue({ code: z.ZodIssueCode.custom, message });
  for (const message of objectGroupErrors(project)) ctx.addIssue({ code: z.ZodIssueCode.custom, message });
  if (!project.history) return;
  const current = project.history.stack[project.history.index]?.doc;
  const material = { spec: project.spec, cutouts: project.cutouts, fingerHoles: project.fingerHoles };
  if (!sameJsonData(current, material)) {
    ctx.addIssue({ code: z.ZodIssueCode.custom, path: ["history"], message: "History does not match the saved design" });
  }
  // Shapes are immutable by id. Store one shared collection, including shapes
  // needed only by an undo or redo step (deleted pockets and contour revisions).
  const shapeIds = new Set(project.shapes.map((shape) => shape.id));
  if (shapeIds.size !== project.shapes.length || project.history.stack.some((entry) =>
    entry.doc.cutouts.some((cutout) => !shapeIds.has(cutout.shapeId)))) {
    ctx.addIssue({ code: z.ZodIssueCode.custom, path: ["history"], message: "History requires unique, available shapes" });
  }
});

// Direct schema callers also need bounded font validation, including exports
// and destination checks on the expanded in-memory editing representation.
export const projectDocSchema = z.unknown().transform((input, ctx) => withFontSourceValidationCache(() => {
  const result = validatedProjectDocSchema.safeParse(input);
  if (result.success) {
    // File provenance is not an edit or part of the project's identity.
    const { designedWith: _application, ...doc } = result.data;
    if (doc.intentionalOverlaps) {
      doc.intentionalOverlaps = livePocketPairs(doc.intentionalOverlaps, doc.cutouts);
      if (!doc.intentionalOverlaps.length) delete doc.intentionalOverlaps;
    }
    return doc;
  }
  for (const issue of result.error.issues) ctx.addIssue({ ...issue });
  return z.NEVER;
}));

const version14ProjectSchema = version16ProjectSchema.extend({ schemaVersion: z.literal(14) });
const version15ProjectSchema = version16ProjectSchema.extend({ schemaVersion: z.literal(15) });

const version13ProjectSchema = version16ProjectSchema.extend({ schemaVersion: z.literal(13) });

const version12ProjectSchema = version16ProjectSchema.extend({ schemaVersion: z.literal(12) });

const version11ProjectSchema = version16ProjectSchema.extend({ schemaVersion: z.literal(11) });

const version10ProjectSchema = version16ProjectSchema.extend({ schemaVersion: z.literal(10) });

const legacyProjectSchemas = [1, 2, 3, 4, 5, 6].map((schemaVersion) =>
  z
    .object({
      schemaVersion: z.literal(schemaVersion),
      ...legacyProjectFields,
    })
    .strict(),
);

export type ProjectDoc = z.infer<typeof projectDocSchema>;

/** Stamp portable files only. Autosaves, revision hashes and destination keys
 * must remain independent of the exporting release. */
export function serializeProjectFile(project: ProjectDoc): Record<string, unknown> {
  return { ...serializeProjectDoc(project), designedWith: POCKETRY_APPLICATION };
}

/** An editable copy at the saved undo cursor with the current design intact. */
export function withoutProjectHistory(doc: ProjectDoc): ProjectDoc {
  const { history, ...snapshot } = doc;
  const transformOrigins = doc.transformOrigins && retainTransformOrigins(doc.transformOrigins, [doc]);
  const liveShapes = new Set(doc.cutouts.map(cutout => cutout.shapeId));
  for (const { cutout } of transformOrigins?.pockets ?? []) liveShapes.add(cutout.shapeId);
  const historicalShapes = new Set(doc.transformOrigins?.pockets.map(({ cutout }) => cutout.shapeId));
  for (const { doc: step } of history?.stack ?? []) {
    for (const cutout of step.cutouts) historicalShapes.add(cutout.shapeId);
  }
  // Preserve unplaced library shapes and the original shapes of live pockets
  // so their reset actions still work in the compact copy.
  return {
    ...snapshot,
    ...(transformOrigins && { transformOrigins }),
    shapes: doc.shapes.filter(shape => liveShapes.has(shape.id) || !historicalShapes.has(shape.id)),
  };
}

type LegacyProjectDoc = z.infer<(typeof legacyProjectSchemas)[number]>;

/** Recover the last finite depth before Through discarded it. History is walked
 * in order, so later edits cannot resize an earlier object or its Undo state. */
function retainThroughSources(doc: ProjectDoc): ProjectDoc {
  const needsSource = (p: CutoutPlacement) => p.elevationMm !== undefined
    && (p.split?.depths ?? [p.depth]).some(d => d.mode === "through" && d.sourceDepthMm === undefined);
  if (!doc.cutouts.some(needsSource) && !doc.history?.stack.some(e=>e.doc.cutouts.some(needsSource))
    && !doc.transformOrigins?.pockets.some(o=>needsSource(o.cutout))) return doc;
  const known = new Map<string,number>();
  const shapes = new Map(doc.shapes.map(s=>[s.id,s]));
  const retain = (p: CutoutPlacement, spec: BinSpec, linked = new Map<string,number>()): CutoutPlacement => {
    const shape = shapes.get(p.shapeId);
    const regions = shape && p.split ? resolvePocketSplit(shape.outlineMm,p.split.boundary).regions : null;
    const depths = (p.split?.depths ?? [p.depth]).map((d,i): DepthSpec => {
      const key = `${p.id}:${i}`;
      const group = p.designLink ? `${p.designLink.id}:${i}` : key;
      if (d.mode === "through" && d.sourceDepthMm === undefined) {
        if (p.elevationMm === undefined) return d;
        const sourceDepthMm = linked.get(group) ?? known.get(key) ?? Math.max(0.1,resolvePocketDepth(spec,d).infillTopZ);
        known.set(key,sourceDepthMm);
        linked.set(group,sourceDepthMm);
        return {...d,sourceDepthMm};
      }
      const depth = d.mode === "mm" ? d.value : d.sourceDepthMm
        ?? (shape ? resolvePlacedPocketDepth(spec,d,{outlineMm:regions?.[i] ?? shape.outlineMm},p).axialDepthMm : resolvePocketDepth(spec,d).depthMm);
      if (depth !== null && depth !== undefined) known.set(key,Math.max(0.1,depth));
      return d;
    });
    return {...p,depth:p.split ? p.depth : depths[0],
      split:p.split ? {...p.split,depths:[depths[0],depths[1]]} : undefined};
  };
  const transformOrigins = doc.transformOrigins ? {...doc.transformOrigins,
    pockets:doc.transformOrigins.pockets.map(o=>({...o,cutout:retain(o.cutout,o.spec)}))} : undefined;
  const retainAll = (cutouts: CutoutPlacement[], spec: BinSpec) => {
    const linked = new Map<string,number>();
    return cutouts.map(p=>retain(p,spec,linked));
  };
  const history = doc.history ? {...doc.history,stack:doc.history.stack.map(entry=>({...entry,
    doc:{...entry.doc,cutouts:retainAll(entry.doc.cutouts,entry.doc.spec)}}))} : undefined;
  const cutouts = history ? history.stack[history.index].doc.cutouts : retainAll(doc.cutouts,doc.spec);
  return projectDocSchema.parse({...doc,cutouts,history,transformOrigins});
}

/** Keeps migrated ids unique now that formerly per-pocket arrays share one list. */
function uniqueFingerHoleId(id: string, used: Set<string>): string {
  let candidate = id;
  let suffix = 2;
  while (used.has(candidate)) candidate = `${id}-${suffix++}`;
  used.add(candidate);
  return candidate;
}

function migrateLegacyProject(doc: LegacyProjectDoc): ProjectDoc {
  const usedIds = new Set<string>();
  const fingerHoles: FingerHole[] = [];
  const cutouts = doc.cutouts.map((cutout) => {
    const pocket = resolvePocketDepth(doc.spec, cutout.depth);
    for (const hole of cutout.fingerHoles) {
      const center = transformPointPlacement(hole.center, cutout);
      let rotationDeg = hole.rotationDeg;
      if (isElongatedFingerHole(hole)) {
        const endpoints = elongatedFingerHoleEndpoints(hole);
        const start = transformPointPlacement(endpoints.start, cutout);
        const end = transformPointPlacement(endpoints.end, cutout);
        rotationDeg =
          ((Math.atan2(end.y - start.y, end.x - start.x) * 180) / Math.PI + 360) %
          360;
      }
      fingerHoles.push({
        ...hole,
        id: uniqueFingerHoleId(hole.id, usedIds),
        center,
        rotationDeg,
        // Straight holes formerly inherited the parent pocket floor.
        depthMm:
          hole.kind === "straight"
            ? Math.min(120, Math.max(1, pocket.depthMm ?? pocket.infillTopZ + 1))
            : hole.depthMm,
      });
    }
    return { ...cutout, fingerHoles: [] };
  });
  return projectDocSchema.parse({
    schemaVersion: PROJECT_SCHEMA_VERSION,
    shapes: doc.shapes,
    spec: doc.spec,
    cutouts,
    fingerHoles,
  });
}

/** Remove only the validated density field from the short-lived v37 preview.
 * Preserve all other fields for strict validation, including malformed data. */
function removePreviewPegDensity(input: Record<string, unknown>): Record<string, unknown> {
  const record = (value: unknown): value is Record<string, unknown> => !!value && typeof value === "object" && !Array.isArray(value);
  const spec = (value: unknown): unknown => {
    if (!record(value) || !record(value.pegBottom)) return value;
    const { density, ...pegBottom } = value.pegBottom;
    if (density !== undefined && density !== "corners" && !(typeof density === "number" && Number.isInteger(density) && density >= 1 && density <= 5)) return value;
    return { ...value, pegBottom };
  };
  const history = input.history;
  const origins = input.transformOrigins;
  return { ...input, spec: spec(input.spec),
    ...(record(history) && Array.isArray(history.stack) ? { history: { ...history, stack: history.stack.map(entry =>
      record(entry) && record(entry.doc) ? { ...entry, doc: { ...entry.doc, spec: spec(entry.doc.spec) } } : entry) } } : {}),
    ...(record(origins) && Array.isArray(origins.pockets) ? { transformOrigins: { ...origins, pockets: origins.pockets.map(origin =>
      record(origin) ? { ...origin, spec: spec(origin.spec) } : origin) } } : {}),
  };
}

/** Legacy 0.95 mm values cannot distinguish defaults from overrides. Treat them
 * as automatic, including v48 drafts migrated from older defaults. Keep custom values. */
function migrateLegacyWallThickness(input: Record<string, unknown>): Record<string, unknown> {
  const record = (value: unknown): value is Record<string, unknown> => !!value && typeof value === "object" && !Array.isArray(value);
  const spec = (value: unknown): unknown => record(value) && (value.wallThicknessMm === undefined || value.wallThicknessMm === D_WALL)
    ? { ...value, wallThicknessMm: null } : value;
  const history = input.history;
  const origins = input.transformOrigins;
  return { ...input, spec: spec(input.spec),
    ...(record(history) && Array.isArray(history.stack) ? { history: { ...history, stack: history.stack.map(entry =>
      record(entry) && record(entry.doc) ? { ...entry, doc: { ...entry.doc, spec: spec(entry.doc.spec) } } : entry) } } : {}),
    ...(record(origins) && Array.isArray(origins.pockets) ? { transformOrigins: { ...origins, pockets: origins.pockets.map(origin =>
      record(origin) ? { ...origin, spec: spec(origin.spec) } : origin) } } : {}),
  };
}

/** Earlier depth controls froze ordinary through pockets at their blind floor.
 * Repair only a proven, unchanged floor/depth from retained creation or history
 * data. Raised/tilted finite pockets and documents without evidence stay intact. */
function restoreLegacySurfaceThrough(doc: ProjectDoc): ProjectDoc {
  const shapes = new Map(doc.shapes.map(shape => [shape.id, shape]));
  type Reference = { cutout: CutoutPlacement; spec: BinSpec };
  let references = new Map<string, Reference>();
  const remember = (cutout: CutoutPlacement, spec: BinSpec) => {
    if (!hasRigidPocket(cutout) && !hasPocketTilt(cutout) && !cutout.split && !cutout.profileBottom
      && !(cutout.zOffsetMm ?? 0) && cutout.depth.mode !== "through") references.set(cutout.id, { cutout, spec });
  };
  for (const origin of doc.transformOrigins?.pockets ?? []) remember(origin.cutout, origin.spec);
  const repair = (cutouts: CutoutPlacement[], spec: BinSpec): CutoutPlacement[] => cutouts.map(cutout => {
    const reference = references.get(cutout.id), shape = shapes.get(cutout.shapeId);
    if (cutout.depth.mode === "through" && hasRigidPocket(cutout) && !hasPocketTilt(cutout) && !cutout.split
      && !cutout.profileBottom && reference && shape && reference.cutout.shapeId === cutout.shapeId) {
      const previous = resolvePlacedPocketDepth(reference.spec, reference.cutout.depth, shape, reference.cutout);
      if (previous.floorZ !== null && previous.floorZ > 0
        && Math.abs(cutout.elevationMm! - previous.floorZ) < 1e-8
        && Math.abs((cutout.depth.sourceDepthMm ?? -1) - (previous.axialDepthMm ?? -2)) < 1e-8) {
        return { ...cutout, ...pocketDepthChangePatch(spec, shape, { ...cutout, elevationMm: undefined, zOffsetMm: undefined }, { mode: "through" }) };
      }
    }
    remember(cutout, spec);
    return cutout;
  });
  let currentReferences = references;
  const history = doc.history ? { ...doc.history, stack: doc.history.stack.map((entry, index) => {
    const cutouts = repair(entry.doc.cutouts, entry.doc.spec);
    if (index === doc.history!.index) currentReferences = new Map(references);
    return { ...entry, doc: { ...entry.doc, cutouts } };
  }) } : undefined;
  references = currentReferences;
  return projectDocSchema.parse({ ...doc, cutouts: repair(doc.cutouts, doc.spec), history });
}

/**
 * Parses a stored document, returning null on any mismatch — a corrupt or
 * future-versioned doc must never clobber the in-memory state, and rendering
 * an empty designer beats crashing the workspace.
 */
export function parseProjectDoc(input: unknown): ProjectDoc | null {
  return withFontSourceValidationCache(() => parseProjectInput(input));
}

function parseProjectInput(input: unknown): ProjectDoc | null {
  if (!withinImportLimits(input)) return null;
  if (input && typeof input === "object" && !Array.isArray(input) && "schemaVersion" in input
      && typeof input.schemaVersion === "number" && input.schemaVersion < 49) {
    input = migrateLegacyWallThickness(input as Record<string, unknown>);
  }
  if (input && typeof input === "object" && "schemaVersion" in input && input.schemaVersion === PROJECT_SCHEMA_VERSION) {
    input = expandProjectFontSources(input);
  }
  if (input && typeof input === "object" && !Array.isArray(input)
      && [26, 27, 28, 29, 30, 31, 32, 33, 34, 35, 36, 37, 38, 39, 40, 41, 42, 43, 44, 45, 46, 47, 48, 49, 50, 51, 52, 53, 54, 55, 56, 57, 58, 59, 60, 61, 62, 63, 64, 65, 66, 67, 68, 69, 70, 71, 72, 73].includes((input as Record<string, unknown>).schemaVersion as number)) {
    // Strict current schemas still reject unsupported data from version-27 prototypes.
    const legacy = input as Record<string, unknown>;
    const cleaned = legacy.schemaVersion === 37 ? removePreviewPegDensity(legacy) : legacy;
    const migrated = parseProjectDoc({ ...cleaned, schemaVersion: PROJECT_SCHEMA_VERSION });
    return migrated && (legacy.schemaVersion as number) >= 35 && (legacy.schemaVersion as number) <= 37 ? restoreLegacySurfaceThrough(migrated) : migrated;
  }
  const result = projectDocSchema.safeParse(input);
  if (result.success) {
    const doc = retainThroughSources(result.data);
    if (!doc.cutouts.some(c => c.profileBottom) && !doc.history?.stack.some(e => e.doc.cutouts.some(c => c.profileBottom))
        && !doc.transformOrigins?.pockets.some(o => o.cutout.profileBottom)) return doc;
    return projectDocSchema.parse({ ...doc, cutouts: doc.cutouts.map(migrateProfilePocket),
      history: doc.history ? { ...doc.history, stack: doc.history.stack.map(entry => ({ ...entry,
        doc: { ...entry.doc, cutouts: entry.doc.cutouts.map(migrateProfilePocket) } })) } : undefined,
      transformOrigins: doc.transformOrigins ? { ...doc.transformOrigins,
        pockets: doc.transformOrigins.pockets.map(origin => ({ ...origin, cutout: migrateProfilePocket(origin.cutout) })) } : undefined });
  }
  // Only legacy documents may contain the removed flag. Keep malformed values
  // and unknown fields invalid, and never mutate the stored source document.
  if (input && typeof input === "object" && !Array.isArray(input)) {
    const doc = input as Record<string, unknown>;
    if (typeof doc.schemaVersion === "number" && doc.schemaVersion >= 1 && doc.schemaVersion <= 10 &&
        doc.spec && typeof doc.spec === "object" && !Array.isArray(doc.spec)) {
      const { liteBase, ...spec } = doc.spec as Record<string, unknown>;
      if (liteBase !== undefined && typeof liteBase !== "boolean") return null;
      input = { ...doc, spec };
    }
  }
  const version25 = version25ProjectSchema.safeParse(input);
  if (version25.success) {
    const doc = version25.data;
    const migrated = projectDocSchema.safeParse({ ...doc, schemaVersion: PROJECT_SCHEMA_VERSION,
      cutouts: doc.cutouts.map(migrateProfilePocket),
      history: doc.history ? { ...doc.history, stack: doc.history.stack.map(entry => ({ ...entry,
        doc: { ...entry.doc, cutouts: entry.doc.cutouts.map(migrateProfilePocket) } })) } : undefined,
      transformOrigins: doc.transformOrigins ? { ...doc.transformOrigins,
        pockets: doc.transformOrigins.pockets.map(origin => ({ ...origin, cutout: migrateProfilePocket(origin.cutout) })) } : undefined,
    });
    return migrated.success ? migrated.data : null;
  }
  const version24 = version24ProjectSchema.safeParse(input);
  if (version24.success) {
    const migrated = projectDocSchema.safeParse({ ...version24.data, schemaVersion: PROJECT_SCHEMA_VERSION });
    return migrated.success ? migrated.data : null;
  }
  const version23 = version23ProjectSchema.safeParse(input);
  if (version23.success) {
    const migrated = projectDocSchema.safeParse({ ...version23.data, schemaVersion: PROJECT_SCHEMA_VERSION });
    return migrated.success ? migrated.data : null;
  }
  const version22 = version22ProjectSchema.safeParse(input);
  if (version22.success) {
    const migrated = projectDocSchema.safeParse({ ...version22.data, schemaVersion: PROJECT_SCHEMA_VERSION });
    return migrated.success ? migrated.data : null;
  }
  const version21 = version21ProjectSchema.safeParse(input);
  if (version21.success) {
    const migrated = projectDocSchema.safeParse({ ...version21.data, schemaVersion: PROJECT_SCHEMA_VERSION });
    return migrated.success ? migrated.data : null;
  }
  const version20 = version20ProjectSchema.safeParse(input);
  if (version20.success) {
    const migrated = projectDocSchema.safeParse({ ...version20.data, schemaVersion: PROJECT_SCHEMA_VERSION });
    return migrated.success ? migrated.data : null;
  }
  const version19 = version19ProjectSchema.safeParse(input);
  if (version19.success) {
    const migrated = projectDocSchema.safeParse({ ...version19.data, schemaVersion: PROJECT_SCHEMA_VERSION });
    return migrated.success ? migrated.data : null;
  }
  const version18 = version18ProjectSchema.safeParse(input);
  if (version18.success) {
    const migrated = projectDocSchema.safeParse({ ...version18.data, schemaVersion: PROJECT_SCHEMA_VERSION });
    return migrated.success ? migrated.data : null;
  }
  const version17 = version17ProjectSchema.safeParse(input);
  if (version17.success) {
    const migrated = projectDocSchema.safeParse({ ...version17.data, schemaVersion: PROJECT_SCHEMA_VERSION });
    return migrated.success ? migrated.data : null;
  }
  const version16 = version16ProjectSchema.safeParse(input);
  if (version16.success) return projectDocSchema.parse({ ...version16.data, schemaVersion: PROJECT_SCHEMA_VERSION });
  const version15 = version15ProjectSchema.safeParse(input);
  if (version15.success) return projectDocSchema.parse({ ...version15.data, schemaVersion: PROJECT_SCHEMA_VERSION });
  const version14 = version14ProjectSchema.safeParse(input);
  if (version14.success) return projectDocSchema.parse({ ...version14.data, schemaVersion: PROJECT_SCHEMA_VERSION });
  const version13 = version13ProjectSchema.safeParse(input);
  if (version13.success) return projectDocSchema.parse({ ...version13.data, schemaVersion: PROJECT_SCHEMA_VERSION });
  const version12 = version12ProjectSchema.safeParse(input);
  if (version12.success) return projectDocSchema.parse({ ...version12.data, schemaVersion: PROJECT_SCHEMA_VERSION });
  const version11 = version11ProjectSchema.safeParse(input);
  if (version11.success) return projectDocSchema.parse({ ...version11.data, schemaVersion: PROJECT_SCHEMA_VERSION });
  const version10 = version10ProjectSchema.safeParse(input);
  if (version10.success) return projectDocSchema.parse({ ...version10.data, schemaVersion: PROJECT_SCHEMA_VERSION });
  const version9 = version9ProjectSchema.safeParse(input);
  if (version9.success) return projectDocSchema.parse({ ...version9.data, schemaVersion: PROJECT_SCHEMA_VERSION });
  const version8 = version8ProjectSchema.safeParse(input);
  if (version8.success) {
    return projectDocSchema.parse({
      ...version8.data,
      schemaVersion: PROJECT_SCHEMA_VERSION,
    });
  }
  const version7 = version7ProjectSchema.safeParse(input);
  if (version7.success) {
    return projectDocSchema.parse({
      ...version7.data,
      schemaVersion: PROJECT_SCHEMA_VERSION,
    });
  }
  for (const schema of [...legacyProjectSchemas].reverse()) {
    const migrated = schema.safeParse(input);
    if (migrated.success) return migrateLegacyProject(migrated.data);
  }
  return null;
}
