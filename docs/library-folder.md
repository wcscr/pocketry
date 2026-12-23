# Connected project folders

Open **Library** from the toolbar or the **Project** panel to see saved projects
and their location. Open **Settings** in Library to switch between **Browser
storage** and **Local folder** storage. The selected location has a checkmark.

Upgrading to 1.44 keeps your active library. If you previously turned off
experimental features, Browser storage stays selected. Choose **Local folder**
to use your remembered connection again. Changing experimental features no
longer switches libraries.

The first time you return to Trace or Bin after upgrading, you can choose
**Keep using browser storage** or **Copy to a local folder…**. Check the folder,
then choose **Copy browser projects**. Choose **Use local folder** to switch.
If a named browser project is open, switching opens its verified folder copy.
Choose **Save current project** to write edits to the folder. The originals
remain under **Library → Settings → Browser storage** on the same site in
the same browser profile. Unnamed drafts stay in the browser.

You can also copy later from **Library → Settings → Local folder**. Choose
**Open copied project** to continue editing the copy of your current project.
Until you open a copy, edits to an open browser original still autosave there.

The two libraries do not sync. Copying again reuses matching projects. If a
folder project differs, was deleted, or has competing versions, choose
**Save separate copies** to keep both versions under separate names. Pocketry
leaves existing folder versions and deletions intact. If any projects cannot
be read, export a full backup from Browser storage before clearing site data.

If another tab changes the connected folder, choose the intended folder again.
After an interrupted transfer, open that folder in Library and choose
**Check and resume**. Check the results before clearing any browser data.

If Local folder is unavailable, Pocketry uses Browser storage and keeps your
folder preference. To switch browsers, use **Library → Settings → Export library**
in the original browser, then import the backup in desktop Chrome or Edge.

- **Local folder** keeps named projects in a folder on your device. Choose
  **Choose a folder**, then select where you want them. Pocketry creates a
  `pocketry-library` directory inside it.
- **Browser storage** keeps named projects in this browser and updates them
  automatically as you work.

Use **Save current project** in Library or **Save to local folder** in Project.
When a folder project is open, its next save updates that project. Both
**Save changes** and **Save as new project** are available for an open folder project.
Each storage choice keeps its own projects. Open **Settings** in Library to
change or disconnect the folder, refresh its project list, or copy browser projects into it.
Library backups and imports use the selected storage. One import adds the
backup's projects in batches as needed. If a folder import is interrupted, open
Library and choose **Check and resume** to finish. Individual project JSON
backups open in either mode.

Pocketry checks room for the whole transfer before adding projects. If the
folder reaches its limits while the transfer is in progress, **Check and resume**
continues from the existing work when there is room again.

Use **Export compact copy** on a saved project row, or **Library → Settings →
Export compact library** for all saved projects in the selected storage. Compact
downloads preserve the current designs, including materials, labels, and
placement data. They remove shapes and reset data used only by discarded undo
or redo states. Undo and redo start fresh when you reopen them. The saved
projects and folder revisions remain available. Regular library exports keep
undo and redo history.

A completed folder save is a named snapshot. Pointer gestures and uncommitted
fields need to be finished before opening the dialog to save them. The save
uses the editor’s committed design and undo history as shown at that point.
Page hiding and navigation can flush the normal browser autosave. A Node
reader sees the saved folder revision and cannot inspect editor state, its
pending autosave, or an unnamed draft.

**Refresh** in Library (or **Refresh project list** in Library settings)
rereads the folder without changing the open editor. To see an
assistant’s edit, select the project and open the new revision. Pocketry recovers
the browser-local working draft and its folder project together after reload.
Use **Save changes** to update the same project from the revision you were
editing. When returning to this tab, Pocketry checks an open folder project's
current revisions (at most once every 15 seconds) if that folder is connected
and accessible. A newer version, removal, or competing revisions produces a
notice without changing your draft. Choose **Review latest in Library** (or
**Open Library** for a removed project), or **Keep editing** to dismiss the
notice.

If the save finds a newer revision, choose **Review latest in Library** to
refresh the project list without replacing the working draft, or **Save my
edits as a new project** to keep your edits under a new project ID. You can also
export the draft before opening a different revision. Starting or opening another
project replaces the working draft and its save target.

