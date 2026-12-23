# Photo outlines

The [1.9 → 1.10 release comparison](outline-detection-1.9-to-1.10.md) shows the default output on every entry in the maintainer-selected reference set, including improvements, remaining errors and tradeoffs.

The [combined detector](outline-combined-detector.md) adds geometry preservation
and original-photo sampling to Claude's detector.
The [Craftsman follow-up](outline-craftsman-fix-2026-11-11.md) and
[original-photo UI comparison](outline-ui-validation-2026-11-11.md) preserve earlier
branch evidence. The November 15 release comparison above records the 1.9/1.10
defaults; none of these reports qualifies every later build. Cached replays
cannot qualify photo behavior.

**Tool edges · white sheet** is the default for new sessions. Draw a region
around one tool, leaving light paper visible around it. **Automatic · match
background** remains available and checks that rim:
light neutral paper uses **Tool edges · white sheet**; recognized sheet markers
also support shaded neutral paper. Dark, colored or uncertain
surroundings use **Color contrast**. Either method can be selected manually.
Existing saved method choices are preserved, including older color-only drafts.

If a detection is still running after 10 seconds, choose **Keep waiting** to give
the current worker up to 90 more seconds, or **Cancel** to stop it. Without a
response, the worker stops at 60 seconds. During **Tool edges**, **Try Color
contrast** stops the worker and runs the manual color detector on the same
selection at the working photo resolution. Scale and selection stay in place.
Tool edges generally traces tools on light paper more accurately. If you
switch, check the outline for gaps, shadows and missing parts.

The model request and the entire response body each have a separate 15-second
limit. Waiting longer for processing does not extend these download limits.
After a timeout, retry, switch to Color contrast if available, or cancel.
An unavailable or rejected model still uses the existing automatic fallback
where supported. [Photo reports](tracing-photo-reports.md) can help distinguish
these cases.

After a **Tool edges** detection, choose **Retry at higher resolution** in Outline
(or Adjust outline on mobile) to run the same region through the 768 px edge
model. It uses the current sensitivity. Review the
result against the photo. Undo and Redo compare the two outlines. If the model
fails or rejects the boundary, the current outline and history are retained.
The next ordinary detection starts at 512 px. The high-detail worker is released
after each attempt to free its larger WebAssembly heap.

With automatic sensitivity, an incomplete 768 px enclosure can use edges
from the 512 px model to close a break in the outer boundary. For example,
the finer model can mistake printed graduations for the edge of a metal rail.
Recovery requires material evidence inside the missing region. It preserves
the fine outline, distinct seeded tools and recognized occlusions, and rejects
growth into exterior paper beyond a two-pixel allowance around observed edges
or material. The worker reuses a 512 px edge map when the input pixels and
dimensions match, and can compute it again after a reload. A nondefault
sensitivity still uses its selected edge threshold directly.

The first November 18 desktop Chrome prototype check covered all 36 library
selections and the supplied Milwaukee cutter. The retry produced an outline
on 33 library selections and the cutter. It kept the existing outline on the
clear-hub dispensing needle, the second of five grouped Wiha drivers, and
the angled Wolfbox nozzle. Undo and Redo restored both outlines on all 34
applied retries. Rejected retries preserved edit history.

On the cutter’s reference selection, sampled solid-head coverage rose from
62% to 100%. Both sizes included the blade center. A tighter 732 × 803 px
selection reproduced a poor retry seen in Edge. It split the solid head into
three contours along the blade and slider. Expanding the selection on all
sides to 752 × 833 px produced one outline and preserved the gap between
the handles. Coverage of the first grouped Wiha driver's sampled
shaft core rose from 13% to 100%. The larger model also lost part of the
caliper rail, split the pink needle hub and fragmented the flux syringe.
Of four tools with a reviewed SVG in the same image frame, three had a lower
95th-percentile boundary error at 768 px and one had a higher error. Across
all 37 attempts, median detection-worker time was 1.37 s at 512 px and
2.17 s at 768 px. These measurements cover this desktop and photo set.

In the follow-up, the revised retry covered 100% of 2,550 sampled caliper
rail points, up from 85% with the first retry. The 10 ml flux syringe changed
from three outlines to one. Sampled barrel coverage rose from 43% to 100%
and the nozzle remained included. The 512 px defaults covered 100% of the
rail and 59% of the barrel on these selections.

