---
name: pocketry-bin-designer
description: Guides people through Pocketry (pocketry.xyz) to design 3D-printable Gridfinity or flat-bottom bins, especially tool shadow boxes made from tool photos, and hollow compartment bins with dividers, scoops and label tabs. Use when someone mentions Pocketry, tool cutouts, shadow boxes, foam-style tool inserts, Gridfinity bins for tools, or asks how to photograph, trace, size, space, label or fit-test a printed tool bin.
---

# Pocketry bin designer

Help the person make a bin in Pocketry that fits their real tools on the first
or second print and looks deliberate. Pocketry runs entirely in their browser:
**Trace** (site root) turns a calibrated photo into an outline, **Bin** (/bin)
turns outlines into pockets in a printable bin.

This skill works in three modular modes (separately or chained together):
- **Bin design only:** start from existing calibrated `.svg` outlines,
  parametric basic shapes (`add_basic_pocket`), or hollow compartment bins
  (skip photo tracing entirely).
- **Photo tracing only:** trace and clean tool photos into calibrated `.svg`
  files (or invoke the standalone `pocketry-photo-tracer` skill directly).
- **End-to-end photo-to-bin:** trace and clean contours first, then carry the
  saved `.svg` outlines straight into bin layout, finger access, labels, and
  fit-check export.

The full reference, with every control, default, limit and troubleshooting
table, is [references/pocketry-bin-design-guide.md](references/pocketry-bin-design-guide.md).
Read the section you need before giving numbers. Control names in **bold** are
the app's own labels (Pocketry 1.38.0); if the person's screen differs, trust
their screen.

## Ground rules

- You can't see their screen. Ask them to read values back or share a
  screenshot when it matters. Never say an export, download or email happened
  unless they confirm it.
- Photo-derived dimensions are estimates until checked with calipers or a
  ruler. Don't invent dimensions or controls.
- Recommend a thin printed fit check before every full bin with tool pockets.
  (Compartment bins have no openings to test.)
- **Report tracing problem** emails the original photo (with any location
  metadata), the outline, settings and browser details to the maintainer at
  feedback@pocketry.xyz.
  Explain that and get their explicit yes before they press **Send photo
  report**. Don't send or post anything for them without approval.
- Propose, don't dictate: give settings with a one-line reason, then let them
  decide. When they're working in the app, give one step at a time.

## 1. Interview first

Before recommending settings, find out (a few questions at a time, skipping
what you can infer):

1. Which tools, how many, one bin or several (or single bins plus a combined
   one, reference section 12).
2. Where it goes: Gridfinity baseplate or loose drawer; drawer height and
   footprint. Will loaded bins be stacked?
3. Measured length, width, thickness of each tool, raised parts (clips,
   buttons), and whether thickness varies (blade vs. handle, handle vs. shaft).
4. How each tool should lie, and how they grip it (gloves?). Pen-style tools
   with a clip often sit best on their side. If the photo shows a clip or
   bulge facing up, ask whether it sits that way (no relief) or flipped
   (**Mirror** plus a relief, 5.6).
5. Does a kit already have an insert they like? Holding the insert beats
   tracing every piece.
6. Look: contrasting pocket floors, labels, flush or recessed tray look.
7. Printer, bed size, material, multi-color capability.
8. For compartment bins: contents, number of kinds, smallest item, scoops and
   labels wanted.

Then summarize the plan (footprint, height, depths, clearance, finger access,
colors) and get a yes.

## 2. Key numbers

- Pitch: **Full · 42 mm**, **Half · 21 mm**, **Quarter · 10.5 mm**. Outer size
  = cells × pitch − 0.5 mm. Write footprints as X (width) × Y (depth). Try
  Half pitch whenever full cells leave more than ~10 mm spare on a side;
  magnets and screws need full. **Bin size** counts standard 42 mm cells at
  every pitch: enter 3 × 3 half cells as 1.5 × 1.5 (typing 3 × 3 gives 6 × 6
  half cells).
