# Pocketry photo tracing & contour editing guide for AI assistants

Standalone reference for turning tool photographs into calibrated, clean SVG
outlines in Pocketry (https://pocketry.xyz) using Browser Trace or local
CLI/MCP automation. Written against Pocketry 1.37.0+ (repository
wcscr/pocketry, December 10, 2026). Use this guide alone for calibrated SVG
outlines (laser cutting, CNC, CAD, or batch photo tracing), or pair it with
`pocketry-bin-design-guide.md` (`pocketry-bin-designer`) for end-to-end
photo-to-bin design.

For GPT-assisted tracing, use GPT-6.2 Sol or GPT-6.2 Astra when available.
Both contained all sampled material on a 16-tool photo comparison. The checks
below apply to every tracing assistant.

## 1. Ground rules

- **Photo-derived dimensions are estimates** until checked with calipers or a
  ruler on the real tool. Never invent measurements.
- **Privacy & local-first:** Photos stay on the user's device. By default,
  omit `includeOverlayImage` so diagnostic overlays stay on local disk at
  `overlayArtifact.path`. When a hosted MCP client needs to view overlays
  inline, ask the user once for consent for the intended session or batch
  before passing `includeOverlayImage: true` (which sends a photo-derived JPEG
  `<= 512 KiB` to the configured MCP client). Never upload, email, or commit
  user photos without explicit approval. Hosted clients also receive structured
  results such as calibration, filenames and any requested vertices. Confirm
  that the user approves sharing those results with the selected client.
- **Keep `marginMm` at `0` while tracing.** Verify real dimensions first; tune
  fit clearance later in Bin (or CAD) and confirm with a thin fit-check print.
- **Report tracing problem** in Browser Trace emails the original photo (with
  metadata unless resized over 5 MiB), settings, outline, and browser details
  to `feedback@pocketry.xyz`. Always explain what is sent and obtain explicit
  approval before anyone submits it.

## 2. Photography & calibration

1. **Best input:** Straight-down photo, whole tool visible, on a printed
   Pocketry v3 calibration sheet (100% / Actual size; all four corner ArUco
   markers unobstructed; tool off the printed text and markers). Soft, even
   light without flash or harsh cast shadows.
2. **Thick tools (parallax):** Lay a 50/100/200 mm Pocketry measurement aid on
   top of the tool, clear of all outer edges. Without an aid, thick tools trace
   a few percent large; on a rounded case they can trace slightly small.
3. **Plain paper / uncalibrated photos:** If no Pocketry markers are present,
   keep all four sheet corners visible (`paper-corners` override on Letter or
   A4) or include a known-length ruler in the tool plane (`manual-ruler`
   override). Always flag estimated scales clearly.
4. **Clipped / two-sided tools:** Lay the tool as it will sit; if a clip stops
   it from lying flat, photograph it flipped and mirror the pocket later in Bin.

## Estimate the footprint of a tool in a storage pocket

Use the tool's intended resting orientation. For a storage pocket, estimate the
space it occupies viewed straight down. For a literal silhouette request,
preserve the photographic outline. Keep the tracing margin at zero in both cases.

**Never encroach on the tool.** Before adding clearance, the measured outline
must enclose every credible part of the tool in its resting top view. Inspect
the entire length of each edited segment. A straight line between two points
on a curved handle can cut through the grip. Where the edge is uncertain,
choose the outer credible edge and identify the measurement needed to confirm it.

- Look at the original beside the overlay. Identify the grip, shaft, head, tips
  and their junctions as applicable. Check every part that determines fit, even
  when both detectors agree. An elbow or offset can give each part a different axis.
- Infer shape from visible construction. A centered shaft, parallel sides and
  matching transitions can support a straight face or local symmetry. Check for
  genuine one-sided features such as clips, thumb rests, keyed flats or offset jaws.
  Rectification corrects the paper plane. A raised end can still show a side
  face, an elliptical rim or a displaced edge. Locate its two material edges
  and their junctions before placing an inferred end.
- Where supported, correct the contour autonomously. A level, square-ended
  cylinder has parallel sides and a transverse end in plan view. For a
  symmetric taper, give both shoulders the same axial run and lateral offset.
  For a grip, sample both sides perpendicular to its own centerline at the
  collar, waist, widest section and heel. Use matching half-widths at each
  station, taking the larger credible half-width to contain both sides. Keep the
  broad waist, shoulders and full reach. For an amber driver, use the outside
  diameter of the brass collar and bridge the individual knurls.
- Use local span edits on compound tools. Preserve good detector spans when
  they already fit the evidence. Bridge small recesses outward where plastic
  would form a fragile tooth. Run the level pocket's lower wall straight past
  the vial. Bridge seams between a mallet's nylon caps and metal head while
  keeping the full striking faces and the broad head-to-handle shoulder.
- Preserve broad gaps that locate the tool. On snips or pliers, leave a short,
  rounded divider in the widest reliably open part of the handle gap. Stop
  before the spring, latch or pivot. Shorten the divider until both grips can
  clear it as the tool is lowered and lifted. Omit it if that clearance is
  uncertain. Inspect the solid opening to see what plastic remains.
- Reopen the saved SVG on the source photo with vertex labels hidden. For each
  fit-critical part, record **corrected**, **already consistent**, or **unresolved**.
  Check straight faces at both ends and the midpoint. For symmetric parts,
  compare opposing half-widths at several matched stations and the start and end
  of both shoulders. Use the same checks for a span you kept. Report differences
  at the precision of the image. Check joins, extreme reach and self-crossings.
  If plausible shapes would change fit and the image cannot resolve them, keep
  an editable estimate, name the uncertain feature and the dimension or centered
  view that would resolve it. Continue with the rest of the tool.

## 3. Autonomous local CLI/MCP tracing workflow

When connected to a local Pocketry library folder (`pocketry-library`), run
this loop per photo:

1. **Discover root photos & SVGs:**
   Call `list_imports` (`photos[].filename` → `photoRef`, `imports[].name` →
   `svgRef`). Supported photo inputs: still `.jpg`/`.jpeg`/`.png`/`.webp`
   (`<= 10 MiB`, `<= 50 MP`, `<= 16,384 px` per side; symlinks/hardlinks
   rejected).
2. **Inspect calibration, orientation & framing:**
   Call `inspect_photo(photoRef)` (defaulting to local `overlayArtifact.path`;
   on a hosted MCP client, ask once for consent for the session or batch before
   passing `includeOverlayImage: true`, which is MCP-only and rejected on CLI).
   - Check `orientation` (EXIF applied automatically), `calibrationStatus`
     (`calibrated`, `calibrated-strip`, `paper-corners`, `manual-ruler`, or
     `no-markers`), `mmPerPx`, `warnings` (such as measurement-aid skew > 2%),
     and `defaultSafeRoi` / `detectedPaperCorners`.
   - If `no-markers`, pass `calibrationOverride` in uncalibrated
     `workingSizePx`:
     - `{ kind: "paper-corners", paper: "letter" | "a4", corners: [TL, TR, BR, BL], orientation?: "portrait" | "landscape" }` (clockwise), or
     - `{ kind: "manual-ruler", startPx, endPx, lengthMm }`.
     Re-run `inspect_photo` to confirm rectification and `mmPerPx` before
     tracing.
3. **Trace one tool ROI & inspect the zoomed overlay:**
   Call `trace_photo` with `roi` (from the `inspect_photo` coordinate grid; for
   multi-tool photos, trace each tool in its own tight ROI, or omit `roi` on a
   single-tool Pocketry sheet to use `defaultSafeRoi`), `marginMm: 0`,
   `annotateVertices: true`, and `includeVertices: true` (adding
   `includeOverlayImage: true` on MCP only with the user's session/batch
   consent).
   - Default `boundary: "auto"` chooses **TEED** (`teed`) on light paper unless
     `includeInteriorHoles: true` (which selects `color`).
   - Visually inspect the **ROI-zoomed verification overlay** (`overlayCropPx`
     frames the traced ROI with 12% context padding up to `1024 px`, plus
     working-pixel grid ticks and numbered vertex dots `0..N-1`).
   - **Never skip error inspection:** Look for crossings, fold-backs, shadow
     loops, glare nubs, clipped thin shafts/tips, missed recesses, or extra
     background specks.
   - **Retry detector dials first when global quality is off:**
     - If `detector.refinement.boundaryCleanup.topologyRejected === true` or a
       thin reflective shaft/recess has a loop or dropout, retry with
       `boundary: "teed", highDetail: true` (768 px TEED; cannot be combined
       with `boundary: "color"` or `auto` + `includeInteriorHoles`).
     - Try `boundary: "color"` (or adjust `sensitivity` `0–255`, default `128`)
       for non-white backgrounds, interior holes (`includeInteriorHoles: true`),
       or when TEED drops a low-contrast edge.
4. **Fix local contour defects directly with `edit_trace_outline`:**
   When the global trace is mostly right but visual inspection shows localized
   defects (e.g., a 2–4 mm shadow lobe at vertices `41..44`, a glare nub, a
   stray speck contour, an unclosed gap, or slight asymmetry), fix them
   directly. For a bin, apply the footprint review above before accepting the outline:
   - Pass either `contours` (directly from `trace_photo(includeVertices: true)`,
     paired with `photoRef` + `roi` + any `calibrationOverride`) OR an existing
     `svgRef` (paired with `photoRef` so Pocketry overlays the edited contour
     directly on the rectified photo).
   - Call `edit_trace_outline` with an ordered `edits` batch (up to 32 edits;
     when combining multiple **non-wrapping** `replace_span` (`fromIndex <= toIndex`),
     `delete_vertices`, `insert_vertex`, or `remove_contour` edits on the same
     contour in one batch, order them from **highest index to lowest index** so
     earlier edits do not shift later indices; any **wrapped** `replace_span`
     (`toIndex < fromIndex`, crossing vertex `0`) renumbers the whole ring, so
     apply wrapped edits separately and refresh indices before continuing):
     - `replace_span`: `{ type: "replace_span", contourIndex, holeIndex?, fromIndex, toIndex, points }` — replaces cyclic vertices `fromIndex..toIndex` inclusive (wrapping across `0` if `toIndex < fromIndex`) with `points`. Pass `points: []` to erase a bad stretch and bridge straight across; pass 1+ coordinates from the zoomed grid to trace a smooth curve or corner right on the true tool edge.
     - `delete_vertices`: remove specific vertex indices (keeps `>= 3` vertices).
     - `move_vertex` / `insert_vertex`: nudge or add individual vertices.
     - `add_contour` (`points`, `role?: "pocket" | "hole"`) / `remove_contour` (`contourIndex`, `holeIndex?`) / `set_contour_role` (`role: "pocket" | "hole"`): drop stray specks, add a manual relief cutout, or toggle Pocket/Hole roles.
     - `apply_symmetry` (`contourIndex`, `side?: "left" | "right" | "average"`, optional `axis`, `alignUpright?: boolean`): use `"left"` or `"right"` to mirror a cleaner half while preserving concave grips/recesses (`"average"` requires a strictly continuous width profile).
     - `simplify` (`contourIndex?`, `toleranceMm` `0.05–5`): reduce excess vertices while preserving concavity.
   - **Preview first, verify visually, then save:** Omit `saveSvgName` /
     `replaceSvg` while iterating. Inspect the returned ROI-zoomed photo overlay
     and check `crossesItself === false` (self-intersecting contours can be
     previewed to locate the crossing, and are refused on save).
   - Once clean, save with either:
     - `saveSvgName: "<stem>.svg"` (non-overwriting new root `.svg`; no
       `pocketry-` prefix or reserved device names), or
     - `replaceSvg: { svgRef: "<stem>.svg", expectedSha256 }` (compare-and-swap
       update of an existing `.svg`, failing with `conflict` if changed).
5. **Handoff:**
   - **Standalone tracing:** Return the saved calibrated `.svg` path(s),
     measured `widthMm × heightMm` estimates, calibration method/warnings, and
     final verification overlays.
   - **Into Bin Design:** Hand off the nominal SVG and specify fit in Bin.
     Start a printed drop-in pocket at **0.5 mm per side** (1 mm total across
     the tool). Apply the allowance once and account for any existing margin.
     Use zero only to check dimensions. Correct any intrusion in the outline
     itself before applying clearance. Confirm with a fit-check print.

## 4. Browser Trace workflow (when MCP is unavailable or for interactive editing)

1. Open **Trace** at `/` and choose the original photo.
2. Accept **Correct perspective & use scale** (or measurement-aid scale), or
   use **Set scale** with a measured reference.
3. Choose **Region → Set region** around one tool with surrounding background.
4. Start with **Tool edges · white sheet** (default; **Retry at higher
   resolution** for thin shafts) or **Color contrast** (for **Include interior
   holes**).
5. Use **Edit outline**: **Zoom in (+)** and walk the entire perimeter. Use
   **Erase points** across bad stretches (good edge to good edge), click points
   along the intended footprint, use **Symmetry & straighten** when the whole
   contour shares one axis, and use **Show estimated area → Edit this edge** for
   aid-hidden edges.
6. Keep **Margin** at `0`, check contour roles (**Pocket** vs. **Hole**), then
   **Save SVG to local folder** (or **Add to Bin**).
