# Upstream provenance for Gridfinity geometry

The base, walls and standard lip listed below (and their constants in
`shared/gridfinity/`) are a TypeScript port of
[`gridfinity-rebuilt-openscad`](https://github.com/kennetek/gridfinity-rebuilt-openscad)
(MIT © 2023 Kenneth Hodson; full licence text in `/NOTICE`).

**Pinned commit: `910e22d8607fd7f5f51ad5e5cbc5287a76810bfd`** (2025-08-31,
"Gridfinity rebuilt 2"). Re-syncing means diffing the upstream files below
against this SHA and updating both sides of the table. No `.scad` files are
vendored into this repository — porting stays explicit.

The optional perimeter notches in `notched-lip.ts` adapt Gridfinity Extended’s
receiving cavities. See [notched lip provenance](../../../../docs/notched-lips.md#provenance-and-licensing) for the GPL and MIT sources.

The optional side-entry magnets in `refined-base.ts` use Gridfinity Extended’s
side entry and removal relief. Both magnet styles share Rebuilt’s MIT-licensed
`ribbed_circle` port in `profiles.ts`. See [refined magnet sources](../../../../docs/refined-magnets.md#provenance-and-compatibility-review).

## Rebuilt file map

| This repository | Upstream @ 910e22d8 | What was ported |
|---|---|---|
| `shared/gridfinity/standard.ts` | `src/core/standard.scad` | Grid pitch, base profile, radii, stacking-lip line + fillet, wall/divider thicknesses, magnet/screw hole constants |
| `client/src/lib/gridfinity/profiles.ts` | `src/core/base.scad` `_base_polygon()`, `src/core/standard.scad` `STACKING_LIP`, `src/core/wall.scad` `_profile_wall()`, `src/helpers/shapes.scad` `rounded_square()` | Closed profile polygons and the rounded rectangle |
| `client/src/lib/gridfinity/sweep.ts` | `src/helpers/generic-helpers.scad` `sweep_rounded()` | The sweep primitive: 4 edge extrusions + 4 corner revolves |
| `client/src/lib/gridfinity/base.ts` | `src/core/base.scad` `base_solid()`, `_base_bridge_solid()`, `gridfinityBase()` | Socket cell, centre fill, grid pattern, bridge plate |
| `client/src/lib/gridfinity/compartments.ts` | `src/core/cutouts.scad` `_compartment_scoop()`, `src/core/standard.scad` `d_div` | Front quarter-circle scoop profile and 1.2 mm default; original additive divider grid |
| `client/src/lib/gridfinity/wall.ts` | `src/core/wall.scad` `render_wall()` | Plain wall annulus + swept stacking lip |
| `client/src/lib/gridfinity/bin.ts` | `src/core/bin.scad` `new_bin()`, `bin_render*()` | Assembly, infill height rule, height conventions |
| `client/src/lib/gridfinity/holes.ts` | `src/core/gridfinity-rebuilt-holes.scad` `block_base_hole()`, `screw_hole()`, `make_hole_printable()`, `ribbed_circle()`/`ribbed_cylinder()`; `src/core/base.scad` `_base_holes()` | Magnet/screw holes, sequential-bridging ceilings, entry chamfer, crush ribs, hole grid |
| `client/src/lib/gridfinity/fillet-stack.ts` | — (original) | K-slice stepped bottom fillet for cutout pockets |
| `client/src/lib/gridfinity/label-tab.ts` | `src/core/tab.scad` `tab()`, `src/core/standard.scad` `TAB_POLYGON` / `TAB_*` | Label tab profile prism, width styles (full / 42 mm left-center-right), wall placement |

Not ported: the Gridfinity Refined hole, Lite Base and its `only_corners`
variant, weighted/skeletonized/screw-together
thumbscrew (`src/external/threads-scad` is a third-party vendored library —
check its licence independently before porting; drop the feature if not
permissive).

## Deliberate deviations

- **Compartments use additive dividers in the existing hollow shell.** Rebuilt
  subtracts rounded compartment cutters from solid fill; Pocketry keeps its
  established floor and shell, spaces equal clear compartments inside them, and
  clips the grid to the footprint. Scoop profiles adapt Rebuilt's quarter-circle
  construction with radius capped to half the clear span along the scoop axis. The shared body
  deformation slants dividers and scoops with the outer walls. These adaptations
  remain under the upstream MIT notice, compatible with Pocketry's AGPL-3.0
  distribution.

The **0.6 mm top-lip fillet itself is inherited from Rebuilt**; only its
calculation differs as described below. It gives a total bin height of
`7 × heightUnits + 3.5515` mm (approximately), measured from the bottom of the
feet. See [bin height and rounded stacking lip](../../../../docs/gridfinity-plan.md#bin-height-and-rounded-stacking-lip)
for the height conventions, examples, and upstream explanation of stacking fit.

- **`TOLLERANCE` (0.02 mm) nudges are dropped.** Upstream shaves the lip
  support's outer vertex and the infill footprint to avoid coincident-face
  artifacts in OpenSCAD preview. manifold's booleans handle coincident faces
  exactly, and the fused solid is identical without the nudges.
- **Hollow wall thickness follows bin height unless overridden.** Pocketry uses
  Gridfinity Extended's numerical defaults: 0.95 mm below 8U, 1.2 mm from 8U to
  below 16U, and 1.6 mm at 16U and above. A standard control allows direct edits,
  with a warning below the height recommendation.
  Pocketry can add material inward up to a 3 mm main wall, stopping
  below the lip's inner support face to preserve the mating region. Solid-fill
  bins retain the original wall geometry. Saved projects retain the hollow-wall
  preference independently of the fill mode.
- **The lip's top fillet is computed in closed form.** Upstream runs a general
  tangent-tangent-radius routine (`radius_line_edge`); this corner is exactly
  a 45° edge meeting a vertical edge, so the centre is `(2.6 − r,
  4.4 − r·(1+√2))` and the summit `4.4 − r·√2` (`STACKING_LIP_HEIGHT_ACTUAL`).
- **Arc quality is an explicit parameter.** OpenSCAD's `$fa/$fs` become
  `circularSegments` (per full circle, multiple of 8 so quarter arcs land
  vertices on cardinal directions and bounding boxes stay exact). Note
  manifold's `revolve(segments, degrees)` spreads `segments` across the swept
  angle, so a quarter revolve is passed `circularSegments / 4`.
- **`calculateNormals(0, 60)`, not `(3, 60)`.** Manifold deprecated non-zero
  normal channel indices; channel 0 is the
  "standard slot" and `getMesh()` then returns interleaved normals.
- The infill spans the full footprint (as upstream, minus their tolerance
  shave) and parts may overlap; `buildBin` unions them. Multi-color 3MF export
  cuts configurable non-overlapping volumes downward from blind-pocket floors
  and the stacking-lip summit, leaving the original exterior dimensions and
  the rest of the body material unchanged.
- **Label tabs can target the outer wall or every compartment.** Upstream hangs tabs on
  compartment walls with an `auto` style resolved per grid element; Pocketry
  uses an explicit target, wall direction (`north`/…), and
  width (`full` / configurable 1–42 mm `left`/`center`/`right`, defined facing the wall
  from bin or compartment centre). Requested tab depth is configurable up to the
  original 15.85 mm; saved designs retain their dimensions. Outer-wall tabs are intersected with the rounded
  interior column. Repeated tabs use each compartment's clear width, a depth
  capped at half its clear span, and the same infill ceiling as the dividers.
  They are clipped to the footprint, and fragments without a supporting wall,
  divider, scoop, or floor are omitted.
- **Hole bridging is built as a positive, overlapping stack.** Upstream's
  `make_hole_printable()` subtracts cubes from a cube and subtracts *that*
  from the hole cylinder; this port builds the equivalent narrowing bands
  directly, each dipping half a layer into the piece below — abutting pieces
  whose faces share no vertices do not reliably weld in a manifold union, and
  came out as sealed voids (caught by the genus tests). The ±0.02 TOLLERANCE
  padding on band widths is dropped, and bands keep one fixed axis pair
  instead of upstream's per-corner 90° cluster rotation (which only matters
  for the asymmetric Refined hole).
