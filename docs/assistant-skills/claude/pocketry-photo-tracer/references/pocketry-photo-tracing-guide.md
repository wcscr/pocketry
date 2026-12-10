# Pocketry photo tracing & contour editing guide for AI assistants

Standalone reference for turning tool photographs into calibrated, clean SVG
outlines in Pocketry (https://pocketry.xyz) using Browser Trace or local
CLI/MCP automation. Written against Pocketry 1.37.0+ (repository
wcscr/pocketry, December 10, 2026). Use this guide alone for calibrated SVG
outlines (laser cutting, CNC, CAD, or batch photo tracing), or pair it with
`pocketry-bin-design-guide.md` (`pocketry-bin-designer`) for end-to-end
photo-to-bin design.

## 1. Ground rules

- **Photo-derived dimensions are estimates** until checked with calipers or a
  ruler on the real tool. Never invent measurements.
- **Privacy & local-first:** Photos stay on the user's device. Over MCP,
  passing `includeOverlayImage: true` sends a photo-derived JPEG (`<= 512 KiB`)
  to the configured MCP client; omit it to keep image bytes on local disk.
  Never upload, email, or commit user photos without explicit approval.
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

## 3. Autonomous local CLI/MCP tracing workflow

When connected to a local Pocketry library folder (`pocketry-library`), run
this loop per photo:

1. **Discover root photos & SVGs:**
   Call `list_imports` (`photos[].filename` → `photoRef`, `imports[].name` →
   `svgRef`). Supported photo inputs: still `.jpg`/`.jpeg`/`.png`/`.webp`
   (`<= 10 MiB`, `<= 50 MP`, `<= 16,384 px` per side; symlinks/hardlinks
   rejected).
2. **Inspect calibration, orientation & framing:**
   Call `inspect_photo(photoRef, includeOverlayImage: true)` (MCP only; CLI
   reads `overlayArtifact.path`).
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
   `annotateVertices: true`, `includeVertices: true`, and
   `includeOverlayImage: true`.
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
   directly without forcing the user into Browser Trace:
   - Pass either `contours` (directly from `trace_photo(includeVertices: true)`,
     paired with `photoRef` + `roi` + any `calibrationOverride`) OR an existing
     `svgRef` (paired with `photoRef` so Pocketry overlays the edited contour
     directly on the rectified photo).
   - Call `edit_trace_outline` with an ordered `edits` batch (up to 32 edits;
     when combining multiple `replace_span`, `delete_vertices`,
     `insert_vertex`, or `remove_contour` edits on the same contour in one
     batch, order them from **highest index to lowest index** so earlier edits
     do not shift the indices of later edits):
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
   - **Into Bin Design:** Pass `svgRef` directly to `stage_svg_bin` or
     `add_svg_pocket` (see `pocketry-bin-design-guide.md`).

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
   on or just outside the true edge, use **Symmetry & straighten** for
   symmetric tools, and use **Show estimated area → Edit this edge** for
   aid-hidden edges.
6. Keep **Margin** at `0`, check contour roles (**Pocket** vs. **Hole**), then
   **Save SVG to local folder** (or **Add to Bin**).
