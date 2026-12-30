# Local Pocketry automation

Use the CLI or an MCP host to work with completed revisions in a
[connected project folder](library-folder.md). Drafts and pending autosaves
remain in the editor. The process operator selects the library root before
starting the tool.

Before a hosted MCP client makes its first library call (including `list_imports`),
get consent for that provider and batch to receive filenames, local paths,
calibration, dimensions and requested vertices. A photo-derived JPEG is shared
with the model when `includeOverlayImage: true`. Obtain separate permission for
those pixels unless the user already included them in the batch consent.

## AI-assisted bin-design handoff

Work with the person to confirm tool dimensions, pocket depths, finger access,
and clearance before publishing a design. Outline tools from calibrated photos
or measured SVGs, and show the proposed footprint, layout, depths, and grip
access for review. Treat photo-derived dimensions as estimates. For drop-in
pockets, follow the [storage-footprint guidance](assistant-skills/core/pocketry-photo-tracing-guide.md#estimate-the-footprint-of-a-tool-in-a-storage-pocket)
and specify 0.5 mm per side in Bin as a starting point after checking the nominal outline.

Keep the outline clear of all material along the insertion path. For a broad,
shallow recess in the outer edge, join its shoulders with a gentle indent into
verified empty space. Bridge fine notches that would leave a fragile tooth. For
an open gap bounded by two parts, follow both sides and the closed end with one
outer contour. Keep the wall connected to the bin. Round its end where the gap
narrows below the desired wall plus both side clearances (2.2 mm for a 1.2 mm
wall and 0.5 mm per side). Bridge a narrower mouth and report its width. Reserve
Hole contours for fully enclosed openings. Use `replace_span` to place the curve.
Recheck the solid opening after clearance.

`stage_svg_bin` and `preview_svg_bin` require the measured seating depth
(`options.objectDepthMm`), default to 0.3 mm clearance, auto-rotate, and
`fingerAccess.placement: "auto"`. The planner first tries a central crossing
`oblong-deep-scoop`. For elongated tools it next tries an end `deep-scoop`,
then checks for a crossing farther out or across a narrow shaft. If no scoop
fits, it omits finger access and returns a warning.
Set `options.clearanceMm` explicitly for a drop-in pocket and disable
`options.autoRotate` to retain photo orientation. For an existing pocket,
`update_pocket` takes `settings: { clearanceMm: 0.5 }`. The `layout-svg`
shows nominal paths. Use the solid or fit-check export to judge the opening.

`stage_svg_bin` plans a single-pocket Gridfinity bin from a closed SVG outline
(either an `svgRef` `.svg` filename directly inside the connected library folder
or inline `svg` text), writes a content-addressed staged plan file
(`pocketry-plan-<sha256>.json`), and returns a compact sizing summary and
`planId` without writing to the project journal. Pass that `planId` directly to
`import_project` to publish the editable project without echoing polygon
geometry. For a strictly read-only preview (no staged file written), call
`preview_svg_bin`: it returns `{ summary, project }` by default (pass `project`
as `document` to `import_project`), or `{ summary }` when `includeProject` is
`false`. `create_project` publishes an **empty** Gridfinity bin with basic size
and fill settings. `import_project` can also publish a complete, schema-valid
editable Pocketry backup `document`; the editor can create and save full
multi-pocket designs to the connected folder. To inspect an existing project's
IDs, dimensions, pockets, finger access, and labels without dumping polygon
vertices, call `read_project` with `detail: "layout"`.
The edit commands cover the settings listed below, including configuring Gridfinity or exact-mm bins and base hardware (`set_bin_spec`, `create_project`), placing/adjusting/removing calibrated SVG or parametric basic pockets (`add_svg_pocket`, `add_basic_pocket`, `arrange_layout`, `update_pocket`, `remove_pocket`), adding/adjusting/removing finger access (`add_finger_access`, `update_finger_access`, `remove_finger_access`), and authoring label tabs and raised text/hardware-symbol labels (`set_label_tab`, `add_label`, `update_label`, `remove_label`). Use Pocketry in the browser for custom footprints, split pockets, tilted or profiled pockets, snap-in label sockets, or other design changes rather than assuming an unsupported command exists.

After a successful publication, check its outcome and validation findings.
In Pocketry, refresh the connected folder and open the named project in Bin
with the person. Review Layout and 3D and let them adjust the design. The CLI
and MCP do not open the browser editor. Encourage a thin fit-check print with
the real tools before the full bin; a surface check does not test pocket depth,
insertion, or baseplate fit.

## Setup

From a checkout with Node.js 26, run `npm ci` and `npm run build:automation`.
In Pocketry, open **Library → Settings → Local folder**, choose a folder, and save a named project.
Pass the absolute path to the resulting `pocketry-library` subdirectory.

```sh
node dist/automation/cli.js --library "/path/to/pocketry-library" capabilities </dev/null
printf '%s\n' '{"limit":10}' |
  node dist/automation/cli.js --library "/path/to/pocketry-library" list_projects
```

The CLI reads one JSON arguments object from stdin, treats EOF without input
as `{}`, and writes one JSON response to stdout. A command error returns
`{"ok":false,"error":{"code":"validation","message":"Invalid command arguments."}}`
with a nonzero exit status. Errors can also include an edit index, expected
and current heads, or validation findings. A successful command can return
an uncertain or conflicting publication outcome. Check the outcome status
before attempting another mutation.

Keep the installed `node_modules` and `client/public/` (or `dist/public/`)
assets alongside the build. The geometry worker resolves
`manifold-3d/manifold.wasm` from `node_modules` and bundles the same Three.js
typeface data as the editor; the photo tracing worker (`trace-worker.js`)
resolves `@jsquash/{jpeg,png}` and `@dusrel/image-webp` (`libwebp v1.6.0`) WebAssembly codecs from `node_modules` plus
the bundled OpenCV.js (`client/public/opencv/`, including `package.json`) and
TEED ONNX models (`client/public/models/teed/`) relative to the automation
bundle rather than the current working directory. Project backups carry
supported embedded font sources and glyphs, so saved labels do not depend on
fonts installed on the machine running the CLI. The automation build copies the
project license, [NOTICE](../NOTICE), and supplemental licenses into
`dist/automation/`. Distribute those files with the worker, including
`licenses/GridfinityExtended-GPL-3.0.txt`, and retain the notices for the
installed npm dependencies. A full browser build also emits
`dist/public/NOTICE.txt` with its bundled dependency notices.

## MCP over stdio

Add a local MCP server using an absolute Node 26 executable and CLI path,
adjusting the example for your host’s configuration format.

```json
{
  "mcpServers": {
    "pocketry": {
      "command": "/absolute/path/to/node",
      "args": [
        "/absolute/path/to/pocketry/dist/automation/cli.js",
        "--library",
        "/absolute/path/to/pocketry-library",
        "mcp"
      ]
    }
  }
}
```

The server implements MCP [2025-11-25 initialization](https://modelcontextprotocol.io/specification/2025-11-25/basic/lifecycle),
[stdio framing](https://modelcontextprotocol.io/specification/2025-11-25/basic/transports#stdio),
and [tool listing and calling](https://modelcontextprotocol.io/specification/2025-11-25/server/tools).
It uses a small stdio adapter with the existing Zod schemas and no extra SDK
dependency. Configure newer hosts to negotiate the handshake-era protocol.
The server writes JSON-RPC to stdout and diagnostics to stderr. Tool responses
include structured content and a text representation for hosts that display
text.

Example tool call after initialization.

```json
{"jsonrpc":"2.0","id":2,"method":"tools/call","params":{"name":"list_projects","arguments":{"limit":10}}}
```

Example structured content for an empty folder.

```json
{"ok":true,"result":{"projects":[],"nextAfter":null}}
```

## Reopening a traced SVG

When you omit `photoRef` in `edit_trace_outline`, Pocketry looks for the original
photo of a trace calibrated on a sheet or measurement strip. It checks up to
32 eligible photos in the library root (64 MiB total) for an exact match to
`sourcePhotoSha256`. Renaming a photo is fine. If the search misses it, pass
its filename as `photoRef`. For manual calibration, supply both `photoRef` and
the original `calibrationOverride`.

If the photo is missing or the automatic match no longer agrees with the SVG
canvas or calibration, the editor uses the SVG's own scale and warns that the
overlay has a blank background. An SVG without a physical scale still needs
`mmPerPx` or a compatible calibrated photo. The reply includes `photoRef` only
when the overlay uses the photo. An incompatible explicit `photoRef` fails
validation so you can correct the selection.

## Command surface

| Command | Effect |
| --- | --- |
| `capabilities` | API, folder and project versions, supported edits, export formats, and limits |
| `list_projects` | Compact summaries in project-ID order. Pass `nextAfter` back as `after`. |
| `list_imports` | List root `.svg` outlines (`imports[].name`, for `svgRef`) and root photos (`.jpg`/`.jpeg`/`.png`/`.webp` as `photos[].filename`, for `photoRef`, excluding generated `pocketry-export-*` overlays) directly inside the connected library folder. |
| `inspect_photo` | Validate a root photo (`<= 10 MiB`, `<= 50 MP`, `<= 16,384 px` per side, still JPEG/PNG/WebP only), apply EXIF orientation, auto-calibrate (Pocketry ArUco sheet, measurement aid, or optional `calibrationOverride` in uncalibrated `workingSizePx`: clockwise `paper-corners` with optional `orientation: "portrait"\|"landscape"`, or `manual-ruler`), rectify when applicable, and save a gridded diagnostic overlay PNG in `.pocketry-cache/overlays/pocketry-overlay-<uuid>.png`. Default to local `overlayArtifact.path`; pass `includeOverlayImage: true` on MCP only after obtaining user consent for the session/batch to also return a bounded inline JPEG (`<= 512 KiB`) image block (rejected on CLI). |
| `trace_photo` | Calibrate/rectify a root photo, trace a tool outline inside `roi` (or `defaultSafeRoi` on a recognized Pocketry calibration sheet) using the shared OpenCV/TEED + cleanup/straightening pipeline (optional `boundary`, `highDetail`, `sensitivity`, `includeInteriorHoles`, `marginMm`, `annotateVertices` to draw working-pixel grid ticks + numbered vertex dots, `includeVertices` to return compact indexed vertex rings), return `suspectSegments` hints (zero-width fold-backs, sharp reversals, isolated nubs with vertex index spans and padded `boundsPx`), write an ROI-zoomed contour verification overlay PNG into `.pocketry-cache/overlays/` (reporting `overlayCropPx` in working pixels; default to local `overlayArtifact.path`, passing `includeOverlayImage: true` on MCP only with user consent for the session/batch), and optionally save a calibrated `<stem>.svg` (`saveSvgName`, refusing overwrites, `pocketry-*` names, and reserved device names) ready for `stage_svg_bin` or `add_svg_pocket`. |
| `edit_trace_outline` | For compound tools, use `replace_span` for a single grip, taper or face. `apply_symmetry` acts on the selected contour as a whole. See the [storage-footprint guidance](assistant-skills/core/pocketry-photo-tracing-guide.md#estimate-the-footprint-of-a-tool-in-a-storage-pocket). Reopen with `edits: []` (which hides vertex labels by default; pass `annotateVertices: true` to show them) and request `includeVertices: true` for returned coordinates. Inline source and edit points share a 20,000-vertex budget. Replacement requires the same source filename and its current SHA-256. Save inline contours to a new filename. Edit a traced or SVG contour directly in working-pixel coordinates (`svgRef` or inline `contours` — including `trace_photo(includeVertices: true)` output unchanged — optionally paired with `photoRef` + `roi` + `calibrationOverride` to re-render the ROI-zoomed verification overlay on the rectified photo, verifying `sourcePhotoSha256` and calibration scale parity when reopening a traced SVG). See [Reopening a traced SVG](#reopening-a-traced-svg) for automatic matching. Use `viewCropPx` to zoom the overlay onto a feature or `suspectSegments[].boundsPx` without changing the ROI or contour. Supports ordered batches (up to 32 edits; order multiple non-wrapping index-shifting edits from highest index to lowest index within a batch, and apply wrapped `replace_span` edits crossing vertex `0` separately before refreshing indices) of `replace_span`, `delete_vertices`, `move_vertex`, `insert_vertex`, `add_contour`, `remove_contour`, `set_contour_role` (`pocket`\|`hole`), `apply_symmetry` (`left`\|`right`\|`average`, optional `alignUpright`), and `simplify` (`toleranceMm`), re-normalizes orientation, rejects zero-area pockets, flags crossings (`crossesItself`, refusing to save crossing outlines) and `suspectSegments` (fold-backs, sharp reversals, isolated nubs), writes an overlay PNG into `.pocketry-cache/overlays/` (optional `annotateVertices`, defaulting to `true` when `edits` is non-empty and `false` when `edits` is empty; default to local `overlayArtifact.path`, passing `includeOverlayImage: true` on MCP only with user consent for the session/batch), and optionally saves via non-overwriting `saveSvgName` or lock-serialized compare-and-swap `replaceSvg` (`{ svgRef, expectedSha256 }`). |
| `read_project` | Saved summary with optional pinned `revision`. Choose `detail: "layout"` for compact IDs/dimensions/envelope (including physical `baseHeightMm`, `defaultPocketFloorMm`, base hardware, wall slant, dormant compartment state, computed `labelTabSurfaces` writable bounds or `null` when covered by the lip, active `snapLabels` metadata, conservative world-space pocket `boundsMm`, and effective/requested pocket and finger-access edge radii) without polygon vertices, or `"geometry"` / `"history"` explicitly. |
| `validate_project` | Document and layout findings without building solids |
| `begin_edit` | Acquire an MCP edit session and return the current revision and an edit token |
| `end_edit` | Release the edit session held by this MCP connection |
| `apply_edits` | Read-only preview of a batch against a pinned revision; writes nothing and returns `previewToken` (or `null` if invalid, binding `projectId`, `baseRevision`, `edits`, and referenced SVG digests), `summary`, surviving `created` IDs (`pocketIds`, `fingerIds`, `labelIds`), any fill-height-adjusted `adjustedPockets`, optional post-edit `layout` (when `includeLayout: true`), and validation findings |
| `stage_edits` | CLI only. Preview and stage a validated batch as `pocketry-plan-<sha256>.json` in the library folder, returning a content-addressed `planId` (bound to `projectId` and base revision) plus `summary`, `created` IDs, any `adjustedPockets`, and validation findings for CLI `commit_project` or `copy_project` |
| `preview_svg_bin` | Read-only preview of an editable single-pocket Gridfinity bin from `svgRef` (an `.svg` file in the library folder) or inline `svg`. Writes nothing; returns `summary` and `project` by default (set `includeProject: false` for a sizing-only preview). |
| `stage_svg_bin` | Plan and stage a single-pocket Gridfinity bin from `svgRef` or inline `svg` as `pocketry-plan-<sha256>.json` in the library folder. Returns compact `summary` and `planId` for `import_project` without echoing geometry. |
| `create_project` | Commit a new named Gridfinity or exact-mm (`arbitrarySizeMm`) project with optional `gridX`, `gridY`, `gridPitch`, `heightUnits`, `lip`, `fill`, `flatBottom`, `magnetHoles`, `screwHoles`, `magnetCrushRibs`, and `adjustFixedPocketDepths` |
| `import_project` | Commit a staged `planId` (from `stage_svg_bin`) or an editable backup `document` as a named project, preserving internal object IDs |
| `copy_project` | Copy a pinned source with fresh project identity. Over MCP this is a pure copy (follow with `commit_project` to edit the copy); over the CLI you may also pass a staged `planId` (from `stage_edits`) or inline `edits` before publishing the copy. |
| `commit_project` | Apply inline `edits` (with optional `previewToken` from `apply_edits` to verify the revision, edits, and referenced SVG files still match the preview) or a CLI-staged `planId` (from `stage_edits`) to an existing project with its expected head token. Over MCP, only `apply_edits` (read-only preview) and `commit_project` (publish) advertise the edit-batch schema so `tools/list` stays compact. |
| `inspect_request` | Retrieve durable publication evidence after a lost reply. Optionally pass the candidate `revision` when the full folder scan fails. |
| `keep_both` | Choose a version for the original ID and copy other live heads, given every expected head |
| `export_revision` | Save STL, [3MF](#export-formats), surface fit-check STL (`fit-check-stl`, optional `thicknessMm` 0.4–3 default 0.6 and `fitCheckStyle` `outline`\|`full` default `outline`), 2D top-down layout preview SVG (`layout-svg`, no 3D build), or an editable backup from a pinned revision as `pocketry-export-<slug>-<uuid>.<ext>` in the library folder. 3D formats (`stl`, `3mf*`) fail fast with `validation` on layout errors before launching the geometry worker. |

In a complex `layout-svg` preview, the header indicates when rigid pockets
show individual cell edges. The preview keeps their footprints and uses a
shared work limit for merging edges across pocket openings and shafts.

Mutations take a library-scoped `requestId`. Create, import, and copy require
`expectedBase: null` for the new identity. For an existing project,
`commit_project` requires `expectedBase` equal to its saved revision token.
Copy also takes the source `projectId` and `revision`, which deliberately
pin the source even if later edits have been saved. Inspect a lost reply
before retrying with the same ID and arguments. The
[folder publication contract](library-folder.md#publication-and-recovery)
defines the status fields and concurrent reuse behavior. Staged `planId`
handoffs (`stage_svg_bin` → `import_project`, plus CLI-only `stage_edits` →
`commit_project` / `copy_project`) persist verified `pocketry-plan-<sha256>.json`
files directly in the connected library folder; the folder must be writable for
staging and cross-process CLI handoff. If a plan is later pruned, re-run the
staging command (`not-found`); already-published retries with the same
`requestId` still replay idempotently.

### Exclusive edit sessions

To reserve a project across multiple MCP calls, pass its `projectId` to
`begin_edit`. Preview or plan against the returned `revision`. Send that revision
as `expectedBase` and the returned `editToken` with `commit_project`. Use
`end_edit` with the project ID and token when you finish or abandon the edit.
Each MCP connection holds at most one session. Retrying `begin_edit` on the same
connection for that project returns its existing token after a lost reply.

CLI mutations and MCP mutations outside a session acquire an automatic lock for
the operation. Contending writers get `busy` with `details.projectId` and can try
again once the lock releases. Other projects and reads stay available. `keep_both`
locks the existing project and uses new IDs for copies. `editToken` identifies
the live session and can change when retrying the same durable `requestId`.

Workers use Node’s built-in SQLite to take a write lock on a stable file for
each project under `.pocketry-locks` in the library. A read-only lock file rejects
edit attempts with a permission error. The operating system releases
the lock on process exit, including a crash. Keep the directory and its files in
place while workers are running. Workers must share the same files on a local
filesystem. Browser edits use the revision and conflict checks, and those checks
also apply when an automation worker has a lock. [Node SQLite API](https://nodejs.org/api/sqlite.html)

### Edit batches

A batch contains at most 16 semantic edits. Use `update_pocket` to change
an existing pocket's position, rotation, clearance, corner rounding, edge fillets,
or depth. Finger-access placements, the bin footprint, and existing object IDs are
preserved. Compartment changes use the same label-tab attachment behavior as the
editor. `apply_edits` and `stage_edits` return surviving `created` IDs
(`pocketIds`, `fingerIds`, `labelIds`) and any `adjustedPockets` whose depths were
changed by a `fillHeightPercent` adjustment during the batch. A successful batch
that changes the design adds one undo step and truncates the redo tail, as an
editor change would. A rejected batch publishes nothing.

| Edit | Supported settings |
| --- | --- |
| `set_bin_spec` | Update `gridX`, `gridY`, `gridPitch` (`full`/`half`/`quarter`), `arbitrarySizeMm` (`{ width, length }` or `null` to return to a grid), `heightUnits`, `lip`, `fill`, `fillHeightPercent` (solid bins), `adjustFixedPocketDepths` (solid bins), `wallThicknessMm` (hollow bins, or `null` for automatic), `flatBottom`, `magnetHoles`, `magnetStyle` (`standard` or `refined`), `screwHoles`, or `magnetCrushRibs`. Active refined magnets require a 7 mm pocket floor and exclude through pockets, screw holes and standard crush ribs. `gridX`/`gridY` edits require a rectangular Gridfinity bin (or simultaneous `arbitrarySizeMm: null`), pitch-only changes preserve physical size when divisible, magnet/screw holes require full 42 mm Gridfinity feet (`magnetCrushRibs` requires `magnetHoles`), switching `fill` to `none` requires removing pockets and finger access first, and changes that would alter existing finger access or silently clamp pocket edge fillets are rejected. |
| `set_compartments` | Hollow bins. Update `enabled`, `rows`, `columns`, `dividerThicknessMm`, or `scoop`. Rows run from front to back, columns left to right. Both counts range from 1 to 32. Enabling an otherwise unused grid without counts starts with two rows, as in the editor. Divider thickness ranges from 0.95 to 3 mm under the schema, with layout validation enforcing clear span. |
| `add_svg_pocket` | Solid bins. Add a calibrated pocket from an `.svg` file directly inside the connected library folder (`svgRef`), with required `depth` (`mm`, `remaining`, or `through`) and optional `positionMm`, `rotationDeg`, `clearanceMm` (default 0.3), `cornerRoundMm` (0–5, default 0), `topFilletMm` (0–5, default 0), `bottomFilletMm` (0–6, default 0), `name`, and `widthMm` (when the SVG lacks physical units). Rejects `topFilletMm`/`bottomFilletMm` values that would be clamped for the pocket's depth (`bottomFilletMm` applies only to pockets with a floor, not `through` cuts) and `clearanceMm`/`cornerRoundMm` values that collapse the opening. When previewed via `apply_edits` (and passed back via `previewToken` on `commit_project`) or staged through the CLI `stage_edits` command, each referenced SVG's raw-byte SHA-256 digest is pinned so replacing or removing the file before committing fails with `conflict`. |
| `add_basic_pocket` | Solid bins. Add a parametric `rectangle` (`widthMm`, `lengthMm`), `rounded-rectangle` (`widthMm`, `lengthMm`, `cornerRadiusMm`), or `circle` (`diameterMm`) pocket in millimeters without synthesizing an SVG file. Accepts `depth` plus optional `name`, `positionMm`, `rotationDeg`, `clearanceMm` (default 0), `cornerRoundMm`, `topFilletMm`, and `bottomFilletMm`, enforcing the same edge-fillet and opening-collapse guards as `add_svg_pocket`. |
| `arrange_layout` | Solid bins with at least one pocket. Rotate pockets to their min-area OBB and shelf-pack them cleanly without overlap, auto-sizing rectangular Gridfinity bins unless `keepBinSize: true` (or on exact-mm / custom-footprint bins). Rejects grouped objects, overflowing arrangements, or resizes that would alter existing finger access. |
| `update_pocket` | Rename, move, rotate, mirror, re-clear, round edges, or change the depth of an existing `pocketId` (`name`, `positionMm`, `rotationDeg`, `mirrored`, `clearanceMm`, `cornerRoundMm`, `topFilletMm`, `bottomFilletMm`, or `depth` on non-split pockets). Existing placement-group, linked-design, edge-fillet, and opening-collapse guards apply (reducing depth also requires lowering any `topFilletMm` or `bottomFilletMm` that would otherwise be silently clamped). |
| `remove_pocket` | Remove an existing `pocketId` from the layout. |
| `add_finger_access` | Solid bins. Add an independent finger-access cutout at bin-local `centerMm` with optional `kind` (`straight`, `scoop`, `deep-scoop`, `oblong-straight`, `oblong-deep-scoop`, `flat-ended-straight`, or `flat-ended-scoop`), `diameterMm` (6 to 80, default 18), `depthMm` (1 to 120, default 12 or `min(12, diameterMm / 2)` for round `scoop`), `lengthMm` (overall tip-to-tip length for elongated slots), `rotationDeg` (CCW degrees; `0` aligns `lengthMm` along X, `90` along Y), `topFilletMm`, `bottomFilletMm`, and `name`. Round `scoop` rejects `depthMm > diameterMm / 2` (use `deep-scoop` for deeper cuts), dimensions that exceed bin limits are rejected rather than silently shrunk, and `topFilletMm`/`bottomFilletMm` values the exporter cannot honor for the cut's depth, opening size, or kind (`bottomFilletMm` applies only to flat-bottom kinds) are rejected. |
| `update_finger_access` | Update `name`, `centerMm`, `kind`, `diameterMm`, `depthMm`, `lengthMm`, `rotationDeg`, `topFilletMm`, or `bottomFilletMm` on an existing `fingerId`. Existing placement-group, linked-design, bin-dimension, and edge-radius limits apply (lowering `depthMm` or `diameterMm` also requires lowering any `topFilletMm` or `bottomFilletMm` that would otherwise be silently clamped). |
| `remove_finger_access` | Remove an existing `fingerId` from the layout. |
| `set_pocket_clearance` | Set the existing `pocketId` clearance in millimeters per side, from -5 to +5. Positive offsets expand the opening; inward clearance that collapses the opening is rejected. Existing linked-design restrictions apply. |
| `set_label_tab` | Enable, configure, or disable (`enabled: false`) label tabs: `wall` (`north`/`south`/`east`/`west`/`auto`), `width` (`full`/`center`/`left`/`right`), `widthMm`, `depthMm`, `recessMm`, `frontRim`, and `scope` (`outer` or hollow-bin `compartments`). Unavailable on ULTIM8 peg-bottom fixtures. |
| `add_label` | Add a raised or flush color-filled inset label (up to 32 per bin) with `text` and/or bundled hardware `symbol`, plus optional `name`, `surface` (`bin` on solid fill or `label-tab`, rejecting fixed tab placement when snap-in label sockets are active), `positionMm` (auto-placed clear of pockets/tabs when omitted), `font` (`sans`, `sans-bold`, `mono`, `helvetiker`, `helvetiker-bold`), `style` (`raised` or `inset`), `sizeMm`, `heightMm`, `rotationDeg`, `symbolRotationDeg`, `symbolSizeMm`, and `symbolGapMm`. |
| `update_label` | Update wording, hardware `symbol` (or `null` to clear), `name`, `surface`, `positionMm`, `font`, `style` (`raised` or `inset`), `sizeMm`, `heightMm`, `rotationDeg`, or symbol sizing/rotation/gap on an existing `labelId`. Switching `surface` without `positionMm` auto-places the label on the target surface. |
| `remove_label` | Remove an existing `labelId` from the bin. |
| `set_label_text` | Change up to 120 characters for an existing `labelId`. Keep the font, symbol, rotation, and attachment. The font must provide the requested glyphs. |
| `set_materials` | Set `binColor`, `pocketFloorColor`, `stackingRimColor`, `labelBackgroundColor`, `textColor` (six-digit hex or `null`), and enable or disable existing color regions (`colorPocketFloors` also colors hollow bin floors; set `false` for 2-color hollow bins). |

Dimensions and positions are in millimeters, with rightward positive X,
backward positive Y, and upward positive Z in bin space. Coordinates are
relative to the footprint center. Grid body height units are 7 mm. `add_svg_pocket`
and `update_pocket` accept bin-local `positionMm` coordinates and CCW `rotationDeg`.

An imported or copied backup without edits can retain a structurally valid
work-in-progress design with layout errors. The response reports findings.
Automated edits require a layout without errors before publication. Exact
geometry checks and serialization happen at export. Exports can still fail
after a cheap validation passes. Each successful export returns a generated
local path, size, digest, and exact input revision. Exporting twice can
create two artifacts. It does not create another project revision.
The export filename reserves space within its 48-character label for the
format (for example, `fit-check` or `bambu`) before shortening the project name.
When the label has no usable ASCII letters or digits, only the UUID follows
`pocketry-export-` before the extension.

### Export formats

Project schema 73 stores intentional overlap pairs in `intentionalOverlaps`.
Use the full project reader to resolve embedded artwork before exporting.
The bin stores `spec.recessedBorder` separately from the rim color band.
A cutout with `matchBorderDepth` keeps a fixed millimeter depth for use
while the border is off. Enable matching in the editor. Setting an explicit
depth with `update_pocket` releases matching even while it is paused. Omit
`depth` to preserve the match when renaming or moving a pocket. When a
pocket reaches the channel, move pockets individually instead of calling
`arrange_layout`. A border alone can give the bin multiple colors. Existing
color 3MF formats include the raised tops and recessed floor.

The `export_revision` format names remain stable for existing scripts.

| Save 3MF choice | CLI/MCP format | Result |
| --- | --- | --- |
| One color | `3mf` | Body color |
| Multicolor | `3mf-prusa` | Painted model for Bambu Studio and PrusaSlicer with Prusa preview settings |
| Separate parts | `3mf-multicolor` | Named parts for manual filament assignment |

Automation also supports `3mf-bambu` for a painted model without printer
settings. See [filament setup](bambu-3mf-compatibility.md) before slicing.

### Request limits

The CLI accepts 65 MiB of JSON input. MCP accepts 8 MiB per newline-delimited
message and one active tool call per server. The MCP `initialize` reply includes
brief operational `instructions`. Explicit read detail and SVG preview responses
are capped at 4 MiB, `preview_svg_bin` and `stage_svg_bin` accept inline or
library-folder `.svg` files up to 2 MiB, staged plans
(`pocketry-plan-*.json`) retain up to 32 content-addressed files (32 MiB total),
and diagnostic photo overlays are cached under `.pocketry-cache/overlays/`
(retaining up to 32 newest files / 32 MiB total) so the library root stays clean.
Automated layout checks cap placed objects and labels at 256. Photo inspection, tracing, and contour editing (`inspect_photo`, `trace_photo`, `edit_trace_outline`) enforce pre-decode header limits (`10 MiB`, `50 MP`, `16,384 px` per side, still JPEG/PNG/WebP only), reject symlinks/hardlinks, and run in a disposable worker (`trace-worker.js`) with a 60-second timer and 512 MiB JavaScript heap limit so WASM memory is reclaimed after every call. SVG planning,
SVG pocket imports, and `layout-svg` previews run in a cancellable worker with
a 30-second timer and a 512 MiB JavaScript old-generation limit so MCP stays
responsive to `ping` and cancellation notifications. Model exports run in a
worker with a two-minute timer and a 512 MiB JavaScript old-generation limit. WASM and external buffers are outside that heap cap.
Model artifacts are limited to 192 MiB. Editable backups use the editor’s
64 MiB import limit. MCP checks cancellation before publishing a project
revision, including after conflict recovery preflight. It can also terminate
geometry before artifact publication. Once publication starts, cancellation
cannot roll it back. Inspect the request after cancellation or process failure.

## Example from browser save to export

Save a hollow bin in the connected folder as **Socket tray**. In a shell
with `jq`, point `library` to the connected subdirectory. This example takes
the bin’s saved document, changes the compartment columns, and publishes the
edited copy once.

```sh
library="/path/to/pocketry-library"
pocketry() { node dist/automation/cli.js --library "$library" "$1"; }

source=$(pocketry list_projects </dev/null | jq -ec '
  .result.projects[] | select(.conflicted == false) |
  select(.heads[0].name == "Socket tray") |
  {projectId, revision: .heads[0].revision}')
request=$(node -p 'crypto.randomUUID()')
edits='[{"type":"set_compartments","settings":{"enabled":true,"columns":3}}]'

printf '%s\n' "$source" | jq --argjson edits "$edits" '. + {edits:$edits}' |
  pocketry apply_edits

copy=$(printf '%s\n' "$source" |
  jq --arg request "$request" --argjson edits "$edits" '
    . + {requestId:$request, expectedBase:null, name:"Socket tray with three columns", edits:$edits}' |
  pocketry copy_project)
printf '%s\n' "$copy" | jq '.result.outcome | {status,requestId,publications}'

pinned=$(printf '%s\n' "$copy" | jq -ec '
  .result.outcome | select(.status == "published") |
  .publications[0] | {projectId:.projectIds[0], revision, format:"3mf"}')
printf '%s\n' "$pinned" | pocketry export_revision | jq '.result.artifact'
```

In Pocketry, refresh the connected folder and open **Socket tray with three
columns**. The copy has its own project ID, the original layout, the revised
compartment setting, and one new undo step. Use `inspect_request` with
`$request` if the copy reply is lost.
