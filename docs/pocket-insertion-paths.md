# Optional silhouette-pocket insertion clearance

**Insertion path** groups **Clear insertion path** and its direction selector in
pocket properties when a pocket is tilted or has active insertion settings.
A fresh pocket’s first tilt defaults to
**Follow pocket angle**, from either numeric properties or 3D Rotate. Pockets
with an established 3D pose retain the selected direction or disabled state,
including after resetting to the X–Y plane and tilting again. Saved projects retain
their explicit choices. Resetting to the X–Y plane preserves the selected axis
and keeps active insertion controls available, including recovery from a horizontal path.

After an object's first committed 3D tilt, **Confirm depth and insertion path**
asks how to create its clearance. The **Insertion path** selector offers
**No extra insertion path**, **Vertical drop-in**, or **Follow pocket angle**
along a selected local object axis. It appears again if a later rotation makes
the chosen insertion axis too close to horizontal to reach the top. It stays
quiet during a drag or numeric preview, pure Z turns, undo/redo, and project loading. Dismissing it keeps the rotation and current
settings. Applying a changed choice creates its own undo step. Linked copies
share one choice, checked against every affected pose.

The two opening directions are:

- **Follow pocket angle** clears every upward translation of the original
  object along its selected local axis: **X — width**, **Y — length**, or
  **Z — thickness**. The axis rotates with the object and uses the sign that
  points toward the bin top. The original finite object remains its seat,
  including when it is entirely submerged. Existing designs retain Z.
  For example, after rotating 80° around Y, choose X to insert along the
  width at 10° from vertical instead of extending the nearly horizontal Z axis.
- **Vertical drop-in** clears the object's complete XY projection straight up
  while retaining its actual rotated underside as the seat. A side face that
  points downward after rotation is part of that seat too. No bottom plane is
  extended across the footprint and no lowest-point plateau is added.

Both preserve the authored pose, extrusion depth and lowest-point elevation.
Disabling clearance retains the original finite cavity. Linked designs share the
choice while keeping individual poses. The common properties component serves
both editor layouts.

## Minimum floor thickness

**Keep floor thickness** remains available after rotation, elevation edits and
insertion-mode changes. It clips the generated cut at the chosen bin-space floor
height; the original source solid and extrusion depth remain intact. Raising the
pocket restores the clipped portion of its profile. Fixed-depth pockets receive
no such floor clipping. Split sections retain their individual depth modes and
floor limits.

Entering a rigid edit freezes each remaining-floor section's current extrusion
length in `depth.sourceDepthMm` while retaining its floor constraint. Switching a
rigid pocket from fixed depth to remaining floor preserves the same length;
editing the floor limit or switching back to fixed depth does not resize it.
Source wires show the full original shape even when the cut is floor-limited.

Project schema 39 adds the optional local insertion-axis choice; older projects
resolve an absent choice to Z without changing saved geometry. Project schema 35
also retains source depth for Through; version 34 introduced minimum-floor source depth and version 33 introduced
`insertionMode`. Earlier projects migrate without activating clearance or rewriting
existing shapes. Undo/redo, creation references and Library saves retain the source
length and floor limit. Imported-model PR #118 remains separate.

## Geometry and responsiveness

Following object Z extends the common top profile along the pocket's local Z axis
before applying its pose. The original finite solid remains the placement anchor.
An overlapping cap extrusion preserves the original rounded and split-depth seats;
for inverted insertion, the cap clears the lower seats it travels through. This
avoids generating a separate sweep prism for every triangle of a detailed trace.
Following X or Y instead sweeps the original constant-section bands along the
selected local axis. Each split section is swept before applying its own floor
limit, so clearance can cross the split boundary while retaining both seats.
The thickness and finite placement anchor do not change with the insertion axis.

