import { useRef, useState, type ReactNode } from "react";
import { FolderOpen } from "lucide-react";
import { FolderFeedback } from "@/components/project/folder-library";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { useProjectLibrary } from "@/state/project-library";

/** A connection, a copy, and selecting the working library are separate choices. */
export function LibraryUpgrade({ dismiss, mobileNotice }: { dismiss: () => void; mobileNotice?: ReactNode }) {
  const { storage: [mode, choose], folderLibrary: library } = useProjectLibrary();
  const [setup, setSetup] = useState(false);
  const [copyCount, setCopyCount] = useState<number>();
  const [copying, setCopying] = useState(false);
  const title = useRef<HTMLHeadingElement>(null);
  const browser = mode === "browser";
  const blocked = library.legacyFolder || library.pending.length > 0;
  const copy = async () => {
    setCopying(true);
    try { setCopyCount(await library.copyBrowserProjects()); }
    finally { setCopying(false); }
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
          {library.folder && <p className="break-words font-medium">{library.folder.name}</p>}
          {library.busy && <p role="status">{copying ? "Copying projects…" : "Checking folder access…"}</p>}
          {!library.folder && !library.busy && <Button className="min-h-11 w-full" onClick={() => void library.connect()}>Choose a folder</Button>}
          {library.folder && !library.canWrite && !library.busy &&
            <Button className="min-h-11 w-full" onClick={() => void library.renew()}>Restore folder access</Button>}
          {blocked ? <p>Open Library → Settings → Local folder to finish recovery or resume a pending save before copying.</p> :
            library.canWrite && copyCount === undefined && <>
              <p>Existing folder projects won’t be overwritten.</p>
              <Button className="min-h-11 w-full" disabled={library.busy} onClick={() => void copy()}>Copy browser projects</Button>
            </>}
          <FolderFeedback library={library} />
        </div>
        {copyCount !== undefined && browser && <>
          <p className="text-sm">{copyCount > 0 && "To edit a copy, switch to Local folder and open it in Library. "}Use <strong>Save current project</strong> to write changes to the folder.</p>
          <Button className="min-h-11" onClick={() => { choose("folder"); dismiss(); }}>Use local folder</Button>
        </>}
      </>}
      <Button variant={library.supported ? "outline" : "default"} className="min-h-11" disabled={copying} onClick={dismiss}>
        {browser ? "Keep using browser storage" : "Continue with local folder"}
      </Button>
    </DialogContent>
  </Dialog>;
}