The full rerun matched all 37 previous default outlines exactly. The revised
retry changed four results. It recovered the rail and barrel, kept the pink
hub and needle together, and produced a connected angled Wolfbox nozzle
where the previous retry had kept the default. The other 33 retry results
matched exactly, including the cutter and all eight Wiha selections. Undo
and Redo restored every applied retry. Both declined retries preserved the
default outline and its history.

The rail still has a small outward bump near its markings. Widening the
selection by 0.5% of its long dimension on each side gave 92% rail coverage
at both sizes. The updated syringe still covered all the sampled barrel
points in the wider selection. These interior checks do not measure
whole-boundary accuracy or physical fit.

[Before/after comparisons for all single-tool white-sheet subjects](../client/public/reports/outline-comparison/index.html)
are included as a portable HTML report, with one view per distinct tool or
attachment. In a running build, open `/reports/outline-comparison/`. The report
preserves the November 5 PR comparison, before the later combined-detector and
straightening changes; optional columns show the original detector before that
PR and the rejected color-fusion experiment. It is historical diagnostic evidence,
not the current release comparison.
Each driver from the group photo is selected individually. A tighter region
around the deburring tool excludes its support wire's long tail on both sides.
Repeated views, trays and retail cases are omitted. Wood-background controls
were tested separately.

## What we tried and kept

- **Color and GrabCut:** bounded, mask-seeded CPU/WASM refinement can reduce
  shadows, but cannot reliably recover reflective material missing from the
  original color mask. It remains the color-path refinement and fallback.
- **Learned edges:** TEED follows outer silhouettes more reliably on the reviewed
  white-sheet photos. Its tiny model runs through the existing OpenCV worker,
  without another inference runtime or GPU requirement. Unsupported or fragmented
  results retain color detection; alpha silhouettes stay authoritative.
- **Boundary cleanup:** class-preserving edge interpolation avoids artificial
  slits. Auto sensitivity checks a bounded set of thresholds on one inference,
  recovering supported fragments while protecting paper gaps and independent
  tools. Incomplete automatic detections on large original-photo inputs may retry
  once with area-averaged model input, preserving existing manual sensitivity
  behavior and complete detections. Acceptance must recover seeded material
  without losing already-covered seeds or changing unknown regions. A finer search confirms candidates at adjacent thresholds when the coarse
  search cannot recover a stable boundary. Crop-spanning printing can trigger a
  bounded recovery using raw and gap-repaired enclosed regions. Broad genuinely
  cropped foreground and losses of supported material reject that recovery.
  Color evidence constrains candidates but is never fused into the edge map.
  Recognized reference strips are handled locally; short hidden edges
  are estimated and highlighted amber for review. Before line/curve fitting,
  evidence-supported narrow slits and parallel shadow rails are repaired locally.
  Deep folds along thin edges require a majority of foreground seeds. The
  repair keeps the entrance open through the deepest confident background
  pixel and skips channels with background evidence farther inside.
  Seeded material, paper gaps, thin frames, recognized aids and separate objects
  are protected; repairs must preserve foreground and background connectivity.
- **Lines and curves:** automatic cleanup reconstructs supported straight
  runs and approximates rounded spans with points. Editable curves opts into
  native Bézier handles. Symmetry, straightening, calibration, recovery and Undo
  preserve the chosen representation.

## Editing

Choose **Edit outline** to adjust the contour over the photo. Drag a point to
move it, click an edge to add a point, or right-click a point to remove it.
With **Editable curves** on, select a point and drag its handles to shape the adjacent edges. The controls wrap to fit the canvas. On phones and short windows,
the editor uses the full screen until you choose **Done**. Moving a point on a hole
updates every pocket that shares it. In standard point editing, using Undo or
Redo during a drag ends the drag and restores the chosen history entry. Older drafts open with their saved outlines and edit history. Re-detection starts from the photo. Older outlines made with correction marks are treated as manual edits, so you can keep them or confirm replacement.

**Edit outline → Erase points** removes points from the first contour the brush touches. Hold and drag to see the new boundary. Points needed to keep a valid contour stay visible. Release to commit the deletions shown, press Escape to discard it, or use Undo to restore all its points. If the press ends without a release, because the browser cancels it, the window loses focus or is resized, or the view zooms, the deletions shown are committed the same way. A stroke that cannot be applied, because the outline changed underneath it or a second finger started a pinch, restores its points and says so. The same brush works on curve anchors.

