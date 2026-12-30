// Keep referral eligibility in this page only, including Trace → Bin navigation.
let fromPrintables = false;
const ratingKey = "pocketry:printables-rating";
const snoozeMs = 30 * 24 * 60 * 60 * 1000;
const changed = "pocketry:printables-rating-changed";

/**
 * Run before mounting the router. Printables' /open redirect keeps the
 * fragment but drops query parameters. Only translate bundled sample slugs,
 * never external file URLs, and leave existing project links in charge.
 */
export function preparePrintablesEntry(): void {
  const url = new URL(window.location.href);
  const tagged = url.searchParams.get("from") === "printables";
  const entry = url.pathname === "/" && !url.searchParams.has("source") && !url.searchParams.has("sample")
    ? /^#printables(?:=([a-z0-9]+(?:-[a-z0-9]+)*))?$/.exec(url.hash)
    : null;
  fromPrintables = tagged || !!entry || /^https:\/\/(?:www\.)?printables\.com\//.test(document.referrer);
  if (!tagged && !entry) return;

  if (tagged) url.searchParams.delete("from");
  if (entry) {
    url.hash = "";
    if (entry[1]) {
      url.pathname = "/bin";
      url.searchParams.set("sample", "pocketry-sample-" + entry[1]);
    }
  }
  window.history.replaceState(window.history.state, "", url);
}

/** A successful model export unlocks the card for Printables visits only. */
export function recordPrintablesExport(): void {
  if (!fromPrintables) return;
  try {
    // Never overwrite a dismissal or restart the 30-day wait on another export.
    if (window.localStorage.getItem(ratingKey) === null) {
      window.localStorage.setItem(ratingKey, "ready");
    }
  } catch {
    return;
  }
  window.dispatchEvent(new Event(changed));
}

export function showPrintablesRating(): boolean {
  if (!fromPrintables) return false;
  try {
    const value = window.localStorage.getItem(ratingKey);
    return value === "ready" || (Number(value) > 0 && Number(value) <= Date.now());
  } catch {
    return false;
  }
}

/** Keep the decision even when the user closes Export or switches workspaces. */
export function dismissPrintablesRating(choice: "later" | "never"): void {
  try {
    window.localStorage.setItem(ratingKey, choice === "later" ? String(Date.now() + snoozeMs) : "never");
  } catch {
    // Honor the dismissal for this visit if storage became unavailable.
    fromPrintables = false;
  }
  window.dispatchEvent(new Event(changed));
}

/** Same-page exports and choices in other tabs both update the open panel. */
export function subscribePrintablesRating(update: () => void): () => void {
  if (!fromPrintables) return () => {};
  window.addEventListener(changed, update);
  window.addEventListener("storage", update);
  return () => {
    window.removeEventListener(changed, update);
    window.removeEventListener("storage", update);
  };
}
