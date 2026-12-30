// Keep referral eligibility in this page only, including Trace → Bin navigation.
let fromPrintables = false;
const ratingKey = "pocketry:printables-rating-shown";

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

/** Called only after a successful model export. Skip if we can't remember it. */
export function takePrintablesReminder(): boolean {
  if (!fromPrintables) return false;
  fromPrintables = false;
  try {
    if (window.localStorage.getItem(ratingKey)) return false;
    window.localStorage.setItem(ratingKey, "1");
    return true;
  } catch {
    return false;
  }
}
