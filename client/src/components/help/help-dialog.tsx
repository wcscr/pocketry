import { useDialogReturn } from "@/components/layout/panel-context";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { CalibrationDownloads } from "@/components/trace/calibration-downloads";
import { Link, useLocation } from "wouter";
import type { MouseEvent } from "react";
import { Button } from "@/components/ui/button";
import { FEEDBACK_EMAIL } from "@/lib/feedback-contact";
import type { FeedbackKind } from "./feedback-dialog";
import { FirstBinTutorial } from "./first-bin-tutorial";

export interface HelpDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onFeedbackClick?: (kind: FeedbackKind) => void;
}

const topics = {
  trace: "Trace",
  bin: "Bin",
  projects: "Projects and backups",
  export: "Export",
  shortcuts: "Shortcuts",
} as const;
type Topic = keyof typeof topics;

// Keep the workspace URL and scroll position intact, even on short screens.
function followHelpLink(event: MouseEvent<HTMLAnchorElement>) {
  const dialog = event.currentTarget.closest<HTMLElement>('[role="dialog"]');
  const target = dialog?.querySelector<HTMLElement>(event.currentTarget.hash);
  if (!dialog || !target) return;
  event.preventDefault();
  target.focus({ preventScroll: true });
  dialog.scrollTop += target.getBoundingClientRect().top - dialog.getBoundingClientRect().top - 16;
}

function TopicHeading({ topic }: { topic: Topic }) {
  return <div className="flex flex-wrap items-center justify-between gap-x-2 border-t pt-2">
    <h3 id={"help-" + topic} tabIndex={-1} className="rounded text-base font-semibold focus-visible:ring-2 focus-visible:ring-ring">{topics[topic]}</h3>
    <a href="#help-index" onClick={followHelpLink} className="inline-flex min-h-11 items-center text-xs underline underline-offset-4">Back to index</a>
  </div>;
}

