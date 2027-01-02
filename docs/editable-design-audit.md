# Editable sample release checklist

A person starting in the public editor must be able to create every feature of an editable download. This includes combinations of features, original contours, artwork and lettering. A script may automate an ordinary editing workflow. A private generator, an edited JSON field, an undistributed font or a disguised glyph cannot be the only way to create a feature.

1. Identify each file, including variants and archived revisions. Preserve the originals. Check attribution, redistribution permission and availability of all inputs. Verify the public version independently of the local build.
2. Start with a blank project and exercise the actual controls. Record settings, unusual combinations and exact source assets. Equivalent features can share evidence. Verify text can be edited and logos reused in a clean browser.
3. Save and reopen. Change a property, undo it and re-export. Compare dimensions and material assignments. Inspect the slicer preview for an intended release, separately from print or fit testing.
4. Record the tested version, file SHA-256, controls, output size, named check and decision in [the audit inventory](../samples/editor-audit.json). Keep workflow evidence for each check. The sample test flags missing or changed files. A passing test checks inventory integrity only.
5. Hold any new or revised design with a gap or an unverified feature. Make the input available with permission, add a public control, or revise the design using supported features. Retest on the public build before release. Existing downloads stay intact. Human review is a separate publishing step.

## HORL 3 V1

**horl-3-v1** covers both black and copper bases. On December 30, 2026,
the public 1.51.0 editor imported each project in a clean browser with
experimental features off. Both showed the border and artwork notice.
Each retained its settings, materials, shapes, placements, finger access,
artwork and intentional overlaps after a height edit, undo and reload.
The STL triangles matched the local export. Comparing the solids with
the original V1 exports gave less than 0.000001 mm³ difference for each.
PrusaSlicer reported all eight parts of each new 3MF as manifold.

From a blank solid bin on the public build, enable experimental features,
turn on the recessed border, then use **Layout → Add → SVG logo** for both
[supplied outlines](../samples/horl-3-v1/). Both appeared in the reusable
artwork library. Use the guide floor as the signature target. The remaining
pocket and label controls are shared with V2. Only the original flat base
has been printed and fit-tested.

## HORL 3 V2 candidate

The first **horl-3-v2** review used the local 1.51.0 build. The sample includes the original
twin-bevel and Pocketry P outlines. Use **Save source outline SVG** for the
pocket contours. A blank project imported the guide outline and added the
P and editable lettering. Another project exercised pocket rotation,
Keep upright, both seating conversions and the SVG library. The saved
project reopened with 15 cutouts, seven marks and ten intentional overlaps.
The new export matches the reviewed mesh and color assignments. The body
is 38.5 mm high and the raised lettering reaches 39 mm.

In the local production build, the gallery link and the Printables return
URL each saved a copy with experimental features off. Only the print bed
size warning appeared. PrusaSlicer reported all eight 3MF parts as manifold.
In the geometry kernel the 14 mm fit strip and full lid both cleared the
empty organizer at the intended height and intersected the channel floor
when lowered another 0.1 mm.

The 1.52.0 revision uses a rim-seated lid with eight tapered ribs and
zero nominal interference. The 2 mm rim rises 1.5 mm above the deck.
Four additional cuts reuse the spare disc profiles at both ends of the
roller pocket. The project now has 19 cutouts and 20 deliberate overlaps.
The 18 mm fit strip and full lid are separate STL exports from the same
editable project. The lid 3MF carries the 1 mm gold reveal. The gallery shows
renders. Physical print testing of the full-size bin and lid is pending.

The inventory marks this candidate unverified pending a public editor
round trip. Check the separate lid fit strip and loaded clearance before
describing the lid as print-tested.

## Baseline review

**public-roundtrip** covered 21 current downloads and four archived Wiha files on Pocketry 1.49.6. All 25 individual files and the current bundle matched the local sample files. Each clean browser profile imported a copy, downloaded a backup, increased bin height, undid that edit, reloaded and downloaded a second backup. The bin specification, shapes, placements, finger access and materials agreed across reload. The inventory records the measured bounding dimensions of the resulting binary STL, in millimeters. These checks do not certify a historical 3MF or pictured print.

| Check from a blank project | Evidence and decision |
| --- | --- |
| plain-bin | Set full pitch, 2 × 3 × 4 units, Hollow, rim on, blue body, floor and rim coloring off. Reloaded STL matched the sample byte for byte. |
| six-compartment-bin | On that footprint, enable a 2 × 3 grid, scoop bottoms and one full-width tab on each cell. Use raised Helvetiker Bold at 5 mm for M2, M2.5, M3, M4, M5 and M6. Orange body and dark text matched. Reloaded STL matched byte for byte. |
| mini-socket-set | Set 4 × 3 × 2.5 units. Center a rectangle 151.5 × 108.795302 mm, 10.5 mm deep. The physical result matched byte for byte after reload despite different editing history and scale parameters. |
| ultim8-accessory-bin | Rebuilt a representative repeating unit on the 14 × 12 half-pitch bin. Used an 84 mm square, 33.5 mm depth, 3 mm outline rounding, 1 and 2 mm edge fillets, flat-ended curved slot with 5 mm top rounding and a raised 0.4 mm Sans Bold label. Checked black and mint material assignments, reload and STL. This verifies the feature combination. It was not a full 13-pocket replica. |
| split | Split a rectangle, set 8 and 12 mm depths, add finger access and raised text, reload and export STL. |
| wiha-source | Placed the 40 mm driver SVG in a blank project, duplicated, moved, saved, reopened and exported it. Then set a split to 10.25 and 5.5 mm, duplicated a linked copy, mirrored and moved it, added a cell with Edit footprint, reloaded and exported again. The saved copies retained both depths and their shared design. |
| source-outline | 21 downloads depend on custom geometry. The public editor tested here did not offer a standalone source outline for each pocket. A layout drawing includes other geometry. Hold revisions until individual source SVGs or an equivalent public workflow are available. |

The local **Save source outline SVG** control addresses the last gap. All 34 non-basic shape records retained their point counts and bounds through local SVG conversion. The public **Import SVG pocket** dialog accepted all 34 generated inputs. The local export control still needs public verification. When repeating this check, verify the exact trace combinations, including the tape measure mirror, Ryobi footprint, stapler split and linked Wiha revisions. Partial evidence never clears a held design.