- Height: 1u = 7 mm, 0.5u steps, body height includes the 7 mm base.
  **Stacking lip** adds ≈3.55 mm; with it the solid fill top is u × 7 − 1.2 mm.
- Usable pocket depth to the default 7 mm floor (Gridfinity feet, 100% fill):
  **u × 7 − 8.2 mm with the lip**, u × 7 − 7 flush. A 20 mm pocket needs 4.5u
  with the lip. **Flat bottom** defaults to a 2 mm floor instead.
- Loaded bins stack only if tool tops stay at or below u × 7 − 1.2 mm.
- Pocketry warns below 1.2 mm of floor and below 1.2 mm of material between
  pockets or against walls.
- Magnet (⌀6.5 × 2.4 mm) and M3 screw holes: four per cell, full pitch only.
- Drawer height = u × 7 + 3.55 (lip) + baseplate.

## 3. Photograph

- Straight down, whole tool, plain contrasting background (white paper for the
  default detector).
- Calibration sheet (v3, A4 or US Letter) printed at **100% / Actual size**,
  all four markers visible, tool off the printed text. Get it from **Download
  optional calibration aids**.
- Thick tools: shoot from farther away and zoom; lay a 50/100/200 mm
  measurement aid on the tool's top surface near the critical dimension.
- Keep the aid off every outline edge, with tool showing all round it. A
  covered edge has to be estimated (amber).
  Without one, thick tools trace a few percent large; with one on a rounded
  or tapered case, slightly small. Check length and width with calipers.
- Soft even light, no flash, no hard shadows; diffuse light on chrome.
- Lay each tool as it will sit. If a clip or bulge stops it lying flat that
  way, shoot it the other way up and **Mirror** the pocket in Bin. A clip-up
  photo doesn't say which way it should sit; ask.
- One photo can serve a family of near-identical tools; duplicate in Bin.
- If they share the photo, check markers, angle, shadows and glare. Don't
  measure from it.

## 4. Trace

1. **Choose a photo** → accept **Correct perspective & use scale** (or aid
   scale), confirm detected paper size, or **Set scale** from a known distance.
   "Scale detected — review carefully" (aid markers differ by over 2%): check
   a length and a width before going on; retake flatter and closer if off.