Detection finds a boundary, reconstructs supported lines and rounded sections,
and applies the bounded smoothing pass automatically. The finishing pass permits
up to 0.2 mm of movement (2 px without calibration) from the reconstructed outline.
It must also stay within the original material-detail allowance and must not add
broader boundary ripples. A rejected proposal keeps the reconstructed boundary.
New point outlines thin the sampled polygon for hand editing. Nearby points on shallow turns have a 4 mm spacing target (16 px without calibration). Corners turning 30° or more stay pinned, and a shallow curve keeps closer points wherever thinning would move the boundary by more than 0.10 mm (0.5 px without calibration). A second pass replaces nearly straight runs with a single edge when every intervening vertex on the fitted outline lies within 0.30 mm of that segment by default (up to 1.5 px without calibration). Choose 0.10, 0.20, 0.30, 0.50, or 1.00 mm in **App settings → Advanced settings → Straight-line tolerance**. This browser preference applies on the next point detection, including an explicit restart. Both passes respect the detection detail setting. Straight-line simplification builds on the points already removed at a tighter tolerance. When a proposed edge cuts into the tool, or breaks a contour, Pocketry keeps the last accepted edits and checks other runs separately. Editable curves keep their fitted anchors and handles.

**Include interior holes** stays available with every detection method. Enabling
it with **Tool edges** asks to switch to **Color contrast** and re-detect, explaining
that the current outline and adjustments will be replaced. Cancel keeps the
outline and settings unchanged; Undo restores them after successful detection.
**Automatic** uses Color contrast when holes are enabled. Help icons beside the main
actions explain their purpose on hover, keyboard focus, or tap. **Add manual
contour** can trace an inner feature for a different pocket depth in Bin.
**Import outline from file** loads an SVG. Once an outline is available, use
**Symmetry & straighten** in **Outline** or the phone’s **Adjust** controls.
Enable experimental features in **App settings** to move and rotate entire
contours or clean up several contours at once.

To match a measured tool, choose **Size & scale** under **Outline** or on a
phone under **Adjust**. Set the photo scale and clear any Trace margin first.
Width runs left to right and length runs top to bottom, so straighten a tilted
outline before entering measurements. Select a shape or **All contours**, then
enter millimeters or a percentage. **Keep proportions** links both axes.
Compare the purple preview with the dashed original. **Apply** changes the
outline in one undoable step and leaves the photo calibration alone. Add any
extra clearance in Bin.

**Manual detection settings**, below the contour list, contains sensitivity and the detected-outline comparison. Turning on experimental features adds point simplification and **Smooth outline**. Optional smoothing previews the current accepted outline,
including manual edits, with Original/Preview comparison and one undoable Apply.
A checkmark indicates smoothing already applied during detection or a previous
Apply; Apply is disabled. A dash marks a preview that would make no change.
Hover or keyboard focus explains either indicator. The retained source survives
Apply, Undo and recovery, including drafts saved with the former detail presets,
so smoothing does not compound. Manual edits or geometry changes establish a new
source. Fresh detection establishes its own automatically smoothed result.

**Restart outline detection**, at the bottom of the Outline section, starts again
from the current photo within the selected region. Switching detection methods
uses the same restart flow. Switching an untouched detection needs no confirmation;
switching asks only when it would discard manual tuning,
outline edits, or an incompatible interior-hole setting. Explicit Restart still
asks before replacing an existing outline.
Sensitivity returns to Auto, Simplification to 1.2 px, and detection smoothing
to its default. The new contour replaces the previous edits.
Photo selection, rotation/perspective correction, calibration, region and margin
are retained, as is the editable-curve preference. The interior-hole preference
is retained where supported; Tool edges turns it off.

Method-specific tuning is reset because a sensitivity bias or point tolerance
chosen for one detector need not suit another. Within a method, sensitivity and
interior-hole changes re-read the photo with the current tuning. They ask
before replacing manual point edits. The manual Simplification slider
works from the accepted refinement base, including committed edits. Optional smoothing
starts from the currently displayed boundary and retains that source until
another edit or detection establishes a new one. It smooths small bumps within its
allowance; it cannot recover missing material or remove a large segmentation error.

