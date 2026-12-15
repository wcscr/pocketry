# Workflow and properties layout

This is a historical workflow-layout design record. Some control names and locations below describe earlier revisions; use the [bin implementation reference](../gridfinity-plan.md) and current UI source for present behavior.
Enhancements, problem reports, and current priorities are tracked in
[GitHub issues](https://github.com/wcscr/pocketry/issues).

This layout separates choosing objects from editing them. Its prototype started from
`codex/pocket-tilt` at `169277ff`, preserving pocket tilt, design links, mixed
selection, arrangement, geometry validation, and the existing project format.

## Try it locally

For the historical checkout below, use Node 22 and run `npm ci`, then
the listed commands. Current main requires Node 26; follow [CLAUDE.md](../../CLAUDE.md).

```sh
npm exec -- vite --host 127.0.0.1 --port 5187 --strictPort
```

Open `http://127.0.0.1:5187/bin?layout=workflow`, or choose a layout under
**App settings → Editor layout**:

- **Original Single Panel UI** (`?layout=standard`): the original combined panel,
  with Hide controls at its top right and a narrow, full-height restore strip
  beside the canvas.
- **Workflow + properties** (`?layout=workflow`): every workflow section
  stays in order on the left; its property editor opens on the right. Pockets and
  Finger access retain their add actions and object lists on the left. The pinned,
  color-coded **Find a setting** shortcuts open settings directly or reveal the
  matching object list. On short screens the section headers remain available
  while the shortcuts hide to leave room for controls.
  Section headings and their status badges share one compact row.

Without a saved choice, initial windows at least 1100 px wide and 600 px tall
use Workflow + properties; smaller windows use Original Single Panel UI. This implicit
choice stays stable during the session and is not saved as a preference.
Explicit layout choices are saved for this browser and survive Trace,
Bin, Library, About, and page refreshes. The preview link sets the preference once
and removes its flag, preserving other query parameters and the URL fragment.
Retired `?layout=objects` and `?inspector=1|0` links return to Single panel.
Retired or invalid saved preferences use the default for the initial window size.
With browser storage blocked, the preference lasts until the tab reloads. The
layout choice is independent of experimental tools. Multi-selection, Move,
Rotate, alignment, and distribution are standard in both layouts. Link creation
and shared geometry edits require explicit experimental opt-in. Opting out keeps
selection, saved geometry, badges, affected-copy counts, and undo history.
Loading a project never changes the preference. Only features in the current
history entry produce an opt-in notice. Independent placement, naming, deletion,
and independent duplication remain available while opted out. Rejected shared
edits leave the document and history unchanged and are not replayed after opt-in.

Open `selection-inspector-demo.pocketry.json` through **Project → Import Project**. It contains four pockets and two finger accesses.
This is synthetic test data; importing uses the normal browser-local project flow.

## Interaction

- **Workflow** keeps each design section on the left. Choose a section for its
  settings, or a pocket/finger access for its properties.
  Double-click a pocket or finger-access name to rename it inline; Enter or
  clicking away saves, and Escape cancels. Row menus also contain rename,
  duplicate, and remove actions. Checkboxes and
  Shift/Command/Control-click build a selection without closing the mobile
  object pane. Tapping the canvas on a phone updates the selection or the open
  Adjust tray. Tapping a name opens its properties, and Back to objects returns
  to the same row. All settings opens the selected object's full editor.
- **Properties** occupies the right pane. Its heading always identifies the
  selected object, including while moving or rotating. The shaded panel keeps
  its properties heading without a separate Properties row above it. No object selected means
  Bin settings. Depth opens expanded when a pocket is selected; its plain
  heading keeps measurements in the section body. The depth mode, value,
  and split-pocket Section A/B buttons sit together inside it. Size, edges and
  corners, position, and linked copies also use collapsible groups. Top edge rounding belongs in Edges
  & corners in every layout.
  Extra pocket clearance is collapsed at the bottom in both layouts.
  Split creation, redrawing, and removal have their own collapsible group
  after Depth. It opens for an existing split, and Depth highlights the section
  being edited.
  Several selected objects get shared fields with **Mixed** for differing values
  and explicit **Apply** buttons. Pocket and finger-access edits have separate scopes.
- Every property editor uses the originating section's color: blue for size,
  rose for construction, violet for pockets, cyan for finger access, amber for
  materials, indigo for Check fit, and emerald for Export. Shared spacing, field heights,
  headings, and disclosure arrows apply to single-object, bulk, and transform
  controls. Advanced placement and size groups remain collapsible.
- On wider screens, **Project**, **Check fit**, and **Export** remain in the project header. They
  open their matching right-pane section without changing selection. The header also shows the
  project name and save status. **Check fit → Inspect inside** contains the
  cross-section preview in every layout, followed by **Prepare fit test templates**.
  Template shape, thickness, and export controls sit directly under that heading.
  Enabling the cutaway switches to 3D; exports still contain the complete bin.
  Selecting an object returns the inspector to that object.
  Project shows the current name, then New/Open/Export project, followed by a
  full-width **Manage Browser Library** button for saved projects and library backups.
- Bulk fields cover fixed cut depth and top rounding, plus pocket clearance.
  Setting pocket depth converts selected depth modes to fixed millimetres and
  updates both sections of split pockets. Boundary shapes remain unchanged.
- **Add** stays first in the placement toolbar. Wide toolbars show Select, Move,
  Rotate, Arrange, and eligible Link controls. Narrow toolbars show Add, Select,
  and a labeled Tools menu with the active tool's name. Phones combine Add,
  Select, Move, Rotate, Undo, ruler, and Tools in one icon row. The overflow menu
  holds redo, history, navigation, Arrange, and Link. Move and Rotate leave the
  canvas clear; Adjust explicitly opens numeric values in the mobile dock.
  Done closes the values without changing tools, and All settings opens the
  full editor explicitly. Touch axis labels have padded picking targets and
  retain their screen size as canvas height changes. The 3D viewport keeps
  touch-action disabled on its stable parent so a handle release cannot turn
  the next canvas pinch into page zoom. A second finger cancels any active handle
  edit and hands the gesture to camera navigation until all fingers are lifted.
  Overlapping touch targets use padded screen-space discs and prefer the nearest
  axis badge without relying on triangulated hit meshes. Mobile history replaces
  the Tools menu contents with a scrollable list and back arrow. Both menu pages
  stay within the available screen height and scroll in landscape.
  **Switch to pan/orbit** applies to finger,
  mouse, and pen drags; two-finger pan/zoom remains available in either mode.
  Availability follows the
  selected object and supported operations. Text moves in X/Y and rotates around
  Z in Layout and 3D, with snapping and undo; text selection stays exclusive.
  Arrange and Link apply to pockets and finger access. **Cancel** abandons an
  unfinished drawing; **Done** leaves completed edits intact when exiting a mode.
- In Layout view, **Pan** highlights the hand icon and disables conflicting
  selection, transform, contour, and measurement tools. Keyboard edit shortcuts
  are suspended, and transform fields are disabled while panning. Fit to screen
  remains available. Click Pan again or press Escape to restore editing.
- Move and rotation fields keep typing as a draft. **Enter**, **Tab**, or clicking
  away commits that axis for the full selection in one undo step; **Escape**
  restores the complete pre-edit document, including linked copies and adjusted
  floors, without changing redo. Invalid Enter keeps focus with a range message;
  invalid blur discards the entire edit. Selection changes finish valid edits or
  cancel invalid ones. History/project replacement invalidates old callbacks.
  Untouched axes retain their individual values and full precision.
  These fields no longer need an Apply button.
- **Duplicate** makes independent copies of the selection with a common offset.
  **Delete** removes the entire selection. Each command and bulk edit creates one
  undo step. Delete/Backspace also removes the selection when the canvas owns
  keyboard shortcuts.
- Existing design links remain available. The inspector discloses unselected
  linked copies affected by property edits; the complete edit must fit the bin,
  including tilted linked copies, or nothing is applied.

In Workflow layout, wide screens show workflow sections, canvas, and properties in three columns.
Either panel can collapse. On desktop, each hidden panel leaves a narrow,
full-height strip on its side of the canvas. Its expand icon stays at the same
height as the panel's top collapse control. The same strip restores controls in
the Single panel layout. Below 768 px, All settings, Adjust and Export remain reachable.
Adjust opens a compact tray. All settings opens the full scrolling
editor. Short landscape phones place adjustments beside the canvas when at least
320 px of canvas width remains. From 768–1099 px, one workflow/properties pane is
visible at a time and leaves at least 480 px for the canvas. Desktop starts at
1100 px and retains both panels. A stable portal keeps the actual canvas mounted
through pane, breakpoint, and orientation changes. Visual-viewport height limits
controls above the keyboard without changing the width-based layout mode.

Library offers Save this draft to Library in its empty state. Naming closes
Library first; Cancel returns to Library, and successful save returns with the
new project selected. Failure keeps the entered name and draft. App settings and
Library transitions allow only one focus-owning modal at a time.

## Evaluation and limits

Select Driver, Probe and Driver access. The pocket depth shows Mixed; the finger
depth is separate. Apply a pocket depth, undo it, then align or rotate the
selection. Switch objects repeatedly and verify that the list stays in place.
Also test a long imported project, linked designs, and tilted or split pockets.

Panel widths are fixed for this prototype. Bulk editing exposes a small set of
shared fields; use single-object controls for contour, size and shape-specific
edits. Design links are retained, but persistent spatial groups are not added.

Validation is local: `npm run check`, `npm test`, and `npm run build`. Coverage
includes selection identity and scoped batch edits, undo, transforms, both persistent
layout preferences and retired-layout fallback, workflow sections preserving selection, Pan tool
exclusivity, panel collapse controls, header section navigation, and the canvas staying
mounted across panel toggles and responsive changes. Browser checks exercise bin
size, single-pocket depth, multi-edit, project management, and export.
HTTP tests need localhost binding permission in a restricted sandbox.
No hosted CI or physical-print qualification is part of this UI prototype.
