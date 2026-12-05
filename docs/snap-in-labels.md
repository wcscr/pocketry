# Snap-in labels

The retaining profile adapts [Cullenect Labels v2](https://github.com/CullenJWebb/Cullenect-Labels)
by Cullen J Webb under the MIT license. The pinned source revision, copyright
notice, and full license text are in [NOTICE](../NOTICE).

Enable experimental features in **App settings** to create or edit snap-in
labels. In **Construction → Label tabs**, turn on **Snap-in labels** to cut a
socket in each tab. Use **Edit label text** or open **Surface text**. Fixed and
snap-in label rows show their number, location, and wording. Choose the location
to move a label to another tab. Use **Position in Layout** to drag lettering on
its face, or enter exact coordinates. Open the label's options to pick a hardware
symbol, including for symbol-only labels. A blank snap-in label has neither
wording nor a symbol. Lettering defaults to reading upright with the compartment
opening below the tab. The rotation control can override that direction.
Existing fixed lettering stays on the bin when snap-in labels are enabled.
Use **Layout** to move it clear of a socket or an expanded label face if
Pocketry reports a fit issue.

New labels start at the first free tab. **Add alternate** creates an extra snap-in
label for an occupied socket once all sockets have assignments. The 3D preview
defaults to on with snap-in labels enabled and shows the first printable label
in each socket. Select an alternate in **Layout** to edit its lettering. The label
3MF includes every valid variant.

Grid changes preserve each label's row and column. A missing tab keeps its
label, symbols, and position. Restore the tab or choose a new location before
exporting the affected labels. Removing a label leaves other assignments in
place. Turning off label tabs retains snap-in designs for when tabs are restored.

**Flush** seats the face at the socket opening. **Expanded** follows more of
the shelf and uses the same latch. Switching to **Flush** keeps the expanded
face settings for later. Turning **Snap-in labels** off restores ordinary
shelves and keeps your labels, socket assignments, and fit settings.
**Advanced fit** holds the latch width, default clearance, and expanded-face
sizing. To clear an individual socket override, use **Use default**.
The 2 × 3 metric-bin PLA test retained native
labels at 0.20, 0.25, and 0.30 mm total clearance. Fit varies with position
and material.

**Save 3MF** exports the socketed bin. **Save snap labels 3MF** exports
separate label objects. A label error leaves the bin available for export
when its sockets fit. Saved designs still preview and export with
experimental features off.

In Auto mode Pocketry follows the exposed shelf, including rounded inner
corners and any raised front edge, then applies the chosen edge margin. The
same contour rules apply to flush and recessed shelves. Manual mode trims the
specified face to the same contour. Dimensions outside the tab's writing area
block label export. Face thickness and text size are independent
controls. Pocketry also checks text fit, a single connected label solid, and
seated collision with the bin before export.

The tab **Recess** control is independent. Set it to 0 mm for a shelf at the
wall or divider top. An expanded label face rests on that shelf and therefore
projects above it by its chosen thickness. A recess equal to the face thickness
puts the face top level with the surrounding wall, where geometry permits.
**Raised** lettering projects 0.4 mm above the face. **Inset** fills the
letter shapes with the text color up to the face. The fill is up to 0.3 mm
deep and occupies at most half the thickness of an expanded face. Choose
the lettering color under **Materials & Colors → Text color**. The label
3MF keeps each label and its lettering together as one item on the plate.
Labels with inset lettering export face down so the first layer contains the
lettering. The first use of an expanded face selects **Inset** unless you have
already chosen a lettering style. Saved labels without a style use raised
lettering. Ordinary **Surface text** on the bin or on an integrated tab also
supports **Inset** lettering. Use a multi-color 3MF to preserve its text color.

Auto sizing and collision validation describe printable geometry, not a physical
fit guarantee for a new material, nozzle, orientation, or tab design. Confirm
the expanded face does not catch when removing a sample label before applying
it to a complete bin set.