The earlier silhouette is retained as `rawOutline` in working-photo coordinates,
after the pipeline's bounded outward smoothing but before simplification,
line/curve fitting, small-dip straightening, and finishing polish. The separate
unsmoothed `materialOutline` guards later geometry changes; it is not the displayed
comparison. The comparison includes segmentation and accepted occlusion repair. It can expose detail removed by fitting,
but cannot recover material segmentation never detected. Shadows or slits may remain. **Detected outline** under Manual detection settings
previews this contour in green without changing saved/exported geometry. The
conditional **Use detected outline** action replaces the current outline and edits
in one Undo step, retaining the photo, calibration, region and margin. Native
handles are replaced by detected points; Undo restores them with the prior
smoothing state. An already-used contour disables the action with a checkmark.
Explanations and unavailable-state reasons use hover/focus hints. Preview state is
not saved; source/geometry/settings changes, editing tools or Escape dismiss it.
The compact Adjust tray includes the same controls.

Fresh detection publishes geometry, its evidence and its settings together.
Failure keeps the previous outline and settings. Undo/Redo and saved-draft recovery
restore the matching method, sensitivity, hole choice and raw boundary with the
outline, so later refinements use the correct source.

Enabling Editable curves on an existing detection asks whether to keep the current
outline or re-detect and replace edits; Undo can restore the previous source. Detection and cleanup commit together as one Undo
step. Unsupported fits keep the detected boundary; cleanup never guesses across rejected topology.

**Add manual contour** starts a four-point contour. Click an edge to add a point;
right-click a point to delete it. In **Select multiple**, tap points or drag a box to select them. Drag the group to move it, or choose **Delete point** or **Delete selected points**. Switch back to **Edit points** for individual edits, or choose **Done** to leave the editor. See [curve editing](contour-curves-prototype.md).

The smoothing allowance measures movement from the current accepted outline,
not from the physical tool and not pocket clearance. Review tool tips, recesses,
shadows and amber estimated edges. Interior-hole detection requires Color contrast;
Automatic selects that method when holes are enabled. Multiple tools and transparent
parts remain challenging; select one tool at a time. Ambiguous attached shadows,
including the lower Gerber spur shown in the report, are deliberately retained.
Clipped-region recovery can still lose a narrow solid edge band with neither an
enclosed interior nor color support. Accepted recoveries carry review diagnostics;
this known limitation remains covered by an expected-failure test. Review thin
shafts and tips before using the outline.

## Performance and verification

The historical November 5 HTML report gives desktop CPU/WASM
detection-plus-cleanup timings for 36 distinct tool regions. That branch added
boundary reconstruction and finer sensitivity search without color fusion.
Against its previous PR default, visual review found four improvements, two
mixed results and 30 unchanged results. Disabling fusion avoided five regressions from the combined
experiment but also gave up its syringe improvement. Printing, reflections and
transparent material remain difficult. These development photos are not a held-out
accuracy benchmark, and sparse feature checks are not contour ground truth.

Historical diagnostics replay 36 subjects and 115 cached views, including crop
and rotation controls. Those replays are not end-to-end qualification. Current
photo checks start from originals and use the full calibration, region and
settings UI flow required by CLAUDE.md.
Local synthetic checks cover separate tools, paper recesses, unknown reference
strips and supported shafts; the unseeded-shaft counterexample is retained as an
explicit expected failure. Phone speed, peak memory and physical fit remain
unqualified.

For changes in this area, use `npm run check`, `npm test`, and the affected
workflow/geometry suites under [CLAUDE.md](../CLAUDE.md), plus `npm run build`
and `git diff --check`. Focused regressions cover small-tool merges, line/curve
bounds, shared holes, interrupted touch edits, calibrated recovery, and Undo.
These are verification instructions, not a claim of a new run. Record actual
commands and results with each change. GitHub CI remains disabled; raw
experimental records are kept outside the repository.

## Model provenance

Each fixed-size TEED ONNX model is **248,782 bytes**. The 768×768 graph is loaded on demand for a high-detail retry. Only its input and output shape declarations differ from the 512×512 graph.
It uses the existing OpenCV CPU/WASM runtime and adds no npm dependency.
Source revision `40fa4b1391dc6424f88989d0ca75d5b592c8681d` includes the BIPED
checkpoint under repository-level MIT terms (Xavier Soria Poma, 2022), without a
separate weights license or model card. No training dataset or Python implementation
is redistributed. Exact source/checkpoint/export hashes, conversion details and
attribution remain in [NOTICE](../NOTICE), with the full served license in
`client/public/models/teed/LICENSE.txt`. The OpenCV change is a worker-compatible
UMD wrapper; its embedded WASM is unchanged. Report crops are maintainer-supplied
photos with EXIF metadata removed.
