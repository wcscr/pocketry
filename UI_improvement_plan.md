# Pocketry UI Improvement Plan

Baseline: `main` at `3e3bd198` (Pocketry `1.31.1`).
Status: Prioritized from the adversarial UX & UI consistency review and maintainer triage.

## Guiding Principles

- **One PR = one concern.** Keep each PR small, independently shippable, and focused on a single user-facing problem.
- **Unblock real workflows first.** Prioritize fixes that determine whether someone can start a design, trust the dimensions they set, or keep editing after an assistant updates a project.
- **Verify locally and in a real browser.** Unit tests cover state and rendering logic; keyboard focus, touch behavior, and ruler-drag performance must also be verified directly in a browser before shipping.
- **American English everywhere** across all user-facing strings, `aria-label`s, docs, and comments.

---

## Phase 1 — Fix Workflows People Can Get Stuck In

Ship these in order as small, independent PRs branched from `main`.

### 1. Starting a Trace (`#4`, `#5`)

**Problem**
- Clicking the primary `"Trace a Photo"` CTA on the empty Trace screen is a silent no-op on desktop (`showCanvas` only closes the mobile drawer).
- When automatic calibration fails on a phone, Trace enters manual `calibrate` mode while `WorkflowHint` starts collapsed, and the bottom bar still shows a redundant `"Set scale"` button that re-enters `calibrate` mode with no visible feedback.

**Scope**
- [`client/src/pages/trace.tsx`](client/src/pages/trace.tsx): Wire `onTracePhoto` in `<StartDesignActions traceActive ... />` to open the photo picker (`photoInputRef.current?.click()`).
- [`client/src/components/trace/mobile-trace-actions.tsx`](client/src/components/trace/mobile-trace-actions.tsx): When `trace.mode === "calibrate"` and `!manualPending`, replace the redundant `"Set scale"` button in the bottom bar with inline status text:
  - `"Tap the first ruler point"` when `trace.draftCalibration === null`
  - `"Tap the second ruler point"` once the first point has been placed
  - Keep `WorkflowHint` collapse/expand behavior unchanged (one visible inline instruction solves the dead-end without expanding every hint).

**Acceptance & Verification**
- Open Trace on desktop → click `"Trace a Photo"` → file picker opens.
- Open Trace on a phone viewport → load a photo without calibration markers → bottom bar displays `"Tap the first ruler point"` → tap canvas → updates to `"Tap the second ruler point"` → tap second point → ruler length input and `"Confirm scale"` appear without needing to discover a hidden hint.

---

### 2. Mobile Bin Dimensions Parity (`#6`)

**Problem**
- `MobileBinActions` Quick Adjust diverges from desktop `BinControlsPanel` on finger-access and fixed-pocket depth controls:
  - A legacy `"scoop"` finger hole's actual cut is capped at its radius (`effectiveFingerHoleDepthMm`), while mobile binds directly to stored `finger.depthMm`, allows `min={0.5}` instead of desktop's `min={1}`, ignores `fingerSizeLimits.depthMm`, does not promote legacy `"scoop"` to `"deep-scoop"`, and omits `historyLabel`.
  - Quick fixed pocket depth uses `min={0.5}` instead of desktop's `min={1}`.
  - Quick Adjust header shows `"Fixture"` instead of `"Adjust fixture"` on ULTIM8 fixtures.

**Scope**
- [`client/src/components/gridfinity/mobile-bin-actions.tsx`](client/src/components/gridfinity/mobile-bin-actions.tsx): Share desktop's depth value helper (`effectiveFingerHoleDepthMm`), `fingerSizeLimits`, legacy `"scoop"` → `"deep-scoop"` promotion, `min={1}` fixed pocket depth bound, `"Adjust fixture"` title, and single-step undo `historyLabel`s.
- Reference geometry/rules: [`shared/gridfinity/cutout.ts`](shared/gridfinity/cutout.ts) and [`client/src/components/gridfinity/bin-controls-panel.tsx`](client/src/components/gridfinity/bin-controls-panel.tsx).

**Acceptance & Verification**
- Editing a legacy scoop finger hole or fixed-depth pocket to the same value on phone Quick Adjust and desktop produces the exact same geometry/cut and undoes cleanly in a single step.

---

### 3. Local Folder Save Recovery & Conflict Clarity (`#1`, `#2`)

*(Can start alongside Phase 1 PRs 1–2.)*