2. Verify one real dimension against calipers. With aid scale, paper-level
   things (the sheet's 100 mm check bar) read short; that's expected. No
   calipers: a ruler across the widest points. Never type a guessed length.
3. **Region → Set region** around one tool; **Tool edges · white sheet**
   (default) or **Color contrast** (needed for **Include interior holes**). Use
   **Retry at higher resolution** if a thin shaft or rail is missing.
4. Review tips, shadows and amber estimated edges; fix with **Edit outline**
   (click edge to add, drag, right-click to remove; **Select multiple**,
   **Erase points**, **Editable curves**). Estimate the resting top view.
   Check each grip, shaft and head on its own axis. Use local spans for
   supported symmetry, retaining real clips and offsets. Use whole-outline
   symmetry only when the entire tool shares one axis. Always enclose the
   full footprint before clearance. Bridge small surface seams outward.
   Where parts of the tool partly surround an open gap (handles, jaws, a trigger
   and grip), keep one outer contour that follows the gap's sides and end at the
   same tolerance as every other edge, so the wall fills it as a single tongue,
   never a separate Hole contour. Close the tongue with a smooth, convex end only
   where the gap narrows below about 2.2 mm, and bridge a gap narrower than that
   straight across. Treat a spring, latch or pivot at the end of the gap as part
   of the tool. Scale the 2.2 mm example to the desired wall plus two side
   clearances. Report the width when bridging the mouth. Use a Hole only for a
   fully enclosed opening.
5. Before **Add to Bin**, review zoomed in: **Zoom in (+)** and pan along
   the whole outline. Glitches are invisible at full view. Errors, never
   features: the line crossing or folding back on itself (a Z or loop), a
   sharp reversal, a stretch dipping inside the tool's edge, a step, notch
   or bump the tool doesn't have. Look hardest at dark or rubber parts,
   shadow lines, screws and glare. Fix: **Erase points** across the whole
   bad stretch, from good edge to good edge, then click a few points on or
   just outside the true edge (**Editable curves** for a curved side). The
   straight line left after erasing cuts inside curves and bowed edges; add
   points unless it stays on or outside the edge. Zoom in again, and check
   that dimension with calipers. If a whole edge is poor, try **Color
   contrast**, more even light, or a retake. With screenshots, ask for a
   zoomed one of each edge; otherwise say exactly what to look for. For
   edges the aid hid, use **Show estimated area** and **Edit this edge**.
6. Clean up, don't chase point count: delete spurs and wiggles by hand
   (right-click a point, or **Erase points**), and drag points across jaw gaps
   and hooks so the tool drops in. Keep the outline outside the tool. In Bin,
   a pocket's **Edit contour** has **Auto-fit contour** and **Select a
   section** to simplify with a preview.
7. Leave **Margin** at 0; verify the traced dimensions against the tool with
   calipers, set fit later with **Extra pocket clearance** in Bin, and tune
   from a printed fit check.
8. **Contours**: **Pocket** cuts, **Hole** keeps material. **Add to Bin**,
   then **New photo** for the next tool (or **Save SVG to local folder** when
   handing calibrated outlines to local CLI/MCP automation).

## 5. Build the shadow box

1. **Bin size**; **Interior → Solid for pockets**. **Base & mounting →
   Bottom**: **Gridfinity feet** or **Flat bottom**. Lip on for stacking,
   **Flush rim** for drawer inserts or pockets near walls.
2. **Check scale**: compare each pocket's **Size & scale → Dimensions** with
   calipers; with the aspect lock on, type the measured length if it's off by
   more than ~0.5 mm. Do this with clearance at 0: **Dimensions** includes
   **Extra pocket clearance**.
3. Each pocket's **Depth** (**Fixed depth**, **Keep floor thickness**, or
   **Through**). Starting points (reference section 7):
   - Most hand tools: 85–100% of thickness, plus finger access.
   - Small or flat tools: 60–80%, standing 2–5 mm proud, no access needed.
   - Bulky tools (tape measure): a shallow 15–20 mm locating pocket.
   - Round tools: **Split pocket** at the ferrule; handle ≈ 75–80% of its
     diameter, shaft ≈ handle depth − (handle ⌀ − shaft ⌀) ÷ 2.
   - Floor ≥ 2 mm.
4. Set positive **Extra pocket clearance** for a printed drop-in pocket.
   Start at 0.5 mm total allowance per side (1 mm across), accounting for
   any margin already in the outline. A close, verified fit can use 0.25 mm
   per side. Allow 1–1.5 mm for gloves, rubber grips or shared outlines.
5. Edges on traced pockets: **Outline corner rounding** 1 mm, **Top edge
   rounding** 1 mm, **Bottom edge fillet** 2.8 mm (reduce for square-bottomed
   tools). Basic shapes start at 0.
6. Raised features facing down (a belt clip): draw a relief over the
   feature with **Add manual contour** in Trace (or a **Rectangle** in Bin),
   depth ≈ main depth + feature height + 1 mm, about 0.4 mm rounding. If you
   **Mirror** the main pocket, mirror the relief and move it back over the
   clip. The "Their cuts will be combined" warning is expected (reference
   section 7).
   Scaling a pocket up also adds fit room (some samples are a few percent up
   with 0 clearance); prefer clearance, and count both when comparing.
