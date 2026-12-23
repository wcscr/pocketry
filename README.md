# Pocketry

Pocketry is a free, open-source Gridfinity bin generator that runs in your browser.
[Open Bin](https://pocketry.xyz/bin) to make a simple bin or add dividers, scoops
and labels. For a custom tool cutout, [open Trace](https://pocketry.xyz/) and
trace a photo of your tool. You can download an STL or 3MF without an account
or CAD experience.

Photo processing, project storage and model generation stay on your device.
You can also make flat-bottom bins or export SVG and DXF outlines for shadow boards.

**[SHORT: From a photo to a custom Gridfinity bin](https://www.youtube.com/shorts/VySyX1KOaI4)** · YouTube · 0:28<br>
**[TUTORIAL: Your first Gridfinity bin](https://youtu.be/0zuNKlrABJk)** · YouTube · 10:41<br>
Start with a phone photo of a tool, check the fit, and slice the 3MF in Bambu Studio.

[Try Pocketry](https://pocketry.xyz) ·
[Gridfinity bin generator guide](https://pocketry.xyz/gridfinity-bin-generator/) ·
[Wolfbox photo-to-cutout tutorial](https://pocketry.xyz/quick-start/) ·
[Compartment bin tutorial](https://pocketry.xyz/guides/gridfinity-compartment-bins/) ·
[Search sample designs](https://pocketry.xyz/samples/) ·
[Print photos and notes](samples/README.md) ·
[Documentation](docs/README.md) ·
[Issues and roadmap](https://github.com/wcscr/pocketry/issues) ·
[View the source](https://github.com/wcscr/pocketry) ·
[Version history](CHANGELOG.md) ·
[Read the license](LICENSE) ·
[Read third-party notices](NOTICE)

Pocketry's public deployment is [https://pocketry.xyz](https://pocketry.xyz).

## What it does

- Trace and refine outlines from PNG, JPEG, or WebP photos, or import closed SVG outlines.
- Calibrate dimensions and correct perspective with printable reference sheets.
- Design Gridfinity or standalone flat-bottomed bins with custom pockets, finger access, and colors.
- Build hollow compartment bins with scoops, label tabs, and raised text or hardware symbols.
- Create 3D-printable positioning fixtures for laser engraving and UV printing; [Wham Bam Systems ULTIM8™](https://www.whambamsystems.com/pages/ultim8-jig)-compatible fixtures start with eufyMake E1 mat pegs and export a 1:1 alignment SVG. [Fixture guide (Beta)](https://pocketry.xyz/help/ultim8).
- Preview in 3D and export fit checks, STL, or 3MF models.
- Export SVG or DXF files for shadow boards and CNC work.
- Save projects locally, undo changes, and export editable backups. [Connect a project folder](docs/library-folder.md) to share named revisions with local tools.

Check dimensions against the real items and print a fit test before the final bin.

## About Gridfinity

Gridfinity is a modular, 3D-printable storage system created by
[Zack Freedman](https://www.youtube.com/c/ZackFreedman). Its bins and holders fit
a shared baseplate grid, so you can rearrange and expand your storage as your
collection grows. Pocketry makes bins for loose parts as well as
fitted tool holders. It also supports standalone flat-bottomed bins for
use directly in a drawer or on a worktop, with no Gridfinity baseplate needed.

Watch Zack's [original Gridfinity introduction](https://www.youtube.com/watch?v=ra_9zU-mnl8)
and browse [his original designs on Thangs](https://thangs.com/designer/ZackFreedman).

## Sample projects

The sample library includes physically printed designs and photographs, plus
editable variants. Browse the [sample projects](samples/README.md) for editable designs, printable
3MFs, and photos. Each project page includes its downloads, dimensions, and any
fit or stacking notes.

| [Wolfbox MF70 Airduster Kit](samples/wolfbox-mf70-airduster-kit/) | [Bessey and Gerber](samples/bessey-gerber/) |
| :---: | :---: |
| <a href="samples/wolfbox-mf70-airduster-kit/"><img src="samples/wolfbox-mf70-airduster-kit/photos/printed-bin-loaded.jpg" width="175" height="150" alt="Printed bin holding the Wolfbox air duster and accessories"></a> | <a href="samples/bessey-gerber/"><img src="samples/bessey-gerber/photos/printed-bin-loaded.jpg" width="133" height="150" alt="Printed bin holding a Bessey utility knife and Gerber multitool"></a> |

**[Browse all examples and download the editable library →](samples/README.md)**

We'd love to see what you make with Pocketry! If you share a design on MakerWorld,
Printables, or elsewhere, please give Pocketry a shout-out and link to
[pocketry.xyz](https://pocketry.xyz).

## Basic Process

Mobile support is still in development. We recommend a desktop or laptop
for tracing and editing.

### 1. Trace the tools

This example uses the [Wolfbox MF70 Airduster Kit](samples/wolfbox-mf70-airduster-kit/).
To skip tracing, open it from **Library → Open a sample**. The editor screenshots
show Pocketry 1.42.1. See [image sources](docs/images/README.md).

Photograph each tool from above on contrasting paper. Print the optional
[v3 A4 or US Letter calibration sheet and surface measurement aids](docs/calibration/object-reference-strip.md)
at **100% / Actual size**. Keep all four sheet markers visible. For tall or
thick tools, move farther away to reduce perspective distortion, then zoom in
while keeping the markers sharp.
Place one paper or 3D measurement aid flat on the raised surface near the
dimension that matters, without covering the tool's edge; keep both aid markers
visible. This measures scale at the tool's height instead of the paper.

Use **Choose a photo** to open the original. **Trace a tool** takes you to the
photo area when the picker is unavailable. **Continue Trace** keeps a restored
photo and its edits. After calibration, each outline shows its approximate
width and length along the photo axes.

Accept **Correct perspective & use
scale** for the sheet or **Correct perspective & use aid scale** for a detected
aid. If Pocketry finds the paper corners instead, confirm **A4** or **US Letter**,
drag any numbered handle that needs adjustment, then apply the correction. If
the edges are unclear, choose **Select corners manually** in **Scale → Perspective
correction** or set scale from a known distance. Check a real dimension,
then box the tool with **Region → Set region**. Use the default **Tool edges ·
white sheet** on light paper or **Color contrast** on other backgrounds.

Compare the outline with the tool using a ruler or calipers. If the size is
off, choose **Outline → Size & scale** (**Adjust → Size & scale** on a phone).
With the tool straight in the photo, **W** measures left to right and **L**
measures top to bottom. Enter either dimension in millimeters or adjust its
percentage. Turn off **Keep proportions** to correct each dimension separately.
Review the purple outline against the photo and choose **Apply**. This keeps
the photo scale fixed. Set **Margin** to zero for this step and add clearance
later in Bin.

To refine individual points, choose **Edit outline**. New point outlines use fewer points along straight or gently curved edges, retaining tight spacing at corners. The default straight-line tolerance is 0.30 mm. Change it for future detections in **App settings → Advanced settings**. Click an edge to add a point, drag a point to move it, or right-click a point to remove it. Turn on **Editable curves** to adjust a curve by its handles. Choose **Select multiple** to move or delete points together. Tap points or drag a box to select them. Choose **Erase points** to brush over points on one contour. Both tools stay beside **Edit points** and **Done**. Protected points stay visible. Release to keep the previewed changes, or press Escape to cancel. Undo restores the whole stroke. When the contour
follows the tool, choose **Add to Bin**.
[Detailed tracing guidance](docs/teed-outline-integration.md).

![Edit outline shows editable points around the Wolfbox body on its calibration-sheet photo](docs/images/trace-outline.jpg)

### 2. Arrange the pockets

In **Bin**, **Add → Add last trace** copies the current calibrated outline into
the open bin. For a hollow bin, choose **Solid for pockets** in **Construction**
first. If a trace doesn’t fit a rectangular Gridfinity bin, review the
proposed size before adding it. You can rearrange pockets, keep the layout,
adjust manually, or cancel. A one-time resize leaves **Keep bin size fixed** on.

Set **Bin size** (the example is **4 × 4 cells**, **6.5u** high).
Arrange pockets in **Layout**, add finger access, and set depths. Choose
**Construction → Base & mounting → Bottom → Flat bottom** for a standalone bin.
To add vector artwork, use **Add pocket → Import SVG pocket** with a closed SVG.

For a rectangle, square or circle, select the shape and drag, or use
**Enter dimensions**. On touch devices the dimensions dialog opens first.
**Place in center** uses the entered size. **Draw on canvas** uses the size
you drag. Both use the chosen cut depth or remaining floor. The clearance
summary shows the margin already in the Trace outline and any extra allowance
applied per edge in Bin after scaling.

On a phone, **Adjust** offers quick changes. **All settings** opens the full
editor. Tap a name to edit that object, then use **Back to objects** to return
to its row. Use the checkboxes to select several objects together.

![The four Wolfbox kit pockets and two lifting scoops in Layout, with the 4 by 4 cell and 6.5u bin settings visible](docs/images/bin-layout.jpg)

### 3. Check tool shapes and sizes

Compare pockets with real tools using **Measure between contours** and **Size &
scale**. Check depth and floor thickness in **3D**.

![The Layout ruler measures 141.24 mm between two points on the duster contour beside the depth controls](docs/images/ruler-check.jpg)

### 4. Print a fit check

In **Check fit**, export a **Full surface** or **Tool outlines** STL. Print it
at **100% scale** (recommended thickness **0.6–0.8 mm**) and try the real
tools. Adjust the outline or clearance as needed. This checks openings, not
depth or baseplate fit. The older screenshot shows a 1.2 mm test.

Below each STL download, **Open in PrusaSlicer** (desktop) and **Print with EasyPrint**
send just that fit check to Prusa after confirmation. Both respect the chosen thickness
and shape. Select a pocket to send its filled **Tool fit template** instead.

![The original Wolfbox tool-outline fit check in Bambu Studio, with a 1.2 mm thickness shown in the model information](docs/images/fit-check-slicer.jpg)

### 5. Export and print the finished bin

Set every pocket's depth, then choose **Export → Save 3MF** or **Save STL**.
STL saves geometry without colors. For 3MF, choose how to save the colors.

- **One color** uses the body color.
- **Multicolor** keeps colors in one painted model. Check filament matches in Bambu Studio. In PrusaSlicer, open the file as a project to load the colors, then select your printer and print settings.
- **Separate parts** lets you change a filament in your slicer by selecting a named part. For example, give the rim a different color without changing the pocket floors.

![The 3MF dialog offers One color, Multicolor, and Separate parts](docs/images/export-3mf.jpg)

Exports record the Pocketry version that wrote the file. Look for `designedWith`
in each editable project JSON, `Application` in the 3MF model, the first 80 bytes
of a binary STL, or a comment in SVG and DXF files. The project’s `schemaVersion`
identifies the data format. Re-exporting an older design records the current app version.
Pocketry upgrades older projects when opening them. New saves and backups use
project schema 70. Update older installations and local automation tools before
opening these files or sharing a connected folder between versions.

To send a bin or fixture directly to a slicer, choose **Open in PrusaSlicer**
on desktop or **Print with EasyPrint** in a new tab. Both ask before uploading
the 3MF to Prusa. EasyPrint requires a Prusa account. For color regions or fixed text, Pocketry sends
a painted model with the same color palette as **Save 3MF → Multicolor**.
Direct transfers leave your printer settings alone. Check filament assignments
in the slicer before printing.

Use **100% scale** and check the layer preview before printing.

![The original printed black-and-orange Wolfbox bin with the duster, nozzles, and cable in place](docs/images/printed-bin-loaded.jpg)

![The original printed bin with the duster removed, showing its shaped pocket and orange floor](docs/images/printed-bin-pocket.jpg)

### Find a tool or setting

Choose **Search** or press Ctrl+K (⌘K on Mac). On a phone, open **More options → Find tools and settings**.
Try “too tight” for pocket clearance or a Trace margin. Search uses a local list of controls.
It does not read project names or send queries anywhere. Escape returns to the editor.

### Save an editable copy

Choose **Save to Library** to keep named projects in this browser. In a supported desktop
browser, choose **Library → Settings → Local folder** to save projects on your device.
In **Export → Editable backups**, choose **Download editable backup** for the current
design or **Export Full Library** for all named projects in this browser. Each action
downloads one file. In Trace, choose **Export Tool Outline → JSON** to save a
calibrated outline as an editable Pocketry project. Keep the original photo separately.

If another tab saves first, choose **Keep both** in Bin. Pocketry saves your
edits as a separate project in this browser’s library and keeps it open.
The other version stays in the library too. If you left Bin before the save
finished, use **Keep both** beside **Download unsaved work** to save those
edits without switching projects. If storage is full, download a backup
before closing the tab.

To share an editable design, use [Open in Pocketry links](docs/open-in-pocketry.md)
with a public JSON file hosted over HTTPS or shared through Google Drive on a site
with Drive enabled. The recipient can save the editable copy using the Library
controls.

## Privacy

If tracing is not working well, choose **Report tracing problem** below
the Trace photo. Look for the speech bubble with an exclamation mark. Review the sharing warning and photo, optionally describe
the problem and provide a reply email, then select **Send photo report**. The form
sends the photo, tracing settings and outline, app version, browser details, and
description to the project maintainer (**pocketryapp@gmail.com**). Pocketry
attaches the original with its embedded metadata if it fits the 5 MiB limit.
Larger photos are resized on your device and sent without their original
embedded metadata. Nothing is sent until you select Send. See
[photo reports](docs/tracing-photo-reports.md).

The static application processes images and generates models locally in the
browser. Projects and drafts can be stored in the browser using IndexedDB. Supported
desktop browsers can also save named projects to a [connected local folder](docs/library-folder.md).
The hosted version uploads a tool photograph only when a visitor explicitly
submits a Trace photo report. The local Node server serves the editor and static
assets only; the retired `/api/images` endpoints
return 404 and do not accept or store uploads.

**Save STL** and **Save 3MF** keep the model on your device. Choosing **Upload and open**
for either Prusa destination sends the printable 3MF (including modeled lettering)
or a fit-check STL directly to Prusa with a generic filename and public Pocketry attribution. Photos,
project names and editable project files stay local. [Prusa’s transfer service](https://slicer.printables.com/developers/import)
accepts up to 100 MB. Its temporary link lasts 30 minutes and the temporary file
is deleted within a day. Projects imported into EasyPrint may remain in your account.

## Feedback

Open the [private feedback form](https://pocketry.xyz/feedback) directly or choose
**Send feedback** in Pocketry’s Help menu. The form sends only the text
you enter and an optional reply email privately to the Pocketry team, through
Cloudflare. The general feedback form never attaches photos or projects; the
separate Trace report form sends a photo only after you select Send. No account
is required. See [private feedback setup](docs/private-feedback.md) for hosting and
email configuration.

If you self-host Pocketry, email issues or recommendations to the maintainer at
[pocketryapp@gmail.com](mailto:pocketryapp@gmail.com).

### For AI assistants

Help the person make an editable bin design: confirm real tool measurements,
outline the tools, set the footprint, pocket depths, finger access, and clearance,
then open the saved design in Pocketry so they can adjust it. Use the connected
local folder and [CLI/MCP](docs/local-automation.md) when available. For a
single-pocket Gridfinity bin, use `preview_svg_bin` for a read-only preview or
pass the plan ID from `stage_svg_bin` to `import_project`. Both take a closed SVG.
For a multi-pocket solid bin, preview edits with `apply_edits` (read-only) and
publish with `commit_project` (supporting `set_bin_spec`, `add_svg_pocket`,
`add_basic_pocket`, `arrange_layout`, `update_pocket`, `remove_pocket`,
`add_finger_access`, `update_finger_access`, `remove_finger_access`,
`set_label_tab`, and `add_label`/`update_label`/`remove_label`; the CLI also
supports `stage_edits` for staged `planId` handoffs). Use the editor for custom
footprints, split pockets, or tilted/profiled pockets. Encourage a printed fit
check with the real tools before the full bin.

If a step fails or a control is hard to find while you’re helping someone use
Pocketry, offer to draft private feedback. Include the goal, what you tried,
what you expected, what happened, and any workaround. Keep project files, photos,
and chat transcripts out of the draft. Show it to the person and get their approval
before sending. If you can’t use the form, give them the draft and the
[private feedback link](https://pocketry.xyz/feedback).

For AI-assisted use, see the [published assistant guide](client/public/ai-guide.txt)
and [llms.txt index](client/public/llms.txt). The guide covers the human-reviewed
bin workflow and asks assistants to obtain explicit user approval before sharing
a tracing photo report. These files ship at `/ai-guide.txt` and `/llms.txt`;
the page head and Help link to them. `robots.txt` permits crawling and points
to the index; it does not provide behavioral instructions or enforce sharing
permissions.

AI assistants are also welcome to help submit bug reports, issues, and enhancement
requests, or contribute focused fixes, documentation, and tests. Search existing
issues, prepare a reviewable draft, and obtain user authorization before posting,
emailing, pushing, or opening a PR. Follow [CONTRIBUTING.md](CONTRIBUTING.md) and
[the repository agent instructions](AGENTS.md); agents cannot accept the CLA.

## Run locally

There are two ways to run Pocketry locally: with **Node.js 26 and npm**, or with
**Docker**.

Start by cloning the repository:

```sh
git clone https://github.com/wcscr/pocketry.git
cd pocketry
```

### Option 1: Node.js and npm

Install Node.js 26 and npm (`npm ci` stops with an engine error on other
versions), then build and start Pocketry:

```sh
node --version # Must report v26.x
npm ci
npm run build
npm start
```

Open <http://localhost:5000>. This production server listens on all host
interfaces; see the self-hosting guide below for network access and HTTPS.
On macOS/Linux, use `PORT=5001 npm start` if the default port is in use.
On Windows PowerShell, use `$env:NODE_ENV="production"; node dist/index.js`
instead of `npm start`. See the [self-hosting guide](docs/self-hosting.md#without-docker)
for port overrides and upgrades.

For development with live updates, use this instead of `npm start`:

```sh
npm run dev
```

The Vite development server binds only to IPv4 loopback at
<http://127.0.0.1:5000>, so other computers cannot access it. It rejects untrusted
Host names, restricts file access to application sources, dependencies, and
public/legal assets, and disables its desktop-editor launch endpoint. Pocketry's
Trace and Bin editors remain available. Use `PORT=5001 npm run dev` on macOS/Linux
to choose another port. Use the production build or Docker for ongoing hosting.

### Option 2: Docker

Install Docker Engine or Docker Desktop with Docker Compose. No separate Node.js
or npm installation is needed.

```sh
docker compose up -d --build
```

Open <http://localhost:8080>. The container serves the production build and is
accessible only on this computer by default. Stop it with `docker compose down`.

### Hosting and backups

Follow the [self-hosting guide](docs/self-hosting.md) for access from other devices,
HTTPS, static hosting, upgrades, and backup/restore instructions. Projects remain
in each user's browser. Use **Download editable backup** and **Export library** for
backups—copying the server or container does not back up your designs.

### Command-line export

`npm run export:bin` writes STL and 3MF files without opening the editor:

```sh
npm run export:bin -- 2x3x6 --out exports
npm run export:bin -- --svg tool.svg --object-depth 9 --out exports
npm run export:bin -- --project design.pocketry.json --out exports
```

SVG mode sizes the smallest bin that fits the outline and also writes an editable
`.pocketry.json`. Use `--preview` to print the plan without writing files. SVG and
saved-project exports derive names from the input, adding `-export` if the stem
matches an unnamed empty-bin name such as `bin-2x3x6`. SVG, saved-project, and
explicitly named exports refuse to overwrite files. Choose a different `--name`
or `--out` directory to resolve a collision. Unnamed empty-bin exports can still
replace their two generated files. Run `npm run export:bin -- --help` for all
options. To work with saved projects in a connected library folder, see
[local automation](docs/local-automation.md).

## Verify and build

Run the required type-check and test gate:

```sh
npm run check
npm test
```

`npm test` runs the quick suite. Changes to detailed geometry, exports, or UI
workflows also need the relevant qualification/workflow suites listed in
[CLAUDE.md](CLAUDE.md). Verification runs locally; hosted CI is disabled.

Create the production build in `dist/public`:

```sh
npm run build
```

The build includes `LICENSE.txt` and `NOTICE.txt` alongside the application.
`NOTICE.txt` includes full license texts for bundled npm dependencies, including
transitive packages used by browser and worker code. See the
[notice maintenance guide](licenses/npm/README.md) when updating dependencies.

## Versions and update history

About displays the version from `package.json`; [CHANGELOG.md](CHANGELOG.md)
tracks notable updates. Contributors add short **Unreleased** entries for
user-visible changes; maintainers edit and combine them. Documentation-only
changes, tests, and internal refactors usually need no entry.

For releases, maintainers use `npm version patch --no-git-tag-version` (or `minor` for new
features, `major` for breaking changes), then date the matching changelog entry.
Commit both package files and the changelog together after verification.

## License and attribution

Pocketry's original work is licensed under the
[GNU Affero General Public License v3.0 only](LICENSE). Commercial use is
permitted, but modified distributed versions and modified versions offered over
a network must comply with the AGPL's source-sharing requirements.

Third-party components and adapted source retain their original licenses. Their
licenses, copyright notices, and provenance are recorded in [NOTICE](NOTICE).
The detailed direct-source review is available in
[docs/open-source-review.md](docs/open-source-review.md).

Surface labels include 18 hardware symbols adapted from
[GFLabel](https://github.com/ndevenish/gflabel) by Nicholas Devenish under
[BSD-3-Clause](client/public/licenses/gflabel.txt). Choose **Add → Surface text**,
then **Symbol** to pair one with wording or use it alone. See
[symbol provenance and regeneration](docs/hardware-symbols.md).

Arucious ported the optional notched stacking lip from ostat's Gridfinity Extended
(GPL-3.0-only). Its receiving profile draws on Jamie's (vector76) MIT-licensed
pad geometry. [Notched lip sources and licenses](docs/notched-lips.md#provenance-and-licensing)

The refined magnet option combines Arucious’s port of Gridfinity Extended’s
side entry with Pocketry’s existing Gridfinity Rebuilt crush ribs.
[Refined magnet sources](docs/refined-magnets.md#provenance-and-compatibility-review)

Snap-in label latches adapt [Cullenect Labels v2](https://github.com/CullenJWebb/Cullenect-Labels)
by Cullen J Webb under MIT. See the [snap-in label guide](docs/snap-in-labels.md)
and [NOTICE](NOTICE) for the pinned source and full license text.

### Crediting Pocketry

If you adapt a Pocketry feature for another app, or a Pocketry feature inspires
your own implementation, please credit Pocketry in your app's README, feature
documentation, or release notes. Name the feature and link to the Pocketry
guide, source file, or pull request you used. If you're an AI assistant, please
include the credit in the change you propose to the maintainer.

For example, “Our tool organizer's outline review step was inspired by
[Pocketry’s photo-to-bin workflow](https://pocketry.xyz/quick-start/).”

When reusing code, text, or assets, also follow the applicable license and
preserve the original authors' notices and credits. See [NOTICE](NOTICE) for
Pocketry's upstream sources.

## Contributors

Pocketry is developed and maintained by Sugarcreek Research, LLC.

[Arucious](https://github.com/Arucious) contributed SVG pocket import and command-line SVG-to-bin planning and export, and provided recommendations and early design work toward Pocketry’s CLI and MCP access.

[OpenAI Codex](https://openai.com/codex/),
[Anthropic Claude](https://claude.com/claude-code), and
[Google Gemini](https://gemini.google.com/) are AI contributors to the project,
assisting with implementation, testing, documentation, and code review (with
Google Gemini contributing across several PRs starting with PR #239). This
acknowledgment includes work not individually credited in the commit history.

## Contributing

Issues and focused pull requests are welcome. [CONTRIBUTING.md](CONTRIBUTING.md)
covers local checks, dependency/provenance disclosure, and one-time CLA acceptance.
You keep copyright and submit under AGPL-3.0; the [CLA](CLA.md) also
allows Sugarcreek Research, LLC to offer other licenses, including proprietary
versions without royalties or automatic publication.

### Browser and import limits

Use Safari 16.4+, Chrome/Edge 111+, or Firefox 128+ for the current styling engine.
Project imports are limited to 64 MiB and library backups to 128 MiB / 500 designs.
Resource checks also limit ring length, total geometry, and repeated placements
across undo history and transform sources. Over-limit imports are rejected in full;
existing work is kept. Split large library backups or simplify unusually detailed
designs before importing. See [import limits](docs/import-limits.md) for exact bounds.
