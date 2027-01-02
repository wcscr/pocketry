# Changelog

## 1.52.0 — 2027-01-01

- Preview inset lids seated or lifted above the bin. Use Section to inspect the fit or turn the lid off to edit the bin.
- Adjust rim width, rise and channel size, tune rib grip and engrave a lid logo. Put the color band on the base or lid, or turn it off. Export a two-color lid as 3MF. Try the [HORL 3 V2 sample](samples/horl-3/) and print a fit strip before making the full lid.

## 1.51.6 — 2027-01-01

- Identify the Ryobi FVC51 cutter, link to the US FVC51K kit and add an outline fit check for the unverified RCT4-120G.

## 1.51.5 — 2026-12-31

- Give editor pages explicit Pocketry.xyz canonical URLs, including after switching workspaces, to consolidate duplicate search URLs.

## 1.51.4 — 2026-12-31

- Keep footprint previews small in the sample gallery and put the cell count on its own line.

## 1.51.3 — 2026-12-31

- Preview each bin’s footprint in [Sample designs](https://pocketry.xyz/samples/). Select the diagram to see how its feet line up on a standard Gridfinity baseplate.

## 1.51.2 — 2026-12-30

- Find the Pocketry.xyz privacy policy on the About page, in the reporting forms and in the footers of sample designs and guides.

## 1.51.1 — 2026-12-30

- Open the black and copper [HORL 3 V1 organizer](samples/horl-3-v1/) with a stacking lip. Choose the printed flat base or the unprinted Gridfinity base.

## 1.51.0 — 2026-12-30

- Open the [HORL 3 sharpener organizer V2](samples/horl-3/) as an editable sample. Enable experimental features to add a recessed border, match pocket depths to it, and export a slip-fit lid or fit strip for a flush edge band.
- **Experimental:** place text and SVG logos on pocket floors, engrave artwork, choose individual colors and reuse saved logos. Saved artwork stays visible and exportable with Experimental off.
- Save intentional overlaps with a project or hide warnings in your browser. New overlap pairs and blocking errors stay visible.
- Pan and fit the 3D view with the same controls as Layout. Save traced pocket outlines as SVG for reuse.

## 1.50.0 — 2026-12-30

- Printables app links can open a specific sample. After exporting a model, visitors from Printables can rate Pocketry in Export, postpone the reminder for 30 days, or dismiss it.

## 1.49.6 — 2026-12-23

- Retired the experimental **Correct** brushes in Trace. Use **Edit outline** to adjust points. Older drafts keep their outlines and undo history.

## 1.49.5 — 2026-12-22

- Welcome calls the tracing action **Trace a tool**. Welcome and Help show the 28-second overview before the full tutorial.

## 1.49.4 — 2026-12-20

- **Tool edges** is less likely to double back along a button or seam when tracing a solid tool.

## 1.49.3 — 2026-12-20

- When Trace can’t detect the scale, it guides you through marking two points and confirming their real distance on desktop and mobile. The first tip pulses briefly after eight seconds if you haven’t started. New rulers start with a blank distance.

## 1.49.2 — 2026-12-19

- **Add pocket** and **Arrange & rotate** stack when space is tight. **Back to Canvas** also wraps to fit larger text on small screens.

## 1.49.1 — 2026-12-19

- **Save 3MF** now shows when to keep your colors or assign filaments in your slicer. Hover over a question mark, focus it with the keyboard or tap it for details.
- Exports download one file at a time. Use **Download editable backup** for a bin or choose **JSON** in Trace to save an editable outline.

## 1.49.0 — 2026-12-18

- Added a [Craftsman hex key sets](samples/craftsman-hex-key-sets/) sample: a two-color bin for three folding key sets with raised SAE, Metric, and * labels, an editable project, a 3MF, and two print photos.

## 1.48.3 — 2026-12-18

- Browse [sample designs](https://pocketry.xyz/samples/) with larger previews, bin sizes and direct links to edit or download each project.
- Follow the illustrated [Wolfbox photo tutorial](https://pocketry.xyz/quick-start/) to trace a tool, arrange four pockets, print a quick fit test and export a Gridfinity bin.

## 1.48.2 — 2026-12-18

- Choose **Save 3MF → Multicolor** for both Bambu Studio and PrusaSlicer. **Separate parts** keeps named parts for manual filament assignment.

## 1.48.1 — 2026-12-18

- Follow the [compartment bin tutorial](https://pocketry.xyz/guides/gridfinity-compartment-bins/) to make a plain Gridfinity bin or a labeled screw organizer. Both designs are available in the sample library with editable projects and 3MF downloads.

## 1.48.0 — 2026-12-18

- Bin’s **Add last trace** copies the current calibrated outline without leaving the designer.
- When a trace doesn’t fit a rectangular Gridfinity bin, review sizing and arrangement options before adding it. A one-time resize preserves the size lock.
- Undoing a traced pocket before autosave now keeps it undone after reload and available for Redo.

## 1.47.2 — 2026-12-17

- Added a [Gridfinity bin generator guide](https://pocketry.xyz/gridfinity-bin-generator/) with bin sizing, dividers, photo cutouts and editable print examples. Choose Bin or Trace to open the editor directly.
- Open an editable copy of any design directly from the [sample list](https://pocketry.xyz/samples/).

## 1.47.1 — 2026-12-17

- Updated page titles and descriptions for basic Gridfinity bins and custom tool cutouts. Trace and Bin tabs keep the project name once you give it one.

## 1.47.0 — 2026-12-17

- A larger, high-contrast indicator shows tracing progress in the center of the photo canvas.
- When tracing is slow, keep waiting, try Color contrast with the same selection and scale, or cancel. Pocketry now distinguishes model download timeouts from processing timeouts.
- Optional photo reports include recent detection times and model loading results to help diagnose tracing problems.

## 1.46.2 — 2026-12-17

- Added the Bing Webmaster Tools verification file for pocketry.xyz.

## 1.46.1 — 2026-12-16

- Update `fast-xml-parser` (`5.12.1`), `semver` (`6.3.2` / `7.8.6`), and `cross-spawn` (`7.1.2`) to resolve upstream security advisories (`npm audit` reports 0 vulnerabilities).
- Bundle `manifold-3d`'s ESM glue and `manifold.wasm` directly in `@pocketry/mcp` (`dist/mcp-package/public/manifold/`), removing 39 unused transitive packages (including `sharp` and `semver`) so `@pocketry/mcp` installs only 3 zero-transitive WASM codec packages with 0 advisories.

## 1.46.0 — 2026-12-16

- Add standalone MCP package builder (`npm run build:mcp-package`) producing a self-contained, cross-platform npm package (`dist/mcp-package/`, bundling pure-JS dependencies + OpenCV/TEED/licenses while keeping only the 4 WASM packages external) and an isolated tarball smoke test (`npm run test:mcp-package`).
- Add `--help` and `--version` flags to `pocketry-mcp`.

## 1.45.1 — 2026-12-16

- Decouple the local CLI/MCP bundle (`dist/automation/cli.js`) from React and browser-state imports by moving `INITIAL_BIN_SPEC` to `shared/gridfinity/types.ts`.
- Update root `package.json` metadata (`pocketry`, `private: true`, executable `pocketry-mcp` bin entry).

## 1.45.0 — 2026-12-16

- Project backups, 3MF, STL, SVG, and DXF files now record which Pocketry version exported them.
- Pocketry opens older projects automatically. Update to 1.45.0 or later to open new saves and backups that use project schema 70.

## 1.44.1 — 2026-12-16

- If another tab saves first, choose **Keep both** to keep editing a separate copy without reloading or losing either version.

## 1.44.0 — 2026-12-16

- Connect a folder from **Library → Settings → Local folder** and save SVGs from Trace without enabling experimental features. Your active library stays selected when you upgrade.
- A one-time notice offers to copy named projects to a folder. Switching opens the verified copy of your current project. The originals stay in Browser storage.

## 1.43.0 — 2026-12-16

- Open a bin, fixture, or fit check in PrusaSlicer on desktop or EasyPrint in a new tab. Both ask before uploading the model to Prusa. Save 3MF and Save STL still work locally.

## 1.42.3 — 2026-12-16

- Added the domain verification file for Pocketry’s Printables Apps listing.

## 1.42.2 — 2026-12-16

- The local outline editor finds the original photo for automatically calibrated SVGs and warns when it uses a blank background.
- The single-SVG bin planner can place a finger scoop across a narrow shaft when a central slot and an end scoop do not fit.
- Local exports include a readable project name and keep format labels such as `fit-check` even for long names.

## 1.42.1 — 2026-12-15

- Explained the four 3MF choices, illustrated both fit tests and added diagrams for the editor layouts.
- Added a task index to Help and updated the quick start and mobile instructions.

## 1.42.0 — 2026-12-15

- Made photo selection available directly from Welcome and simplified the empty Trace screen.
- Added precise dimensions during drawing, easier access to object settings on phones and clearer depth, margin and clearance summaries.

## 1.41.0 — 2026-12-15

- Added local search for settings and tools. Use Search or Ctrl+K (⌘K on Mac).
- Kept the current workspace open while browsing Library, clarified save destinations and restored keyboard focus after dialogs.
- Added sample search and direct library import. Sample links open an editable copy automatically in an empty editor using browser storage. Folder saves require confirmation. With work open, save and switch in one click or explicitly discard an unsaved draft.

## 1.40.4 — 2026-12-15

- Added recovery for labels moved by an interior change and a shortcut to Interior when a hollow bin cannot accept pockets.
- Added Fit to the 3D view and kept automatic framing through layout changes until you pan or zoom.

## 1.40.3 — 2026-12-15

- Kept the photo still while selecting a Trace region and added a warning when the outline may be clipped.
- Added a focused review for estimated edges and moved hints away from canvas controls on small screens.

## 1.40.2 — 2026-12-15

- Watch the first Gridfinity bin tutorial from the welcome screen, Help, or the photo-to-bin quick start.
- Direct feedback emails now go to [pocketryapp@gmail.com](mailto:pocketryapp@gmail.com).

## 1.40.1 — 2026-12-15

- Restored a one-time notice on phones recommending a desktop or laptop while the mobile editor is in development.
- Added a [Wham Bam Systems ULTIM8™ JIG accessory bin](samples/ultim8-accessory-bin/) with an editable project, a two-color 3MF, and four print photos.

## 1.40.0 — 2026-12-14

- Local photo tracing and outline editing now flag possible fold-backs, sharp reversals and small protrusions in `suspectSegments`.
- Use `viewCropPx` in `edit_trace_outline` to zoom in on a feature without changing the traced region or the saved outline.

## 1.39.0 — 2026-12-14

- The single-SVG bin planner now tries a crossing finger scoop, then an end scoop. It preserves enclosed islands and warns when neither option fits the smallest bin.

## 1.38.1 — 2026-12-13

- Store local CLI/MCP diagnostic photo overlays under `.pocketry-cache/overlays/` with bounded pruning (32 newest files / 32 MiB total) instead of accumulating PNGs in the library root.
- Hide vertex labels by default in `edit_trace_outline` when reopening an outline with `edits: []` so final visual review matches the tracing guide without extra flags.

## 1.38.0 — 2026-12-11

- Inspect and edit calibrated tool outlines over their source photos with numbered vertices and zoomed verification overlays. Save edits as a new SVG or update the same source revision.
- Use standalone tracing and bin-design skills for drop-in pockets. The guides cover open tool gaps, symmetry, fit clearance and consent before sharing library or photo data with a hosted assistant.

## 1.37.0 — 2026-12-10

- Inspect a calibrated tool photo from the CLI or MCP, select a region, and trace it to a measured SVG. Use the SVG to design an editable bin and export a fit-check STL.
- Inspect and trace commands save verification overlays in the library folder. MCP clients can also request an inline JPEG preview.

## 1.36.2 — 2026-12-10

- Run local photo tracing in a disposable worker and protect existing SVG files when saving a traced outline.

## 1.36.1 — 2026-12-10

- Add the local Node.js runtime for decoding JPEG, PNG, and WebP tool photos and calibrating them with the same pipeline as Browser Trace.

## 1.36.0 — 2026-12-09

- Add refined side-entry magnets for full-pitch feet. Pocket, finger-access and base controls explain which settings protect the magnet retainers.

## 1.35.0 — 2026-12-09

- Add optional top notches where full 42 mm grid cells meet the perimeter of a stacking rim.

## 1.34.0 — 2026-12-08

- Improved local CLI/MCP bin-design ergonomics: added `includeLayout` to `apply_edits`, exposed conservative placed pocket `boundsMm`, `labelTabSurfaces` writable areas (`null` when covered by the stacking lip), active `snapLabels` state, and `defaultPocketFloorMm` alongside physical `baseHeightMm` in `read_project(detail: "layout")`, supported renaming and mirroring pockets via `update_pocket`, clarified finger-access and hollow-bin material schema notes, and added validated, size-capped MCP image content-block transport support.

## 1.33.4 — 2026-12-07

- Improved mobile touch accessibility: enlarged small destructive controls (including contour delete in Trace and text/selection delete in Bin) to `44×44 px` on touch pointers with clearer spacing from adjacent actions, added a single-tap touch path with a `44 px` hit area for editing the on-canvas Trace ruler length on phones and tablets, and added direct contour selection to the mobile Trace toolbar.

## 1.33.3 — 2026-12-07

- Standardized UI copy and accessibility labels to American English, fixed minor copy bugs (including missing spacing in the pocket removal dialog, storage-neutral sample library copy, touch-appropriate mobile text hints, and sentence-case **Import project**), and accepted locale decimal commas in the on-canvas Trace ruler editor.

## 1.33.2 — 2026-12-07

- Unified core terminology (**Pocket clearance** vs. **Insertion path**, **Keep floor thickness**, **Finger access**, **Experimental features**, and **New bin project** on Trace), replaced the 404 page with a themed screen linking to Trace and Bin, aligned route labels/titles with the router, bound the `[` panel-toggle shortcut across desktop and tablet layouts, and updated in-app Help.

## 1.33.1 — 2026-12-07

- Improved feedback and disabled-control clarity: failed **Add to bin** contour normalization now shows an error toast, Trace detection failures report once instead of twice, Trace announces active tasks with a **Cancel** action for abortable detection, the Bambu Studio multi-color warning appears only when multi-color export is active, and disabled workflow steps and controls explain the next required action inline.

## 1.33.0 — 2026-12-07

- Improved local folder handoff: Trace now honors the active Library storage mode, exposes **Save SVG to local folder** on mobile with a **Copy filename** toast action, moves raw folder request IDs and hashes into collapsible technical details with actionable error text, and passively checks for newer, removed, or competing folder revisions on tab focus without disturbing the open draft.

## 1.32.5 — 2026-12-06

- Improved keyboard and screen-reader accessibility: basic and SVG pocket dialogs now move initial focus into the dialog title, the **3D / Layout** view toggle exposes `role="group"` and `aria-pressed`, pocket and finger-access status badges are exposed via `aria-describedby`, and desktop header links expose `aria-current="page"` and experimental status cleanly.

## 1.32.4 — 2026-12-06

- Surface fit tests now default to **Full surface** when a bin has finger access and no tool pockets, keeping export immediately usable instead of starting in a disabled state.

## 1.32.3 — 2026-12-06

- Local folder saves that hit a newer external revision now show plain recovery choices (**Review latest in Library** and **Save my edits as a new project**), **Project Library** includes a direct **Refresh** button, and competing revisions display timestamps and clarify that other live versions are kept as copies.

## 1.32.2 — 2026-12-06

- Mobile Quick Adjust now matches desktop finger-access depth limits, legacy scoop promotion, fixed pocket minimum depth (`1 mm`), undo labels, and the **Adjust fixture** heading for ULTIM8 fixtures.

## 1.32.1 — 2026-12-06

- Clicking **Trace a Photo** on the empty Trace screen now opens the photo picker directly, and mobile manual calibration shows inline first/second ruler point prompts instead of a redundant **Set scale** button.

## 1.32.0 — 2026-12-06

- In the experimental MCP interface, preview changes with `apply_edits` and pass the returned `previewToken` with the same edits to `commit_project`. If a referenced SVG changes before commit, Pocketry rejects the edit.
- The MCP tool catalog is about 40% smaller. To edit a copy, call `copy_project` and then `commit_project`. Existing staged edit workflows using `stage_edits` and `planId` remain available through the CLI.

## 1.31.1 — 2026-12-06

Maintenance release.

## 1.31.0 — 2026-12-06

- Set Gridfinity pitch, exact bin dimensions, base hardware, and pocket-depth behavior from the local CLI or MCP.
- Add rectangular, rounded-rectangular, and circular pockets by dimension, then arrange them together.
- Configure label tabs and place raised or inset text and hardware symbols, with control over lettering color and rotation.

## 1.30.0 — 2026-12-05

- Preview snap-in labels installed by default. Edit label locations, wording, offsets, rotation, and hardware symbols in Surface text and Layout. Preserve assignments through compartment changes and keep existing fixed lettering on socketed bins.
- Choose raised or flush color-filled lettering for snap-in labels and ordinary surface text. New tab lettering faces the compartment opening by default. Separate labels with inset lettering export face down.

## 1.29.0 — 2026-12-04

- Expose pocket `cornerRoundMm`, `topFilletMm`, and `bottomFilletMm` in layout reads and pocket edits, and reject pocket depth or fill-height edits that would silently clamp pocket edge fillets.
- Return created object IDs (`created`) and fill-height-adjusted pocket depths (`adjustedPockets`) from `apply_edits` and `stage_edits`, and expose base hardware, wall slant, and dormant compartment state in `read_project(detail: "layout")`.
- Report the package version in MCP `serverInfo.version`, decode UTF-16 and UTF-8 BOM SVG imports, fail fast on 3D export layout errors before launching the geometry worker, round fill-height depth adjustments cleanly, and trim redundant MCP schema text to keep `tools/list` compact.

## 1.28.0 — 2026-12-04

- Design experimental snap-in labels and retaining sockets for bin tabs, adapting [Cullenect Labels v2](https://github.com/CullenJWebb/Cullenect-Labels) by Cullen J Webb. Assign blank or lettered labels to sockets and export them separately as 3MF.
- Use a flush label face by default. Enable an expanded face to follow the rounded shelf contour. Keep label and fit settings when switching faces or turning snap-in labels off.
- Keep raised sub-bin label front edges in the bin body color by default, with an option to match the rim.

## 1.27.1 — 2026-12-03

- Enforce local staged-plan count and byte limits even when plan timestamps tie, and reject staging without modifying files if the library directory scan hits its entry limit.
- Run local CLI and MCP SVG bin planning, SVG pocket import, and 2D `layout-svg` previews in a cancellable worker with a 30-second time limit so MCP remains responsive to `ping` and cancellation.

## 1.27.0 — 2026-12-02

- Resize rectangular Gridfinity bins, remove pockets, and add, update, or remove finger access through the local CLI and MCP.

## 1.26.0 — 2026-12-02

- Add calibrated SVG pockets to a solid bin and adjust their position, rotation, clearance, and depth through the local CLI or MCP. Staged edits detect changes to their source SVG files before publication.
- SVG layout previews draw rigid-pocket perimeters and flag complex layouts that still show individual cell edges.

## 1.25.0 — 2026-12-01

- Preview a saved bin from above with `export_revision` using `layout-svg`. The local CLI and MCP generate the SVG without building a 3D model.
- Identify grouped pockets and finger access by `placementGroupId` in layout reads. MCP clients can also use uppercase or mixed-case `.svg` filename extensions.

## 1.24.0 — 2026-11-30

- Stage validated project edits and use a plan ID to commit or copy them through the local CLI or MCP.
- Discover the exact arguments for edit and SVG tools from the MCP tool catalog.

## 1.23.0 — 2026-11-30

- Export thin surface fit-check STLs for saved bin revisions through the local CLI or MCP. Choose tool outlines or a full plate and set the thickness.
- Save calibrated SVG outlines from Trace directly to a connected local folder for import through the CLI or MCP.

## 1.22.0 — 2026-11-30

- Inspect saved bin dimensions, pocket depths, and layouts through the local CLI and MCP without loading polygon vertices.
- Stage a single-pocket bin from an SVG in the connected library folder or from inline SVG and import it with a plan ID. Read-only previews still return an editable project.

## 1.21.0 — 2026-11-30

- Plan and export single-pocket SVG Gridfinity bins and saved projects from the command line with `npm run export:bin` (`--svg`, `--preview`, `--project`), using input-derived filenames without silent overwrites.
- Add `preview_svg_bin` to the local CLI and MCP server to size a single-pocket Gridfinity bin from a closed SVG outline and return an editable project ready for `import_project`.

## 1.20.0 — 2026-11-25

- Open an editable design from a public HTTPS JSON link or a Google Drive file link on sites with Drive enabled. Choose a project from a shared library or link directly to it.

## 1.19.1 — 2026-11-25

- Guide AI assistants through locally saved, human-reviewed bin designs and encourage a printed fit check before the full bin.

## 1.19.0 — 2026-11-24

- Send a photo report directly from the Trace Outline controls with tracing details and an optional reply email. Pocketry automatically resizes a copy of large photos to fit.

## 1.18.0 — 2026-11-24

- Report tracing problems from a small link below the photo, with an original-photo and tracing-details download, an email link, and a clear sharing warning.
- Publish AI assistant guidance for authorized photo reports, bug and enhancement requests, and development contributions.

## 1.17.0 — 2026-11-24

- Enable experimental local folder storage in App settings, then connect or restore access directly from Library. Library uses compact project actions and shows the current storage mode.
- Resume the same folder project and draft after reload. Recover interrupted saves and transfers, and restore older folder libraries from Library.
- Export a compact copy of a saved bin project or the full Library without undo and redo history.
- Copy, edit, validate, and export saved folder projects with a local JSON CLI or MCP server.
- Reserve a project for one automation worker at a time with a local edit lock that releases when the worker exits.

## 1.16.1 — 2026-11-24

- Search sample designs by tool, model, or feature. Share individual design pages with photos and print downloads, or open an editable copy directly in Pocketry.

## 1.16.0 — 2026-11-24

- Trace detects paper corners when it can't identify a Pocketry sheet. Review the handles and confirm A4 or US Letter to correct perspective.

## 1.15.5 — 2026-11-21

- Keep fixed pocket depths measured from the solid fill surface by default. Turn off the option to hold the pocket floors in place.

## 1.15.4 — 2026-11-21

- Open the private feedback form directly at `/feedback`. Help and the README invite AI assistants to draft reports for users to review.
- Browse a photo-to-bin quick start and sample project downloads on the public site.

## 1.15.3 — 2026-11-21

- Prevent vertical scrolling over **Sensitivity** on phones from changing it and rerunning outline detection, expand the phone **Adjust outline** tray so **Symmetry & straighten** is immediately visible, and pin **Cancel** and **Apply** at the bottom of the **Symmetry & straighten** dialog.

## 1.15.2 — 2026-11-21

- **Erase points** keeps the points a stroke has already erased when the press ends without a release, for example when the browser cancels it, the window loses focus or is resized, or the view zooms. Those points used to come back with no message. Escape still discards the stroke, and a note appears when a stroke cannot be applied.

## 1.15.1 — 2026-11-20

- Reject oversized saved history and surface-label collections before expanding validation errors; preserve legacy project defaults and empty Trace recovery. Update dependencies used by SVG imports and local hosting/development.

## 1.15.0 — 2026-11-20

- Add one Send feedback entry for account-free problem reports and suggestions with an optional reply address.

## 1.14.1 — 2026-11-19

- Restore **Symmetry & straighten** to Trace’s **Outline** panel and the phone’s **Adjust** controls by default.

## 1.14.0 — 2026-11-19

- Choose **Retry at higher resolution** in Trace to rerun Tool edges at 768 px when a thin shaft or printed rail is missing from the outline. The first trace still uses 512 px. Undo restores the previous outline.

## 1.13.0 — 2026-11-18

- Edit outline now offers Edit points, Select multiple, Erase points, and Done in a fixed toolbar. Move or delete a selection in one undoable edit, or brush over points with the smaller 20 px eraser. An interrupted box selection keeps the previous selection.

## 1.12.7 — 2026-11-18

- Keep bright metal parts in a Tool edges trace when a stray line of sheet printing or shadow reaches the region's edge; such traces no longer fall back to Color contrast and lose the part.
- Remove the calibration sheet's 100 mm bar where a tool's shadow lies across it, so long pieces of the bar no longer stay attached to the outline.

## 1.12.6 — 2026-11-18

- New Trace point outlines replace nearly straight runs with one edge when all intervening vertices are within 0.30 mm of that edge by default. Adjust this tolerance in App settings → Advanced settings. Sharp corners stay available for editing. A rejected edge no longer restores points already removed elsewhere.
- Experimental outline editing includes a point eraser. Hold and drag over points on one contour. Points needed to preserve the contour stay visible, and release commits the deletions shown in the preview as one undoable edit.
- Recognize a calibration sheet whose printed markers have thin light streaks, instead of reporting it as incomplete or rejecting its geometry.

## 1.12.5 — 2026-11-18

- Simplify Trace’s Edit outline controls and keep them visible without scrolling. Click an edge to add a point, drag a point to move it, or right-click to remove it. Turn on Editable curves to shape an edge with handles.
- Move Correct brushes, multi-select, section repair, manual smoothing, and contour transforms behind the experimental features switch. Find Correct under Manual detection settings or the mobile Adjust tray.

## 1.12.4 — 2026-11-17

- Keep Trace contours editable after an empty click and clarify point editing, the next-photo action, and scale guidance for thick tools.
- Frame pockets outside the bin in Layout, rotate an overlapping pocket selected from the object list, and clarify arrange and snap controls.

## 1.12.3 — 2026-11-16

- Export surface-anchored tilted pockets whose floors cross the fill surface,
  including older saved projects and split sections, while preserving their
  rounded openings.

## 1.12.2 — 2026-11-16

- Add the Craftsman 25' tape measure sample with an editable project, multicolor 3MF, and photos of the printed bin and tape measure.

## 1.12.1 — 2026-11-15

- Give ULTIM8-compatible fixtures a separate Help page, keeping the main guide focused on photo-to-bin steps and preserving existing fixture-help links.

## 1.12.0 — 2026-11-15

- Require Node.js 26 LTS for builds and Node-hosted installs. Upgrade Node before updating; Docker continues to serve the app with NGINX.

## 1.11.3 — 2026-11-15

- Restore command-line STL and 3MF bin exports when running with tsx.

## 1.11.2 — 2026-11-15

- Import native Inkscape SVG outlines with editor metadata and paint-order styles; explain how to flatten unsupported clipping effects.

## 1.11.1 — 2026-11-15

- Confirm switching to Color contrast when enabling interior holes from Tool edges, distinguish outline movement from photo movement, and add help hints to the Outline actions. Move manual detection settings below the contour list.

## 1.11.0 — 2026-11-14

- Import an SVG outline in Trace to adjust its points over the photo. An outline exported from the same photo returns to its exact position; other files are placed at true size and turned to fit the current outline. Replace or add to the current outline as one undoable step.
- Move & rotate a contour over the photo by dragging it, turning a handle, or typing values, without changing its size.

## 1.10.0 — 2026-11-14

- Improve tool outline detection on light calibration sheets, including dark, reflective and clear parts. [Comparison report](docs/outline-detection-1.9-to-1.10.md) · [Interactive report](client/public/reports/outline-1.9-to-1.10/index.html).
- Automatically smooth outlines and bridge small dips for cleaner pockets.
- Add brush corrections, editable curves, section repair, symmetry and straightening.
- Restart detection or switch methods without repeating photo setup; restore outlines and settings together with Undo.

## 1.9.0 — 2026-11-12

- Import closed SVG outlines as editable pockets with physical dimensions or a width override.
- Calibration-sheet v3 recommends photographing tall objects from farther away and allows zoom, with unchanged markers and dimensions.

## 1.8.3 — 2026-11-05

- Describe wall conflicts correctly for raised or lowered pockets without tilt, and show one authoritative wall error instead of a duplicate layout warning. Invalid wall cuts still block export.

## 1.8.2 — 2026-11-05

- Place linked pocket copies in nearby clear space, avoiding existing pockets, finger access, and surface labels instead of stepping them out of the bin. If no clear position is found, keep the copy on its source and explain how to move it.

## 1.8.1 — 2026-11-05

- Keep a visible placement guide in Layout while raised or tilted pocket outlines update, with progress and unavailable-outline messages.

## 1.8.0 — 2026-11-05

- Warn when surface text or hardware-symbol strokes may disappear with a typical 0.4 mm nozzle. Select the affected label from the warning to adjust its font or size; exports remain available.

## 1.7.3 — 2026-11-05

- Add Bambu 3MF color compatibility and a Prusa color preview 3MF that automatically sets up filament slots and colors in PrusaSlicer 2.9.7 and 3.0 alpha12/alpha13. The Prusa preview loads a temporary printer setup; choose the actual printer before printing. Regular multi-color export retains separate named parts.

## 1.7.2 — 2026-11-05

- Fix "Raise the pocket" errors after moving an experimental group or rotating pockets about Z. Moving or turning pockets no longer changes their depth or elevation.

## 1.7.1 — 2026-11-05

- A label that doesn't fit no longer blanks the 3D preview: the bin still previews, the label is outlined in Layout and listed with a link to place it, and export waits until it is fixed. New text starts in a clear spot instead of over a pocket, and on lipped bins clear of the stacking lip's overhang.
- Labels on sub-bin tabs follow their sub-bin when you change rows, columns or bin size. Labels whose tab disappears stay flagged until you restore that tab or move them, including after reopening a saved project. Fix the invisible "Retry preview" button.

## 1.7.0 — 2026-11-05

- Choose independent label-background colors, with adjustable material thickness, in the preview and multicolor 3MF exports. Existing labels keep their body color.

## 1.6.1 — 2026-11-05

- Warn before multi-color 3MF export about the Bambu Studio 2.9.1.70 color-import issue, with a link to the fix in progress.

## 1.6.0 — 2026-11-05

- Add hollow-bin compartments, dividers, scoop bottoms, and rounded floor edges, with optional divider-top coloring.
- Add adjustable, recessed label tabs with front rims, raised text, and 18 hardware symbols from [GFLabel](https://github.com/ndevenish/gflabel), including support for slanted compartments and multicolor export.
- Support taller bins up to 60U, automatic wall thickness, and experimental slanted walls with single-wall tilts and support wedges.
- Add Wham Bam Systems ULTIM8-compatible fixtures with arbitrary millimeter dimensions, configurable peg bottoms, and 1:1 SVG alignment layouts.
- Add manually drawn Trace contours and preserve photo layouts as separate editable pockets and holes. This can be used to add multi-level pockets for things like a belt clip on a tape measure (see the [Craftsman sample](samples/craftsman-tape-measure/)).
- Experimental groups move and rotate objects together while geometry-linked copies keep independent positions.
- Improve tilted-pocket geometry and insertion clearance, plus floor/interior coloring in previews and multicolor 3MF exports.

## 1.5.1 — 2026-10-16

- Reject oversized project/library backups and excessive geometry before processing; preserve existing work on rejected imports. Prevent repeated portable fonts from multiplying validation, history, and preview memory use.
- Check photo dimensions before decoding, including recovered Trace photos; accept still images up to 50 megapixels.
- Remove the remaining vulnerable Tailwind dependency chains. Styling now requires Safari 16.4+, Chrome/Edge 111+, or Firefox 128+.
- Remove unused database/session/authentication dependencies and update the Express, Vite, and Vitest security dependency chains.
- Add Docker self-hosting with a static web server and instructions for browser-local storage, backups, and upgrades.

## 1.5.0 — 2026-10-16

- Clearer photo-to-bin onboarding, workspace shortcuts, calibration downloads, and in-app sample project/library import with save protection. Surface text and its font, color, placement, and editing controls are available by default.
- Improved Trace straightening and symmetry controls, photo/contour alignment, preview zoom, and perspective correction using original pixels up to six megapixels. Keep the full photo visible after correction, with direct contour editing and Start over controls.
- Add traced tools to Bin before choosing Fixed depth, To Floor, or Through beside each pocket; printable export waits for all depths. Preserve choices through recovery, respect the bin base, and show export blockers with links to their controls.
- Preserve native rounded geometry and material partitions in STL/3MF export. Allow overlapping pockets with warnings, including tilted and below-surface intersections. Save project colors and copy exact colors between features.
- Keep project identity, destination, save status, and recovery downloads visible. Protect unnamed drafts, stale edits from other tabs, queued-tool destinations, unreadable/newer library entries, and failed saves. Use project/library export for backups.
- Safer Trace selection, undo/redo, ruler replacement, and destructive-edit confirmation, with clearer photo-upload and empty-detection errors. Improve desktop workflow panels and collapsed rails, mobile move/rotate controls, pinch navigation, and mouse/pen panning.
- Expand the sample library to 16 designs with Bessey/Gerber projects, print photos, and grouped downloads; add editable photo-matched labels to six projects. Refresh Help, screenshots, Gridfinity attribution, and flat-bottom/jig/Through-pocket guidance.
- Restrict development hosting to loopback, restore Vite Host/filesystem checks, and block Vite's desktop-editor launch endpoint, including dot-segment bypasses. Pocketry's Trace/Bin editors and production hosting remain unchanged.
- Remove the unused server image API, upload parsing, and image storage; projects and traces remain browser-local.

## 1.4.0 — 2026-10-06

- Improved photo tracing for thin reflective tools, with symmetry, upright alignment, and clearer sensitivity controls.
- Faster 3D editing and corrected tilted-pocket openings, floor limits, and edge rounding.
- Refined desktop, tablet, and phone controls, selection, undo, and saving.
- Added Wiha driver examples, stacking notes, and a header feedback menu.

## 1.3.0 — 2026-10-04

- Experimental surface text with built-in and portable system fonts, easier editing, and separate label parts in 3MF exports.
- Experimental adjustable wall thickness for empty bins (0.95–3 mm).
- Added a dimensions hint explaining height units and the rounded stacking lip.
- Improved text placement, previews, and project backups; fixed pocket edits carrying over between selections.

## 1.2.0 — 2026-09-29

- Adjustable colored borders for bins without stacking lips; hollow-bin floors use the pocket-floor color. Both support multi-color 3MF export.
- Cleaner pocket outlines and improved inspection defaults.
- Longer finger-access grooves and automatic pocket-depth adjustment when changing fill height.
- Added a mini socket set example project and print photos.

## 1.1.1 — 2026-09-27

- UI cleanup and consistency updates.

- Rotate generated pockets freely on all three axes and raise or lower them without changing their dimensions. Depth sets the extrusion thickness; the surface opening follows the solid’s intersection with the fill.
- Reset pockets to their original X–Y plane while preserving Z rotation, position, elevation, and dimensions. Earlier profile prototypes migrate to ordinary pockets.
- Choose X or Y when inspecting a pocket in 3D, with pocket outlines hidden by default and an option to show them; leaving the pocket restores the full bin preview.

## 1.1.0 — 2026-09-26

- Added experimental pocket tilt, 3D move and rotate controls, multi-selection, alignment, distribution, and linked designs.
- Double-click pocket and finger-access names to rename them inline; duplicates now receive distinct copy names, including linked copies and multi-selection duplicates.
- Simplified the editor to Controls on the left (default) and Workflow left, properties right; both respect the experimental-tools toggle, which recommends Workflow when enabled.
- Clarified and left-aligned the Finger access add button; removed duplicate Properties headings and grouped depth controls and split-section selection in an initially expanded Depth section.
- Added the Wiha drivers example, showing adjustable solid fill height for stacking.

## 1.0.0 — 2026-09-26

Initial versioned baseline.

- Photo tracing, calibration, custom Gridfinity bins, fit checks, and exports.
- Adjustable solid fill height and customizable, non-rectangular bin footprints.
- Local project library, backups, undo, and sample projects.
- Faster previews and improved project recovery.
- Better Fusion DXF compatibility and calibration-marker detection.
- Added the About version number and version history.