Each browser and profile grants its own permission. Open **Library** to request
access to a remembered local folder. If the browser needs another click, choose
**Restore folder access** in Library. If access is still blocked, choose the same
folder again or allow file editing in the browser’s site settings. In a new
browser or profile, choose the folder from Library to connect it. You can also disconnect and continue
in the browser library. Clearing
site data removes the saved handle, recovery requests, and browser-local work.
The completed folder revisions remain on disk and reappear on reconnection.
**Copy browser projects** copies readable named projects in batches as needed,
preserving IDs and source data. It skips IDs already present and documents that
require recovery or a newer version. Use **Check and resume** if a copy is
interrupted. Use the browser backup before repairing a corrupt or unreadable
browser library.

## Version 2 on disk

The root is the actual `pocketry-library` directory. Managed files are named
`pocketry-r2-<request-key>-<revision>.json` with lowercase hexadecimal SHA-256
digests. `request-key` hashes the UTF-8 request ID. `revision` hashes the exact
UTF-8 file bytes. Non-revision files directly in `pocketry-library` are ignored
by revision scans: single-segment `.svg` outlines saved from Trace or `trace_photo`
(or placed locally for `list_imports` / `stage_svg_bin` / `preview_svg_bin`),
source tool photos (`.jpg`, `.jpeg`, `.png`, `.webp`) placed locally for
`list_imports` / `inspect_photo` / `trace_photo`, up to 32 content-addressed
staged plan files (`pocketry-plan-<sha256>.json`, max 32 MiB total), and
exported artifacts (`pocketry-export-*`, including 3D models, `layout-svg`
previews, and photo inspection/trace overlay `.png`/`.jpg` images).
`.pocketry-locks/` holds SQLite per-project edit locks. A version 2 file has
these strict fields.

| Field | Value |
| --- | --- |
| `format` | `pocketry-folder-revision` |
| `version` | `2` |
| `requestId` | Caller-assigned ID, scoped to this folder |
| `fingerprint` | SHA-256 of canonical typed input, including expected bases |
| `changes` | Up to 100 distinct project snapshots |

Each change contains `projectId`, `parents`, `name`, and `doc`. A new project
has no parents. Updates reference that project's expected heads. A null
document is a deletion marker, and the prior versions remain readable by
revision. An independent project keeps its own timeline. A multi-project
publication has one token shared by all of its changes. Project documents use
Pocketry's existing schema, migrations, embedded font sources, and serializer.
File modification time is display metadata. Sorted object keys and meaningful
array order define the canonical JSON used when this implementation writes.

This schema is independent of the portable library backup format. The older
folder format stored whole-library snapshots in UUID-named files. Open
**Library → Recover projects** to copy the projects from its latest completed
snapshots. Recovery keeps distinct versions from competing snapshots and leaves
the original files in place. If a recovery is interrupted, click **Recover
projects** again to finish it from the same source snapshots.

If the folder has older snapshots only, Pocketry opens the recovered projects
after every batch is verified. It stores them in `pocketry-library/pocketry-recovered`
inside the selected folder and opens that directory on reconnection. Use it as
the CLI or MCP library root. If a current library already exists beside the older
snapshots, recovery adds the older projects to that library as new projects.
Current projects stay visible and keep their IDs and history throughout recovery.

## Publication and recovery

Writers check the request ID and explicitly supplied project bases before
publishing. Node stages and syncs a temporary file before renaming it in the
same directory. Chrome and Edge publish the writable stream on close. An
interrupted browser create can leave an empty entry. Readers report it as
pending for the associated request and ignore it as a project revision.

The revision is the operation record. It contains the request ID, input
fingerprint, and resulting projects. The same deterministic intent produces the
same bytes, filename, and creation IDs. Concurrent identical requests publish
one logical revision even if both filesystem calls run. After a lost reply or
restart, inspect the request ID and retry only with the same input and bases.
When a candidate revision token is known, a targeted inspection can confirm
its publication even if an otherwise unreadable folder prevents checking its
heads. The browser stores the pending intent and identifies the matching draft
before writing. Use **Check and resume** to reconnect that draft to the recovered
revision, including when this was its first folder save. Later edits stay with
the draft. If the browser loses
its local request record, the folder can still establish what happened. Stale-base and input
validation errors occur before that attempt publishes.