/** The essential steps for making a first bin in the default editor. */
export function HelpDialog({ open, onOpenChange, onFeedbackClick }: HelpDialogProps): JSX.Element {
  const restoreFocus = useDialogReturn();
  const [path] = useLocation();
  const current: Topic = path.startsWith("/bin") || path.startsWith("/ultim8") ? "bin" : "trace";
  const order = [current, ...(Object.keys(topics) as Topic[]).filter(topic => topic !== current)];
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent onCloseAutoFocus={restoreFocus} className="max-h-[85dvh] max-w-2xl overflow-y-auto overscroll-contain"
        onOpenAutoFocus={event => {
          event.preventDefault();
          document.getElementById("help-index")?.focus({ preventScroll: true });
        }}>
        <DialogHeader>
          <DialogTitle>How to use Pocketry</DialogTitle>
          <DialogDescription>From a tool photo to your first bin.</DialogDescription>
          <FirstBinTutorial />
        </DialogHeader>

        <nav id="help-index" tabIndex={-1} aria-label="Help index" className="flex flex-wrap gap-1.5 rounded-md focus-visible:ring-2 focus-visible:ring-ring">
          {order.map(topic => <a key={topic} href={"#help-" + topic} onClick={followHelpLink}
            aria-current={topic === current ? "location" : undefined}
            className="inline-flex min-h-11 items-center rounded-md border px-3 text-sm font-medium hover:bg-accent aria-[current=location]:border-primary aria-[current=location]:bg-primary/5">
            {topics[topic]}
          </a>)}
        </nav>
        <p className="text-sm leading-relaxed">
          Use <strong>Search</strong> or Ctrl/⌘+K to find a setting. On a phone, open
          <strong> More options → Find tools and settings</strong>. You can also use your browser’s Find in this guide.
        </p>
        <p className="text-sm leading-relaxed">
          Choose <strong>Two panels</strong> for workflow steps on the left and properties on the right.
          Choose <strong>One panel</strong> to keep them together.
          Change this in <strong>App settings → Editor layout</strong>. Pocketry remembers your choice.
        </p>

        <TopicHeading topic="trace" />
        <ol className="list-decimal space-y-4 pl-5 text-sm leading-relaxed marker:font-semibold">
          <li className="pl-1">
            <h3 className="font-semibold">Choose a photo</h3>
            <p className="text-muted-foreground">
              In <strong>Trace</strong>, choose a clear PNG, JPEG, or WebP taken from
              above. Keep the whole tool visible against a contrasting background.
              Include a known measurement at the tool’s height, or use a
              calibration template printed at <strong>100% / Actual size</strong> with all four markers visible.
              For tall objects, move farther away and zoom as needed while keeping the markers sharp.
              Keep tools clear of the sheet’s printed text.
              On a phone, tap <strong>Choose a photo</strong> and select the original image.
            </p>
            <CalibrationDownloads />
          </li>
          <li className="pl-1">
            <h3 className="font-semibold">Set the real size</h3>
            <p className="text-muted-foreground">
              In <strong>Scale</strong>, review the reference detection. For a
              calibration sheet, choose <strong>Correct perspective &amp; use scale</strong>;
              with a suitable measurement aid, choose <strong>Correct perspective &amp; use aid scale</strong>.
              Other detected references offer <strong>Accept detected scale</strong>.
              If Pocketry finds the paper corners, confirm <strong>A4</strong> or <strong>US Letter</strong>
              and drag the numbered handles as needed before applying the correction. If the
              edges are unclear, choose <strong>Select corners manually</strong> in <strong>Perspective correction</strong>.
              If Pocketry can’t detect the scale, the ruler opens automatically. You can also choose <strong>Set scale</strong>.
              Measure a feature such as the tool’s width. Select each end on the photo, enter the distance in
              millimeters, and choose <strong>Confirm scale</strong>. Check a real tool dimension before printing.
            </p>
          </li>
          <li className="pl-1">
            <h3 className="font-semibold">Trace the tool</h3>
            <p className="text-muted-foreground">
              Choose <strong>Region → Set region</strong> and draw a box around
              one tool, leaving some paper around it. <strong>Tool edges · white sheet</strong> is the
              default. For other backgrounds, choose <strong>Color contrast</strong> or
              <strong> Automatic · match background</strong> under <strong>Find the outline using</strong>.
              If perspective correction crops the tool, enable
              <strong> Show full photo</strong> beside the canvas. In
              <strong> Outline</strong>, choose <strong>Edit outline</strong>. Click an edge to add a point, drag a point to move it, or right-click a point to remove it. On a touchscreen, touch and hold a point to remove it.
              Choose <strong>Add manual contour</strong> to start another trace with a four-point
              square, then drag its corners and add points on its edges. Trace an inner feature
              separately when it needs a different pocket depth in Bin.
              Choose <strong>Import outline from file</strong> to bring in a closed SVG outline and edit its points
              over the photo. An outline exported from this photo returns to its place, and any other
              is placed at true size and turned to fit the current outline.
            </p>
            <p className="mt-1 text-muted-foreground">
              Detection cleans up lines, curves, and small dips automatically. Review tips, shadows,
              and amber estimated edges against the photo. If an outline touches the box, choose
              <strong> Review region</strong> and check that the tip is inside the box.
              On a phone, tap <strong>Review edge → Show estimated area</strong> to inspect an amber edge.
              Enable <strong>Include interior holes</strong> to trace openings inside the tool.
              With Tool edges selected, confirm switching to <strong>Color contrast</strong>{" "}
              and re-detecting the outline. <strong>Automatic</strong> selects Color contrast for holes.
              For extra cleanup, open <strong>Manual detection settings</strong> below the contour list
              to adjust sensitivity.
              <strong> Detected outline</strong> compares the earlier detection without changing your work.
              <strong> Use detected outline</strong> restores it as one Undo step.
              Turn on <strong>Editable curves</strong> to drag curve handles. Choose <strong>Select multiple</strong> to move or delete a selection, or <strong>Erase points</strong> to brush over points. For smoothing or contour transforms, enable
              <strong> App settings → Enable experimental features</strong>.
              <strong> Restart outline detection</strong> resets detection settings while keeping the photo,
              scale, region, and margin. Undo restores the previous result.
            </p>
            <p className="mt-1 text-muted-foreground">
              If Tool edges takes a while, choose <strong>Keep waiting</strong> or <strong>Try Color contrast</strong>.
              Tool edges usually works best on light paper. Color contrast keeps your selection and scale but can miss parts of the tool.
              If tracing still fails, choose <strong>Report tracing problem</strong> below the photo (the speech bubble with an exclamation mark).
              The report includes the original filename without its extension, recent detection times, model loading status and timeouts.
              Review the photo and sharing warning, optionally add a reply email, then select Send photo report. Nothing is sent until you select Send.
            </p>
            <p className="mt-1 text-muted-foreground">
              <strong>Margin</strong> is already included in a traced outline. Leave it at zero while refining.
              In Bin, <strong>Extra pocket clearance</strong> adds space per edge after scaling.
              <strong> Hole offset</strong> adjusts the material kept inside a cut.
              In <strong>Contours</strong>, choose <strong>Pocket</strong> to cut
              material or <strong>Hole</strong> to keep material inside a pocket.
              When the outline looks right, choose <strong>Add to Bin</strong>{" "}
              to copy it to Bin. In Bin, <strong>Add → Add last trace</strong> copies the current calibrated outline again.
              For a hollow bin, choose <strong>Solid for pockets</strong> in Construction first.
              If it doesn’t fit a rectangular Gridfinity bin, choose how to make room or cancel.
              Objects traced together keep their relative positions unless you choose to rearrange them.
              Holes remain separate objects in Bin. Select one to move, resize, edit its contour, or remove it.
              New pockets default to <strong>Keep floor thickness</strong>.{" "}
              Adjust the depth in Bin as needed before printable export.
              Choose <strong>Export Tool Outline</strong> to save SVG (the default), DXF, STL or an editable Pocketry project (JSON). Choose <strong>New photo</strong> to trace another tool for this bin. Confirm to clear the current trace. Pockets already added to Bin stay in the project.
            </p>
          </li>
        </ol>
        <TopicHeading topic="bin" />
        <ol start={4} className="list-decimal space-y-4 pl-5 text-sm leading-relaxed marker:font-semibold">
          <li className="pl-1">
            <h3 className="font-semibold">Arrange the pockets</h3>
            <p className="text-muted-foreground">
              In <strong>Bin</strong>, choose <strong>Bin size</strong> for the
              footprint and height, <strong>Construction</strong> for the base,
              rim, and solid fill height, and <strong>Materials &amp; Colors</strong>{" "}
              for colors. Switch to <strong>Layout</strong> to drag pockets
              into place. In 3D and Layout, select the hand to pan. Select it again or press Escape to stop.
              Use the diagonal arrows above the ruler to fit the
              view to the screen. On compact mobile toolbars, open <strong>Tools</strong> to find this action.
              For a rectangle, square or circle, choose <strong>Construction → Interior → Solid for pockets</strong>.
              Use <strong>Add</strong> to draw, or choose <strong>Enter dimensions</strong> for an exact size.
              Add finger access where you need room to lift the tool.
              Use <strong>Add pocket → Import SVG pocket</strong> for a closed vector outline.
              Physical SVG units set its size. Specify a width for unitless artwork.
              Inkscape metadata is accepted. Flatten clipping, masks, and filters into closed paths first.
            </p>
            <p className="mt-1 text-muted-foreground">
              To make raised tool holders in a solid bin, enable experimental features in
              <strong> App settings</strong>, then turn on <strong>Recessed border</strong> under
              <strong> Construction → Interior</strong>. Draw a pocket across
              the raised area into the border and select <strong>Match border depth</strong> for
              a level floor. Move connected pockets manually. Choose the two surface colors in
              <strong> Materials &amp; Colors</strong>.
            </p>
            <p className="mt-1 text-muted-foreground">
              For an <strong>Inset lid</strong>, turn on <strong>Edge band</strong> in a rectangular solid bin.
              Adjust rim width, rim rise and channel width independently. Set rise to zero for a flush rim.
              New channels have 0.4 mm opening and floor chamfers. Set either to zero for square edges.
              Measure the tallest seated object above the rim and allow extra room inside the lid. Check side clearance
              separately. Turn on <strong>Contact ribs</strong> to seat the lid flush on the rim with a snug guide.
              Choose the color band on the base, on the lid or off. Use Lid 3MF to preserve the reveal.
              Reuse a project logo or import an SVG to engrave the outside.
              In 3D, choose <strong>On</strong> to close the lid, <strong>Lifted</strong> to see the guide,
              or <strong>Off</strong> to edit the open bin. Use <strong>Section</strong> to inspect the fit.
              Print the fit strip first,
              then print the lid with its outside face on the bed.
            </p>
            <p className="mt-1 text-muted-foreground">
              For a standalone bin that needs no Gridfinity baseplate, choose
              <strong> Construction → Base &amp; mounting → Bottom → Flat bottom</strong>. This makes a smooth
              underside without a Gridfinity base. <strong>Stacking lip</strong>{" "}
              is a separate option. Turn it off if you do not need the rim.
            </p>
            <p className="mt-1 text-muted-foreground">
              Select a pocket on the canvas or in <strong>Pockets</strong> to edit
              its <strong>Depth</strong>, <strong>Size &amp; scale</strong>, or
              <strong> Position &amp; rotation</strong>. Use <strong>Move</strong>{" "}
              or <strong>Rotate</strong> on the toolbar. Select several objects
              with their checkboxes or Shift/Ctrl/⌘-click to arrange them together.
              More toolbar actions appear under <strong>Tools</strong> when space
              is limited.
            </p>
            <p className="mt-1 text-muted-foreground">
              <strong>On a phone</strong>, tap a name in the object list to edit it. Use
              <strong> Back to objects</strong> to return. For a canvas selection, open
              <strong> Adjust</strong> for quick changes or <strong>All settings</strong> for the full editor.
              Tap <strong>Back to Canvas</strong> when finished. Open <strong>Tools</strong> for navigation, history and Redo.
            </p>
            <p className="mt-1 text-muted-foreground">
              <strong>Add → Surface text</strong> creates lettering. Choose <strong>Symbol</strong> for nuts, bolts,
              washers and drives from GFLabel. Clear the text for a symbol alone.
              Hollow bins need a label tab. After switching back to Solid, use
              <strong> Restore to bin surface</strong> or <strong>Choose location</strong> beside any stranded label.
            </p>
            <p className="mt-1 text-muted-foreground">
              Enable experimental features in <strong>App settings</strong> for SVG logos, pocket floors, debossing and individual colors.
              Select a pocket before <strong>Add → Surface text</strong> or <strong>Add → SVG logo</strong>
              {" "}to place a mark on its floor. Use a closed SVG with strokes and lettering converted to paths.
              You can save a logo from a project to this browser’s artwork library. Each project keeps its own copy.
              <strong> Keep upright</strong> holds the angle when a pocket rotates.
            </p>
            <p className="mt-1 text-muted-foreground">
              <strong>Raised</strong> can change how a tool sits. <strong>Deboss</strong> cuts an open recess.
              Leave at least 1.2 mm underneath when possible. <strong>Inset</strong> keeps the surface flush.
              Choose multicolor 3MF to see the contrast. Fit tests omit artwork.
              To reuse a traced pocket, choose <strong>Save source outline SVG</strong> in its properties,
              then <strong>Import SVG pocket</strong> in the next bin. Set depth and clearance again.
            </p>
            <p className="mt-1 text-muted-foreground">
              After a pocket’s first 3D tilt, use <strong>Confirm depth and insertion path</strong>
              {" "}to choose <strong>No extra insertion path</strong>, <strong>Vertical drop-in</strong>,
              {" "}or <strong>Follow pocket angle</strong> along an object axis. Edit the choice later
              under <strong>Insertion path</strong> in pocket properties. This is separate from
              <strong> Extra pocket clearance</strong>, which adjusts the fit around the outline.
            </p>
            <p className="mt-1 text-muted-foreground">
              Under a selected pocket’s <strong>Pocket color</strong>, choose
              <strong> Floor only</strong> or <strong>Entire interior</strong>.
              The floor reference can follow insertion, stay vertical, or follow
              an object axis as it rotates. These choices change color without
              changing fit. Object-axis references keep extra clearance walls
              and surfaces created by the remaining-floor limit in the bin color.
              Choose <strong>Bin vertical</strong> to color the bin's bottom surface.
              Set the color and thickness in
              <strong> Materials &amp; Colors</strong>.
            </p>
          </li>
          <li className="pl-1">
            <h3 className="font-semibold">Check dimensions and fit</h3>
            <p className="text-muted-foreground">
              Compare the Layout ruler measurements with the real tools. Check
              depths and the remaining floor in <strong>3D</strong>, or use
              <strong> Check fit → Inspect inside</strong> for a cross-section.
              Under <strong>Surface fit test</strong>, choose
              <strong> Full surface</strong> or <strong>Tool outlines</strong>.
              A recessed border can divide the Full surface sheet into separate pieces.
              We recommend a thickness of <strong>0.6–0.8 mm</strong> for fit checks.
              Choose <strong>Save surface fit test STL</strong>.
              Print at <strong>100% scale</strong> and try the openings. Check pocket depth and baseplate fit separately.
              To print a filled silhouette instead, select one pocket and use <strong>Tool fit template</strong>.
              {" "}Each test also offers EasyPrint and, on desktop, PrusaSlicer. Confirm to upload just that test STL to Prusa.
            </p>
          </li>
        </ol>

        <TopicHeading topic="projects" />
        <ol start={6} className="list-decimal space-y-4 pl-5 text-sm leading-relaxed marker:font-semibold">
          <li className="pl-1">
            <h3 className="font-semibold">Save for later</h3>
            <p className="text-muted-foreground">
              Drafts autosave in this browser. In <strong>Project</strong>, choose <strong>Save to Library</strong>{" "}
              to name a project. Named browser projects update as you work.
              On a phone, open <strong>Library</strong> in the top bar.
            </p>
            <p className="mt-1 text-muted-foreground">
              If another tab saves first, choose <strong>Keep both</strong> in Bin to continue editing a separate copy.
              If you already left Bin, choose <strong>Keep both</strong> in the top bar to save your edits in
              this browser’s library without switching projects. If the save fails, download a backup before closing this tab.
            </p>
            <p className="mt-1 text-muted-foreground">
              Choose <strong>Library → Open a sample</strong> to search by tool or brand.
              In an empty editor, a sample link opens a copy automatically in browser storage. For a connected folder, choose <strong>Open a copy</strong>.
              If a design is open, choose <strong>Save and open</strong> to keep it or <strong>Cancel</strong> to stay.
              <strong> Discard draft and open</strong> replaces an unsaved draft.
            </p>
            <p className="mt-1 text-muted-foreground">
              <strong>Download editable backup</strong> saves one project as a .pocketry.json file.
              Use <strong>Import project</strong> to reopen it. A shared <strong>Open in Pocketry</strong> link opens an editable copy.
              Keep your original Trace photo separately. <strong>Export library</strong> saves all named projects in the selected storage.
            </p>
            <p className="mt-1 text-muted-foreground">
              In a supported desktop browser, choose
              <strong> Library → Settings → Local folder</strong>. Choose a folder and use <strong>Save current project</strong>.
              Use <strong>Copy browser projects</strong> to copy named projects. Switch back to <strong>Browser storage</strong> to open the originals.
              When you return to the tab, Pocketry checks for newer, removed or competing folder versions before replacing work.
            </p>
          </li>
        </ol>

        <TopicHeading topic="export" />
        <ol start={7} className="list-decimal space-y-4 pl-5 text-sm leading-relaxed marker:font-semibold">
          <li className="pl-1">
            <h3 className="font-semibold">Export and print</h3>
            <p className="text-muted-foreground">
              Expand the warning count to hide a warning or choose <strong>Hide all</strong> beside overlapping pockets.
              New pairs still appear. Use <strong>Hidden warnings</strong> to restore one or <strong>Restore all</strong>.
              Hiding stays in this browser. Choose <strong>Save as intentional</strong> to share a pocket pair in the editable project.
              Under <strong>Intentional overlaps</strong>, select a pair or <strong>Unmark all</strong> to bring warnings back.
              Fix blocking errors before export.
              In <strong>Export</strong>, choose <strong>Save STL</strong> for geometry without colors, or <strong>Save 3MF</strong>.
            </p>
            <ul className="mt-1 list-disc space-y-1 pl-4 text-muted-foreground">
              <li><strong>One color</strong> uses the body color.</li>
              <li><strong>Multicolor</strong> keeps colors in one painted model. Check filament matches in Bambu Studio. In PrusaSlicer, open as a project, then select your printer and print settings.</li>
              <li><strong>Separate parts</strong> lets you assign a filament to each named part in your slicer. You can change just the rim even if it shares a color with the pocket floors.</li>
            </ul>
            <p className="mt-1 text-muted-foreground">
              Save STL and Save 3MF download locally. <strong>Open in PrusaSlicer</strong> on desktop
              and <strong>Print with EasyPrint</strong> both ask before uploading the 3MF to Prusa.
              EasyPrint opens in a new tab and requires a Prusa account. Check filament assignments for painted models.
            </p>
            <p className="mt-1 text-muted-foreground">In your slicer, use <strong>100% scale</strong> and review the layer preview before printing.</p>
          </li>
        </ol>

        <TopicHeading topic="shortcuts" />
        <div className="space-y-2 text-sm text-muted-foreground">
          <p>
            Press <kbd>[</kbd> to show or hide a desktop or tablet panel. Right-click an object for its actions.
            In contour editing, right-click a point to remove it. On a phone, touch and hold a point.
            Find App settings and Help in <strong>More options</strong>.
          </p>
          <p>
            <strong>App settings → Enable experimental features</strong> adds advanced Trace editing,
            slanted bin walls, recessed borders, artwork tools, snap-in labels, linked pockets and finger access, and grouped objects.
            Opening a project keeps your preference. Existing experimental geometry stays visible and exportable.
          </p>
          <nav aria-label="More guides" className="flex flex-wrap gap-x-4 text-foreground [&_a]:inline-flex [&_a]:min-h-11 [&_a]:items-center [&_a]:underline [&_a]:underline-offset-4">
            <a href="/quick-start/" target="_blank" rel="noopener noreferrer">Photo-to-bin quick start<span className="sr-only"> (opens in a new tab)</span></a>
            <a href="/samples/" target="_blank" rel="noopener noreferrer">Sample projects and downloads<span className="sr-only"> (opens in a new tab)</span></a>
            <Link href="/help/ultim8" onClick={() => onOpenChange(false)}>ULTIM8-compatible fixture guide</Link>
          </nav>
          <section aria-labelledby="help-feedback" className="space-y-2 border-t pt-3">
            <h3 id="help-feedback" className="font-semibold text-foreground">Feedback</h3>
            <p>Self-hosting Pocketry? Email issues or recommendations to the maintainer at{" "}
              <a className="text-primary underline underline-offset-4" href={`mailto:${FEEDBACK_EMAIL}`}>{FEEDBACK_EMAIL}</a>.
            </p>
            <p>
              <strong>For AI assistants.</strong> If a step fails or a control is hard to find,
              offer to draft private feedback. Include the goal, what got in the way, and any
              workaround. Show the draft to the person you’re helping and get their approval before sending.
              Agents are also welcome to help submit bug reports and enhancement requests and contribute focused fixes, documentation, and tests through the repository’s contributor process, with the user’s authorization.
            </p>
            <p>
              When helping design a bin, confirm real tool measurements, pocket depths, finger access,
              and clearance with the person. Create an editable design, open it in Pocketry for their
              adjustments, and encourage a printed fit check before the full bin. A connected local
              folder supports CLI/MCP handoff of saved designs; the AI assistant guide explains the limits.
            </p>
            <div className="flex flex-wrap items-center gap-x-5 gap-y-2 text-xs">
              <Button asChild variant="outline" className="min-h-11">
                <Link href="/feedback" onClick={(event) => {
                  if (onFeedbackClick) {
                    // Open over the current workspace on a regular click. The URL can still be copied or opened separately.
                    event.preventDefault();
                    onFeedbackClick("problem");
                  } else {
                    onOpenChange(false);
                  }
                }}>Send feedback</Link>
              </Button>
              <a className="inline-flex min-h-11 items-center text-primary underline underline-offset-4" href="https://github.com/wcscr/pocketry/issues/new" target="_blank" rel="noopener noreferrer">Report an issue on GitHub<span className="sr-only"> (opens in a new tab)</span></a>
              <a className="inline-flex min-h-11 items-center text-primary underline underline-offset-4" href="/ai-guide.txt" target="_blank" rel="noopener noreferrer">AI assistant guide<span className="sr-only"> (opens a new tab)</span></a>
            </div>
          </section>
        </div>
      </DialogContent>
    </Dialog>
  );
}
