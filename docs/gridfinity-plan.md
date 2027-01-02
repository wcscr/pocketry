# Bin designer implementation reference

This describes implemented behavior. The original geometry review used the
November 15, 2026 source (`a627ee6b`, version 1.12.0); later additions link
to their own feature references. The filename is retained for existing links;
this is not a roadmap. [GitHub issues](https://github.com/wcscr/pocketry/issues) track enhancement
requests and problem reports. See the [documentation index](README.md) for
feature references and dated investigation records, and [CHANGELOG.md](../CHANGELOG.md)
for user-visible changes.

## Current capabilities

| Area | Implemented behavior | Reference |
| --- | --- | --- |
| Inputs | Calibrated photo traces, closed SVG outlines in Trace/Bin, and drawn rectangle, square, or circle pockets; outlines remain editable | [Trace](../client/src/pages/trace.tsx), [Bin](../client/src/pages/bin-designer.tsx) |
| Footprints and size | Full/half/quarter Gridfinity pitch; connected, hole-free custom cell footprints; arbitrary rectangular dimensions for flat or jig bases | [Grid pitch](grid-pitch.md), [size rules](../shared/gridfinity/bin-size.ts) |
| Construction | Solid or hollow interior, fill height, wall thickness, stacking rim, base/mounting choices | [Controls](../client/src/components/gridfinity/bin-controls-panel.tsx), [bin schema](../shared/gridfinity/types.ts) |
| Hollow bins | Rows/columns, dividers, scoop bottoms, bottom edge fillets, and tabs on the outer wall or each sub-bin | [Compartments and tabs](bin-compartments.md), [bottom fillets](bottom-edge-fillet.md) |
| Pockets and access | Independent placement/size/depth, split depths, retained-material holes, finger access, contour editing, and auto-arrange | [Split pockets](split-pockets.md), [placement schema](../shared/gridfinity/cutout.ts) |
| 3D placement | XYZ rotation/elevation and optional vertical or object-axis insertion clearance | [Rotation](pocket-rotation.md), [insertion paths](pocket-insertion-paths.md) |
| Labels | Raised, engraved or flush text and logos on solid tops and planar pocket floors. Hardware symbols and label shelves remain available | [Hardware symbols and label surfaces](hardware-symbols.md) |
| Materials | Body, floor/interior, rim/top-border, optional divider-top, label-background, and text colors; non-overlapping material parts in multicolor 3MF | [Material schema](../shared/gridfinity/materials.ts), [builder](../client/src/lib/gridfinity/bin.ts) |
| Fixtures | Wham Bam Systems ULTIM8-compatible pegs, arbitrary dimensions, and 1:1 alignment SVG | [Jig geometry and export](ultim8-peg-bottom.md) |
| Persistence | Browser-local draft recovery, named projects in browser storage or a connected local folder, undo/redo, and project/library import/export | [Connected folders](library-folder.md), [local automation](local-automation.md), [project storage](../client/src/lib/project/) |
| Output | Single- or multi-color 3MF, STL, thin fit checks, and SVG/DXF layouts | [DXF](dxf-compatibility.md), [mesh writers](../client/src/lib/mesh/) |

Construction is grouped into **Interior**, **Walls & rim**, **Compartments**,
**Floor & scoops**, **Base & mounting**, and **Label tabs**. Feature switches and
section disclosures are independent; hiding a setting must not discard its saved
value. New tabs default to **Each sub-bin**, with adjustable recess, front rim,
inward depth, and partial width. Existing designs retain their saved choices.

In **Construction → Interior**, **Keep fixed pocket depths** defaults to on.
Fixed depths stay the same below the fill surface as fill height changes. Turn
the option off to hold pocket floors in place by adjusting their depths. Turning
it back on restores the original depths. Projects retain their saved setting.

**Recessed border** is experimental. Enable experimental features in
**App settings**, then turn it on under **Construction → Interior** for a
solid bin with upright walls. The default 5 mm width starts at the opening
visible from above. The inset from the outside is the width plus 2.6 mm
with a standard lip or 0.95 mm without one. The channel follows the footprint,
including concave corners. Reduce the width if the raised area disappears.
Depth starts at 8 mm below the fill surface. A shallow bin limits that cut
until the fill is tall enough. **Full depth** follows the top of the base.

To leave several raised holders, draw rectangles across the raised surface
and extend their ends into the channel, clear of the walls. Choose **Match
border depth** on each connecting pocket for a continuous floor. This holds
the bottom edge flat. Switching to **Fixed depth** releases the link. Disabling
the border pauses matching at the last depth. Ordinary pockets that reach
the border give a support warning. Wall and pocket checks still apply.
Move pockets manually while a connection pauses automatic arrangement and
**Fit bin to contents**.

A collapsed pocket blocks 3D export even when all overlaps are intentional.
Choose **Edit pocket** and reduce **Outline corner rounding** or increase
clearance until the pocket reappears.

In **Materials & Colors**, raised tops follow the rim and the channel and
matched cuts follow pocket floors. Each accepts a custom color. **Full surface**
fit tests include the channel and warn when the sheet separates into pieces.
The finished bin retains its common base. Check seated depth and stacking
clearance separately.

On rectangular solid bins, **Edge band** sets full fill and removes
the lip. **Rim width** defaults to 2 mm. **Rim rise** adds 1.5 mm above
the storage surface by default. Set it to zero for a flush rim. Changing
**Channel width** moves the edge of the storage surface independently.
Depth and matched pockets are measured from the storage surface. The lid
uses the full depth from the rim, including the rise. Existing projects
without a rise stay flush.
New channels start with 0.4 mm chamfers at the opening and floor,
measured on each side. Adjust either from 0 to 2 mm in **Construction**.
Zero keeps an edge square. The channel width is measured between the straight
walls. Previous designs keep their square edges unless edited.
**Inset lid** adds separate downloads for an inverted cover and a fit strip.
In 3D, choose **On** to seat the lid or **Lifted** to see the guide above
the channel. Use **Section** to cut through both parts together. Choose **Off**
to edit the open bin. These views leave the saved design and exports unchanged.
For a ribbed lid, choose **Color band → Lid** (the default), **Base** or **Off**.
The reveal follows the border color and depth in Materials & Colors, capped at
the lid’s inside height. Use **Lid 3MF** to preserve the shoulder stripe.
The lid and fit strip STLs are single-color. Re-export both parts after changes.
The plain cover rests on the channel floor. **Contact ribs** seats a solid
shoulder on the rim with a tapered guide that stops 0.2 mm above the floor.
The guide leaves 0.2 mm along the outer wall between ribs. At the default
of zero interference, only the rib tips touch the wall. **Interference per rib**
extends each tip by up to 0.1 mm for a firmer grip. The fit strip uses the same
setting. This preset needs a channel at least 4 mm wide
and 5 mm deep from the rim and a rim opening at least 24 mm across. Turning it off restores
the plain cover's clearance. Test the strip for rubbing before printing the full
lid. A longer lid can grip more firmly. Check tool height independently. Raising artwork can
reduce clearance under a lid.

### Text and logos

Raised and inset text, symbols and the shared text color are standard.
Turn on **App settings → Enable experimental features** to edit SVG logos,
use the artwork library, place marks on pocket floors, deboss artwork or
set individual colors. With the setting off, saved experimental marks stay
visible and exportable. Opening a project leaves the preference unchanged.

Select the pocket or its split section, then choose **Add → Surface text**
or **Add → SVG logo**. The Surface selector also moves a mark to another
floor or the bin top. A new pocket mark defaults to a 0.6 mm engraving.
The floor must be planar. Curved bottoms and through cuts have no seat.
The editor places new top marks inside the recessed border when space
allows. Moving or mirroring a pocket moves the mark with its floor and
keeps the lettering readable. **Keep upright** holds the angle in bin
coordinates. Recenter on a new section or move the mark in Layout.

- **Raised** adds height. On a floor this can reduce seating depth.
- **Deboss** removes material. The thinnest remaining section includes voids
  beneath the lettering. Below 1.2 mm the editor warns. Breakthrough blocks
  export. A deboss exposes whatever material lies under the cut.
- **Inset** replaces material flush with the face. Choose a contrasting
  color and multicolor 3MF. A single-color STL loses the contrast.

**Materials & Colors → Text color** is the default. A raised or inset mark
can instead match the selected surface or use a custom color. **Match surface**
uses the recessed floor color on a matched pocket and returns to the normal
pocket floor color while the border is disabled. Use closed
paths for a one-color SVG. Turn strokes and wording into outlines before
importing, or keep the wording editable with the text tool.
Each placed SVG travels in the project. **Save to artwork library** makes
a separate browser-local copy. A library edit does not update existing bins.
Download the project before clearing browser storage.

Invalid marks remain editable. Use the warning to adjust size, position,
depth or target. An explicit export without flagged artwork affects that
download only. Fit checks omit artwork. Use the full model to check seating.
Use **Save source outline SVG** on a traced pocket to reuse its unplaced
outline at physical size. Set depth, placement and edge options in the new bin.

Slanted walls, recessed borders, linked designs, and grouped objects require **App settings
→ Enable experimental features**. Saved designs remain visible and exportable
with that preference off. The dedicated `/ultim8` entry exposes fixture controls
without requiring that opt-in; adding jig pegs from the ordinary bin workflow
uses the experimental controls. See [the settings dialog](../client/src/components/layout/experimental-features-dialog.tsx)
and [bin controls](../client/src/components/gridfinity/bin-controls-panel.tsx).

Baseplate generation is outside Pocketry's scope. SVG/DXF are supported outputs.
SVG import is limited to closed outlines, as pockets or logos in Bin and as editable
contours in Trace. DXF is not imported. There is no hosted account
system, server project storage, shared online project library, or cross-device
sync in the current editor.

## Bin height and rounded stacking lip

Pocketry uses **Gridfinity Rebuilt's rounded stacking lip**, with a **0.6 mm
fillet radius** at the top edge. This rounding is inherited from Rebuilt.
See the [pinned upstream bin-height notes](https://github.com/kennetek/gridfinity-rebuilt-openscad/blob/910e22d8607fd7f5f51ad5e5cbc5287a76810bfd/gridfinity-rebuilt-bins.scad#L8-L18)
and the [port provenance](../client/src/lib/gridfinity/UPSTREAM.md).

**Top notches** shape the perimeter of a full-pitch rim while preserving its
height. See [notched stacking lips](notched-lips.md) for the geometry and source.

For upright bins sized in Gridfinity height units, heights are measured from the
**bottom of the bin's feet**, excluding any baseplate. Each height unit is 7 mm
and already includes the base:

- Without a stacking lip: `7 × heightUnits` mm.
- With Pocketry's standard rounded lip: `7 × heightUnits + 3.5515` mm
  (rounded to four decimal places).
- The theoretical sharp lip reaches `7 × heightUnits + 4.4` mm. The 0.6 mm
  fillet lowers its peak to `4.4 − 0.6 × √2 ≈ 3.5515` mm above the nominal top.

| Height units | Without lip | Pocketry rounded lip | Theoretical sharp lip |
| --- | ---: | ---: | ---: |
| 3u | 21 mm | 24.55 mm | 25.40 mm |
| 6u | 42 mm | 45.55 mm | 46.40 mm |

The rounding preserves the stacking contact surfaces; Rebuilt documents that
it does not change the stacking height. A different lip-tip treatment can
therefore change overall bin height without changing where the next bin seats.
These are model dimensions; printed measurements also depend on slicing and
printing. A measured height difference alone does not establish a stacking-fit
problem or identify another generator's lip geometry.

## Architecture and source map

| Responsibility | Source |
| --- | --- |
| Bin dimensions, base profiles, and lip constants | [standard.ts](../shared/gridfinity/standard.ts), [types.ts](../shared/gridfinity/types.ts) |
| Project format, migrations, and history | [project.ts](../shared/gridfinity/project.ts), [history.ts](../shared/gridfinity/history.ts) |
| Placement, depth, insertion, and validation | [cutout.ts](../shared/gridfinity/cutout.ts), [validate.ts](../shared/gridfinity/validate.ts), [pocket-insertion.ts](../shared/gridfinity/pocket-insertion.ts) |
| Shared editor state and transactions | [bin-store.tsx](../client/src/state/bin-store.tsx), [shape-library.tsx](../client/src/state/shape-library.tsx) |
| Layout and 3D views | [layout-canvas.tsx](../client/src/components/gridfinity/layout-canvas.tsx), [bin-viewport.tsx](../client/src/components/gridfinity/bin-viewport.tsx) |
| Geometry assembly and material partitioning | [bin.ts](../client/src/lib/gridfinity/bin.ts), [cutouts.ts](../client/src/lib/gridfinity/cutouts.ts), [object-cavity.ts](../client/src/lib/gridfinity/object-cavity.ts) |
| Worker scheduling and builds | [use-bin-geometry.ts](../client/src/lib/gridfinity/use-bin-geometry.ts), [bin-worker-handlers.ts](../client/src/lib/gridfinity/bin-worker-handlers.ts) |
| Upstream port provenance and deviations | [UPSTREAM.md](../client/src/lib/gridfinity/UPSTREAM.md), [NOTICE](../NOTICE) |

Geometry code takes an injected `Kernel`; it must not import the Manifold
singleton. Track WASM handles in an `Arena` and dispose them deterministically.
Detach returned mesh data before disposing its owning solids. Reuse the existing
Manifold/Clipper2 geometry path rather than introducing a second geometry kernel.

Trace outlines use oriented rings. Convert pixels to millimeters and flip Y once
at the Trace export/normalization boundary. Bin-local placement and layout
exports already use millimeters with Y up. A coordinate conversion added inside
a downstream bin writer would duplicate that transformation.

Rigid pockets use a finite source solid, its pose, and a separately derived
cavity/insertion envelope. Preserve the source when deriving selection wires,
fill-surface openings, floor limits, and color masks. Split sections, retained
material, and insertion clearances must use the same geometry in preview,
validation, and export. Overlapping pocket cuts are generally warnings, while
invalid geometry and unresolved export blockers prevent printable export.

Expand the canvas warning count to hide individual warnings. **Overlapping pockets**
groups multiple layout and exact 3D intersections. **Hide all** acknowledges only
the listed pairs. New pairs, thin walls and border warnings get separate checks.
Hidden warnings no longer add orange highlights or count toward the Export summary.
Open **Hidden warnings** to restore a single item or use **Restore all**.
Hiding is a per-project browser preference, outside undo history and shared files.

**Save as intentional** stores the two pocket placement IDs in the editable
project. The group action saves all listed overlaps, including a separate option
for already hidden pairs. Recipients see the pairs under **Intentional overlaps**.
Select a pair there or use **Unmark all** to enable warnings again. Deleting a
pocket removes its pairs from the saved design. Renaming a pocket preserves its
pairs. Both Layout and 3D respect these declarations. Thin material, border
conflicts, new pairs and errors remain independent. All validation still runs.

## Persistence and editing guarantees

The current project format is defined by `PROJECT_SCHEMA_VERSION` in
[project.ts](../shared/gridfinity/project.ts), rather than by a copied version
number in this document. Migrations preserve supported older designs, history,
explicit choices, geometry links, and font data. See [import limits](import-limits.md)
for bounded parsing and unsupported/corrupt record handling.

Draft recovery and browser-library projects live in IndexedDB in the current
browser profile. In a supported browser, named projects can instead be saved
in a [connected local folder](library-folder.md) and accessed through the
[local CLI or MCP](local-automation.md).
Project/library exports are explicit backups, not cloud synchronization. Preserve
an outgoing named project's changes before switching projects; confirm before
replacing a nonempty unnamed draft. Failed saves or imports must retain recoverable
data and must not silently switch the autosave target. A portable project does
not include the original Trace photo; users must retain it separately.

When another tab changes browser storage, autosave pauses. **Keep both** saves
the open edits under a fresh library ID and preserves any separate working
draft from the other tab in the same IndexedDB transaction. The editor keeps
its undo history. If storage changes again during recovery, the transaction
fails without replacing either version. Retry or download a backup.

If you leave Bin while a save is pending, the header keeps any unsaved edits
available, including edits made during recovery. **Keep both** in the header
adds those edits to the browser library without switching the current project
or changing its save destination. Keep the tab open until the edits are saved
or downloaded.

The server serves the editor and static assets. The retired image-upload API and
storage scaffold are removed. [Self-hosting](self-hosting.md) does not change
where user projects are stored; container backups do not back up browser data.

## Preview and export

Preview and export share the geometry builders but use different quality and
scheduling policies. Interactive previews may omit expensive rounding and later
refine after input settles. Draft or stale statistics must not be presented as
exact export results. Export uses a committed snapshot and its own quality;
preview simplification must not change the saved design or exported geometry.

The preview hook batches input and keeps the latest pending request behind a
running job. Interactive and detailed/export work use separate workers. Ignoring
an obsolete reply does not interrupt synchronous WASM already running. Worker
failure must release the endpoint and show a recoverable error. See
[preview performance](preview-performance.md) for the dated measurements and
[the current hook](../client/src/lib/gridfinity/use-bin-geometry.ts) for timing values.

3MF carries millimeter units and can contain separate material volumes; STL
carries geometry without those color assignments. Inspect serialized output as
well as in-memory solids. Do not substitute display normals or rounded preview
coordinates for the printable mesh. [Geometry export integrity](geometry-export-integrity.md)
records why tiny native-precision features need care at the writer boundary.

**Save 3MF** offers **One color** for the body color, **Multicolor** for
a single painted model, and **Separate parts** for named parts and manual
filament assignment. Multicolor preserves geometry and vertex identities.
Bambu Studio reads the per-face colors and prompts for filament matching.
Opening the same file as a project in PrusaSlicer loads the filament slots
and colors with a preview configuration. Select your printer and print
settings before printing. See
[Bambu and Prusa compatibility](bambu-3mf-compatibility.md) and
[issue #211](https://github.com/wcscr/pocketry/issues/211).

Fit checks reduce print cost but answer narrower questions. A surface check tests
openings and, for a full-surface plate, relative spacing; it does not validate
pocket depth, insertion through the complete cavity, stacking, or baseplate fit.
Tool-outline bands can print as separate pieces. SVG/DXF layouts are 2D cutting
or alignment outputs, not printable 3D bins.

## Verification and physical evidence

Run the local checks in [CLAUDE.md](../CLAUDE.md). The quick suite is the routine
gate; geometry changes need the affected qualification tests and representative
serialized outputs. Shared mesh/material/export changes require the complete
geometry suite. UI changes need relevant workflow tests. Do not start hosted CI.

Check manifold status, dimensions, volume/topology, actual mesh sections, and
material partitions. Keep tests independent enough to detect a mistaken builder;
byte-for-byte golden meshes alone are brittle when tessellation changes.

The original G1–G5 software milestones are implemented. The
[sample library](../samples/README.md) contains printed-bin photographs,
loaded tools, and stacking examples. Those are evidence for the documented
samples, not qualification of every current feature or regenerated export.

Feature-specific limits still matter: insertion fit, extreme wall slants, tall-bin
stiffness, jig peg retention, label supports, and new material/printer combinations
need relevant physical checks. Keep actual design/version, slice, material,
printer, measurements, and results with a sample or issue. Do not infer a passed
physical check from unit tests, slicer acceptance, or an unrelated photograph.

## Maintenance

Update the relevant current feature reference and, for user-visible changes,
`CHANGELOG.md` in the same contribution. Maintainers review those updates before
integration and own release versions/dates. Keep detailed proposals, priorities,
and problem status in [GitHub issues](https://github.com/wcscr/pocketry/issues).
Dated investigation records can preserve prior decisions and measurements; link
them as evidence without treating their old task lists as the current roadmap.

Every contribution follows [CONTRIBUTING.md](../CONTRIBUTING.md). Existing upstream
notices are recorded in [NOTICE](../NOTICE); changes involving dependencies,
ported code, or assets need a new review of their actual use and delivered notices.