**Problem**
- Opening `Library` already refreshes the folder, and `"Save as new project"` already preserves a stale draft — but when saving fails on `stale-base` (e.g., after an assistant commits a newer revision via MCP/CLI), `folderSaveBlocked` stays `false`, so the Save dialog shows raw `"expected project heads"` text with no direct recovery action to inspect the latest version.
- `"Refresh project list"` is buried inside `Library → Settings` instead of beside the folder project list.
- Competing revisions show only raw 12-char revision hashes and `"Keep this as original"`, without timestamps or an explanation that other live versions are preserved as copies.

**Scope**
- [`client/src/components/gridfinity/bin-controls-panel.tsx`](client/src/components/gridfinity/bin-controls-panel.tsx) & [`client/src/hooks/use-folder-library.ts`](client/src/hooks/use-folder-library.ts):
  - When Save fails on `stale-base`, display plain copy explaining that a newer version was saved outside Pocketry and present two clear choices directly in the dialog: `"Review latest in Library"` and `"Save my edits as a new project"`.
- [`client/src/components/project/folder-library.tsx`](client/src/components/project/folder-library.tsx):
  - Add a `"Refresh"` button directly in `FolderLibraryContent` beside `"Save current project"`.
  - For competing revisions, show each head's timestamp and clarify that choosing a primary version keeps the other live versions as copies (`shared/project-library/library.ts` `keepBoth` behavior).

**Acceptance & Verification**
- Commit a new revision to an open folder project externally → click Save in Pocketry → clear stale-save recovery choices appear (`"Review latest in Library"` and `"Save my edits as a new project"`).
- Refreshing the folder project list works directly from `Project Library` without entering `Settings`.
- Competing revisions display readable timestamps and clear non-destructive copy semantics.

---

### 4. Surface Fit Test Default & Keyboard / Screen-Reader Access (`#7`, `#9`)

*(Split into two small, independent PRs.)*

#### 4a. Surface Fit Test Default (`#7`)
- [`client/src/components/gridfinity/bin-controls-panel.tsx`](client/src/components/gridfinity/bin-controls-panel.tsx): Default `surfaceFitCheckStyle` to `"full"` when finger access is present (`fingerHoles.length > 0`) and there are no tool pockets (`cutouts.length === 0`), eliminating the disabled default dead-end.

#### 4b. Modal Focus & Bin ARIA Semantics (`#9`)
- [`client/src/components/gridfinity/basic-pocket-dialog.tsx`](client/src/components/gridfinity/basic-pocket-dialog.tsx) & [`client/src/components/gridfinity/svg-pocket-dialog.tsx`](client/src/components/gridfinity/svg-pocket-dialog.tsx): Replace bare `onOpenAutoFocus={event => event.preventDefault()}` with an explicit initial focus target inside the dialog (e.g., focusable `<DialogTitle tabIndex={-1} className="outline-none">` or primary field) and verify `Tab`, `Shift+Tab`, `Escape`, and focus return in a real browser.
- [`client/src/pages/bin-designer.tsx`](client/src/pages/bin-designer.tsx): Add `role="group" aria-label="View mode"` and `aria-pressed` to the `3D` / `Layout` `ViewToggle`.
- [`client/src/components/gridfinity/bin-controls-panel.tsx`](client/src/components/gridfinity/bin-controls-panel.tsx): Preserve pocket/finger status badges (`Hole`, `Depth needed`, `Grouped`, `Linked geometry`) in the row's accessible name or `aria-describedby` so screen readers announce them.
- [`client/src/components/layout/app-header.tsx`](client/src/components/layout/app-header.tsx): Add `aria-current="page"` on desktop navigation links and expose active experimental status cleanly on the `"App settings"` button rather than a role-less `<span>`.

---

## Phase 2 — Handoff, Feedback, Terminology & Targeted Mobile Accessibility

Ship after Phase 1, keeping each concern in its own PR.

