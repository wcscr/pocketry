import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from "react";

import { ProjectLibraryProvider } from "@/state/project-library";
import type { Destination, SearchContext } from "./tool-index";
import { useWorkspaceDialogs, useDialogFocus } from "./workspace-dialogs";
import { getMobileLayoutSnapshot } from "@/hooks/use-mobile";

/**
 * Whether the controls panel is open.
 *
 * Shared between the header (which owns the toggle) and the workspace (which
 * owns the panel), so it lives above both rather than being threaded through
 * every route. `WorkspaceLayout` persists the *size* of the panel via
 * `autoSaveId`; this only tracks open/closed for the current session.
 */
type TraceEntry = "continue" | (() => void) | null;

interface PanelState {
  searchTarget: Destination | undefined;
  setSearchTarget: (target?: Destination) => void;
  searchContext: SearchContext;
  setSearchContext: (context: SearchContext) => void;
  dialogs: ReturnType<typeof useWorkspaceDialogs>;
  dialogFocus: ReturnType<typeof useDialogFocus>;
  traceEntry: TraceEntry;
  registerTraceEntry: (entry: TraceEntry) => void;
  focusPhotoRequested: boolean;
  setFocusPhotoRequested: (value: boolean) => void;
  panelOpen: boolean;
  setPanelOpen: (open: boolean) => void;
  togglePanel: () => void;
  traceRestart: (() => void) | null;
  registerTraceRestart: (action: (() => void) | null) => void;
  /** Survives navigation from Welcome or Trace until Bin can show the samples. */
  sampleLibraryRequested: boolean;
  setSampleLibraryRequested: (requested: boolean) => void;
  /** Survives navigation from Trace until Bin can open the library manager. */
  libraryRequested: boolean;
  requestLibrary: (opener?: HTMLElement | null) => void;
  /** Opens Bin's existing new-project confirmation after navigating from Trace. */
  newProjectRequested: boolean;
  setNewProjectRequested: (requested: boolean) => void;
  /** The workspace can supply its editable identity in the shared status bar. */
  projectStatusHost: HTMLDivElement | null;
  setProjectStatusHost: (host: HTMLDivElement | null) => void;
  hasWorkspaceProjectStatus: boolean;
  setHasWorkspaceProjectStatus: (active: boolean) => void;
}

const PanelContext = createContext<PanelState | null>(null);

export function PanelProvider({ children }: { children: ReactNode }): JSX.Element {
  const [panelOpen, setPanelOpen] = useState(() => !getMobileLayoutSnapshot());
  const [traceEntry, setTraceEntry] = useState<TraceEntry>(null);
  const registerTraceEntry = useCallback((entry: TraceEntry) => setTraceEntry(() => entry), []);
  const [focusPhotoRequested, setFocusPhotoRequested] = useState(false);
  const [traceRestart, setTraceRestart] = useState<(() => void) | null>(null);
  const [searchTarget, setSearchTarget] = useState<Destination>();
  const [searchContext, setSearchContext] = useState<SearchContext>({});
  const dialogs = useWorkspaceDialogs();
  const dialogFocus = useDialogFocus();
  const [newProjectRequested, setNewProjectRequested] = useState(false);
  const [sampleLibraryRequested, setSampleLibraryRequested] = useState(false);
  const [projectStatusHost, setProjectStatusHost] = useState<HTMLDivElement | null>(null);
  const [hasWorkspaceProjectStatus, setHasWorkspaceProjectStatus] = useState(false);
  const registerTraceRestart = useCallback((action: (() => void) | null) => setTraceRestart(() => action), []);

  const value = useMemo<PanelState>(
    () => ({
      panelOpen,
      setPanelOpen,
      togglePanel: () => setPanelOpen((open) => !open),
      traceEntry,
      registerTraceEntry,
      focusPhotoRequested,
      setFocusPhotoRequested,
      traceRestart,
      registerTraceRestart,
      sampleLibraryRequested,
      setSampleLibraryRequested,
      searchTarget, setSearchTarget, searchContext, setSearchContext,
      dialogs,
      dialogFocus,
      libraryRequested: dialogs.layer?.kind === "library",
      requestLibrary: (opener = document.activeElement as HTMLElement | null) => dialogs.present("library", opener),
      newProjectRequested,
      setNewProjectRequested,
      projectStatusHost,
      setProjectStatusHost,
      hasWorkspaceProjectStatus,
      setHasWorkspaceProjectStatus,
    }),
    [searchTarget, searchContext, panelOpen, traceEntry, registerTraceEntry, focusPhotoRequested, traceRestart, registerTraceRestart, dialogs, dialogFocus, newProjectRequested, sampleLibraryRequested, projectStatusHost, hasWorkspaceProjectStatus],
  );

  return <PanelContext.Provider value={value}>
    <ProjectLibraryProvider>{children}</ProjectLibraryProvider>
  </PanelContext.Provider>;
}

/** The active mobile trace owns its confirmation and cancels pending work on reset. */
export function useTraceRestartAction(action: (() => void) | null): void {
  const register = useContext(PanelContext)?.registerTraceRestart;
  useEffect(() => {
    register?.(action);
    return () => register?.(null);
  }, [action, register]);
}

/** Use one identity row in the app shell, retaining a local fallback without it. */
export function useProjectStatusHost(): HTMLDivElement | null {
  const { projectStatusHost, setHasWorkspaceProjectStatus } = usePanelState();
  useEffect(() => {
    setHasWorkspaceProjectStatus(!!projectStatusHost);
    return () => setHasWorkspaceProjectStatus(false);
  }, [projectStatusHost, setHasWorkspaceProjectStatus]);
  return projectStatusHost;
}

export function usePanelState(): PanelState {
  const state = useContext(PanelContext);
  if (!state) {
    throw new Error("usePanelState must be used inside a PanelProvider");
  }
  return state;
}

export function useDialogReturn() {
  return useContext(PanelContext)?.dialogFocus.restore;
}

export function useLibraryRequested() {
  return !!useContext(PanelContext)?.libraryRequested;
}
