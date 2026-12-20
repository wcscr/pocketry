import { useCallback, useEffect, useRef, useState } from "react";
import { useLocation, useSearch } from "wouter";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { HelpHint } from "@/components/ui/help-hint";
import { useHasTouchInput, useIsMobile } from "@/hooks/use-mobile";
import { Box, Camera, Monitor, ScanLine } from "lucide-react";
import { usePanelState } from "./panel-context";
import { LibraryUpgrade } from "./library-upgrade";
import { StartDesignActions } from "./start-design-actions";
import { CalibrationDownloads } from "@/components/trace/calibration-downloads";
import { FirstBinTutorial } from "@/components/help/first-bin-tutorial";

const DISMISSAL_KEY = "pocketry:welcome:1.1.1";
const LIBRARY_NOTICE_KEY = "pocketry:library-upgrade:1.44";
const MOBILE_NOTICE_KEY = "pocketry:mobile-development-welcome:v2";
const dismissedThisSession = new Set<string>();

function wasDismissed(key: string): boolean {
  if (dismissedThisSession.has(key)) return true;
  try {
    return window.localStorage.getItem(key) === "dismissed";
  } catch {
    // Private browsing and blocked storage must not prevent using the app.
    return false;
  }
}

function rememberDismissal(key: string): void {
  dismissedThisSession.add(key);
  try {
    window.localStorage.setItem(key, "dismissed");
  } catch { /* The page session still remembers the dismissal. */ }
}

function MobileNotice() {
  return (
    <span className="mt-3 flex gap-2 rounded-md border border-amber-500/50 bg-amber-500/10 p-2.5 text-left text-sm leading-5 text-amber-950 dark:text-amber-100">
      <Monitor aria-hidden="true" className="mt-0.5 h-4 w-4 shrink-0" />
      <span>
        <strong className="block">Mobile support is still in development.</strong>
        We recommend a desktop or laptop for tracing and editing.
      </span>
    </span>
  );
}

