# Bambu and Prusa multi-color import

## Export and filament setup

Choose **Export → Save 3MF → Multicolor** for Bambu Studio and PrusaSlicer.
The same file (`-multicolor-`) carries the painted model and the Prusa color preview.

- **Bambu Studio** loads geometry and colors, leaving your printer profile in
  place. Check the color count, choose **Next**, then review **Filament Matching**.
  Use **Complete All Filaments** for missing matches. Check each swatch before
  confirming because Bambu may choose a similar filament you already have.
- **PrusaSlicer** loads one slot per unique RGB color when you use
  **File → Open Project**. Importing only geometry skips this setup.

Choose **One color** for the body color or **Separate parts** (`-separate-parts-`)
to assign a filament to each named part in your slicer. For example, you can
change the rim without repainting the pocket floors, even if both use the
same color in Pocketry. Bambu Studio 2.9.1.70 and 2.9.2.62 can load all
named parts with one filament. See [issue #211](https://github.com/wcscr/pocketry/issues/211).

### PrusaSlicer preview

Opening the Multicolor project in PrusaSlicer loads a **Pocketry color preview - choose your printer**
configuration. Select your actual printer, materials, and print settings before
printing. Prusa's project format cannot add these slots while preserving an
arbitrary active printer configuration. Prusa 3 additionally requires a known
hardware definition, so the preview references its bundled Prusa XL definition
with one display tool per color. This is not a claim that the design is set up
for a physical XL or that all display slots are printable on your hardware.
Saved user presets are not overwritten.

Inspect the sliced layer preview before printing. The export supports up to 255
unique painted colors, subject to the slicer's and printer's own material limits.
Repeated RGB colors share a filament slot, in their first-appearance order in the
export. If a design exceeds 255 colors, choose **Separate parts** or reduce
the color count.

## Painting format

Multicolor concatenates the printable meshes into one object without welding
or remeshing. Coordinates, winding and distinct vertex identities survive,
including where components touch. Body, inserts and text lose their separate
names. Choose **Download editable backup** separately to change them later in Pocketry.

The file keeps the standard 3MF Materials color group and per-face
`pid`/`p1` assignments used by Bambu. It also includes two Prusa representations.

- **2.9.7/2.9.8:** `slic3rpe:mmu_segmentation` on painted triangles, with
  `slic3rpe:MmPaintingVersion` metadata. The namespace is
  `http://schemas.slic3r.org/3mf/2017/06` and is not a required extension.
- **3.0.0-alpha12/alpha13:** `Metadata/Slic3r_facets_annotation.json` maps the combined
  mesh's object ID to triangle indexes and paint codes. Its
  `mmSegmentationFacetsVersion` matches the inline representation. JSON has an
  explicit OPC content-type entry.

Only whole triangles are assigned; this exporter does not subdivide faces.
Filament slots 1 and 2 use codes `4` and `8`; slots 3–16 use the version-1 extended
codes (`0C` through `DC`). Slots 17–255 use version 2 (`00EC` through `EEEC`).
Uncolored input faces are omitted from both paint maps and retain the slicer's
current default filament. Their triangle indexes still count toward later faces.
The standard color palette and both paint maps use the same deduplicated color
ordering.

Format references: [Prusa 2.9.7 triangle import](https://github.com/prusa3d/PrusaSlicer/blob/version_2.9.7/src/libslic3r/Format/3mf.cpp#L2135),
[paint serialization](https://github.com/prusa3d/PrusaSlicer/blob/version_2.9.7/src/libslic3r/Model.cpp#L1620),
[alpha13 facet JSON](https://github.com/prusa3d/PrusaSlicer/blob/version_3.0.0-alpha13/src/slic3r-shared/src/Slic3r/Biz/Format/3mf/PrusaFile.cpp#L640),
and [alpha13 legacy compatibility](https://github.com/prusa3d/PrusaSlicer/blob/version_3.0.0-alpha13/src/slic3r-shared/include/Slic3r/Biz/Format/3mf/LegacyPaintingCompat.hpp).

## Automatic preview setup

The Prusa preview adds two independently generated metadata entries, using the
same deduplicated palette as the paint maps:

- `Metadata/Slic3r_PE.config`: Prusa 2.9's commented INI, including nozzle count,
  filament/extruder colors, slot names, and a preview bed enclosing the model.
- `Metadata/PrusaSlicer3_project.json`: Prusa 3's hardware, preset, and configuration
  containers with matching tool/material counts and colors. Both long and short
  hardware names are required, and extruder offsets must match the tool count.

No vendor print-profile data, machine start/end G-code, or assets are bundled.
The preview uses slicer defaults for unspecified settings. Direct Prusa transfers
send the painted model and palette without the preview printer configuration.
For the existing CLI/MCP format names, see [local automation](local-automation.md#export-formats).

Format references: [Prusa 3 hardware JSON](https://github.com/prusa3d/PrusaSlicer/blob/version_3.0.0-alpha12/src/slic3r-shared/src/Slic3r/Biz/Config/HwConfigJson.cpp),
[configuration loading](https://github.com/prusa3d/PrusaSlicer/blob/version_3.0.0-alpha12/src/slic3r-shared/src/Slic3r/Biz/Config/ConfigLoad.cpp),
and [legacy hardware matching](https://github.com/prusa3d/PrusaSlicer/blob/version_3.0.0-alpha12/src/slic3r-shared/src/Slic3r/Biz/Preset/IO/PresetMetadataLegacyLoader.cpp).

## Multicolor verification (2026-12-18)

Bambu Studio 2.9.2.62 and 2.9.2.65 on macOS each imported the same Pocketry
Prusa preview file, now used for Multicolor. After filament matching, both
saved projects retained the original RGB assignment on all 6,202 triangles
of a 1 × 1 × 3u bin. Slicing those saved projects with the H2D profile at
0.2 mm produced 123 layers with extrusion for the gray body, red floor and
blue rim. PrusaSlicer 2.9.8 retained all 6,202 inline paint assignments on
import and re-export.

On the Wiha 40 mm driver sample, 2.9.2.62 preserved the two regions across
293,676 faces but matched orange to an existing red filament. A separate-parts
control of the small bin kept the three part names with a single filament.
These are import and diagnostic slicing checks. No physical print was tested.

## Earlier verification (2026-11-05)

Serialized tests cover exact coordinates, triangle indexes, per-face colors,
shared palette colors, mixed uncolored faces, closed touching components,
deterministic output, painting version boundaries, and absence of printer/process
profiles from the Bambu option. Preview tests cover palette deduplication, slot
counts, both configuration formats, preview bed bounds, and unchanged geometry.
UI workflows cover the export, separate editable backup, warning, and independent
label backgrounds. Real-bin geometry checks cover the paint maps of
six-label bins at 4U and 5.5U heights.

The integrated writer's two-color TAODAN bin was imported and saved by both
PrusaSlicer 2.9.7 and 3.0.0-alpha13. Both retained the exact paint map for all
42,988 triangles: 42,624 assigned to the body/text filament and 364 to label
backgrounds. Closed-cube files with 3, 16, 17, and 255 colors also retained their
exact maps, including version-2 encodings. Earlier GUI painting/import/save
checks independently confirmed the native format and the six separate label
background regions.

PrusaSlicer 2.9.7 also sliced the integrated bin at 0.2 mm layers with two
0.4 mm filament slots and 15% infill in a diagnostic configuration. The G-code
contained extrusion for both tools (48.64 cm³ and 2.48 cm³). Prusa reported long
bridging extrusions; this test checks color toolpaths, not a ready-to-print
machine profile. That painting-only test file contained no printer configuration.

Bambu Studio 2.9.1.70's import preview still recognized both charcoal and ivory
regions after adding Prusa metadata. The same geometry's earlier Bambu sliced
preview showed ivory label backgrounds and charcoal text/body with H2D 0.4 mm
nozzles at 0.2 mm layers. The bin includes the label-background surface correction
merged in [PR #208](https://github.com/wcscr/pocketry/pull/208).

The new preview writer was also tested with a 2×2×6 bin containing 7,158 triangles:
Prusa 2.9.7 and alpha12 GUI project opens automatically displayed two slots
(`#BFBFBF` and `#000000`), with a gray body and black rim, without manual slot or
color setup. Alpha12 and alpha13 native import/save retained both slots, exact
RGB colors, and the paint assignments. The GUI checks used the writer's output,
not a slicer-saved replacement. Alpha12 also retained exact slot counts, RGB
colors, and paint maps for 1-, 3-, 17-, and 255-color preview projects. These
checks do not establish physical-print qualification or compatibility with every
slicer version.

Dependencies and provenance: **None added or changed**. Official upstream source
was consulted to understand the file format; no third-party implementation or
assets were copied or adapted. The encoding is implemented independently from
the format behavior and checked against native slicer import/save results.

## Print settings

Sparse infill density is a slicing setting. Bambu Studio and PrusaSlicer store
such settings in their own project metadata; there is no shared infill setting
these import paths reliably apply. The Prusa preview is only a color setup, not
a qualified print profile. Choose the actual printer, materials, and slicing
settings before printing. In Bambu Studio, choose these settings in the slicer.
