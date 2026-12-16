import { ChevronDown } from "lucide-react";
import type { LucideIcon } from "lucide-react";
import { createContext, useContext, useState, type ReactNode } from "react";

import {
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
} from "@/components/ui/collapsible";
import { cn } from "@/lib/utils";
import { HelpHint } from "@/components/ui/help-hint";

/** A focused mobile form can reuse an existing section without mounting unrelated fields. */
export const PanelSectionFilterContext = createContext<string | readonly string[] | null>(null);

export interface PanelSectionProps {
  /** Header label. Truncates rather than wrapping in a narrow panel. */
  title: string;
  /** Guidance beside the title, available even while the section is collapsed. */
  hint?: ReactNode;
  icon?: LucideIcon;
  defaultOpen?: boolean;
  /** Greys the header and blocks toggling — e.g. before an image is loaded. */
  disabled?: boolean;
  children: ReactNode;
  className?: string;
  /** Optional DOM target for a panel's quick-navigation controls. */
  id?: string;
  /** A short current-value cue shown beside the title. */
  summary?: ReactNode;
  /** Restrained semantic accent used to distinguish settings categories. */
  tone?: PanelTone;
  /** Briefly draws the eye to the next section in a guided workflow. */
  attention?: boolean;
  /** Workflow sections can reveal their matching inspector when expanded. */
  onOpenChange?: (open: boolean) => void;
}

export type PanelTone =
  | "slate"
  | "blue"
  | "cyan"
  | "violet"
  | "amber"
  | "rose"
  | "indigo"
  | "emerald";

const TONE_STYLES = {
  slate: {
    marker: "bg-slate-400 dark:bg-slate-500",
    icon: "text-slate-600 dark:text-slate-300",
    open: "data-[state=open]:bg-slate-500/5",
    summary: "bg-slate-500/10 text-slate-700 dark:text-slate-300",
    index:
      "bg-slate-500/5 text-slate-700 hover:bg-slate-500/10 dark:text-slate-300",
  },
  blue: {
    marker: "bg-blue-500",
    icon: "text-blue-600 dark:text-blue-400",
    open: "data-[state=open]:bg-blue-500/5",
    summary: "bg-blue-500/10 text-blue-700 dark:text-blue-300",
    index: "bg-blue-500/5 text-blue-700 hover:bg-blue-500/10 dark:text-blue-300",
  },
  cyan: {
    marker: "bg-cyan-500",
    icon: "text-cyan-600 dark:text-cyan-400",
    open: "data-[state=open]:bg-cyan-500/5",
    summary: "bg-cyan-500/10 text-cyan-700 dark:text-cyan-300",
    index: "bg-cyan-500/5 text-cyan-700 hover:bg-cyan-500/10 dark:text-cyan-300",
  },
  violet: {
    marker: "bg-violet-500",
    icon: "text-violet-600 dark:text-violet-400",
    open: "data-[state=open]:bg-violet-500/5",
    summary: "bg-violet-500/10 text-violet-700 dark:text-violet-300",
    index:
      "bg-violet-500/5 text-violet-700 hover:bg-violet-500/10 dark:text-violet-300",
  },
  amber: {
    marker: "bg-amber-500",
    icon: "text-amber-600 dark:text-amber-400",
    open: "data-[state=open]:bg-amber-500/5",
    summary: "bg-amber-500/10 text-amber-700 dark:text-amber-300",
    index:
      "bg-amber-500/5 text-amber-700 hover:bg-amber-500/10 dark:text-amber-300",
  },
  rose: {
    marker: "bg-rose-500",
    icon: "text-rose-600 dark:text-rose-400",
    open: "data-[state=open]:bg-rose-500/5",
    summary: "bg-rose-500/10 text-rose-700 dark:text-rose-300",
    index: "bg-rose-500/5 text-rose-700 hover:bg-rose-500/10 dark:text-rose-300",
  },
  indigo: {
    marker: "bg-indigo-500",
    icon: "text-indigo-600 dark:text-indigo-400",
    open: "data-[state=open]:bg-indigo-500/5",
    summary: "bg-indigo-500/10 text-indigo-700 dark:text-indigo-300",
    index:
      "bg-indigo-500/5 text-indigo-700 hover:bg-indigo-500/10 dark:text-indigo-300",
  },
  emerald: {
    marker: "bg-emerald-500",
    icon: "text-emerald-600 dark:text-emerald-400",
    open: "data-[state=open]:bg-emerald-500/5",
    summary: "bg-emerald-500/10 text-emerald-700 dark:text-emerald-300",
    index:
      "bg-emerald-500/5 text-emerald-700 hover:bg-emerald-500/10 dark:text-emerald-300",
  },
} as const;