/** Show one dialog at entry. Never reopen it over an edit after a resize. */
export function AppWelcome(): JSX.Element {
  const [location, navigate] = useLocation();
  const search = useSearch();
  const { setSampleLibraryRequested, traceEntry, setFocusPhotoRequested } = usePanelState();
  const entry = location === "/" ? traceEntry : null;
  const focusPhotoAfterClose = useRef(false);
  const mobileLayout = useIsMobile();
  const touch = useHasTouchInput();
  const onPhone = mobileLayout && touch;
  const [noticeOnly] = useState(() => wasDismissed(DISMISSAL_KEY));
  const bin = /^\/bin\/?$/.test(location);
  const params = new URLSearchParams(search);
  const linkedEntry = bin && (params.has("sample") || params.has("source") || new URLSearchParams(window.location.hash.slice(1)).has("source"));
  // Defer the notice on direct links and never interrupt an edit later in the session.
  const [upgrade] = useState(() => noticeOnly && !wasDismissed(LIBRARY_NOTICE_KEY) && (location === "/" || bin) && !linkedEntry);
  const [dismissed, setDismissed] = useState(() => {
    // The guide already offered a workspace choice. Skip entry prompts for
    // this visit only, without recording unseen notices as dismissed.
    if ((bin || location === "/") && window.location.hash === "#editor") return true;
    return noticeOnly && !upgrade && (!onPhone || wasDismissed(MOBILE_NOTICE_KEY));
  });
  const hasOpened = useRef(false);
  const headingRef = useRef<HTMLHeadingElement>(null);
  const returnFocus = useRef<HTMLElement | null>(null);
  const open = (location === "/" || bin) && !dismissed && !linkedEntry && (!noticeOnly || onPhone || upgrade);

  const dismiss = useCallback(() => {
    setDismissed(true);
    if (!noticeOnly) rememberDismissal(DISMISSAL_KEY);
    if (!noticeOnly || upgrade) rememberDismissal(LIBRARY_NOTICE_KEY);
    if (onPhone && hasOpened.current) rememberDismissal(MOBILE_NOTICE_KEY);
  }, [noticeOnly, onPhone, upgrade]);

  useEffect(() => {
    if (dismissed) return;
    // A fixture or sample link supplies its own first step.
    if (open) hasOpened.current = true;
    else if (hasOpened.current || location.replace(/\/$/, "") === "/ultim8" || linkedEntry) dismiss();
  }, [open, dismissed, dismiss, location, linkedEntry]);

  if (open && upgrade) return <LibraryUpgrade dismiss={dismiss}
    mobileNotice={onPhone && !wasDismissed(MOBILE_NOTICE_KEY) ? <MobileNotice /> : null} />;

  const start = (path: "/" | "/bin") => {
    dismiss();
    if (location !== path) navigate(path);
  };

  return (
    <Dialog open={open} onOpenChange={(next) => { if (!next) dismiss(); }}>
      <DialogContent
        className={noticeOnly ? "max-w-sm gap-4 rounded-lg p-4" : "max-w-2xl gap-0 rounded-lg p-0"}
        onOpenAutoFocus={(event) => {
          event.preventDefault();
          returnFocus.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
          // Start with the introduction rather than jumping to an action.
          headingRef.current?.focus({ preventScroll: true });
        }}
        onCloseAutoFocus={(event) => {
          event.preventDefault();
          if (focusPhotoAfterClose.current) setFocusPhotoRequested(true);
          else if (returnFocus.current?.isConnected) returnFocus.current.focus({ preventScroll: true });
        }}
      >
        {noticeOnly ? <>
          <DialogHeader className="space-y-0 pr-0">
            <DialogTitle ref={headingRef} tabIndex={-1} className="pr-9 leading-6 outline-none">
              Pocketry on mobile
            </DialogTitle>
            <DialogDescription><MobileNotice /></DialogDescription>
          </DialogHeader>
          <Button className="min-h-11 w-full" onClick={dismiss}>Continue on mobile</Button>
        </> : <div className="p-3 sm:p-5">
          <DialogHeader className="space-y-1.5 pr-0">
            <DialogTitle ref={headingRef} tabIndex={-1} className="pr-9 text-xl leading-6 outline-none sm:text-2xl sm:leading-7">
              Welcome to Pocketry
            </DialogTitle>
            <DialogDescription className="text-[13px] leading-[18px] sm:text-sm sm:leading-5">
              Design custom Gridfinity or flat-bottom bins, or create templates for laser etching and UV printing.
              {onPhone && <MobileNotice />}
            </DialogDescription>
          </DialogHeader>
          <div className="my-4">
            <StartDesignActions
              photoLabel={entry === "continue" ? "Continue Trace" : entry ? "Choose a photo" : "Trace a tool"}
              onTracePhoto={() => {
                // Keep the input click in the user's activation, even on iOS.
                if (typeof entry === "function") entry();
                focusPhotoAfterClose.current = entry !== "continue";
                start("/");
              }}
              onDesignBin={() => start("/bin")}
              onOpenSamples={() => { setSampleLibraryRequested(true); start("/bin"); }} />
          </div>

          <FirstBinTutorial />
          <details className="text-sm">
            <summary className="w-fit cursor-pointer rounded py-2 text-muted-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">How photo tracing works</summary>
            <ol aria-label="From photo to bin" className="my-3 space-y-3 rounded-lg bg-muted/30 p-3 text-[13px] leading-[18px] sm:my-4 sm:p-4 sm:text-sm sm:leading-5">
              <li className="flex gap-3">
                <Camera aria-hidden="true" className="hidden h-5 w-5 shrink-0 text-primary sm:block" />
                <div>
                  <h3 className="inline font-semibold">1. Take a photo.</h3>{" "}
                  <p className="inline text-muted-foreground">
                    Put your tool on a plain, contrasting background and photograph from above. Use optional calibration sheets or aids to assist in auto scale detection.
                  </p>
                </div>
              </li>
              <li className="flex gap-3">
                <ScanLine aria-hidden="true" className="hidden h-5 w-5 shrink-0 text-primary sm:block" />
                <div>
                  <h3 className="inline font-semibold">2. Trace your tool.</h3>{" "}
                  <p className="inline text-muted-foreground">
                    Set the scale, draw a box around the tool and review the outline.
                  </p>
                </div>
              </li>
              <li className="flex gap-3">
                <Box aria-hidden="true" className="hidden h-5 w-5 shrink-0 text-primary sm:block" />
                <div>
                  <h3 className="inline font-semibold">3. Make it fit.</h3>{" "}
                  <p className="inline text-muted-foreground">
                    Choose Add to Bin. Check the depth and print a thin fit test before the full bin.
                  </p>
                </div>
              </li>
            </ol>

            <div className="text-xs [&_button]:min-h-11 [&_button]:text-left">
              <CalibrationDownloads />
            </div>
          </details>
          <div className="flex items-center gap-1 text-xs text-muted-foreground">
            <span>Project storage</span>
            <HelpHint label="project storage">Projects save in this browser by default. Use Save to Library to name a draft. In Bin, choose Download editable backup to keep a copy. In a supported desktop browser, choose Library → Settings → Local folder to connect a folder.</HelpHint>
          </div>
        </div>}
      </DialogContent>
    </Dialog>
  );
}
