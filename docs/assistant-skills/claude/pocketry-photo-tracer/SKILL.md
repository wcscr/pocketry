---
name: pocketry-photo-tracer
description: Guides and automates Pocketry photo-to-SVG tracing, calibration, visual contour inspection, and autonomous contour editing (inspect_photo, trace_photo, edit_trace_outline) to produce clean, calibrated SVG outlines. Use standalone for tracing tool photos into SVGs (laser, CNC, CAD, or batch photo tracing) or paired with pocketry-bin-designer for full photo-to-bin workflows.
---

# Pocketry photo tracer

Turn tool photographs into clean, calibrated SVG outlines using Pocketry's
local CLI/MCP tracing tools or Browser Trace (`/`). This skill handles
**tracing and contour cleanup** independently of bin design — run it standalone
to produce calibrated `.svg` outlines, or chain its saved `.svg` files directly
into `pocketry-bin-designer`.

The complete tracing and contour-editing reference is
[references/pocketry-photo-tracing-guide.md](references/pocketry-photo-tracing-guide.md).

## Ground rules

- Photo-derived dimensions are estimates until checked against the real tool
  with calipers or a ruler. Never fabricate calibration or dimensions.
- Before a hosted client's first library tool call, including list_imports, ask
  permission for the named provider and batch to receive filenames, local paths,
  dimensions, calibration and any requested vertices. An inline overlay shares
  photo pixels with that provider. Obtain explicit image-sharing consent before
  requesting one or showing a local overlay to a hosted model.
- Leave `marginMm` at `0` while tracing so saved SVGs represent the real tool
  silhouette; apply fit clearance later in Bin or CAD.

## Local MCP / CLI tracing loop

1. **List photos:** Call `list_imports` (`photos[].filename` → `photoRef`).
2. **Inspect calibration & grid:** Call `inspect_photo(photoRef)` (read
   `overlayArtifact.path` locally; only pass `includeOverlayImage: true` on MCP
   after obtaining the user's consent for the session or batch). Check EXIF
   `orientation`, `calibrationStatus`, `mmPerPx`, warnings, and
   `defaultSafeRoi` / `detectedPaperCorners`.
   - If `no-markers`, pass `calibrationOverride` (`paper-corners` clockwise
     TL/TR/BR/BL or `manual-ruler` in uncalibrated `workingSizePx`) and re-run
     `inspect_photo` to verify rectification/scale; flag estimated scales clearly.
3. **Trace with vertex grounding:** Call `trace_photo` with a per-tool `roi`
   (or omit `roi` on a single-tool Pocketry sheet for `defaultSafeRoi`),
   `marginMm: 0`, `annotateVertices: true`, and `includeVertices: true` (adding
   `includeOverlayImage: true` on MCP only with the user's session/batch
   consent).
4. **Inspect the ROI-zoomed overlay & iterate detector dials:**
   - For a bin, estimate the top view in the intended resting position. Review
     each component, including the grip, on its own axis. Use the reference
     section “Estimate the footprint of a tool in a storage pocket” to resolve
     shadow, glare and visible side faces while preserving real asymmetry.
     Never encroach before clearance. Bridge small surface seams outward.
     Keep the outline clear of all material along the insertion path. For a
     broad, shallow recess in the outer edge, join its shoulders with a gentle
     indent into verified empty space. Bridge fine notches that would leave a
     fragile tooth. For an open gap bounded by two parts, follow both sides and
     the closed end with one outer contour. Keep the wall connected to the bin.
     Round its end where the gap narrows below the desired wall plus both side
     clearances (2.2 mm for a 1.2 mm wall and 0.5 mm per side). Bridge a narrower
     mouth and report its width. Reserve Hole contours for fully enclosed
     openings.
   - Look along the entire contour for shadow loops, glare nubs, clipped thin
     shafts/tips, crossings, missed recesses, or stray specks.
   - If `detector.refinement.boundaryCleanup.topologyRejected` is `true` or a
     thin shaft/recess drops out, retry `boundary: "teed", highDetail: true`.
   - Use `boundary: "color"` for dark/non-white backgrounds or
     `includeInteriorHoles: true` (adjusting `sensitivity` `0–255` as needed).
5. **Fix remaining local defects directly with `edit_trace_outline`:**
   - Pass `contours` (from `trace_photo(includeVertices: true)`) or `svgRef`,
     paired with `photoRef` (+ `roi` / `calibrationOverride`) so Pocketry
     overlays your edited contour directly on the rectified photo. Check
     `suspectSegments` for flagged fold-backs, sharp reversals, or nubs, and
     pass `viewCropPx` (e.g., `suspectSegments[].boundsPx`) to zoom the overlay
     onto a small feature without changing the ROI or contour coordinates.
   - Apply targeted `edits`: `replace_span` (replaces cyclic `fromIndex..toIndex`
     inclusive; `points: []` erases and bridges straight), `delete_vertices`,
     `move_vertex`, `insert_vertex`, `add_contour`, `remove_contour`,
     `set_contour_role` (`"pocket" | "hole"`), `apply_symmetry` (`"left"` /
     `"right"` for concave grips, `"average"` for monotonic profiles), and
     `simplify` (`toleranceMm`). When combining multiple non-wrapping
     index-shifting edits in one batch, order them from **highest index to
     lowest index** so earlier edits do not shift later indices. Any wrapped
     `replace_span` (`toIndex < fromIndex`, crossing vertex `0`) renumbers the
     entire ring — apply it separately and refresh indices before continuing.
   - Repair open gaps with `replace_span` on the outer ring. Request fresh
     indices after adding a contour. Recheck convex spans after simplification.
   - Preview without saving first, visually verify the re-rendered photo
     overlay and `crossesItself === false`, then save with `saveSvgName`
     (non-overwriting) or `replaceSvg: { svgRef, expectedSha256 }` (CAS).
   - Reopen the saved SVG on the original photo with `edits: []` (vertex labels
     are hidden by default when `edits` is empty; pass `annotateVertices: false`
     if targeting an older build).
     For each fit-critical part, report what you corrected, verified against
     landmarks, or left uncertain. Check symmetric widths at matching stations.
6. **Output / handoff:** Report saved `.svg` filename(s), estimated `widthMm × heightMm`,
   calibration method/warnings, and verification overlay paths. If the user
   also wants a printable bin, hand off `svgRef` to `pocketry-bin-designer`.
   Inspect the solid opening and start at 0.5 mm per side in Bin, applied once.

## Browser Trace fallback (no MCP connected)

Walk the user through `/` one step at a time: load photo → accept
**Correct perspective & use scale** (or **Set scale**) → **Region → Set region**
→ **Tool edges · white sheet** (or **Color contrast**) → **Edit outline**
(**Zoom in (+)**, **Erase points**, **Symmetry & straighten**) → keep
**Margin** at `0` → **Save SVG to local folder** or **Add to Bin**.
