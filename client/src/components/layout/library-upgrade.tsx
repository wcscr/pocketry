import { useRef, useState, type ReactNode } from "react";
import { FolderOpen } from "lucide-react";
import { BrowserCopyIssues, FolderFeedback } from "@/components/project/folder-library";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { projectDestinationKey } from "@/lib/project/destination";
import { useProjectActivity, useProjectActivityActions } from "@/state/project-activity";
import { useProjectLibrary } from "@/state/project-library";

/** A connection, a copy, and selecting the working library are separate choices. */
export function LibraryUpgrade({ dismiss, mobileNotice }: { dismiss: () => void; mobileNotice?: ReactNode }) {
  const { storage: [mode, choose], folderLibrary: library, editor } = useProjectLibrary();
  const [setup, setSetup] = useState(false);
  const activity = useProjectActivity();
  const actions = useProjectActivityActions();
  const [problem, setProblem] = useState("");
  const report = library.copyReport;
  const activeId = activity?.activeProjectId ?? null;
  const target = activeId ? report?.matched.get(activeId) : null;
  const [operation, setOperation] = useState<"copy" | "separate" | "switch">();
  const copying = !!operation;
  const title = useRef<HTMLHeadingElement>(null);
  const browser = mode === "browser";
  const blocked = library.legacyFolder || library.pending.length > 0;
  const transfer = async (operation: "copy" | "separate" | "switch") => {
    setOperation(operation);
    setProblem("");
    try {
      if (editor.current && !await editor.current.flush()) {
        setProblem("Save your current work in the browser before continuing.");
        return;
      }
      if (operation !== "switch") {
        await library.copyBrowserProjects(operation === "separate");
        return;
      }
      const confirmed = await library.confirmBrowserCopy(activeId, (copy, doc, saved) => {
        if (editor.current) editor.current.adopt(copy, saved);
        else actions?.publish({
          name: copy.name, activeProjectId: null, hasDocument: true, status: "saved", error: null,
          folder: { name: library.folder?.name, confirmed: true }, destinationKey: projectDestinationKey({ ...doc, name: undefined }, null),
        }, doc);
      });
      if (!confirmed) return;
      choose("folder");
      dismiss();
    } finally { setOperation(undefined); }
  };

  return <Dialog open onOpenChange={open => { if (!open && !copying) dismiss(); }}>
    <DialogContent className="max-w-md gap-4 rounded-lg p-5" data-testid="library-upgrade"
      onOpenAutoFocus={event => { event.preventDefault(); title.current?.focus(); }}>
      <DialogHeader className="space-y-2">
        <div className="flex items-center gap-2 text-xs font-medium text-muted-foreground">
          <FolderOpen className="h-4 w-4" aria-hidden />New in Pocketry 1.44
        </div>
        <DialogTitle tabIndex={-1} ref={title} className="leading-6 outline-none">
          {setup ? "Copy browser projects" : "Keep projects in a local folder"}
        </DialogTitle>
        <DialogDescription>
          {setup ? "Copy named projects to the folder you choose. Drafts stay in this browser. The two libraries don’t sync." :
            browser ? "You’re still using Browser storage. Clearing site data can erase these projects. Copies saved to a local folder stay on your device." :
            "Your local folder is still selected. You no longer need experimental features to use it."}
          {mobileNotice}
        </DialogDescription>
      </DialogHeader>
      <p className="text-sm">Find your originals under <strong>Library → Settings → Browser storage</strong>.</p>
      {!library.supported ? <p className="text-sm text-muted-foreground">
        To use a local folder, open Pocketry in desktop Chrome or Edge. To transfer projects to another browser, use Library → Settings → Export library here first.
      </p> : !setup ? <Button className="min-h-11" onClick={() => {
        setSetup(true);
        title.current?.focus();
        if (browser) void library.refresh();
      }}>Copy to a local folder…</Button> : <>
        <div className="space-y-2 rounded-md border p-3 text-sm">
          {library.folder && !library.connectionChanged && <p className="break-words font-medium">{library.folder.name}</p>}
          {library.busy && <p role="status">{operation === "switch" ? "Verifying copies…" : copying ? "Copying projects…" : "Checking folder access…"}</p>}
          {(!library.folder || library.connectionChanged) && !library.busy && <Button className="min-h-11 w-full" onClick={() => void library.connect()}>Choose a folder</Button>}
          {library.folder && !library.connectionChanged && !library.canWrite && !library.busy &&
            <Button className="min-h-11 w-full" onClick={() => void library.renew()}>Restore folder access</Button>}
          {blocked ? <p>Open Library → Settings → Local folder to finish recovery or resume a pending save before copying.</p> :
            library.canWrite && !report && <>
              <p>Existing folder projects won’t be overwritten.</p>
              <Button className="min-h-11 w-full" disabled={library.busy || copying} onClick={() => void transfer("copy")}>Copy browser projects</Button>
            </>}
          <FolderFeedback library={library} />
          <BrowserCopyIssues library={library} onSeparate={() => void transfer("separate")} />
          {problem && <p role="alert" className="text-destructive">{problem}</p>}
        </div>
        {report && !report.issues.length && browser && !blocked && library.canWrite && <>
          <p className="break-words text-sm">
            {target ? <>Switching opens <strong>{target.name}</strong> from the folder. Your browser original stays separate. </> :
              <>Switching keeps the current draft in this browser. Open a folder project in Library to edit it. </>}
            Use <strong>Save current project</strong> to write edits to the folder.
          </p>
          <Button className="min-h-11" disabled={copying || library.busy || activity?.status === "loading" || (!!activeId && !target)}
            onClick={() => void transfer("switch")}>Use local folder</Button>
        </>}
      </>}
      <Button variant={library.supported ? "outline" : "default"} className="min-h-11" disabled={copying} onClick={dismiss}>
        {browser ? "Keep using browser storage" : "Continue with local folder"}
      </Button>
    </DialogContent>
  </Dialog>;
}