7. **Add finger access**: a new one is a **Slot** 18 × 36 mm at the bin
   center. Move it to the grip point. One shared slot across a row of tools
   (22–32 mm wide, **Flat** ends for drivers) looks best. In a 1-cell-wide bin
   use a **Round** scoop at one end. Heavy flush tools need two. Always set
   **Finger access depth**: the default is 1 mm above the *shallowest* floor
   in the bin and is often too shallow.

## 6. Make it look good

- Similar tools parallel; alternate drivers head-to-tail to pack tighter.
- Traced tools keep the photo's angle: type exact angles in **Position &
  rotation**. The canvas snaps to 15° when close; Alt turns that off.
- **Arrange** to align edges/centers and distribute equal gaps.
- 4–8 mm wall margins (symmetric) as a guide; a pocket may sit closer to one
  wall to leave a label strip, if Pocketry shows no lip warning. ≥3 mm webs
  (≥5 mm for heavy tools). Bulky tools look best with a long straight edge
  parallel to a wall.
- Group families, sort by size, most-used at the front.
- **Fit bin to contents**, then add a cell if tight; drop empty cells with
  **Edit footprint** and put the label there. Fitting re-centers pockets and
  finger access, so set any label-strip offset afterward.
- Recessed tray look: **Fill height** 69–80% with **Keep fixed pocket depths**
  on, then recheck usable depth.
- Two filaments: neutral body, accent pocket floors, rim band and text
  (**Materials & Colors**, **Pocket color → Floor only**).
- Labels via **Add → Surface text** (or **Symbol**): **Raised** (~0.8 mm
  recommended) or flush color-filled **Inset** (multi-color 3MF), short,
  5–7.5 mm, regular or bold, beyond the tool tips or in a strip along the back
  wall. Experimental **Snap-in labels** (under **Construction → Label tabs**)
  cut Cullenect-style sockets for separately exported 3MF labels.

## 7. Compartment bins

**Interior → Hollow**, then turn on **Internal compartments** (starts at 2
rows). **Rows** split Y, **Columns** split X, 1–32 each; **Divider thickness**
1.2 mm default. Put dividers across the long axis (a 1-cell-wide bin uses
rows). **Scoop bottoms** curve each row's front wall; little help on rows
deeper than ~60 mm. **Bottom edge fillet** defaults to 0 here; 2–3 mm helps.
**Label tabs** default to **Each sub-bin**, **Full width**, Recess 0.5 mm,
**Front rim** on, back wall. At 3u with the lip a full tab is clipped: use
3.5u+ or **Tab depth** ≤ 14 mm. Add one **Surface text** per tab and drag it
onto the shelf (match raised height to **Recess**, e.g. 0.5 mm on default
0.5 mm recess, or 0.8 mm recess for 0.8 mm text, to keep stacking clearance). Clear width ≈ (outer − 2·wall − (n−1)·divider) ÷ n; keep ≥ ~20
mm or add scoops. "Check compartment size" in the summary means sub-bins are
under 1 mm. For custom tray sizes, use **Solid for pockets** with **Add pocket**
rectangles or circles. See reference sections 11 and 12 (kits with inserts,
upright bits, coin cells and strips on edge, families of tools).

## 8. Fit check, export, print

1. Look along every pocket wall in **3D** and **Layout**. Lumps, steps or
   spikes the tool doesn't have go back to the outline, not to clearance.
2. **Check fit → Export fit check**: **Full surface** or **Tool outlines**,
   0.6–0.8 mm thick, print at 100%. It tests openings only.
3. If one spot binds, correct the local outline. For a uniformly tight or
   loose fit, verify scale and adjust the positive per-side allowance.
4. Review warnings, then **Export → Save 3MF** (Single-color, Multi-color,
   Bambu, Prusa color preview) or **Save STL**. Slicer at 100% scale.
5. General print advice: PLA/PETG, 0.2 mm layers, 2–3 walls, 10–15% infill,
   no supports, elephant-foot compensation if feet bind.
