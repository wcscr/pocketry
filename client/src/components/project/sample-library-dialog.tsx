import { useEffect, useRef, useState } from "react";
import { compartmentsEnabled } from "@shared/gridfinity/compartments";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import type { SampleDetails } from "@/lib/project/sample-details";
import { loadSampleLibrary, type SampleLibrary, type SampleProject } from "@/lib/project/samples";

interface SampleLibraryDialogProps {
  open: boolean;
  busy: boolean;
  destination?: string;
  sampleId?: string | null;
  link?: {
    current: string | null;
    draft: boolean;
    writesToFolder: boolean;
    blocked: boolean;
    busy: boolean;
    open: (project: SampleProject) => Promise<boolean>;
    discard: (project: SampleProject) => Promise<boolean>;
  };
  onBrowseAll?: () => void;
  onOpenChange: (open: boolean) => void;
  onOpenSample: (project: SampleProject) => void;
  onImportAll: (library: SampleLibrary) => void;
}

/** Browse first; importing an example always goes through the host's save guard. */
export function SampleLibraryDialog({ open, busy, destination = "Library in this browser", sampleId = null, link, onBrowseAll, onOpenChange, onOpenSample, onImportAll }: SampleLibraryDialogProps) {
  const [library, setLibrary] = useState<SampleLibrary | null>(null);
  const [catalog, setCatalog] = useState<Map<string, SampleDetails>>();
  useEffect(() => {
    if (!open || catalog || sampleId !== null) return;
    let active = true;
    void import("@/lib/project/sample-details").then(({ sampleDetails }) => {
      if (active) setCatalog(sampleDetails);
    }).catch(() => { /* Offline: names and design details are still available. */ });
    return () => { active = false; };
  }, [open, catalog, sampleId]);
  const [query, setQuery] = useState("");
  useEffect(() => { if (!open) setQuery(""); }, [open]);
  const [error, setError] = useState<string | null>(null);
  const [retry, setRetry] = useState(0);
  useEffect(() => {
    if (!open || library) return;
    let cancelled = false;
    setError(null);
    void loadSampleLibrary().then(value => {
      if (!cancelled) setLibrary(value);
    }).catch(cause => {
      if (!cancelled) setError(cause instanceof Error ? cause.message : "The sample library could not be loaded.");
    });
    return () => { cancelled = true; };
  }, [open, library, retry]);
  const linked = sampleId !== null;
  const words = query.toLowerCase().trim().split(/\s+/);
  const projects = library?.projects.filter(project => {
    if (linked) return project.id === sampleId;
    const { description, tools = [], keywords = [] } = catalog?.get(project.id) ?? {};
    const text = [project.name, description, ...tools, ...keywords].join(" ").toLowerCase();
    return words.every(word => text.includes(word));
  });

  if (open && link && projects?.[0]) {
    return <LinkedSample key={projects[0].id} project={projects[0]} link={link} destination={destination}
      busy={busy || link.busy} onCancel={() => onOpenChange(false)} />;
  }

  return <Dialog open={open} onOpenChange={next => { if (!busy) onOpenChange(next); }}>
    <DialogContent className="flex max-w-xl flex-col overflow-hidden p-4 sm:p-6">
      <DialogHeader>
        <DialogTitle>Open a sample</DialogTitle>
        <DialogDescription>An editable copy will be saved to {destination}.</DialogDescription>
      </DialogHeader>
      {!linked && library && <input type="search" aria-label="Find a sample" placeholder="Search by tool, brand or model"
        value={query} onChange={event => setQuery(event.target.value)} className="min-h-11 rounded-md border bg-background px-3 text-base" />}
      {error ? <div role="alert" className="space-y-2 text-sm">
        <p>{error}</p>
        <Button variant="outline" onClick={() => setRetry(value => value + 1)}>Try again</Button>
      </div> : !projects ? <p role="status" className="text-sm text-muted-foreground">Loading sample projects…</p> : projects.length === 0
        ? <p role="status" className="text-sm">{linked ? "This sample is unavailable. Browse the library to choose another design." : "No matches. Try another tool or brand."}</p> : <>
        <ul aria-label="Sample projects" className="min-h-0 flex-1 divide-y overflow-y-auto rounded-md border">
          {projects.map(project => {
            const details = catalog?.get(project.id);
            const { spec, cutouts } = project.doc;
            const compartmentBin = spec.fill === "none" && compartmentsEnabled(spec);
            const count = compartmentBin ? spec.compartments.rows * spec.compartments.columns : cutouts.length;
            const feature = compartmentBin ? "compartment" : "pocket";
            return <li key={project.id} className="flex flex-wrap items-center gap-2 p-3">
              <div className="min-w-0 flex-[1_1_12rem]">
                <p className="text-sm font-medium">{project.name}</p>
                {details && <p className="line-clamp-3 text-xs text-muted-foreground">{details.description}</p>}
                <p className="text-xs text-muted-foreground">{count} {feature}{count === 1 ? "" : "s"}</p>
              </div>
              <Button size="sm" className="min-h-11 shrink-0" disabled={busy}
                aria-label={`Open a copy of ${project.name}`} onClick={() => onOpenSample(project)}>Open a copy</Button>
            </li>;
          })}
        </ul>
        <p className="text-xs text-muted-foreground">Examples are starting points. Check dimensions and fit for your tools before printing.</p>
      </>}
      <div className="flex shrink-0 flex-wrap items-center justify-end gap-2 border-t pt-3">
        {!linked && <a href="/samples/" target="_blank" rel="noopener noreferrer" className="mr-auto text-sm underline underline-offset-4">Browse samples <span aria-hidden>↗</span><span className="sr-only"> (opens in a new tab)</span></a>}
        <Button variant="outline" className="min-h-11" disabled={busy} onClick={() => onOpenChange(false)}>Cancel</Button>
        {linked ? <Button variant="outline" className="min-h-11" disabled={busy} onClick={onBrowseAll}>Browse all samples</Button>
          : <Button variant="outline" className="h-auto min-h-11 whitespace-normal" disabled={!library || busy} onClick={() => { if (library) onImportAll(library); }}>
          Add {library ? `all ${library.projects.length} ${library.projects.length === 1 ? "project" : "projects"}` : "all projects"}
        </Button>}
      </div>
    </DialogContent>
  </Dialog>;
}

