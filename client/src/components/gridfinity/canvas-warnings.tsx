import { AlertTriangle, ChevronDown, CircleAlert, X } from "lucide-react";
import { useEffect, useRef, useState } from "react";

import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import { issueAction, issueKey } from "@/lib/gridfinity/issue-settings";
import type { ValidationIssue } from "@shared/gridfinity/validate";

/** Persistent model feedback shared by Layout and 3D, separate from property fields. */
export function CanvasWarnings({ issues, holeIds, selectedCutoutId, selectedFingerHoleId, selectedSurfaceTextId, onRevealIssue, onAutoArrange, fixedBinSize = false, issueActions, issueObjects, panelOpen = true }: {
  issues: readonly ValidationIssue[];
  holeIds?: ReadonlySet<string>;
  selectedCutoutId: string | null;
  selectedFingerHoleId: string | null;
  selectedSurfaceTextId?: string | null;
  onRevealIssue: (issue: ValidationIssue) => void;
  panelOpen?: boolean;
  issueObjects?: (issue: ValidationIssue) => string;
  issueActions?: (issue: ValidationIssue) => React.ReactNode;
  onAutoArrange?: () => void;
  fixedBinSize?: boolean;
}): JSX.Element | null {
  const [expanded, setExpanded] = useState(false);
  const [dismissed, setDismissed] = useState<string | null>(null);
  const [announcements, setAnnouncements] = useState<{ key: string; text: string }[]>([]);
  const known = useRef(new Set<string>());
  useEffect(() => {
    const blockers = issues.filter(issue => issue.severity === "error");
    const added = blockers.filter(issue => !known.current.has(issueKey(issue)));
    known.current = new Set(blockers.map(issueKey));
    const activeKeys = known.current;
    setDismissed(key => key && activeKeys.has(key) ? key : null);
    // Keep value-only changes quiet, but retire resolved blockers individually.
    if (added.length) {
      setAnnouncements(added.map(issue => ({
        key: issueKey(issue),
        text: [issueObjects?.(issue), issue.message].filter(Boolean).join(". "),
      })));
    } else {
      setAnnouncements(previous => previous.every(item => activeKeys.has(item.key))
        ? previous : previous.filter(item => activeKeys.has(item.key)));
    }
  }, [issues, issueObjects]);

  const errors = issues.filter((issue) => issue.severity === "error").length;
  const warnings = issues.length - errors;
  const summary = [
    errors > 0 ? `${errors} ${errors === 1 ? "error" : "errors"}` : null,
    warnings > 0 ? `${warnings} ${warnings === 1 ? "warning" : "warnings"}` : null,
  ].filter(Boolean).join(" · ");
  // Keep a stable order while selecting and cycling through overlapping pockets.
  const orderedIssues = [...issues].sort((a, b) => Number(b.severity === "error") - Number(a.severity === "error"));

  const selected = (issue: ValidationIssue) => Boolean(
    (selectedCutoutId && issue.cutoutIds?.includes(selectedCutoutId)) ||
    (selectedFingerHoleId && issue.fingerHoleIds?.includes(selectedFingerHoleId)) ||
    (selectedSurfaceTextId && issue.surfaceTextIds?.includes(selectedSurfaceTextId)),
  );
  const active = orderedIssues.find(issue => selected(issue) && issue.severity === "error") ?? orderedIssues[0];
  const showActive = active?.severity === "error" && (!panelOpen || selected(active)) && dismissed !== issueKey(active);
  const row = (issue: ValidationIssue, compact = false) => (
    <div key={issueKey(issue)} className="min-w-0 space-y-1">
      <IssueButton issue={issue} objects={issueObjects?.(issue)} selected={selected(issue)} holeIds={holeIds}
        onReveal={onRevealIssue} context={compact ? "active" : "list"} />
      {issueActions?.(issue)}
    </div>
  );
  const status = <span role="status" className="sr-only" aria-atomic="true">{announcements.map(item => item.text).join(" ")}</span>;
  // Mount the live region before the first error and keep it through transitions.
  return <>{status}{active && (
    // Expanded details leave room for guidance; the collapsed phone icon sits at the bottom.
    <section
      className={cn(
        "absolute bottom-12 right-3 z-30 flex max-h-[min(50%,22rem)] max-w-[calc(100%_-_1.5rem)] flex-col overflow-hidden rounded-lg border bg-background/95 shadow-md backdrop-blur",
        expanded || showActive ? "w-80" : "w-auto motion-safe:animate-warning-attention max-md:bottom-2 max-md:right-2",
        errors > 0 ? "border-destructive/40 [--warning-pulse-color:239_68_68]" : "border-amber-500/40 [--warning-pulse-color:245_158_11]",
      )}
      aria-label="Model warnings and errors"
      data-testid="canvas-warnings"
      data-collapsed={!expanded}
    >
      <div className="flex shrink-0 items-center">
      <button
        type="button"
        className={cn("flex min-h-10 flex-1 items-center gap-2 px-3 py-2 text-left text-xs font-medium hover:bg-accent focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring",
          !expanded && !showActive && "max-md:h-11 max-md:w-11 max-md:justify-center max-md:p-0")}
        aria-label={`${expanded ? "Collapse" : "Expand"} ${summary}`}
        aria-expanded={expanded}
        aria-controls="canvas-warning-list"
        onClick={() => { setExpanded(!expanded); if (expanded) setDismissed(issueKey(active)); }}
      >
        {errors > 0 ? <CircleAlert className="h-4 w-4 shrink-0 text-destructive" aria-hidden /> : <AlertTriangle className="h-4 w-4 shrink-0 text-amber-600 dark:text-amber-400" aria-hidden />}
        <span className={cn("flex-1", !expanded && !showActive && "max-md:sr-only")}>{summary}</span>
        <ChevronDown aria-hidden className={cn("h-3.5 w-3.5 shrink-0 transition-transform motion-reduce:transition-none", !expanded && "rotate-180 max-md:hidden")} />
      </button>
      {!expanded && showActive && <Button variant="ghost" size="icon" className="h-11 w-11 shrink-0" aria-label="Minimize issue details"
        onClick={() => setDismissed(issueKey(active))}><X aria-hidden className="h-4 w-4" /></Button>}
      </div>
      {!expanded && showActive && <div className="min-h-0 overflow-y-auto overscroll-contain border-t p-2">{row(active, true)}</div>}
      {expanded && (
        <div id="canvas-warning-list" className="min-h-0 space-y-1 overflow-y-auto overscroll-contain border-t p-2">
          {onAutoArrange && issues.some(issue => issue.code === "large-footprint") && (
            <div className="space-y-2 rounded-md border p-2.5 text-xs leading-relaxed" data-testid="compact-layout-action">
              <p>{fixedBinSize ? "Pack pockets within the fixed bin size." : "Try a more compact layout."} Auto-arrange moves and rotates all pockets{fixedBinSize ? "." : " and may resize the bin."} Undo restores your layout.</p>
              <Button variant="outline" size="sm" className="min-h-11 w-full" onClick={onAutoArrange} data-testid="button-warning-auto-arrange">
                Auto-arrange
              </Button>
            </div>
          )}
          {orderedIssues.map(issue => row(issue))}
        </div>
      )}
    </section>
  )}</>;
}

