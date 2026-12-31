import { useEffect, useState } from "react";
import { useLocation } from "wouter";
import { EDITOR_CANONICAL_ORIGIN, EDITOR_CANONICAL_PATHS, EDITOR_METADATA } from "@shared/editor-metadata";
import { FilePlus2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { useToast } from "@/hooks/use-toast";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle, DialogTrigger } from "@/components/ui/dialog";
import { projectActivityLabel, useProjectActivity, useProjectActivityActions } from "@/state/project-activity";
import { usePanelState } from "./panel-context";
import { useAppRoute, type AppRoute } from "./app-routes";

/** Only actual project names belong in Trace and Bin tab titles. */
function pageTitle(route: AppRoute, name: string | null): string {
  switch (route) {
    case "trace": return name ? name + " · Trace · Pocketry" : EDITOR_METADATA.trace.title;
    case "bin": return name ? name + " · Bin · Pocketry" : EDITOR_METADATA.bin.title;
    case "fixture": return (name ?? "Untitled project") + " · Fixture · Pocketry";
    case "feedback": return "Send feedback · Pocketry";
    case "help": return "ULTIM8 fixture guide · Pocketry";
    case "about": return "About · Pocketry";
    case "not-found": return "Page not found · Pocketry";
  }
}

/** Project identity remains visible with collapsed controls and on small screens. */
export function ProjectStatusBar() {
  const activity = useProjectActivity();
  const actions = useProjectActivityActions();
  const [, navigate] = useLocation();
  const route = useAppRoute();
  const { requestLibrary, setNewProjectRequested, setProjectStatusHost, hasWorkspaceProjectStatus } = usePanelState();
  const [recoveryOpen, setRecoveryOpen] = useState(false);
  const [keeping, setKeeping] = useState(false);
  const { toast } = useToast();
  async function keepBoth(id: number) {
    setKeeping(true);
    try {
      const name = await actions?.saveRecovery(id);
      if (name) toast({ title: "Both versions kept", description: `Saved “${name}” in this browser’s library. The open project is unchanged.` });
    } catch {
      toast({ title: "Could not save a separate project", description: "Retry Keep both or download unsaved work before closing this tab.", variant: "destructive" });
    } finally {
      setKeeping(false);
    }
  }
  const recoveries = activity?.recoveryBackups ?? [];
  useEffect(() => { if (recoveries.length < 2) setRecoveryOpen(false); }, [recoveries.length]);
  const isTraceRoute = route === "trace";
  const isWorkspace = isTraceRoute || route === "bin" || route === "fixture";
  const name = activity?.name ?? "Untitled project";
  const title = pageTitle(route, activity?.name ?? null);
  const description = route === "bin" ? EDITOR_METADATA.bin.description : EDITOR_METADATA.trace.description;
  useEffect(() => {
    const existing = document.querySelector<HTMLLinkElement>('link[rel="canonical"]');
    const previousHref = existing?.getAttribute("href");
    if (route === "not-found") {
      existing?.remove();
      return () => { if (existing) document.head.append(existing); };
    }
    const canonical = existing ?? document.createElement("link");
    canonical.rel = "canonical";
    canonical.href = EDITOR_CANONICAL_ORIGIN + EDITOR_CANONICAL_PATHS[route];
    if (!existing) document.head.append(canonical);
    return () => {
      if (!existing) canonical.remove();
      else if (previousHref !== null && previousHref !== undefined) canonical.setAttribute("href", previousHref);
      else canonical.removeAttribute("href");
    };
  }, [route]);
  useEffect(() => {
    const previousTitle = document.title;
    const meta = document.querySelector<HTMLMetaElement>('meta[name="description"]');
    const previousDescription = meta?.content;
    document.title = title;
    if (meta) meta.content = description;
    return () => {
      document.title = previousTitle;
      if (meta && previousDescription !== undefined) meta.content = previousDescription;
    };
  }, [title, description]);
  if (!activity) return null;
  const hasUnsavedWork = recoveries.length > 0 || (activity.status === "error" && activity.hasDocument);
  return <div className="shrink-0 border-b px-2 md:px-3" data-testid="global-project-status">
    <div className="flex min-h-12 flex-wrap items-center gap-2">
    <div ref={setProjectStatusHost} className={hasWorkspaceProjectStatus ? "min-w-0 flex-[1_1_10rem]" : "hidden"} />
    {!hasWorkspaceProjectStatus && <button type="button" className="min-h-11 min-w-0 flex-[1_1_10rem] rounded px-1 text-left hover:bg-accent focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
      aria-label={`Manage project: ${name}`} aria-haspopup="dialog" onClick={event => requestLibrary(event.currentTarget)}>
      <span className="block truncate text-xs font-medium" title={name}>Project: {name}</span>
      <span role="status" className={`block text-xs ${activity.status === "error" ? "text-destructive" : "text-muted-foreground"}`}>{projectActivityLabel(activity)}</span>
    </button>}
    {isWorkspace && <Button variant="outline" size="sm" className="min-h-11 shrink-0 gap-1.5 max-sm:w-11 max-sm:p-0"
      onClick={() => { setNewProjectRequested(true); navigate("/bin"); }}>
      <FilePlus2 className="h-4 w-4" aria-hidden="true" /><span className="max-sm:sr-only">{isTraceRoute ? "New bin project" : "New project"}</span>
    </Button>}
    {recoveries.filter(copy => copy.canKeep && (!copy.current || (route !== "bin" && route !== "fixture"))).map(copy =>
      <Button key={copy.id} size="sm" className="h-auto min-h-11 max-w-48 whitespace-normal break-all" disabled={keeping}
        title={`Save unsaved edits to ${copy.name} as a separate browser project`} onClick={() => void keepBoth(copy.id)}>
        {recoveries.length > 1 ? `Keep both · ${copy.name}` : "Keep both"}
      </Button>)}
    {hasUnsavedWork && (recoveries.length < 2 ? <Button variant="outline" size="sm" className="h-auto min-h-11 max-w-40 shrink-0 whitespace-normal text-destructive"
      title={`Download unsaved work: ${recoveries[0]?.name ?? name}`}
      onClick={() => recoveries.length ? actions?.downloadRecovery(recoveries[0].id) : actions?.downloadBackup()}>Download unsaved work</Button> :
    <Dialog open={recoveryOpen} onOpenChange={setRecoveryOpen}>
      <DialogTrigger asChild><Button variant="outline" size="sm" className="h-auto min-h-11 max-w-40 shrink-0 whitespace-normal text-destructive">Download unsaved work</Button></DialogTrigger>
      <DialogContent className="max-h-[85dvh] overflow-y-auto">
        <DialogHeader><DialogTitle>Download unsaved work</DialogTitle>
          <DialogDescription>These edits could not be saved. Download them before closing or reloading this tab, then use Import project in Bin to recover them.</DialogDescription>
        </DialogHeader>
        <section aria-label="Unsaved edit recovery" className="space-y-2">
          {recoveries.map(copy => <Button key={copy.id} variant="outline" className="h-auto min-h-11 w-full whitespace-normal" onClick={() => actions?.downloadRecovery(copy.id)}>Download unsaved edits: {copy.name}</Button>)}
        </section>
      </DialogContent>
    </Dialog>)}
    </div>
    {recoveries.length > 0 && <p className="px-1 pb-2 text-xs text-destructive">{recoveries.length === 1 ? `Unsaved work: ${recoveries[0].name}` : `${recoveries.length} unsaved versions available`}</p>}
    {activity.error && <p role="alert" className="px-1 pb-2 text-xs text-destructive">{activity.error}</p>}
  </div>;
}