/**
 * A collapsible group of controls inside the workspace panel.
 *
 * Deliberately not a `<Card>`: the panel is only ~300px wide, and a card's
 * padding plus border on both sides eats roughly 32px of that — enough to force
 * sliders and number inputs onto extra lines. A flat section with a bottom
 * border gives the same visual grouping for zero horizontal cost.
 */
export function PanelSection({
  title,
  hint,
  icon: Icon,
  defaultOpen = true,
  disabled = false,
  children,
  className,
  id,
  summary,
  tone,
  attention = false,
  onOpenChange,
}: PanelSectionProps): JSX.Element {
  const visibleSection = useContext(PanelSectionFilterContext);
  if (visibleSection && (typeof visibleSection === "string" ? id !== visibleSection : !id || !visibleSection.includes(id))) return <></>;
  const toneStyles = tone ? TONE_STYLES[tone] : null;
  return (
    <Collapsible
      id={id}
      defaultOpen={defaultOpen}
      onOpenChange={onOpenChange}
      disabled={disabled}
      data-tone={tone}
      className={cn("border-b", className)}
    >
      {hint ? (
        <div className="relative flex items-center gap-2 px-3 py-2 text-sm font-medium" data-panel-section-header>
          {/* The hint is a sibling of the toggle so clicking it never collapses
              the section or nests one interactive button inside another. */}
          <CollapsibleTrigger data-panel-section-trigger aria-label={title}
            className={cn("peer absolute inset-0 transition-colors hover:bg-accent hover:text-accent-foreground focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring disabled:cursor-not-allowed disabled:opacity-50",
              attention && "animate-[pulse_1s_ease-in-out_3] motion-reduce:animate-none", toneStyles?.open)}>
            <span className="sr-only">{title}</span>
          </CollapsibleTrigger>
          {toneStyles && <span aria-hidden className={cn("pointer-events-none absolute inset-y-1.5 left-0 w-0.5 rounded-r-full", toneStyles.marker)} />}
          {Icon && <Icon className={cn("pointer-events-none relative h-4 w-4 shrink-0 text-muted-foreground", toneStyles?.icon)} />}
          <span aria-hidden className="pointer-events-none relative min-w-0 truncate">{title}</span>
          <span className="pointer-events-none flex-1" />
          <span className="relative flex shrink-0 [@media(pointer:coarse)]:[&_button]:h-11 [@media(pointer:coarse)]:[&_button]:w-11">
            <HelpHint label={title.toLowerCase()}>{hint}</HelpHint>
          </span>
          {summary && <span className={cn("pointer-events-none relative max-w-24 shrink-0 truncate rounded-full bg-muted px-1.5 py-0.5 text-[10px] font-medium leading-none text-muted-foreground", toneStyles?.summary)}>{summary}</span>}
          <ChevronDown aria-hidden className="pointer-events-none relative h-4 w-4 shrink-0 text-muted-foreground transition-transform duration-200 peer-data-[state=open]:rotate-180" />
        </div>
      ) : <CollapsibleTrigger
        data-panel-section-trigger
        className={cn(
          "group relative flex w-full items-center gap-2 overflow-hidden px-3 py-2 text-sm font-medium transition-colors hover:bg-accent hover:text-accent-foreground focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring disabled:cursor-not-allowed disabled:opacity-50",
          attention &&
            "animate-[pulse_1s_ease-in-out_3] motion-reduce:animate-none",
          toneStyles?.open,
        )}
      >
        {toneStyles ? (
          <span
            aria-hidden
            className={cn(
              "absolute inset-y-1.5 left-0 w-0.5 rounded-r-full",
              toneStyles.marker,
            )}
          />
        ) : null}
        {Icon ? (
          <Icon
            className={cn(
              "h-4 w-4 shrink-0 text-muted-foreground",
              toneStyles?.icon,
            )}
          />
        ) : null}
        {/* min-w-0 lets truncate actually engage; without it the text sets a
            min-content floor and widens the whole panel. */}
        <span className="min-w-0 flex-1 truncate text-left">{title}</span>
        {summary ? (
          <span
            className={cn(
              "max-w-24 shrink-0 truncate rounded-full bg-muted px-1.5 py-0.5 text-[10px] font-medium leading-none text-muted-foreground",
              toneStyles?.summary,
            )}
          >
            {summary}
          </span>
        ) : null}
        <ChevronDown className="h-4 w-4 shrink-0 text-muted-foreground transition-transform duration-200 group-data-[state=open]:rotate-180" />
      </CollapsibleTrigger>}
      <CollapsibleContent data-property-tone={tone ?? "slate"} className="property-surface space-y-3 px-3 pb-3">
        {children}
      </CollapsibleContent>
    </Collapsible>
  );
}