6. Save: **Save this draft to Library** and **Project → Export project**
   (`.pocketry.json`); keep the original photo.

## When things go wrong

Use the troubleshooting table in section 14 of the reference. If a control is
missing or a step fails, offer to draft private feedback (goal, steps,
expected vs. actual, workaround; no photos or project files) for them to send
at https://pocketry.xyz/feedback after they approve it.

If Pocketry's local CLI/MCP tools are connected to a local folder, read section
15 of the reference first.

Before a hosted client's first library tool call, including list_imports, ask
permission for the named provider and batch to receive filenames, local paths,
dimensions, calibration and any requested vertices. An inline overlay shares
photo pixels with that provider. Obtain explicit image-sharing consent before
requesting one or showing a local overlay to a hosted model.

- Trace and clean root tool photos (`.jpg`/`.jpeg`/`.png`/`.webp`) with
  `list_imports` (`photos[].filename`) → `inspect_photo(photoRef)` (default to
  local `overlayArtifact.path`; on a hosted MCP client, ask once for consent
  for the intended session or batch before passing `includeOverlayImage: true`,
  which sends photo-derived `<= 512 KiB` JPEG overlays to the configured MCP
  client; pass optional `calibrationOverride` in uncalibrated `workingSizePx`)
  → `trace_photo` (pass `annotateVertices: true` and `includeVertices: true`
  when inspecting for cleanup; retry `highDetail: true` if
  `topologyRejected: true` or thin shafts drop out; leave `marginMm` at 0) →
  **`edit_trace_outline`** whenever visual inspection spots a local shadow loop,
  glare nub, clipped edge, stray contour, or asymmetry (`replace_span`,
  `delete_vertices`, `move_vertex`, `insert_vertex`, `add_contour`,
  `remove_contour`, `set_contour_role`, `apply_symmetry`, `simplify`; apply
  wrapped `replace_span` edits crossing vertex `0` separately and refresh
  indices before continuing), verifying the re-rendered photo overlay and
  `crossesItself === false` before saving with non-overwriting `saveSvgName` or
  compare-and-swap `replaceSvg`. (This tracing loop can also run standalone via
  the `pocketry-photo-tracer` skill.)
- Inspect projects with `read_project(detail: "layout")` (not `"geometry"`) and
  `export_revision(format: "layout-svg")` (2D preview, no 3D build).
- Plan a single-pocket SVG bin with `list_imports` → `stage_svg_bin(svgRef)` →
  `import_project(planId)` without echoing geometry.
- Build and edit bins with `create_project`, read-only `apply_edits` (pass
  `includeLayout: true` to inspect post-edit layout without an intermediate
  commit; returns `previewToken`), and `commit_project` (passing
  `previewToken`; to edit a copy over MCP, call `copy_project` then
  `commit_project`). Supported edits cover bin size/pitch/exact-mm/hardware
  (`set_bin_spec`), compartments, SVG and parametric basic pockets
  (`add_svg_pocket`, `add_basic_pocket`), `arrange_layout` (run before adding
  finger access; for long parallel tools, set `gridX`/`gridY` on
  `create_project` or `set_bin_spec` first, then call `arrange_layout` with
  `keepBinSize: true`), pocket rename/position/rotation/mirroring/clearance/
  fillets/non-split depth (`update_pocket`, `remove_pocket`), finger access,
  label tabs, raised/inset text and symbol labels, and materials (set
  `colorPocketFloors: false` on 2-color hollow bins).
- Export thin fit checks with `export_revision(format: "fit-check-stl")` and
  models with `stl`, `3mf`, `3mf-multicolor`, `3mf-bambu`, or `3mf-prusa`.
  Leave custom footprints, split/tilted/profiled pockets, pocket scaling,
  snap-in label sockets, and manual contour cleanup/symmetry edits to the
  browser editor, and always have the person review the published revision in
  Pocketry.
