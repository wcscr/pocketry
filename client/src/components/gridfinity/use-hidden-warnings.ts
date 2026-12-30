import { useEffect, useState } from "react";
import { isPocketOverlap, type PocketPair } from "@shared/gridfinity/intentional-overlaps";
import { issueKey } from "@/lib/gridfinity/issue-settings";
import type { ValidationIssue } from "@shared/gridfinity/validate";

/** Intentional intersections follow the two pocket IDs, even after renaming.
 * Other advisories (such as a bed-size check) reappear when their details change. */
function warningKey(issue: ValidationIssue): string {
  return isPocketOverlap(issue) ? issueKey(issue) : JSON.stringify([issueKey(issue), issue.message]);
}

export function isHiddenWarning(issue: ValidationIssue, keys: ReadonlySet<string>): boolean {
  return issue.severity === "warning" && keys.has(warningKey(issue));
}

/** The same pocket pair can move between fast layout and exact solid checks. */
export function intentionalWarningKeys(pairs: readonly PocketPair[]): Set<string> {
  return new Set(pairs.flatMap(cutoutIds => ["cutout-overlap", "tilted-pocket-overlap"].map(code =>
    issueKey({ code, cutoutIds, severity: "warning", message: "" }))));
}

const prefix = "pocketry:hidden-warnings:";

function readKeys(scope: string, destination: string): Set<string> {
  try {
    const saved = JSON.parse(localStorage.getItem(prefix + scope) ?? "null");
    if (saved?.destination === destination && Array.isArray(saved.keys) && saved.keys.every((key: unknown) => typeof key === "string")) {
      return new Set(saved.keys);
    }
  } catch { /* A missing or unreadable preference must leave all warnings visible. */ }
  return new Set();
}

/** Browser-only preferences. Named projects keep their identity across revisions.
 * The single unnamed draft slot tracks its content fingerprint between visits. */
export function useHiddenWarnings(destination: string, visit: symbol) {
  const scope = destination.startsWith("draft:") ? "draft" : destination;
  const [state, setState] = useState(() => ({ scope, visit, keys: readKeys(scope, destination), changed: false }));
  if (state.scope !== scope || state.visit !== visit) {
    const savingDraft = state.scope === "draft" && scope !== "draft" && state.visit === visit && state.keys.size > 0;
    setState({ scope, visit, keys: savingDraft ? state.keys : readKeys(scope, destination), changed: savingDraft });
  }

  useEffect(() => {
    if (!state.changed && !(scope === "draft" && state.keys.size)) return;
    try {
      if (state.keys.size) localStorage.setItem(prefix + scope, JSON.stringify({ destination, keys: [...state.keys] }));
      else localStorage.removeItem(prefix + scope);
    } catch { /* Storage may be disabled or full. Keep the preference in this tab. */ }
  }, [destination, scope, state]);

  function changeHidden(items: readonly ValidationIssue[], hide: boolean) {
    setState(previous => {
      const keys = new Set(previous.keys);
      for (const issue of items) {
        if (issue.severity !== "warning") continue;
        if (hide) keys.add(warningKey(issue));
        else keys.delete(warningKey(issue));
      }
      return { ...previous, keys, changed: true };
    });
  }
  return {
    keys: state.keys,
    hide: (items: readonly ValidationIssue[]) => changeHidden(items, true),
    forgetPairs: (pairs: readonly PocketPair[]) => setState(previous => {
      const keys = new Set(previous.keys);
      for (const key of intentionalWarningKeys(pairs)) keys.delete(key);
      return { ...previous, keys, changed: true };
    }),
    restore: (issue: ValidationIssue) => changeHidden([issue], false),
    restoreAll: () => setState(previous => ({ ...previous, keys: new Set<string>(), changed: true })),
  };
}
