# Snap-in labels

The retaining profile adapts [Cullenect Labels v2](https://github.com/CullenJWebb/Cullenect-Labels)
by Cullen J Webb under the MIT license. The pinned source revision, copyright
notice, and full license text are in [NOTICE](../NOTICE).

Enable experimental features in **App settings** to create or edit snap-in
labels. In **Construction → Label tabs**, turn on **Snap-in labels** to cut a
socket in each tab. Add each label with its socket and wording. Use **Blank**
for a smooth face you can mark or print separately. Turn on **Preview installed
labels** to see the labels seated in the bin in 3D. If multiple labels share a
socket, the preview shows the first printable one. The separate label export
includes every variant once the labels pass validation.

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
**Raised** lettering projects 0.4 mm above the face. **Inset** cuts into the
face by up to 0.3 mm and preserves at least half the thickness of an expanded
face. The first use of an expanded face selects **Inset** unless you have
already chosen a lettering style. Saved labels without a style use raised
lettering.

Auto sizing and collision validation describe printable geometry, not a physical
fit guarantee for a new material, nozzle, orientation, or tab design. Confirm
the expanded face does not catch when removing a sample label before applying
it to a complete bin set.