export interface PanelSettingsIndexItem {
  id: string;
  label: string;
  tone: PanelTone;
  /** Keeps unavailable workflow steps visible while explaining their order. */
  disabled?: boolean;
  disabledReason?: string;
}

export interface PanelSettingsIndexProps {
  compact?: boolean;
  ariaLabel: string;
  /** Used for stable test hooks, e.g. `bin` or `trace`. */
  testIdPrefix: string;
  items: readonly PanelSettingsIndexItem[];
  /** Split layouts route settings to their editor instead of scrolling the panel. */
  onNavigate?: (id: string) => void;
  activeSectionId?: string | null;
}

/**
 * Persistent map for a long settings panel.
 *
 * It opens the requested section and scrolls only PanelBody. Native
 * `scrollIntoView()` also scrolls a mobile drawer ancestor, which can carry the
 * map itself behind the drawer's clipped top edge.
 */
export function revealPanelSection(id: string, items: readonly { id: string }[], focusId?: string): () => void {
    const target = document.getElementById(id);
    if (!target) return () => {};
    const inspectorScroller = target.closest<HTMLElement>('[data-testid="inspector-scroll"]');
    const scroller = inspectorScroller ?? target.parentElement;
    const frames = new Set<number>();
    let cancelled = false;
    const stopListening = () => {
      document.removeEventListener("pointerdown", cancel, true);
      document.removeEventListener("keydown", cancel, true);
    };
    const cancel = () => { cancelled = true; frames.forEach(frame => window.cancelAnimationFrame(frame)); stopListening(); };
    document.addEventListener("pointerdown", cancel, true);
    document.addEventListener("keydown", cancel, true);
    const nextFrame = (callback: () => void) => {
      if (typeof window.requestAnimationFrame !== "function") { if (!cancelled) callback(); return; }
      let frame = 0;
      let completed = false;
      frame = window.requestAnimationFrame(() => {
        completed = true;
        frames.delete(frame);
        if (!target.isConnected) cancel();
        if (!cancelled) callback();
      });
      if (!completed) frames.add(frame);
    };

    // The index is a focused navigator, not just an anchor list: close every
    // sibling before opening the requested section so its final offset is
    // deterministic and only the chosen settings remain in view.
    for (const item of items) {
      const section = document.getElementById(item.id);
      if (
        section &&
        section !== target &&
        section.parentElement === scroller &&
        section.dataset.state === "open"
      ) {
        section
          .querySelector<HTMLButtonElement>("[data-panel-section-trigger]")
          ?.click();
      }
    }
    if (target.dataset.state === "closed") {
      target
        .querySelector<HTMLButtonElement>("[data-panel-section-trigger]")
        ?.click();
    }

    const scroll = () => {
      if (!scroller) return;
      // A selected item may have a long list above its controls. Resolve its
      // editor after the section opens so small screens reach editable fields.
      const focus = focusId ? document.getElementById(focusId) : null;
      const disclosure = focus?.closest<HTMLElement>("[data-settings-disclosure]");
      // Keep the group name and nearby controls in view when the destination
      // fits below them; short panes still prioritize the focused field.
      const showGroup = focus && disclosure && target.contains(disclosure)
        && focus.getBoundingClientRect().bottom - disclosure.getBoundingClientRect().top <= scroller.clientHeight;
      const scrollTarget = focus && target.contains(focus) ? showGroup ? disclosure : focus : target;
      // Browsers otherwise clamp the final sections below the top because
      // there is not enough content beneath them. Add only the blank space
      // required for the selected heading to reach the scroller's top edge.
      if (!inspectorScroller) scroller.style.paddingBottom = `${scroller.clientHeight}px`;
      // offsetTop is relative to the nearest positioned ancestor, which is the
      // whole panel rather than PanelBody. Convert the live rectangles into a
      // scroll-content coordinate so the heading lands at PanelBody's visible
      // top instead of disappearing behind the settings index.
      const targetTop =
        scroller.scrollTop +
        scrollTarget.getBoundingClientRect().top -
        scroller.getBoundingClientRect().top;
      // A full-pane reserve guarantees that even the final short section can
      // reach the top; calculated minimums are vulnerable to scroll anchoring
      // while sibling collapsibles unmount. Assign scrollTop directly so the
      // browser cannot animate or clamp an intermediate position.
      scroller.scrollTop = targetTop;
      scroller?.scrollTo?.({ top: targetTop, behavior: "auto" });
      if (focus && target.contains(focus) && !focus.closest("[hidden]")) focus.focus({ preventScroll: true });
      const alignSelectedHeading = () => {
        const remainingOffset =
          scrollTarget.getBoundingClientRect().top -
          scroller.getBoundingClientRect().top;
        if (Math.abs(remainingOffset) > 0.5) {
          scroller.scrollTop += remainingOffset;
        }
      };
      // Scroll anchoring and collapsible content can adjust the pane just
      // after scrollTo. Correct against the actual rendered rectangles for
      // the following two frames so the result is exact.
      nextFrame(() => {
        alignSelectedHeading();
        nextFrame(() => { alignSelectedHeading(); stopListening(); });
      });
    };
    // The outer section may mount its contents on the next render. Reveal any
    // inner settings disclosures before measuring or focusing their field.
    nextFrame(() => {
      const focus = focusId ? document.getElementById(focusId) : null;
      if (focus && target.contains(focus)) {
        const ancestors: HTMLElement[] = [];
        for (let parent = focus.parentElement; parent && parent !== target; parent = parent.parentElement) ancestors.unshift(parent);
        for (const parent of ancestors) {
          if (parent.matches("[data-settings-disclosure][data-state=closed]")) {
            parent.querySelector<HTMLButtonElement>("[data-settings-disclosure-trigger]")?.click();
          } else if (parent instanceof HTMLDetailsElement && !parent.open) {
            parent.querySelector<HTMLElement>("summary")?.click();
          }
        }
      }
      nextFrame(scroll);
    });
    return cancel;
  }

