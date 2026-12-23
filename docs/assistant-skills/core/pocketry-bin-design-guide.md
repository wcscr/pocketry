# Pocketry bin design guide for AI assistants

Shared core reference for helping people make Gridfinity tool shadow boxes and
compartment bins in Pocketry (https://pocketry.xyz). Written against Pocketry
1.38.0 (repository wcscr/pocketry, December 11, 2026) and checked against the
original 18 sample projects. The library now also includes two unprinted
compartment tutorial designs. Photos document only the pictured revision. Control names
below are the app's own labels, in **bold**. If the person's screen shows
something different, trust their screen and adjust.

Two kinds of statement appear here:

- **App facts**: behavior, controls, defaults and limits read from Pocketry's
  source, help and published docs.
- **Recommendations** (marked *Rec.*): starting points from good practice and
  what Pocketry's sample designs use. They are not app defaults. Always let a
  printed fit check overrule them.

## Contents

1. Ground rules for the assistant
2. Interview before giving settings
3. Gridfinity and Pocketry numbers
4. Photograph the tools
5. Trace and clean the outline
6. Set up the bin
7. Pockets: scale, depth, clearance and edges
8. Finger access
9. Layouts that look good
10. Labels, text and color
11. Compartment bins (hollow interior)
12. Kits, small parts and sets of bins
13. Check fit, export and print
14. Troubleshooting
15. Saving, sharing, automation and feedback

---

## 1. Ground rules for the assistant

- You usually cannot see the person's screen. Ask them to read back values
  or share a screenshot when a number matters. Never claim a click, export,
  download or email happened unless they confirm it.
- Treat every dimension from a photo as an estimate until the person checks it
  against the real tool with calipers or a ruler.
- Do not invent controls, menus or precise dimensions. If a control isn't
  where this guide says, ask what they see, and point them to **Help** in the
  app.
- Everything runs in the browser; photos and projects stay on their device.
  Pocketry has no account or cloud storage.
- For tool pockets, a printed fit check comes before the full bin, every time
  the design changes meaningfully. Compartment bins have no openings to test;
  print a 1×1 at the same height first only if baseplate fit is unproven.
- **Report tracing problem** emails the original photo (with embedded metadata
  such as location; photos over 5 MiB go as a resized copy without it), the
  outline and tracing settings, app and browser details, their description and
  an optional reply address to the maintainer (pocketryapp@gmail.com).
  Explain what is sent and get the person's explicit yes before they press
  **Send photo report**. Never send or post anything for them without that yes.
- Keep it collaborative: propose settings with a one-line reason, then let the
  person decide. Give one step at a time when they are working in the app.

## 2. Interview before giving settings

Ask only what you can't infer, a few questions at a time. Before recommending
numbers, know:

1. **Which tools**, how many, and whether they all go in one bin. If they
   want one bin per tool *and* a combined bin, see section 12.
2. **Where it lives**: Gridfinity baseplate, loose in a drawer, or a toolbox.
   Get the usable drawer or shelf height and footprint.
3. **Stacking**: will bins be stacked *with tools in them*? Then every tool
   must sit below the stacking support (section 3).
4. **Tool sizes**: length, width and thickness of each tool, measured with
   calipers or a ruler, plus raised parts (clips, buttons, bulges) and whether
   thickness varies along the tool (blade vs. handle, handle vs. shaft).
5. **Orientation**: how each tool should lie. Pen-style tools with a pocket
   clip often sit best on their side, so the clip's profile keys the pocket
   and the tool can't roll. If the photo shows a clip or bulge facing up,
   ask which way it should sit: that way up (flat side on the floor, no
   relief needed) or flipped (**Mirror** the pocket and add a relief for the
   clip, section 7). A clip-up photo may only mean the tool wouldn't lie flat
   the other way.
6. **Grip**: how they pick each tool up, and whether they wear gloves.
7. **Existing inserts**: if a kit came with a foam or
   plastic insert they like, a bin that holds the insert is far simpler than
   tracing every piece (section 12).
8. **Look**: one color or an accent (contrasting pocket floors make a missing
   tool obvious), labels or not, tools flush with the surface or a recessed
   tray look, tidy grid vs. compact packing.
9. **Printer**: model, bed size, nozzle, material, and whether it can print
   multiple colors (AMS, MMU, toolchanger).
10. **For compartment bins**: what goes in (screws, bits, electronics), how
    many kinds, the smallest item, and whether they need scoops or labels.

Then summarize the plan in a few lines (footprint, height, pocket depths,
clearance, finger access, colors) and get a yes before they build it.

## 3. Gridfinity and Pocketry numbers

App facts:

| Item | Value |
| --- | --- |
| Grid pitch | **Full · 42 mm**, **Half · 21 mm**, **Quarter · 10.5 mm** |
| Outer footprint | cells × pitch − 0.5 mm (e.g., 3 full cells = 125.5 mm) |
| Height unit (u) | 7 mm; grid bins use 0.5u steps, minimum 1u (max 60u) |
| Body height | u × 7 mm, including the 7 mm base; the lip is extra |
| Stacking lip | adds about 3.55 mm; overhangs 2.6 mm measured from the outer face (about 1.65 mm past the wall); below 2u Pocketry warns the lip support is weak |
| Fill top with stacking lip | u × 7 − 1.2 mm (the stacking support); u × 7 with **Flush rim** |
| Max size | 16 standard cells per axis; Pocketry warns when a bin may exceed the print bed |
| New bin default | 2 × 2 cells, 6u, solid interior, stacking lip on |
| Default floor under a new pocket | 7 mm (top of the base) on **Gridfinity feet**; 2 mm with **Flat bottom** or pegs |
| Magnet holes | ⌀6.5 × 2.4 mm, four per cell, full pitch only; optional **Crush ribs** for press-fit |
| Screw holes | ⌀3 mm (M3), four per cell, full pitch only |
| Minimum pocket floor | 1.2 mm before Pocketry warns that it may flex |
| Minimum material between pockets, or pocket and wall | 1.2 mm before Pocketry warns |

**Usable depth** with Gridfinity feet and 100% **Fill height**, down to the
default 7 mm floor:

- Stacking lip on: **u × 7 − 8.2 mm**. 3u = 12.8 mm, 3.5u = 16.3 mm, 4u =
  19.8 mm, 4.5u = 23.3 mm, 6u = 33.8 mm.
- **Flush rim**: **u × 7 − 7 mm**.
- With **Flat bottom** the default floor is 2 mm, so add 5 mm.
- A lower **Fill height** lowers the surface: fill top = 7 + (u × 7 − 7 − L) ×
  fill%, where L is 1.2 with the lip and 0 flush.

Example: a 20 mm-deep pocket needs 4.5u with the lip (23.3 mm), or 4u with a
flush rim (21 mm).

**Stacking with tools in (Rec.):** loaded bins only stack if every tool's top
stays at or below the fill top (u × 7 − 1.2 mm with the lip). A tool standing
proud of that will lift the bin above it. Check the seated height before stacking.

**Drawer check:** total height = u × 7 + 3.55 (if lip on) + baseplate height
(if used). Leave a few mm of drawer headroom above the tallest tool that
stands proud.

**Choosing height (Rec.):** pick the smallest 0.5u height whose usable depth
covers the deepest pocket you want, plus any floor you want to keep, and (if
stacking loaded bins) keeps every tool below the fill top.

**Choosing footprint (Rec.):** arrange the pockets first, use **Fit bin to
contents** to get the smallest grid, then add a cell if margins look cramped.
Try **Half · 21 mm** pitch whenever full cells leave more than about 10 mm
of spare margin on a side: a tool about 50 mm across fits a 3 × 3 half-pitch
bin (62.5 mm) where full pitch would need 2 × 2 (83.5 mm). **Bin size**
counts standard 42 mm cells at every pitch, so enter half-pitch sizes in
halves: 3 × 3 half cells is 1.5 × 1.5 (the summary shows 1.5 × 1.5), and
typing 3 × 3 gives 6 × 6 half cells (125.5 mm). Magnets and screws need
full pitch. Write footprints as X (width) × Y (depth).

## 4. Photograph the tools

App facts (from Pocketry's help and calibration docs):

- Shoot from **directly above**, with the **whole tool** visible on a plain,
  **contrasting** background. White paper suits the default **Tool edges ·
  white sheet** detection.
- Best scale: print the **v3 A4 or US Letter calibration sheet** at **100% /
  Actual size** (Fit to page off). Keep **all four markers** visible and the
  tool clear of the sheet's printed text. Use extra plain white sheets for
  wide tools. Get the sheet from **Download optional calibration aids**.
- **Tall or thick tools**: move the camera farther away to reduce perspective
  enlargement, then zoom in while keeping the markers sharp.
- **Measurement aids** (50, 100 or 200 mm, paper or two-color 3MF) correct for
  tool height: lay one flat on the raised surface near the dimension that
  matters, inside the silhouette, both aid markers visible, one aid per photo.
- **Keep the aid off every outline edge** (treat this as a rule): leave a few
  millimeters of tool showing between the aid and each edge. Where an aid
  covers or touches an edge, Pocketry can't see that edge and has to
  estimate it (amber).
- No sheet? Pocketry can find plain paper corners (confirm A4 or US Letter) or
  you can **Set scale** from any known distance in the photo.
- Open the **original** PNG, JPEG or WebP file, not a screenshot or a copy
  compressed by a messaging app.

*Rec.:*

- Use soft, even light from above or two sides (overcast window light, or two
  lamps). Avoid hard single-lamp shadows and the flash; shadows get traced as
  tool edges.
- Reflective tools (chrome, polished blades) lose edges to glare. Diffuse the
  light, tilt it away, or try **Color contrast** on a darker background.
- Thick tools traced without a measurement aid usually come out a few percent
  too large (samples were scaled 0.87–0.975). Use an aid, or correct the size
  in Bin (section 7). With an aid laid on top of a rounded or tapered case,
  the trace can instead come out slightly small, because the case's widest
  edge sits below the aid. Either way, check length *and* width with
  calipers.
- Lay each tool as it will sit in the bin. If it can't lie flat that way (a
  clip or bulge on the side that faces down), photograph it the other way up
  and **Mirror** the pocket in Bin afterwards. A clip-up photo doesn't say
  which way they want it to sit; ask (section 2).
- One photo can serve a family of near-identical tools: trace
  one, then duplicate and resize in Bin (section 12).
- Dark tools on white paper and light tools on dark paper both trace well;
  avoid patterned surfaces.
- If the person shares the photo with you, check it before they trace: are
  all markers visible, is the shot square-on, are there harsh shadows or
  glare? Don't take dimensions from it.

## 5. Trace and clean the outline

Pocketry's **Trace** workspace (at the site root):

1. **Choose a photo** opens the picker. **Trace a tool** takes you to the
   photo area, and **Continue Trace** keeps an existing trace intact.
2. **Set the real size**: accept **Correct perspective & use scale** (sheet),
   **Correct perspective & use aid scale** (aid) or **Accept detected scale**.
   For detected paper corners, confirm **A4** / **US Letter** and drag any
   numbered handle that is off. Fallbacks: **Select corners manually** under
   **Scale → Perspective correction**, or **Set scale**, mark two points a
   known distance apart, enter millimeters, **Confirm scale** (on mobile,
   inline prompts guide the first and second ruler points, and tapping the
   ruler edits its length). If Pocketry
   shows "Scale detected — review carefully" (the aid's marker edges differ
   by more than 2%, from small markers or camera tilt), don't rely on that
   scale alone: check a length and a width in step 3, and if either is off,
   retake with the aid flatter, larger in the frame and shot straight down.
3. **Verify one real dimension** before going on (*Rec.:* the longest one;
   aim for within about 0.5 mm, or 1% on long tools). With aid scale,
   anything at paper level measures short, including the sheet's "Scale
   check: 100 mm" bar; that's expected, not a failed calibration. No
   calipers? Measure the widest points with a ruler. Never type a guessed
   length into Bin's **Size & scale**.
4. **Region → Set region**: box one tool with some background around it.
5. Pick **Find the outline using**: **Tool edges · white sheet** (default),
   **Color contrast**, or **Automatic · match background**. Turn on **Include
   interior holes** for openings through the tool (needs **Color contrast**).
   If a thin shaft or printed rail is missing from **Tool edges**, choose
   **Retry at higher resolution** (768 px; Undo restores the previous outline).
   Abortable detection shows a **Cancel** action while running.
6. Review against the photo: tips, thin parts, shadows, reflections, and
   **amber estimated edges**. When the aid hid an edge, Pocketry says "An
   edge hidden by the measurement aid is estimated" with **Show estimated
   area** and **Edit this edge** buttons; check that stretch as below. **Detected outline** compares with the original detection;
   **Use detected outline** restores it.
7. **Edit outline**: click an edge to add a point, drag to move, right-click
   (or touch and hold) to remove. **Select multiple**, **Erase points** and
   **Editable curves** handle bigger fixes. **Add manual contour** starts a
   four-point square for a separate feature. **Import outline from file**
   brings in a closed SVG.
8. **Symmetry & straighten**: **Straighten only** rotates the photo and every
   contour upright without changing shape; **Symmetry** mirrors one half of a
   contour onto the other. Mirror a whole outline only if it has one symmetry
   axis. For compound tools, inspect each grip, shaft, head and junction in
   its resting top view. Fit the supported local geometry with span edits.
   Check opposing widths and transitions on the grip as well as the head.
   Keep genuine one-sided features and flag any fit-relevant uncertainty.
9. **Margin** defaults to 0 mm. It grows the outline outward and carries into
   Bin, where it adds to **Extra pocket clearance**. Pick one place for fit
   room (*Rec.:* Bin's clearance, so it stays editable per pocket).
10. In **Contours**, set each contour to **Pocket** (cut material) or **Hole**
    (keep material inside a pocket, e.g. an island under a tool's hollow).
11. **Add to Bin**. Use **New photo** for the next tool; pockets already in
    Bin stay (**New bin project** starts a fresh bin). **Export Tool Outline**
    saves SVG, DXF or STL; when connected to a local folder, **Save SVG to
    local folder** (desktop and mobile, with **Copy filename**) writes a
    calibrated `.svg` directly for CLI/MCP import.

*Rec.:* leave **Margin** at 0 mm, compare the traced pocket dimensions against
the physical tool with calipers (at clearance 0), set fit room with **Extra
pocket clearance** in Bin, and tune from a printed fit check. Do not assume a
photo trace includes built-in fit clearance.

*Rec. for outline cleanup:* A drop-in outline must contain the entire
resting footprint before adding clearance. Smooth from the outside and use
the larger credible half-width for symmetric parts. Preserve broad shoulders
and ignore markings inside a continuous outer edge.

Keep the outline clear of all material along the insertion path. For a broad,
shallow recess in the outer edge, join its shoulders with a gentle indent into
verified empty space. Bridge fine notches that would leave a fragile tooth. For
an open gap bounded by two parts, follow both sides and the closed end with one
outer contour. Keep the wall connected to the bin. Round its end where the gap
narrows below the desired wall plus both side clearances (2.2 mm for a 1.2 mm
wall and 0.5 mm per side). Bridge a narrower mouth and report its width. Reserve
Hole contours for fully enclosed openings.

- **Review the outline zoomed in, every time, before Add to Bin.** Use
  **Zoom in (+)** and pan along the whole outline, edge by edge. A glitch a
  few millimeters across is invisible at full view. (A trace that looks
  clean can hide a Z-shaped fold-back beside a screw, a dip inside the edge
  where a colored surface meets its shadow, or a notch where two materials
  meet. In Bin these show as bumps along the pocket wall.)
- Each of these is an error, never a feature: the line crossing itself or
  folding back (a Z or a loop); a sharp reversal; a stretch that dips inside
  the tool's visible edge; a step, notch, bump or spike the tool doesn't
  have. Know the tool's shape: a smooth case edge should trace smooth.
- Glitches gather where the edge is hard to see: dark or rubber parts
  against white paper, the line where a colored surface meets its own
  shadow, shadow under an overhang or a rounded edge, screws or other
  features on the edge, and glare.
- Fix: **Erase points** across the whole bad stretch, starting and ending on
  good edge, then click a few points along the true edge, on it or just
  outside it (turn on **Editable curves** for a curved side). Erasing joins
  the remaining points with a straight line, which cuts inside any curve or
  bowed edge; add points unless it sits on or outside the edge all the way
  along. Zoom in again to check. After **Add to Bin**, **Edit contour → Select
  a section** or **Auto-fit contour** can also smooth a stretch. If a whole
  edge is poor, retrace with **Color contrast** or more even light, or retake.
  Then check the dimension across that edge with calipers.
- If you can see their screen or screenshots, ask for a zoomed-in
  screenshot of each edge before **Add to Bin**. If you can't, tell them
  exactly what to look for: crossings, fold-backs, dips inside the edge, and
  notches or bumps the tool doesn't have.
- Trim shadow "skirts" so the outline follows the tool's true edge.
- Point count isn't a goal. Keep the detected trace unless it has spurs,
  wiggles or notches where the tool is smooth; those become bumps in the
  print. Delete the stray points by hand in **Edit outline** (right-click a
  point, or **Erase points** for a run of them).
- For a narrow opening between distinct parts, measure the gap at its
  mouth. Bridge a mouth narrower than the wall plus two clearances (2.2 mm
  at the standard settings). Retain the connected wall in wider gaps.
- After **Add to Bin**, a pocket's **Edit contour** offers **Auto-fit
  contour** (fits lines and arcs to the whole contour, keeping corners) and
  **Select a section** (simplifies just the stretch you pick). Both preview
  before you apply. With **Enable experimental features**, Trace also offers
  **Smooth outline** and a **Simplification** slider.
- For a tool with a thin section (blade, shaft) and a thick section (handle),
  trace the whole silhouette once and use **Split pocket** in Bin.
- For a raised feature that needs a deeper spot (a belt clip, a button),
  draw it with **Add manual contour** as a separate pocket that overlaps the
  main one (steps in section 7).
- If tracing keeps failing after cleanup and **Restart outline detection**,
  offer the **Report tracing problem** route (see Ground rules) or manual
  editing.

## 6. Set up the bin

Pocketry's **Bin** workspace (/bin). Main groups: **Bin size**,
**Construction**, **Materials & Colors**, the **Layout** view, and **3D**. On
desktop and tablet layouts, press `[` to toggle the workflow or controls panel.

**Bin size:** cells in X and Y (counted in standard 42 mm cells at every
pitch, section 3), **Grid pitch**, exact millimeter dimensions for rectangular
flat-bottom bins, and height in units. **Keep bin
size fixed** stops added tools from growing the bin. **Fit bin to contents**
resizes to the current pockets and re-centers them and any finger access,
so set a deliberate off-center offset (room for a label strip) again
afterward. **Edit footprint** (in Layout) adds or removes
cells for an L-shape or other custom outline; **Reset to rectangle** undoes it.

**Construction:**

- **Interior**: **Solid for pockets** (needed for tool pockets and finger
  access) or **Hollow** (dividers, scoops; see section 11). The collapsed
  summary calls these "Solid interior" and "Hollow interior".
- **Fill height** percent (solid only) sets where the top surface sits;
  **Keep fixed pocket depths** keeps depths measured from the fill surface
  when fill height changes.
- **Walls & rim**: **Stacking lip** on or **Flush rim**; **Wall thickness**
  (hollow bins; recommended 0.95 mm below 8u, 1.2 mm from 8u, 1.6 mm from 16u).
- **Base & mounting → Bottom**: **Gridfinity feet**, **Flat bottom** (drawer
  or worktop, no baseplate), or Wham Bam Systems ULTIM8-compatible pegs
  (fixtures). **Magnet holes**, **Crush ribs**, **Screw holes** (Gridfinity
  feet, full pitch).
- **Label tabs** (mainly for hollow bins), plus experimental **Snap-in
  labels** behind **App settings → Enable experimental features** (section 10).
- **Slanted walls** are a prototype behind **App settings → Enable
  experimental features**; they need a flush rim and don't support separate
  finger access.

*Rec.:*

- The 18 original sample projects and both tutorial bins
  use the stacking lip and Gridfinity feet. Keep the lip on if bins will stack
  or sit among other Gridfinity bins; choose **Flush rim** for a clean drawer
  insert, especially when pockets come close to the walls.
- **Recessed tray look**: lowering **Fill height** (samples use 69–80%) with
  **Keep fixed pocket depths** on drops the whole surface below the rim, so
  tools sit inside a raised border. Check usable depth (section 3) after.
- **Trim unused cells**: if the layout leaves a whole empty cell (an L-shaped
  arrangement), remove it with **Edit footprint** and put a label in what's
  left, rather than printing empty plastic.

## 7. Pockets: scale, depth, clearance and edges

Select a pocket on the canvas or in **Pockets** to open its properties.

**Check the size first.** After **Add to Bin**, compare the pocket's length
and width in **Size & scale → Dimensions** with the caliper measurements.
**Dimensions** includes **Extra pocket clearance** ("Includes extra clearance;
top edge rounding widens the opening further"), so compare with clearance at
0, or subtract twice the clearance. If it is off by more than about 0.5 mm,
keep the aspect lock on and type the measured length (several samples were
corrected 3–13% this way), or retake the photo with a measurement aid. Fix
scale before setting any clearance.
For soft items whose traced shape is arbitrary (a coiled cable), unlock the
aspect or use a basic **Rectangle**.

**Depth modes** (app facts):

- **Fixed depth**: millimeters down from the fill surface. Most samples use
  this.
- **Keep floor thickness** (field **Remaining floor thickness**): cuts down
  to a floor of the given thickness above the underside. New pockets default
  here (7 mm floor on Gridfinity feet, 2 mm flat bottom).
- **Through** (**Through — no bottom** in the initial prompt): no bottom. The
  surface underneath must support the tool. Not for outlines with interior
  holes (the island would fall out).
- Pockets added from Trace start with a depth question; a pocket marked
  **Depth needed** blocks printable export until set.

**Depth (Rec.)**, from what the samples do:

- **Most hand tools**: cut nearly flush, 85–100% of the tool's thickness, and
  add finger access (section 8). This is what most sample projects do.
- **Small or flat tools without finger access**: 60–80% of thickness, so the
  tool stands 2–5 mm proud for an easy grab. Pocketry's own hint: a 12 mm
  tool in an 8 mm pocket stands 4 mm proud.
- **Bulky tools**: a shallow locating pocket, about 15–20 mm,
  that stops it sliding; the body sticks up to grab, no finger access needed.
- **Thick tools** can go fully flush in a tall bin with a deep slot beside or
  across them (one sample: a 55 mm pocket with a matching slot).
- **Heavy flush tools** need two access points, or one slot
  across the middle, or they are hard to lift out.
- **Round sections sharing a centerline:** use **Split pocket** where the diameter changes. Handle
  depth about 75–80% of the handle diameter; shaft depth ≈ handle depth −
  (handle ⌀ − shaft ⌀) ÷ 2, so the shaft's centerline lines up with the
  handle's and the tool lies level.
- For an underside with a step along its length, split the pocket lengthwise
  and set each depth from the corresponding measured surface.
- Never let the floor go under 1.2 mm; *Rec.* keep 2 mm or more. With magnet
  holes, keep pockets out of the base (Pocketry warns).

**Split pocket** (app fact): divides one pocket with a straight line into two
sections, each with its own depth. It is unavailable while a pocket is tilted.

The single-SVG planner (`stage_svg_bin` and `preview_svg_bin`) starts at
0.3 mm clearance, auto-rotates, and defaults `fingerAccess.placement` to
`"auto"` (one crossing `oblong-deep-scoop` across a graspable section, an end
`deep-scoop` fallback in narrow bins, or omitted with a warning when no clean
fit exists). Set `options.clearanceMm` to the desired total for a zero-margin
trace and `options.autoRotate: false` to retain the photo orientation. Ask for
the measured `options.objectDepthMm` before staging, and inspect or adjust
automatic finger access before exporting.

**Extra pocket clearance** (app facts): per edge, −5 to +5 mm, default 0.
Positive enlarges the opening. Any Trace **Margin** is already in the outline
and is shown in the pocket's properties; the two add up.

For printed drop-in pockets, set positive fit clearance explicitly after the
zero-clearance dimension check. Apply it once in Bin. A 0.5 mm allowance per
side adds 1 mm to the opening across the tool. Fix any local intrusion in the
source outline first.

**Recommended total fit allowance per side for a checked trace**

| Fit | Per side (Margin + clearance) | Use for |
| --- | --- | --- |
| Standard drop-in | 0.5 mm | Start here after verifying the outline encloses the tool |
| Close | 0.25 mm | Rigid tool, measured dimensions and a successful fit check |
| Easy | 1.0–1.5 mm | Gloved hands, rubber grips, one outline reused for several similar round handles |

Most sample projects use 0–0.5 mm per side. Samples that share a single
outline across similar grips use 1.25–1.5 mm. Some samples also gain fit
room from scaling.
Prefer clearance, which stays exact as you edit; when comparing with a
sample, count both. For basic
shapes sized from calipers, add 0.15–0.3 mm per side. The opening grows by
twice the per-side value. Tune from the fit check, not by eye.

**Edges** (app facts): **Outline corner rounding** (default 1 mm on traced
pockets) rounds sharp plan-view corners; **Top edge rounding** (traced
pockets 1 mm) rounds the rim into the top surface; **Bottom edge fillet**
(default 2.8 mm, capped at half the depth) rounds the wall into the floor.
Basic shapes start with 0 clearance and 0 corner, top and bottom rounding.
*Rec.:* 0.5–1 mm top rounding looks finished without changing fit much;
reduce bottom fillet for tools with square bottom edges that must sit flat;
keep sharp corners where they locate the tool or a kit insert.

**Overlapping pockets** (app fact): Pocketry warns "Their cuts will be
combined", and that is how you make a deeper relief inside a pocket. The
warning is expected there.

**Clip or button relief (Rec.):** only needed when the feature faces down;
ask which way the tool sits (section 2).

1. Trace the tool's body as usual. For the relief, draw a second contour over
   the feature with **Add manual contour** in Trace, or add a **Rectangle** in
   Bin, a little larger than the feature.
2. Depth: about the main pocket depth + the feature's height + 1 mm.
3. Rounding: small (about 0.4 mm) so the relief keeps its shape.
4. If you **Mirror** the main pocket, mirror the relief too, then move it back
   over the clip, because each pocket mirrors around its own center.
5. Check the 3D preview; the combined-cuts warning is expected.

**Placement and shape** (app facts): **Size & scale** (aspect lock,
**Dimensions** in mm), **Position & rotation** (including X/Y tilt and
elevation), **Mirror** (flips that pocket around its own center; any relief
pocket next to it must be moved by hand), **Duplicate** (right-click menu),
**Reset to X–Y plane**. After a pocket's first 3D tilt, **Confirm depth and
insertion path** chooses **No extra insertion path**, **Vertical drop-in**, or
**Follow pocket angle** (edited later under **Insertion path**, separate from
**Extra pocket clearance**). **Add pocket**
also draws basic **Rectangle**, **Square** and **Circle** pockets. Drag on the
canvas or choose **Enter dimensions**. Touch and keyboard selection open the
dialog directly. **Place in center** uses the entered size. **Draw on canvas**
uses the dragged size. Both keep the selected **Cut depth** or **Leave floor**
rule. Use **Import SVG pocket** for a closed vector outline. The Trace margin
is already in the source shape before scaling. Extra clearance applies per
edge after scaling. Positive kept-hole offsets preserve more material.

## 8. Finger access

**Add finger access** (app facts): openings cut beside or across pockets so a
finger can get under the tool. Finger access belongs to the bin, not to one
pocket, so one slot can cross several pockets.

- A new one is a **Slot** 18 mm wide × 36 mm long, **Rounded** ends and a
  **Curved** bottom, placed at the bin's center. Move it to the tool.
- Shapes: **Round** (diameter, minimum 6 mm) or **Slot**; ends **Rounded** or
  **Flat**; bottom **Curved** or **Flat**. **Corner round**, **Top edge
  round**, **Bottom edge round**, rotation (90° buttons).
- **Finger access depth**: starts 1 mm above the *shallowest* pocket floor in
  the bin (12 mm with no pockets). Always check it: in a bin with pockets of
  different depths, or with a split pocket, it is set by the shallowest one
  and is often far too shallow for the deep pocket you're reaching into
  (samples: 53 mm set where the default was 13; 9 mm where it was 4.5).
- Finger access is cut at exact size, with no fit clearance.

*Rec.*, from the sample library:

- **One shared slot across a row of tools** reads cleaner and works better
  than a dish per tool. Run it across the row at the grip point (samples:
  22–32 mm wide, 34–153 mm long). Use **Flat** ends for a row of aligned grips.
- For a single long tool, run a **Slot** across its long axis at the grip or
  balance point, long enough to stick out 7–15 mm past each side.
- In a narrow 1-cell bin, a crossing slot runs into the walls. Put a
  **Round** scoop (about 22 mm) at one end of the tool instead and leave
  15–20 mm of spare pocket length there.
- Width 20–25 mm for one fingertip, 30–35 mm for two fingers or gloves.
- Depth: just above the floor you need to reach under the tool; set it
  rather than trusting the default.
- Heavy flush tools: two access points, or a slot across the middle.
- Small tools sitting proud, and bulky tools in shallow locating pockets,
  may not need finger access at all.
- Keep finger access the same width and style across a bin and line it up.

## 9. Layouts that look good

*Rec.* (layout tools are app facts):

- **Orient consistently**: long tools parallel. Alternate wide and narrow ends when that saves space.
  Otherwise keep grips facing the same way.
- **Rotation** (app facts): the layout canvas snaps rotation to 15° steps
  when within 3° (hold Alt to turn this off); the transform gizmo's **Snap**
  toggle snaps **Move** to 1 mm and **Rotate** to 5°. Traced tools keep the
  photo's angle, so type the exact angle in **Position & rotation** (samples
  use values like −89.12°, 47.5°, 358.8°), or straighten in Trace first.
- **Align and space evenly**: **Arrange** aligns edges or centers and
  distributes centers or equal gaps (three or more objects). Equal gaps beat
  equal centers when tools differ in size.
- **Margins**: about 4–8 mm from pocket edge to the outer wall is a guide,
  more on the lip side if the lip is on; keep side margins symmetric. A
  pocket may sit closer to one wall to leave a label strip along the other,
  as long as Pocketry shows no wall or lip warning. **Fit bin to contents**
  re-centers pockets, so set that offset after fitting.
- *Taste:* put a bulky tool's longest straight edge parallel to a wall.
- **Webs**: at least 3 mm between pockets, 5 mm or more for heavy tools.
  Pocketry warns below 1.2 mm, or when clearance and rounding make pockets
  merge (overlaps you intend are fine, section 7).
- **Group and sort**: similar shapes together, sorted by size
  (smallest to largest or by tip size), most-used tools at the front.
- **Center the composition** in the bin, then **Fit bin to contents** and add
  a cell if it looks tight. Avoid thin slivers of material at the edges.
- **Recessed tray look**: lower **Fill height** (section 6).
- **Contrast floors** (Materials & Colors, pocket floor color) are what make a
  shadow box read as a shadow box. The samples use two filaments: a neutral
  body (black or gray), with pocket floors, rim band and text in one accent
  (orange, red).
- Use **Measure between contours** and the 3D preview (**Inspect inside**) to
  check spacing and depths before printing.

## 10. Labels, text and color

App facts:

- **Add → Surface text** adds **Raised** (default 6 mm high, 0.5 mm raised) or
  flush color-filled **Inset** lettering (built-in or supported system fonts)
  on the solid **Bin surface** or on **Label tabs** (use a multi-color 3MF to
  preserve inset text color). Up to 32 texts per bin. **Symbol** adds GFLabel
  hardware icons (nuts, bolts, washers, drives), alone or with text. New tab
  lettering faces the compartment opening by default.
- **Snap-in labels** (experimental; enable in **App settings → Enable
  experimental features**, then turn on **Construction → Label tabs → Snap-in
  labels**): cuts a retaining socket (adapting Cullenect Labels v2) in each
  tab for separately printed labels. **Flush** (default) seats the face at the
  socket opening; **Expanded** follows the rounded shelf contour. Supports
  **Raised** (0.4 mm) or **Inset** (flush, up to 0.3 mm deep; exports face
  down) lettering and hardware symbols. **Save 3MF** exports the socketed bin
  and **Save snap labels 3MF** exports the separate label objects.
- **Materials & Colors**: bin body, bin floor, pocket floors or entire pocket
  interiors (per pocket **Pocket color → Floor only / Entire interior**), a
  rim band (**Color depth**, **Color width**), **Text color** (default matches
  the rim band), label background, **Match divider tops to rim color**, and an
  option to color raised sub-bin label front edges with the rim (body color by
  default). Color layers replace material; they never change fit or height.
- Colors print only through multi-color exports (section 13).

*Rec.*, from the samples: short text (tool name, size or set name), 5–7.5 mm
high, regular or bold weight (10 of 12 labeled samples use regular), about
0.8 mm raised, in the rim/accent color. Place it in a clear margin beyond the
tool tips, in a strip along the back wall, or in a trimmed-footprint leftover,
away from pocket openings. One or two lines; one font per bin.

## 11. Compartment bins (hollow interior)

For loose parts. Set **Interior** to **Hollow**. (Tool pockets need **Solid
for pockets**; you can't mix them with dividers in one bin. For mixed bins
see section 12.)

**Internal compartments** (app facts):

- Turn on **Internal compartments**; it starts as a 2-row grid.
- **Rows** split Y (front to back), **Columns** split X. 2 rows × 3 columns =
  six compartments; 1 × 1 has no dividers. 1–32 per axis.
- Clear compartment widths are equal, after walls and dividers.
- **Divider thickness**: default 1.2 mm (0.95–3 mm). **Divider colors…** opens
  the matching color setting.
- With a stacking lip, dividers stop 1.2 mm below the rim so bins still stack.
- Custom footprints clip the grid; missing cells can remove or split
  compartments.
- If the group's summary reads "Check compartment size", some sub-bins are
  under 1 mm; use fewer rows or columns.

**Floor & scoops** (app facts): **Scoop bottoms** curve each row's floor up
into its *front* (−Y) wall. The scoop radius is half the interior height,
capped at half the compartment's front-to-back depth, so rows much deeper
than about 60 mm gain little. **Bottom edge fillet** rounds the floor into
walls and both sides of dividers; it defaults to 0 (sharp) for hollow bins.
*Rec.:* 2–3 mm fillet makes small parts easier to pick out.

**Label tabs** (app facts): a sloped shelf under the rim. Turned on, it
defaults to **Apply to** **Each sub-bin**, **Full width**, **Recess** 0.5 mm
(so 0.5 mm lettering ends flush), **Front rim** on, **On wall** Auto (the
back). Other options: **Label tab style** **Center**, **Left**, **Right**
(width 1–42 mm); **Apply to** **Outer wall**; **Tab depth** 1–15.85 mm (a
full-depth tab is about 12.7 mm tall); **Recess** 0–10 mm.

- Tabs are capped at half the compartment depth.
- With the lip, per-sub-bin tabs sit at the divider tops. At 3u a full tab
  doesn't fit and Pocketry warns that the tab is clipped (depth limited to
  about 15.3 mm). *Rec.:* use 3.5u or more for repeated tabs, or set **Tab
  depth** 14 mm or less at 3u. At 2u tabs shrink to about 5.6 mm.
- Outer-wall tabs sit under the lip's overhang (about 1.65 mm); keep text
  away from the wall.
- Don't add an outer tab over pockets in a solid bin; Pocketry warns that it
  shadows them.
- Text on tabs: add one **Surface text** per tab and drag it onto the shelf in
  Layout. Match text height to tab **Recess** (0.5 mm raised on the default
  0.5 mm recess, or raise **Recess** to 0.8 mm for 0.8 mm raised text) so
  lettering stays flush with the front rim and clear of stacked bins. The
  writable depth is the tab depth minus the front rim (about 0.95 mm).
  **Symbol** suits M3 nut, bolt and washer icons.

**Sizing compartments (Rec.):** clear width per compartment ≈ (outer width −
2 × wall − (columns − 1) × divider) ÷ columns. Example: 2 full cells wide
(83.5 mm), 3 columns, 0.95 mm walls, 1.2 mm dividers: (83.5 − 1.9 − 2.4) ÷ 3
≈ 26.4 mm. With the lip on, each outer-wall compartment's top opening is
about 1.65 mm narrower on that side. Confirm with the app; it does the exact
math. Put dividers across the long axis: in a bin 1 cell wide, split it with
**Rows**, not **Columns**.

**Good defaults (Rec.)**, footprints as X × Y:

| Contents | Footprint × height | Grid | Options |
| --- | --- | --- | --- |
| Screws, nuts, small hardware | 1×1 to 2×2, 3.5u | 1–3 per axis, ≥ 20 mm clear | Scoops on, tab per sub-bin, 2–3 mm fillet |
| Small parts in a row | 3×1, 3.5–4u | 1 row, 3–4 columns (≥ 25 mm each) | Scoops on, full-width tabs |
| Same, narrow and long | 1×3, 3.5–4u | 3–4 rows, 1 column | Scoops on, tab per sub-bin |
| General parts | 2×2 to 3×3, 6u | 2×2 or 2×3 | Scoops on, outer-wall tab |
| Long items | 4×1 or 5×1, 3–6u | one long compartment | Scoops off |

Keep compartments at least about 20 mm clear so fingers fit, or rely on
scoops for smaller ones. Use thicker walls (1.2–1.6 mm) on tall bins.

**Custom-shaped sub-compartments:** for specific sizes (one tray for a
battery, one for bits), use **Solid for pockets** with basic **Rectangle** or
**Circle** pockets from **Add pocket**, each with its own depth, rounding and
finger access. This is the way to mix tool pockets and open trays.

## 12. Kits, small parts and sets of bins

*Rec.*, from the samples:

- **Kit with its own insert**: measure the insert and make one
  **Rectangle** pocket at that size plus about 0.2 mm per side, depth equal to
  the insert's thickness, corner rounding and bottom fillet 0, contrasting
  floor so empty spots show through the insert. No finger access needed.
- **Narrow parts stored upright:** size a **Circle** pocket to the widest
  cross-section plus clearance, or import the measured profile as an SVG.
  Draw one, **Duplicate** it, then **Arrange** to distribute.
- **Thin flat items stored on edge:** size a **Rectangle** slot to the
  measured thickness and width plus clearance. Cross each row with a shared
  finger slot deep enough to pinch the items.
- **A family of similar tools**: trace one, add it, then **Duplicate** and
  type each tool's measured length in **Size & scale**. **Duplicate linked**
  (keeps copies in sync) needs **App settings → Enable experimental
  features**.
- **One bin per tool plus a combined bin**: design the combined bin first.
  Save it, duplicate it in the **Library**, delete the other pockets in the
  copy, then **Fit bin to contents**. Height, fill and depths carry over, so
  the single bins match the combined one.

## 13. Check fit, export and print

**Fit check** (app facts): **Check fit → Export fit check**. **Full surface**
prints the whole pocket layout as a thin plate; **Tool outlines** prints 5 mm
bands around each opening (bins with finger access and no tool pockets default
to **Full surface**). Recommended thickness **0.6–0.8 mm**. **Save
surface fit test STL**, print at **100% scale**, and drop the real tools in.
It tests openings only, not depth, insertion angle or baseplate fit. A
per-pocket **Tool fit template** is also available. **Inspect inside** cuts the
3D preview open to check depths and floors.

**Look before you export (Rec.):** in **3D** and **Layout**, look along every
pocket wall. A wall should follow the tool's real shape; lumps, steps or
spikes it doesn't have go back to the outline (section 5), not to
clearance.

**Reading the fit check:** For a local bind, check the photo and measured tool
and correct that span. For a uniformly tight or loose fit, verify scale and
adjust the per-side allowance. Reprint the fit check after each adjustment.

**Export** (app facts): review warnings, then **Export → Save 3MF** or **Save
STL**. Choose **One color** for the body color, **Multicolor** for a painted
model or **Separate parts** for manual filament assignment. Check filament
matches in Bambu Studio. In PrusaSlicer, open Multicolor as a project for the
colors, then select your printer and print settings. In the slicer, keep
**100% scale** and check the layer preview.

**Print (Rec., general practice, not app settings):**

- PLA or PETG, 0.2 mm layers, 0.4 mm nozzle, 2–3 walls.
- Solid-fill bins are mostly infill: 10–15% gyroid or grid keeps filament and
  time down. Estimate weight in the slicer.
- No supports for standard bins and label tabs (Pocketry's tab supports print
  at 36° unsupported). Check slicer warnings on slanted designs.
- Use elephant-foot compensation if Gridfinity feet bind in the baseplate.
- Magnet holes open downward; press magnets in after printing (crush ribs
  hold them without glue).
- A single-extruder color change at one layer only colors horizontal bands
  (like a rim band). Pocket floors at different depths need a multi-material
  printer or painting.

## 14. Troubleshooting

| Problem | Likely cause | Fix |
| --- | --- | --- |
| Pocket a few percent too big or small | Tool height above paper, angled shot | Correct in **Size & scale** (aspect locked) to the caliper length, or retake with a measurement aid |
| Markers not detected | Cropped, blurry, glare, scaled print | Reprint at 100%, show all four, retake, or **Select corners manually** / **Set scale** |
| Outline includes shadow | Hard light | Soften light, edit points, retrace region |
| Missing chrome edges | Glare | Diffuse light, **Color contrast** on darker paper, edit points; check amber edges |
| Lumpy or stepped pocket wall | Outline folds back, crosses itself or dips inside the edge at a dark part, shadow line, screw or glare | Zoom in, **Erase points** across the stretch and redraw it (section 5); try **Color contrast** or more even light, or retake |
| Holes not found | Wrong detector | **Include interior holes** with **Color contrast** |
| "Choose a pocket depth" | Depth not set | Set **Depth** for each pocket |
| "cuts into the bin wall" / "fouls the stacking lip" | Too close to edge | Move inward, enlarge bin, or **Flush rim** |
| "Their cuts will be combined" (overlap) | Pockets overlap | Fine if intended (a relief). Otherwise move apart, or reduce clearance or rounding |
| Thin material between pockets | Webs under 1.2 mm | Increase spacing, reduce clearance or top rounding |
| Floor "likely to flex" | Floor under 1.2 mm | Shallower pocket, more floor, taller bin |
| Pocket deeper than the bin allows | Lip support and fill height | Taller bin (section 3 formula), **Flush rim**, or less depth |
| Loaded bins won't stack | Tool tops above u × 7 − 1.2 | Deeper pockets or taller bin |
| Label tab clipped | Tab too deep for a 3u lip bin | 3.5u+, or **Tab depth** ≤ 14 mm |
| "Cutouts need material" | Hollow interior | Switch **Interior** to **Solid for pockets** |
| Tool too tight in print | Clearance or trace | +0.25–0.5 mm clearance, or fix outline |
| Tool rattles | Too much clearance, or oversized trace | Check scale, reduce clearance; deepen pocket |
| Finger access too shallow | Default follows the shallowest floor | Set **Finger access depth** by hand |
| Bin won't seat in baseplate | Elephant foot, warping | Slicer compensation, print a 1×1 test |
| Magnets/screws missing | Half or quarter pitch | Use **Full · 42 mm** pitch |
| Hard to lift tool out | No grip room | Add or widen finger access, add a second one for heavy tools, or reduce depth so it stands proud |

## 15. Saving, sharing, automation and feedback

- Drafts autosave in the browser. **Save this draft to Library** names a
  project. **Project → Export project** downloads an editable
  `.pocketry.json` backup (**Export compact copy** / **Export compact
  library** omits undo and redo history); **Import project** opens an editable
  backup. Keep the original photo separately.
- **Library → Open a sample** and https://pocketry.xyz/samples/ offer 21
  editable sample designs across 19 example pages (including two unprinted
  [compartment tutorial examples](https://pocketry.xyz/guides/gridfinity-compartment-bins/)) to start from. Opening a similar sample and swapping in the
  person's own tools is often the fastest route to a good-looking bin.
  Direct sample links open an editable copy automatically in an empty editor
  using browser storage. For a connected folder, choose **Open a copy** first.
  With a project open, choose **Save and open** or **Cancel**. Only discard
  an unsaved draft when the person explicitly asks you to.
- **Open in Pocketry** links share an editable design from a public HTTPS JSON
  file (or Google Drive where enabled).
- **Connected local folder & local automation (CLI / MCP):** connect **Library →
  Settings → Local folder** in a supported desktop browser. Trace can write calibrated
  outlines directly there with **Save SVG to local folder** (and **Copy
  filename**). When an assistant commits a newer revision, Pocketry checks on
  tab focus and shows a non-intrusive banner without disturbing the open draft
  (or use **Refresh** in **Library**); stale saves offer **Review latest in
  Library** or **Save my edits as a new project**.
  - **Inspect without wasting tokens:** use `list_projects`, `list_imports`
    (root `.svg` outlines as `imports[].name` for `svgRef` and root still photos
    as `photos[].filename` for `photoRef`, excluding generated
    `pocketry-export-*` overlays), `read_project` with `detail: "layout"`
    (compact IDs, dimensions, pockets, finger access, and labels without polygon
    vertices), `validate_project`, and `export_revision` with
    `format: "layout-svg"` (fast 2D top-down preview, no 3D build).
  Before a hosted client's first library tool call, including list_imports, ask
  permission for the named provider and batch to receive filenames, local paths,
  dimensions, calibration and any requested vertices. An inline overlay shares
  photo pixels with that provider. Obtain explicit image-sharing consent before
  requesting one or showing a local overlay to a hosted model.

  - **Photo inspection, tracing & autonomous contour editing (`inspect_photo`,
    `trace_photo`, `edit_trace_outline`):** for still
    `.jpg`/`.jpeg`/`.png`/`.webp` photos placed in the library root (`<= 10 MiB`,
    `<= 50 MP`, `<= 16,384 px` per side), run `inspect_photo(photoRef)` first
    (defaulting to local `overlayArtifact.path`; on a hosted MCP client, ask
    once for consent for the intended session or batch before passing
    `includeOverlayImage: true`, which sends a `<= 512 KiB` photo-derived JPEG
    overlay to the configured MCP client) to verify EXIF orientation, auto-calibration
    (Pocketry ArUco sheet, 100 mm measurement aid, or optional
    `calibrationOverride` in uncalibrated `workingSizePx`: clockwise
    `paper-corners` with optional `orientation: "portrait" | "landscape"`, or
    `manual-ruler`), rectification, and `defaultSafeRoi` / `detectedPaperCorners`.
    Then call `trace_photo` with `roi` (or `defaultSafeRoi` on a recognized
    sheet) and optional `boundary` (`"auto"`, `"teed"`, `"color"`), `highDetail`
    (768 px TEED — retry with `highDetail: true` if
    `detector.refinement.boundaryCleanup.topologyRejected` is `true` or thin
    shafts/recesses drop out; not with `"color"` or `"auto"` +
    `includeInteriorHoles`), `sensitivity` (0–255, 128 auto),
    `includeInteriorHoles`, `marginMm` (leave at 0 and tune clearance in Bin),
    and `annotateVertices: true` + `includeVertices: true` to draw working-pixel
    grid ticks and numbered vertex dots (`0..N-1`) on the ROI-zoomed contour
    overlay (`overlayCropPx`). Inspect the overlay, `warnings`,
    `inferredOccludedEdge`, and `outlineSummary` dimensions against calipers.
    When visual inspection spots any localized defect (shadow loop, glare nub,
    clipped tip, stray speck, wrong hole/pocket role, or asymmetry), fix it
    directly with `edit_trace_outline` (`svgRef` or `contours`, paired with
    `photoRef` to re-render the zoomed verification overlay on the rectified
    photo): supported edits are `replace_span` (`fromIndex..toIndex` inclusive,
    `points: []` to erase/bridge straight), `delete_vertices`, `move_vertex`,
    `insert_vertex`, `add_contour`, `remove_contour`, `set_contour_role`
    (`"pocket" | "hole"`), `apply_symmetry` (`"left"` / `"right"` for concave
    grips, `"average"` for monotonic profiles, optional `alignUpright`), and
    `simplify` (`toleranceMm`). When combining multiple non-wrapping
    index-shifting edits in one batch, order them from highest index to lowest
    index so earlier edits do not shift later indices; apply wrapped
    `replace_span` edits (`toIndex < fromIndex`, crossing vertex `0`) separately
    and refresh indices before continuing. Preview first and verify `crossesItself: false`
    on the re-rendered photo overlay before saving with non-overwriting
    `saveSvgName` (no `pocketry-` prefix or reserved device names) or
    compare-and-swap `replaceSvg: { svgRef, expectedSha256 }`, then hand off
    `svgRef` to `stage_svg_bin` or `add_svg_pocket` (or stop here for
    standalone SVG tracing; see `pocketry-photo-tracing-guide.md`).
  - **Single-pocket SVG bin:** pass `svgRef` (or inline `svg`) to
    `stage_svg_bin`, then pass its `planId` to `import_project` without
    echoing geometry (`preview_svg_bin` is read-only and returns full project
    JSON by default; pass `includeProject: false` for sizing-only).
  - **Create and edit bins:** `create_project` creates an empty Gridfinity or
    exact-mm (`arbitrarySizeMm`) bin. Preview edit batches read-only with
    `apply_edits` (pass `includeLayout: true` to inspect post-edit pocket
    `boundsMm`, `labelTabSurfaces`, and `baseHeightMm`/`defaultPocketFloorMm`
    without an intermediate commit; returns `previewToken` binding revision,
    edits, and SVG digests), then publish with `commit_project` (passing
    `previewToken`; to edit a copy over MCP, call `copy_project` then
    `commit_project`; the CLI also supports `stage_edits` + `planId`).
    Supported edits: `set_bin_spec` (size, pitch, exact-mm, lip, fill, flat
    bottom, magnets/screws/crush ribs, `adjustFixedPocketDepths`),
    `set_compartments`, `add_svg_pocket` (SHA-256 pinned `svgRef`),
    `add_basic_pocket` (`rectangle`, `rounded-rectangle`, `circle`),
    `arrange_layout` (auto-pack/resize solid bins — run before adding finger
    access; for long parallel tools, set `gridX`/`gridY` on `create_project` or
    `set_bin_spec` first, then call `arrange_layout` with `keepBinSize: true`
    so auto-sizing does not pick an unprintable 1-cell-wide strip),
    `update_pocket` (`name`, position, rotation, `mirrored`, clearance,
    corner/top/bottom fillets, non-split depth), `remove_pocket`,
    `add_finger_access`, `update_finger_access`, `remove_finger_access`,
    `set_label_tab`, `add_label`, `update_label`, `remove_label` (raised or
    inset text + hardware symbols, auto-placed), and `set_materials`
    (including `textColor`; set `colorPocketFloors: false` for 2-color hollow
    bins so the bin floor does not export as an extra filament).
  - **Export & editor-only boundaries:** `export_revision` exports
    `fit-check-stl`, `layout-svg`, `stl`, `3mf`, `3mf-multicolor`, `3mf-bambu`,
    `3mf-prusa`, and `backup`. Custom footprints, split pockets, tilted or
    profiled pockets, pocket scaling, snap-in label sockets, and interactive
    Bezier curve handle editing remain in the browser editor (polygon contour
    cleanup — erasing/replacing stretches, moving/inserting vertices, adding/
    removing contours, flipping Pocket/Hole roles, symmetry mirroring, and
    simplification — is available directly over CLI/MCP via
    `edit_trace_outline`). Always open the published project in Pocketry for
    human review in Layout and 3D and encourage a fit check before printing the
    full bin.
- Feedback: if a step fails or a control is hard to find, offer to draft
  private feedback (goal, what was tried, expected vs. actual, workaround),
  with no photos or project files. Show it and get approval; they send it at
  https://pocketry.xyz/feedback. Bugs and requests can also go to
  https://github.com/wcscr/pocketry/issues after searching for duplicates and
  with their approval.
- Full assistant notes from the project: https://pocketry.xyz/ai-guide.txt and
  https://pocketry.xyz/llms.txt.