/** Bundled links open once after hydration. Never retry a failed write on render. */
function LinkedSample({ project, link, destination, busy, onCancel }: {
  project: SampleProject;
  link: NonNullable<SampleLibraryDialogProps["link"]>;
  destination: string;
  busy: boolean;
  onCancel: () => void;
}) {
  const started = useRef(false);
  const [failed, setFailed] = useState(false);
  const run = async (discard = false) => {
    if (busy || link.blocked || started.current) return;
    started.current = true;
    setFailed(false);
    try {
      if (await (discard ? link.discard : link.open)(project)) return;
    } catch { /* Keep the current design and offer a deliberate retry. */ }
    setFailed(true);
    started.current = false;
  };
  const switching = !!link.current;
  // Only an empty browser library may import without a deliberate action.
  const confirm = switching || link.writesToFolder;
  useEffect(() => {
    if (!confirm && !failed) void run();
  }, [confirm, failed, busy, link.blocked]);
  return <Dialog open onOpenChange={next => { if (!next && !busy) onCancel(); }}>
    <DialogContent className="max-w-md">
      <DialogHeader>
        <DialogTitle>{confirm || failed || link.blocked ? `Open “${project.name}”?` : `Opening “${project.name}”…`}</DialogTitle>
        <DialogDescription>
          {switching && <>Save “{link.current}” before switching. </>}
          An editable copy of the sample will be saved to {destination}.
        </DialogDescription>
      </DialogHeader>
      {link.blocked && <p role="alert" className="text-sm">Cancel and check storage in Library before opening this sample.</p>}
      {failed && <p role="alert" className="text-sm text-destructive">Could not open the sample. Your current work is still open. Check storage in Library or download a backup.</p>}
      <div className="flex flex-col gap-2">
        {!link.blocked && (confirm || failed) && <Button className="min-h-11" disabled={busy} onClick={() => void run()}>
          {switching ? "Save and open" : failed ? "Try again" : "Open a copy"}
        </Button>}
        {link.draft && !link.blocked && <Button className="min-h-11 text-destructive" variant="outline" disabled={busy}
          onClick={() => void run(true)}>Discard draft and open</Button>}
        <Button variant="ghost" className="min-h-11" disabled={busy} onClick={onCancel}>Cancel</Button>
      </div>
    </DialogContent>
  </Dialog>;
}
