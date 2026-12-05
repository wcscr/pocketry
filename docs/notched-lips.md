# Notched stacking lips

In **Construction → Walls & rim**, enable **Top notches** to replace the upper
continuous stacking rim with per-cell receiving relief. Each cell above locates
in its own pocket, which reduces wobble when bins are stacked and adds little
print time. Rounded cell corners leave webs at grid boundaries.

Notches require a standard stacking lip and full 42 mm grid-based dimensions;
half/quarter pitch and arbitrary sizes are rejected by shared validation.
Native foot dimensions, stacking height and the lower lip support are preserved,
and the upper female taper keeps at least 0.25 mm radial clearance. Material
regions follow the finished lip. Existing projects keep the continuous lip until
the setting is enabled.

## Provenance and compatibility review

`client/src/lib/gridfinity/notched-lip.ts` adapts the per-cell receiving cavity
from Gridfinity Extended by ostat, revision
`94d5a3e2d39e0b90894c042a255fc487cfcc9197`, under GPL-3.0-only. The source
modules, adaptations and full license location are recorded in `NOTICE`. The
existing MIT Gridfinity Rebuilt port retains its separate notice. This adds GPL
source to the direct projects covered by the historical
`docs/open-source-review.md` review; its earlier no-GPL finding predates this port.

GPLv3 section 13 and AGPLv3 section 13 expressly permit this combined work:
the adapted module retains GPLv3, Pocketry's original work retains AGPLv3,
and the AGPL network-source requirement applies to the combination. Preserve
both licenses, attribution and corresponding source in distribution. The GPL
text is retained at `client/public/licenses/GridfinityExtended-GPL-3.0.txt`
and ships at `licenses/GridfinityExtended-GPL-3.0.txt` alongside the browser app.
No new runtime dependency or OpenSCAD executable is included.

Primary texts: [GPLv3 section 13](https://www.gnu.org/licenses/gpl-3.0.html#section13)
and [AGPLv3 section 13](https://www.gnu.org/licenses/agpl-3.0.html#section13).