Vertical drop-in continuously sweeps each downward-facing source triangle upward.
The resulting lower surface is the object's underside at each XY point, preserving
slopes, steps, concavities and holes. A 0.001 mm lateral facet overlap prevents
coincident Float32 seams in exports. Clipping that overlap to the object's
projection preserves the outside perimeter. Projection cleanup at 0.0001 mm
removes numerical slivers from edge-on rounded faces. Sweep prisms retain their
native precision so thin facets survive the union. No whole-object convex hull
or whole-solid Minkowski operation is used.

Floor limits apply after the sweep, independently for each split section, and
never modify the source. Top rounding is applied at the actual fill surface.
Floor colors follow the finished seat, including floor-limited cuts. Projection
seams are cleaned before floor-color insets can widen them into stripes, and the
material parts are clipped to the finished bin.

Surface-anchored tilted pockets, including older saved projects, can cross the
fill surface while keeping their authored slope. Only the portion intersecting
the bin removes material. A positive-depth pocket wholly above the fill leaves
the bin unchanged and shows a warning. A raised split section does not suppress
rounding at the other opening. Nonpositive source depth, base breaches, and real
insertion collisions still block export.

Through retains the original finite extrusion, pose and rounding. It allows the
seat to reach the true bin underside (Z=0); translation stops there, and rotation
never places any part of the original object below it. It does not create an
infinite tilted shaft. Pure Z moves leave every source X/Y coordinate unchanged;
vertical clearance is regenerated from that moved object. Raising the complete
object above the fill removes its cut. Selection wires show the finite original
object and move with it, independently of the opening at the bin surface.

Older rigid Through pockets recover their last finite depth from saved history
or their creation reference. If neither contains a finite depth, the current fill
height supplies a finite default, frozen on migration. Linked copies, split seats,
Undo and later bin resizing retain that recovered depth.

For vertical insertion, validation checks the continuous insertion path against
material remaining in the finished bin, including floor limits and retained
material. A portion of the object above the bin does not require an opening
under its entire projection. An actual collision blocks export with guidance to
raise the pocket, change the floor limit, or remove the obstruction. Other
geometry and axial-insertion validation still applies.

Layout shows dashed placement guides and an updating message while exact pocket
openings are computed. Guides follow the current pose; they are not measurements
of the surface opening. A failed outline keeps its guide and shows an unavailable
message.

Full exact geometry remains in workers. Selection and Move/Rotate outlines use
lightweight source wires without rounded mesh edges; rounding remains visible in
the rendered bin. Packing reserves the source and insertion envelope. An invalid
horizontal axial path remains recoverable through **Use vertical drop-in** and Undo.

## Verification

Tests compare hundreds of independently ray-measured seat heights against the
actual rotated source at preview and export quality, including compound tilt,
mirroring, holes, split seats, horizontal and inverted poses. They also check
continuous translated-object clearance in both directions, fully submerged
compound and inverted objects, full projections and finite disabled cavities.
Photo-derived regressions cover detailed X/Y and compound rotation at preview
and export quality, including continuous floor colors and material volumes.
Standing outlines verify selected X/Y insertion remains compact, contains the
translated source and produces closed color-separated exports. Axis choices
round-trip through projects, history, creation references and linked designs. A
near-horizontal split-depth regression verifies that extending the insertion path
preserves the original seats. Worker regressions verify closed colored STL/3MF
exports for submerged pockets.
Minimum-floor regressions lower, raise and lower the same pocket while
checking source preservation, independent split limits and save/history/reference
round trips. Worker tests check closed, nondegenerate STL/3MF meshes and floor-color
volumes, including clipped floors. UI tests preserve the floor mode through tilt,
elevation and Undo; browser checks exercise the restored depth-mode option.
Through-pocket regressions check compound and inverted tilt, unchanged X/Y during
Z moves, translated seat heights, the underside movement limit, independent split
seats, source recovery through saved history and closed STL/3MF exports with both
flat and Gridfinity bases.

Physical insertion fit remains unqualified. Current verification runs locally under Node
26; GitHub Actions remains disabled.

Wall-contact messages distinguish tilted pockets from pockets at a changed
height. Once the solid check confirms a wall contact, its export-blocking error
replaces the duplicate layout wall warning for that pocket. Other validation
messages remain visible.
