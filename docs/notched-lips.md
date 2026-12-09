# Notched stacking lips

In **Construction → Walls & rim**, enable **Top notches** to shape the upper
perimeter rim around the feet of stacked bins. Small webs remain where the
42 mm grid lines meet the rim. A cell surrounded by other cells has no rim
to locate its foot. The lower lip support, native feet and stacking height
keep their ordinary dimensions.

The option requires a standard stacking lip and full 42 mm grid pitch.
Switching to a flush rim, half or quarter pitch, or arbitrary dimensions
disables the notches. Returning to a compatible rim restores the saved choice.
Older projects open with the ordinary rim.

## Provenance and licensing

Arucious ported the notched lip to Pocketry's Manifold geometry from ostat's
Gridfinity Extended. Its lip uses a receiving cavity for each occupied cell.
The oversized pad profile, including its bevel and clearance, traces back to
Jamie (vector76). [Extended lip](https://github.com/ostat/gridfinity_extended_openscad/blob/94d5a3e2d39e0b90894c042a255fc487cfcc9197/modules/module_lip.scad)
· [Extended cavity](https://github.com/ostat/gridfinity_extended_openscad/blob/94d5a3e2d39e0b90894c042a255fc487cfcc9197/modules/module_gridfinity.scad)
· [Jamie's pad profile](https://github.com/vector76/gridfinity_openscad/blob/0e7308cd8fc7fb4191aa69d81175a90d10de751c/gridfinity_modules.scad)

The adapted module retains Extended's GPL-3.0-only license. Pocketry's original
code retains its AGPL-3.0-only license. Section 13 of each license permits the
combination, and the AGPL network-source terms apply to it. A proprietary
distribution containing this module requires separate rights. The browser and
local export worker both use the port. Deliver the GPL text and Jamie's MIT
notice with both. [GPL text](../client/public/licenses/GridfinityExtended-GPL-3.0.txt)
· [Pocketry license](../LICENSE) · [Attributions and MIT notice](../NOTICE)
