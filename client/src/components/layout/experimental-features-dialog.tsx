import { useDialogReturn } from "@/components/layout/panel-context";
import { STRAIGHT_RUN_TOLERANCES_MM, straightRunToleranceMm } from "@shared/geometry/edit-point-spacing";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Switch } from "@/components/ui/switch";
import { Label } from "@/components/ui/label";
import { EDITOR_LAYOUTS, useExperimentalFeatures } from "@/state/experimental-features";

export function ExperimentalFeaturesDialog(): JSX.Element {
  const restoreFocus = useDialogReturn();
  const { enabled, setEnabled, editorLayout, setEditorLayout, straightRunTolerance, setStraightRunTolerance, settingsOpen, setSettingsOpen, persistenceUnavailable } = useExperimentalFeatures();
  return <Dialog open={settingsOpen} onOpenChange={setSettingsOpen}>
    <DialogContent onCloseAutoFocus={restoreFocus} className="max-h-[calc(100dvh-2rem)] overflow-y-auto sm:max-w-md">
      <DialogHeader>
        <DialogTitle>App settings</DialogTitle>
        <DialogDescription>Choose your editor layout and optional tools.</DialogDescription>
      </DialogHeader>
      <fieldset id="editor-layout" tabIndex={-1} className="space-y-2">
        <legend className="mb-2 text-sm font-semibold">Editor layout</legend>
        {EDITOR_LAYOUTS.map(layout => <label key={layout.value} className="flex min-h-14 cursor-pointer items-start gap-3 rounded-lg border p-3 has-[:checked]:border-primary has-[:checked]:bg-primary/5">
          <input type="radio" name="editor-layout" aria-label={layout.label} aria-describedby={"layout-" + layout.value}
            value={layout.value} checked={editorLayout === layout.value} onChange={() => setEditorLayout(layout.value)} className="mt-1 h-4 w-4 shrink-0 accent-primary" />
          <svg data-layout={layout.value} aria-hidden className="mt-1 h-9 w-14 shrink-0 text-primary" viewBox="0 0 56 36" stroke="currentColor" fill="none">
            <rect x="1" y="1" width="54" height="34" rx="3" />
            <path d="M1 7H55" />
            <path fill="currentColor" fillOpacity=".2" d="M1 7H14V35H4Q1 35 1 32Z" />
            {layout.value === "workflow" && <path fill="currentColor" fillOpacity=".2" d="M42 7H55V32Q55 35 52 35H42Z" />}
            <g transform={layout.value === "workflow" ? "translate(28 21)" : "translate(35 21)"} strokeLinejoin="round">
              <path d="M0 -7L7 -4V4L0 7L-7 4V-4ZM-7 -4L0 -1L7 -4M0 -1V7" />
            </g>
          </svg>
          <span><span className="block text-sm font-medium">{layout.label}</span>
            <span id={"layout-" + layout.value} className="mt-1 block text-[13px] leading-snug">{layout.description}</span></span>
        </label>)}
      </fieldset>
      <div className="rounded-lg border p-4">
        <div className="flex min-h-11 items-center justify-between gap-4">
          <Label htmlFor="experimental-features" className="cursor-pointer text-sm font-medium">Enable experimental features</Label>
          <Switch id="experimental-features" checked={enabled} onCheckedChange={setEnabled} aria-describedby="experimental-features-description" />
        </div>
        <ul id="experimental-features-description" className="mt-2 list-disc space-y-1 pl-5 text-sm text-muted-foreground">
          <li>Advanced Trace editing, including smoothing and contour transforms</li>
          <li>Slanted bin walls</li>
          <li>A recessed border around the storage area of solid bins</li>
          <li>SVG logos, the artwork library, pocket-floor lettering, debossing, and individual artwork colors</li>
          <li>Snap-in labels for bin tabs</li>
          <li>Linked pockets and finger access with shared size, shape, and depth</li>
          <li>Grouped objects that move and rotate together</li>
        </ul>
        <p className="mt-3 text-xs text-muted-foreground">Off by default.</p>
      </div>
      <details className="rounded-lg border p-4">
        <summary className="cursor-pointer text-sm font-medium">Advanced settings</summary>
        <div className="mt-3 space-y-2">
          <Label htmlFor="straight-run-tolerance">Straight-line tolerance</Label>
          <select id="straight-run-tolerance" className="h-10 w-full rounded-md border bg-background px-2 text-sm"
            value={straightRunTolerance} aria-describedby="straight-run-description"
            onChange={event => setStraightRunTolerance(straightRunToleranceMm(event.target.value))}>
            {STRAIGHT_RUN_TOLERANCES_MM.map(mm => <option key={mm} value={mm}>{mm.toFixed(2)} mm</option>)}
          </select>
          <p id="straight-run-description" className="text-xs text-muted-foreground">
            Applies the next time you detect a point outline. Higher values allow longer straight edges.
            Without calibration the limit is {Number((straightRunTolerance * 5).toFixed(1))} px. Detection detail can cap either limit.
          </p>
        </div>
      </details>
      {persistenceUnavailable && <p role="status" className="text-sm text-muted-foreground">This preference applies for this tab only because browser storage is unavailable.</p>}
    </DialogContent>
  </Dialog>;
}