/** Same readable foreground and destination on the canvas and in the inspector. */
export function IssueButton({ issue, objects, selected, holeIds, context, onReveal }: {
  issue: ValidationIssue; objects?: string; selected?: boolean; holeIds?: ReadonlySet<string>;
  context: "active" | "list" | "panel" | "export"; onReveal: (issue: ValidationIssue) => void;
}) {
  const blocking = issue.severity === "error";
  const Icon = blocking ? CircleAlert : AlertTriangle;
  return <button type="button"
    data-issue-code={context === "list" ? issue.code : undefined}
    data-active-issue={context === "active" ? issue.code : undefined}
    data-export-issue={context === "export" ? issue.code : undefined}
    data-selected={selected || undefined}
    onClick={() => onReveal(issue)}
    className={cn(
      "flex min-h-11 w-full items-start gap-2 rounded-md border border-l-4 bg-background px-2.5 py-2 text-left text-[13px] leading-relaxed text-slate-950 hover:bg-slate-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring dark:text-slate-50 dark:hover:bg-slate-800",
      blocking ? "border-red-500/40 border-l-red-600 dark:border-l-red-400" : "border-amber-500/40 border-l-amber-600 dark:border-l-amber-400",
      selected && "bg-slate-100 dark:bg-slate-800",
    )}>
    <Icon className={cn("mt-0.5 h-4 w-4 shrink-0", blocking ? "text-red-700 dark:text-red-300" : "text-amber-800 dark:text-amber-300")} aria-hidden />
    <span className="min-w-0 break-words">
      <span className="sr-only">{blocking ? "Error. " : "Warning. "}</span>
      {objects && <strong className="block font-semibold">{objects}</strong>}
      <span data-testid={context === "panel" && issue.surfaceTextIds?.length ? "surface-text-issue" : undefined}>{issue.message}</span>
      <span className="mt-1 block font-semibold underline underline-offset-2">{issueAction(issue, holeIds)}</span>
    </span>
  </button>;
}
