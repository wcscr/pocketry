# Refined side-entry magnets

In **Construction → Base & mounting**, enable Magnet holes and select
**Refined side entry**. Diameter, thickness, retaining skin, friction crush depth,
entry side, corner placement and removal relief are adjustable. Refined magnets
require full 42 mm pitch. Existing projects keep their standard bottom-entry
bores until explicitly changed.

The defaults target 6 × 2 mm magnets: a 6.25 mm bore, 2.1 mm thickness plus
0.1 mm height allowance, 0.4 mm retaining skin, right entry, corner-only
placement, automatic removal relief and 0.15 mm friction crush depth.
A through pocket can cut away the magnet retainers. Choose a fixed depth or keep a
floor of at least 7 mm before selecting refined magnets. To cut through the
bottom, switch to standard magnets or turn magnets off. An outline that keeps
material can still extend to the bottom. For split pockets, each cutting
section must leave enough floor.

Where a finger opening overlaps a refined bore, entry channel or removal slot,
the depth control leaves at least 1.2 mm of roof above the cavity. The check
reserves that roof across the opening’s footprint, including for scoops.
Move the opening clear of the hardware to cut deeper.

Turn off screw holes and standard crush ribs before selecting refined magnets.
Use **Refined crush depth** to adjust grip. The editor explains unavailable
choices beside the control and keeps existing pockets and hardware selections.
An imported backup can be opened for repair. Browser and CLI 3D exports and
CLI edit commits report conflicts until they are resolved.
Flat and peg bottoms retain these settings without using socket holes.

The bottom skin holds the magnet from below. The bore starts with eight lobes.
The entry and optional removal slot cut away some of them, and the remaining
ribs grip the magnet. Slide the magnet in and push it fully home so it wedges
in the bore; resting it in the entry is not enough. With 0 mm crush the magnet
is loose and falls out. Test prints of the defaults held 6 × 2 mm magnets in
PLA, PETG and PCTG. One PCTG print fit best with a 6.15 mm diameter, so tune
the diameter for your material and printer if the fit is loose.

Shared validation rejects malformed dimensions and requires at least 1.2 mm
between the cavity ceiling and the top of the 4.75 mm foot. Tool pockets must
stay above the 7 mm base when refined magnets are active. Corner-only placement
uses exposed convex corners of rectangular or custom connected footprints;
entries rotate toward exposed sides.

## Provenance and compatibility review

`client/src/lib/gridfinity/refined-base.ts` adapts Gridfinity Extended by ostat,
revision `94d5a3e2d39e0b90894c042a255fc487cfcc9197`, under GPL-3.0-only.
Arucious ported Extended’s captive side entry and extraction relief. The
eight-lobe bore reuses Pocketry’s MIT-licensed Gridfinity Rebuilt profile by
Kenneth Hodson. Its bore diameter is the outer limit of the ribs.
[Extended recess and release](https://github.com/ostat/gridfinity_extended_openscad/blob/94d5a3e2d39e0b90894c042a255fc487cfcc9197/modules/module_magnet.scad)
· [Rebuilt rib profile](https://github.com/kennetek/gridfinity-rebuilt-openscad/blob/910e22d8607fd7f5f51ad5e5cbc5287a76810bfd/src/core/gridfinity-rebuilt-holes.scad)

The Extended history credits trysten for captive magnet voids. yawkat reported
the side-access orientation issue, and wonderfjord pointed to Rebuilt when
requesting crush ribs. [Captive magnet contribution](https://github.com/ostat/gridfinity_extended_openscad/pull/183)
· [Side-access orientation](https://github.com/ostat/gridfinity_extended_openscad/issues/275)
· [Crush-rib request](https://github.com/ostat/gridfinity_extended_openscad/issues/252)

The source modules, adaptations and full license location are recorded in
`NOTICE`. The existing MIT Gridfinity Rebuilt port retains its separate notice.
This adds GPL source to the direct projects covered by the historical
`docs/open-source-review.md` review; its earlier no-GPL finding predates this port.

GPLv3 section 13 and AGPLv3 section 13 expressly permit this combined work:
the adapted module retains GPLv3, Pocketry's original work retains AGPLv3,
and the AGPL network-source requirement applies to the combination. Preserve
both licenses, attribution and corresponding source in distribution. The GPL
text is retained at `client/public/licenses/GridfinityExtended-GPL-3.0.txt`
and ships at `licenses/GridfinityExtended-GPL-3.0.txt` in the browser and standalone CLI builds.
No new runtime dependency or OpenSCAD executable is included. This review uses
the actual license texts in the repository, not a relicensing of the GPL module.

Primary texts: [GPLv3 section 13](https://www.gnu.org/licenses/gpl-3.0.html#section13)
and [AGPLv3 section 13](https://www.gnu.org/licenses/agpl-3.0.html#section13).