| Outcome | Interpretation |
| --- | --- |
| `published` | A complete matching revision was observed. Project heads describe that scan. |
| `published-conflict` | Published work and competing revisions were observed. Inspect the project heads or explicit revisions. |
| `published-unverified` | The filesystem acknowledged the write and the subsequent check could not establish the full outcome. |
| `uncertain` | The filesystem did not confirm the write and readback could not establish publication. |
| `pending` | An empty candidate is visible. Resume with the same intent, or retain the file until a maintainer can inspect it. |
| `not-found` | No record was visible in this scan. Another process may still be writing. |

A request ID already visible with different input is rejected. If different
inputs reuse an ID simultaneously before either can observe the other, both
publications can become visible. The result flags the request collision and
retains both publications. A project with a single head remains editable and
can be backed up. If a project has competing revisions, use a new ID for
explicit recovery. Independent concurrent
updates to one base similarly become separate project heads. A successful
reply reports what was visible at that moment and can precede discovery of a
later race. The protocol provides neither atomic compare-and-swap nor a lock
across browser profiles and Node. It cannot make guarantees about persistence
after media failure, deliberate folder modification, or sync software that
reorders, rolls back, or drops files.

Open either side of a conflict by its revision. The list shows each live
version’s saved time and revision ID. **Keep this as original (copy others)**
explicitly keeps the selected version under its original ID, copies each other
live head under a new ID, and records both in one publication. The
recovery returns all affected IDs. If a stale editor has changes that were
never published, save them as a new project or download a project backup.
The conflict tools copy snapshots without combining CAD edits.

## Limits and confinement

A scan enumerates up to 10,000 directory entries, 2,000 revision files, and
256 MiB of revision payload. Each revision is at most 128 MiB. Each project
is at most 64 MiB and subject to [the existing import guards](../shared/gridfinity/import-limits.ts)
on schema, history, geometry, placements, and embedded fonts. The graph
allows 32 parents per change and 1,000 parent levels. Scans validate the
envelope and hashes, and retain only graph metadata. Opening a document runs
the project import guards and migrations on that snapshot. A mutation scans
before and after publication. Concurrent arrivals can cross a limit that
each writer passed individually, so keep headroom when approaching a cap.

Empty entries are preserved. Nonempty corrupt revision files, unknown folder
versions, bad parent graphs, and unreadable or future project documents
produce a recovery error. Copy the folder before attempting repair. Keep all
required ancestors. To start a smaller library, export or copy the current
project snapshots into a new folder and retain the entire old folder as its
archive. There is no automatic pruning.

The Node operator supplies an absolute root path, which is resolved once.
Tool arguments carry project IDs and hashes, never revision filenames or
filesystem paths. The adapter joins only managed single basenames, rejects
symlinks, hard links and nonregular revision entries, and checks that the
root still resolves to the originally connected directory. The folder and its
parent directories must remain under the operator’s control during use.
Browser access follows the user-granted directory handle and Chromium’s
filesystem permission model. The content hashes detect accidental changes,
while a writer with direct folder access can create new, internally valid
files or remove old ones.

## Scan costs

Run `node --import tsx scripts/measure-library-folder.ts 12` from a checkout
to measure a directory with the checked-in sample designs, 40 folder
revisions per design, and 12 retained editor-history entries per snapshot.
On the qualification Mac with Node 26.13.1, the original 17-design fixture
(680 revisions, 20.5 MiB) took 1.62 seconds on the first list. Median
cached-filesystem times from the following four runs were about 189 ms
to list, 185 ms to read one project,
and 405 ms for a checked save. These are Node filesystem timings.
The journal keeps snapshots for changed projects and reads revision files
for each scan. It is suited to named saves and batched changes within the
documented limits.

## Native browser qualification

Use a disposable test folder and browser profile. Connect its parent in
Chrome, save a named project, commit a copy or edit with the Node CLI, then
refresh and reopen the exact revision. In Edge, select the same parent and
reopen that revision. Compare the layout, label wording, materials, and
undo history. Revoke file editing for the test origin, reload, and open
**Library** to request access. If the browser requires another click, use
**Restore folder access** or choose the folder again.

Close a disposable private profile or clear site data for the isolated test
origin, then reconnect and confirm the named revisions remain. For interruption
testing, stop a disposable browser session during a write and separately just
after a successful close. Inspect the request from Node before retrying.
An empty candidate can be resumed using the same input. A complete candidate
must match the revision digest and must resolve the original request.
