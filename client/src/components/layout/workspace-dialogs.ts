import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useLocation } from "wouter";

export function restoreFocus(opener: HTMLElement | null) {
  window.requestAnimationFrame(() => {
    if (document.querySelector('[role="dialog"][data-state="open"], [role="alertdialog"][data-state="open"]')) return;
    const fallback = document.querySelectorAll<HTMLElement>('[data-header-action], header a[aria-current="page"], main button');
    for (const element of [opener, ...fallback]) {
      if (element === document.body || !element?.isConnected || element.matches(":disabled") || element.closest("[hidden],[inert]")) continue;
      element.focus({ preventScroll: true });
      if (document.activeElement === element) break;
    }
  });
}

/** Keep the actual invoker across menu disposal and Help → Feedback. */
export function useDialogFocus() {
  const source = useRef<{ element: HTMLElement | null; url: string } | null>(null);
  const remember = useCallback((element: HTMLElement | null) => {
    source.current = { element, url: location.href };
  }, []);
  const restore = useCallback((event: Event) => {
    const target = source.current;
    if (!target || target.url !== location.href) return;
    event.preventDefault();
    restoreFocus(target.element);
  }, []);
  return useMemo(() => ({ remember, restore }), [remember, restore]);
}

interface Layer {
  kind: "library" | "search";
  token: string;
  opener: HTMLElement | null;
  url: string;
  onBack?: () => void;
}

/** The visible workspace stays mounted. History gets only a disposable ID.
 * Forward or a reload cannot reconstruct a request, including an import. */
export function useWorkspaceDialogs() {
  const [, navigate] = useLocation();
  const [layer, setLayer] = useState<Layer | null>(null);
  const current = useRef<Layer | null>(null);
  const present = useCallback((kind: Layer["kind"], opener: HTMLElement | null) => {
    const previous = current.current;
    const next = { kind, token: crypto.randomUUID(), opener, url: location.href };
    current.current = next;
    if (previous && history.state?.pocketryDialog === previous.token) {
      history.replaceState({ pocketryDialog: next.token }, "", next.url);
    } else {
      history.pushState({ pocketryDialog: next.token }, "", next.url);
    }
    setLayer(next);
  }, []);
  const finish = useCallback((destination?: string, restore = true) => {
    const active = current.current;
    if (!active) return;
    current.current = null;
    setLayer(null);
    const tagged = history.state?.pocketryDialog === active.token;
    if (destination) navigate(destination, { replace: tagged });
    else {
      if (tagged) history.back();
      if (restore && active.url === location.href) restoreFocus(active.opener);
    }
  }, [navigate]);
  useEffect(() => {
    const leave = () => {
      const active = current.current;
      if (!active || history.state?.pocketryDialog === active.token) return;
      if (location.href === active.url && active.onBack) {
        active.onBack();
        return;
      }
      finish();
    };
    window.addEventListener("popstate", leave);
    window.addEventListener("pushState", leave);
    window.addEventListener("replaceState", leave);
    return () => {
      window.removeEventListener("popstate", leave);
      window.removeEventListener("pushState", leave);
      window.removeEventListener("replaceState", leave);
    };
  }, [finish]);
  return useMemo(() => ({ layer, present, finish }), [layer, present, finish]);
}