export function PanelSettingsIndex({
  compact = false,
  ariaLabel,
  testIdPrefix,
  items,
  onNavigate,
  activeSectionId,
}: PanelSettingsIndexProps): JSX.Element {
  const [expanded, setExpanded] = useState(false);

  return (
    <nav
      aria-label={ariaLabel}
      className={cn("z-20 shrink-0 border-b bg-background/95 px-3 backdrop-blur", compact
        ? "max-h-[45dvh] overflow-y-auto overscroll-contain" : "py-2 [@media(max-height:500px)]:hidden")}
      data-testid={`${testIdPrefix}-settings-index`}
    >
      {compact ? <button type="button" aria-expanded={expanded} onClick={() => setExpanded(!expanded)}
        className="flex min-h-11 w-full items-center justify-between text-sm font-medium">
        Find a setting <ChevronDown className={cn("h-4 w-4", expanded && "rotate-180")} />
      </button> : <div className="mb-1.5">
        <span className="text-[10px] font-semibold uppercase tracking-[0.14em] text-muted-foreground">
          Find a setting
        </span>
      </div>}
      <div className={cn("grid-cols-[repeat(auto-fit,minmax(min(100%,7rem),1fr))] gap-1",
        compact && !expanded ? "hidden" : "grid", compact && "pb-2 [&_button]:min-h-11")}>
        {items.map((item) => {
          const styles = TONE_STYLES[item.tone];
          return (
            <button
              key={item.id}
              type="button"
              className={cn(
                "flex min-w-0 items-center gap-1.5 rounded px-2 py-1 text-xs font-medium transition-colors focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring aria-[current=location]:ring-1 aria-[current=location]:ring-current disabled:cursor-not-allowed disabled:opacity-40",
                styles.index,
              )}
              aria-controls={item.id}
              aria-current={activeSectionId === item.id ? "location" : undefined}
              disabled={item.disabled}
              title={item.disabled ? item.disabledReason : undefined}
              onClick={() => {
                if (compact) setExpanded(false);
                if (onNavigate) onNavigate(item.id);
                else revealPanelSection(item.id, items);
                if (compact) document.getElementById(item.id)?.querySelector<HTMLElement>("[data-panel-section-trigger]")?.focus({ preventScroll: true });
              }}
              data-testid={`${testIdPrefix}-settings-jump-${item.label
                .toLowerCase()
                .replace(/\s+/g, "-")}`}
            >
              <span
                aria-hidden
                className={cn("h-1.5 w-1.5 shrink-0 rounded-full", styles.marker)}
              />
              <span className="min-w-0 whitespace-normal break-words text-left leading-tight">{item.label}</span>
            </button>
          );
        })}
      </div>
    </nav>
  );
}

export interface PanelSlotProps {
  children: ReactNode;
  className?: string;
}

/**
 * Scrolling region of a panel. Pair with a `flex h-full flex-col` panel root so
 * the sections scroll while the footer stays put.
 */
export function PanelBody({ children, className }: PanelSlotProps): JSX.Element {
  // min-h-0 for the same reason as in AppShell: without it this flex item will
  // not shrink below its content, and the scrollbar never appears.
  return (
    <div className={cn("min-h-0 flex-1 overflow-y-auto overscroll-contain", className)}>
      {children}
    </div>
  );
}

/** Pinned action row at the bottom of a panel (export buttons, reset, ...). */
export function PanelFooter({
  children,
  className,
}: PanelSlotProps): JSX.Element {
  return (
    <div className={cn("shrink-0 border-t bg-background p-3", className)}>
      {children}
    </div>
  );
}