### 5. Finish Local Folder Handoff (`#1`–`#3`)
- Honor `useLibraryStorage()` consistently in [`client/src/pages/trace.tsx`](client/src/pages/trace.tsx) so Trace matches Bin's active storage mode.
- Expose `"Save SVG to local folder"` on compact/mobile layouts where the browser supports the File System Access API, and offer a `"Copy filename"` action in the save toast.
- Replace swallowed generic folder error fallbacks with actionable error messages, keeping raw hashes/request IDs in collapsible details.
- **After measuring browser scan cost** (see [`docs/library-folder.md#scan-costs`](docs/library-folder.md#scan-costs)): add a passive `"Newer version available"` check on tab focus/return that preserves the open draft and its save base until the user explicitly chooses to reload or keep editing.

### 6. Silent Failures, Progress Feedback & Disabled Explanations (`#7`, `#13`, `#14`)
- Give failed `"Add to bin"` contour normalization an actionable error toast ([`client/src/components/trace/trace-handoff.tsx`](client/src/components/trace/trace-handoff.tsx)).
- Report Trace detection failures once (remove duplicate `onNotice("Detection failed", ...)` in [`client/src/lib/image-processor.ts`](client/src/lib/image-processor.ts)).
- Announce what Trace is actually doing (typed processing state with `role="status" aria-live="polite"`) and expose `"Cancel"` for operations that can honor `AbortSignal`.
- Show the Bambu Studio multi-color warning in the 3MF dialog only when multi-color export is relevant (`hasSelectedMulticolor`).
- For disabled controls that block progress (e.g., `Choose any edge`, `Edit footprint`, tilted aid requiring perspective, disabled workflow steps), show the next required action inline; use existing `HelpHint` popovers for secondary explanations.

### 7. Decision-Affecting Terminology, Chrome & Compact Copy Pass (`#8`, `#10`–`#12`)
- **Settle core terms first:**
  - Use **`Pocket clearance`** for 2D XY fit allowance and **`Insertion path`** for 3D tool-entry sweep (resolve collision in [`pocket-clearance-dialog.tsx`](client/src/components/gridfinity/pocket-clearance-dialog.tsx)).
  - Pick and apply one consistent name for the floor-preserving depth mode across the Bin inspector, depth prompt, clearance dialog, and Help.
  - Use `"New bin project"` in Trace's shared top bar so the navigation target is clear.
  - Standardize `"Finger access"` (remove `"Thumb access"` / `"thumb-access"` leaks) and `"Experimental features"` (align `"experimental tools"` banners).
- **Fix shared chrome & Help:**
  - Replace developer-boilerplate [`client/src/pages/not-found.tsx`](client/src/pages/not-found.tsx) with a themed page linking to Trace and Bin.
  - Fix fallback route labels/titles in [`app-header.tsx`](client/src/components/layout/app-header.tsx) and [`project-status-bar.tsx`](client/src/components/layout/project-status-bar.tsx) for `/ultim8`, `/bin/`, and 404 routes. *(Note: `/feedback` already sets `"Send feedback"` in `project-status-bar.tsx`.)*
  - Either bind the advertised `[` panel-toggle shortcut (guarded by `canHandleCanvasShortcut`) or remove `([)` from [`workspace-layout.tsx`](client/src/components/layout/workspace-layout.tsx).
  - Correct outdated mobile Library instructions and experimental feature list in [`help-dialog.tsx`](client/src/components/help/help-dialog.tsx).
- **Compact copy & spelling PR (after terms are settled):**
  - Normalize all British English spellings (`millimetres`, `centre`, `colour`, `labelled`/`labelling`) across visible UI copy and `aria-label`s to American English.
  - Fix small copy bugs (`"shrink thebin"` missing space at `bin-controls-panel.tsx:2914-2915`, hardcoded `"browser library"` in `sample-library-dialog.tsx:40`, desktop-only `"Double-click"` hint on mobile at `layout-canvas.tsx:2422`, locale decimal comma in on-canvas ruler editor, capitalization like `"Import Project"`).

### 8. Targeted Mobile Accessibility (`#15`)
- Coordinate Trace layout changes with open [PR #260](https://github.com/wcscr/pocketry/pull/260) (*Improve outline correction and expand the mobile canvas*).
- Focus first on:
  - Small destructive controls (e.g., `20×20 px` contour delete button in `ring-list.tsx`, `32×32 px` text delete button in `surface-text-controls.tsx`).
  - Adjacent targets that are easy to confuse.
  - A discoverable touch path for on-canvas ruler editing (beyond double-click) and returning to Select mode (`mode: "pan"`) on mobile Trace.
- Measure actual hit areas and spacing against [WCAG 2.2 Target Size (Minimum)](https://www.w3.org/WAI/WCAG22/Understanding/target-size-minimum.html), aiming for `44 px` on important touch actions while preserving canvas room.

---

## Explicitly Deferred

These items are intentionally deferred unless concrete user pain or profiling justifies them:

- **Moving Trace's Step 6 (`Add or Export`) out of the left rail** — defer pending broader Trace panel work.
- **Forcing identical Undo/Redo placement across Trace and Bin** — keep workspace-appropriate chrome for now.
- **Setting a fixed viewport-percentage `max-h` on `MobileAdjustmentTray`** — measure real phone viewports before changing tray geometry.
- **Adding confirmation dialogs to every snap-label 3MF download or ordinary `"Disconnect folder"` click** — reserve extra confirmation friction for concrete risk (such as disconnecting while a pending folder write exists).
- **Throttling ruler-drag `SET_CALIBRATION` dispatches** — profile ruler dragging on a real outline with a nonzero margin first before scheduling a performance fix.
