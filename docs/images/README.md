# Tutorial images

The [README tutorial](../../README.md#basic-process) uses current editor captures
and explicitly labeled original print and slicer photographs. The editor
screenshots use Chrome 159 at 1440 × 900. Trace, Layout and the ruler show
Pocketry 1.42.1 on December 15, 2026. The 3MF dialog shows the local 1.49.0 development
build with the shorter format descriptions on December 19, 2026.
These are direct browser captures without retouching. They show the
editor workflow and do not establish physical fit.

## Current editor captures

The editor used the default Workflow layout with a fresh browser profile.
Properties may appear in one panel or on the right, depending on the saved
layout and window width. No application state was injected.

| Image | How to reproduce |
| --- | --- |
| `trace-outline.jpg` | Open the original Wolfbox body photo, accept **Correct perspective & use scale**, draw a region around the tool, and wait for default detection. Choose **Edit outline** with experimental features off to show the contour points and standard editing controls. |
| `bin-layout.jpg` | Open the [Wolfbox MF70 Airduster Kit](https://pocketry.xyz/bin?sample=pocketry-sample-wolfbox-mf70-airduster-kit) sample link, then **Layout → Bin size**. The saved sample is 4 × 4 cells and 6.5u high, with four pockets and two finger-access features. |
| `ruler-check.jpg` | Select the Wolfbox body pocket in Layout, enable **Measure between contours**, and click the upper and lower contour near the center of the handle. The 141.24 mm reading measures the distance between the selected points. The pocket extends beyond them. |
| `export-3mf.jpg` | Open that sample, then **Export → Save 3MF**. Capture the format choices without exporting or changing the design. |

The Bin captures use the existing sample geometry, not a new trace transferred
from this session. The original print's black/orange colors differ from the
editable sample's saved display colors.

### Trace photo and settings

Maintainer-supplied original:
`34 Wolfbox air duster - body - ON Pocketry sheet - 20260903_060015.jpg`.
SHA-256: `613d60ac92db52c7ef31db5acaf46b1c59d65434d259a4677a2780278f97b3aa`.
The original remains outside the repository; its identity also appears in the
[release capture plan](../../client/public/reports/outline-1.9-to-1.10/capture-plan.json).

Use **Choose a photo** to load the original. Wait for marker detection,
accept **Correct perspective & use scale**, choose **Fit to screen**, draw the
region, wait for automatic cleanup, and choose **Edit outline**. The capture
shows the default **Tool edges · white sheet** result before manual edits.
Interior holes and **Editable curves** are off. The margin is zero and manual
detection settings are unchanged.

Corrected image: **1008 × 1346 px**, scale **0.250 mm/px**. The selected region,
read from the rendered region rectangle, is `(351.9500, 365.3251)` with width
`444.7475` and height `694.4302` working pixels. The editor renders one contour with
**68 point handles**. The photo uses a still-supported **v2** sheet; current v3 downloads
keep those markers and dimensions and update photography guidance.

## Illustrated Quick Start

The [Wolfbox tutorial](../../client/public/quick-start/index.html) uses six
direct browser captures of Pocketry 1.48.2 on December 18, 2026 in Edge
159.0.4402.55. The seventh, `export.webp`, uses the same December 19 capture
as `export-3mf.jpg` above in Chrome 159.0.8154.112. All use 1440 × 900 at
device scale 1. Start with a fresh profile and
use the default editor layout. All actions used the visible controls.

1. For `calibrate.webp`, use **Choose a photo** with the unmodified v2 sheet
   original identified by the SHA-256 above. Wait for all four markers and
   the 250 mm diagonal. Choose **Correct perspective & use scale**, then
   **Fit to screen** (59%). The corrected image is 1008 × 1346 at 0.250 mm/px.
2. For `outline.webp`, choose **Set region** and drag from (585, 319) to
   (857, 743) in viewport pixels. The rendered region starts at (343.7198,
   350.7459) and spans 463.1038 × 721.8971 working pixels. Allow automatic
   detection and cleanup to finish. Choose **Edit outline**. This is one
   unedited contour with **Tool edges · white sheet**, interior holes and
   editable curves off, default detection settings and no margin.
3. For `first.webp`, choose **Done → Add to Bin → Resize & arrange · 3 × 5**
   and **Layout**. This is the new single-pocket trace with zero extra clearance.
4. For the remaining screenshots start with the saved Wolfbox sample linked
   above in a fresh profile. Capture **Layout → Bin size** (`layout.webp`),
   then select the body pocket (`depth.webp`). From the sample's initial 3D
   view choose **Check fit** (`fit.webp`, tool outlines at 0.6 mm) and
   **Export → Save 3MF** (`export.webp`). The sample has its own adjusted
   outlines, pocket depths and colors.
5. For `fit-test.webp`, export **Tool outlines** from the same sample in
   Pocketry 1.48.2 with **Save surface fit test STL → Download STL**. The
   5 mm bands are 0.6 mm thick. The binary STL has 79,896 triangles and
   SHA-256 `865092d62f214dce6807e1f0b518003d73011b27f081ee63d2e7e3da09e83aa8`.
   Render the mesh at its original proportions in orange on a 10 mm grid
   with an orthographic camera 34° above the bed, rotating the model −12°
   around Z. Downsample from 3200 × 2000 to 1600 × 1000 and encode with
   `cwebp -metadata none -q 91`. This illustrates the exported openings.
   The settings link opens the original `fit.webp` editor capture.
6. The two `printed-bin-*.webp` images come from the matching original JPGs
   below. Encode at native dimensions with `cwebp -metadata none` at quality
   85 for photos and 89 for the browser PNGs. No new print was made.

## Original physical evidence

- `printed-bin-loaded.jpg` and `printed-bin-pocket.jpg` show the original Wolfbox
  print. Their sample counterparts and source records are in the
  [Wolfbox example](../../samples/wolfbox-mf70-airduster-kit/README.md) and
  [sample provenance manifest](../../samples/source-files.json).
- `fit-check-slicer.jpg` is the original Bambu Studio fit-check screenshot with
  **1.2 mm** model thickness. It is retained as historical evidence; current
  instructions recommend **0.6–0.8 mm**. It is not a screenshot of a current
  Pocketry control or a new slicer qualification.

When refreshing images, follow the original-photo workflow in
[CLAUDE.md](../../CLAUDE.md#photo-outline-regression-testing), record the source
hash and actual controls/settings, and update the adjacent tutorial caption.
Keep old physical evidence distinguishable from new software screenshots.
