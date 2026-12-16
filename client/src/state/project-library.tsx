import { createContext, useContext, useEffect, useRef, type MutableRefObject, type ReactNode } from "react";
import { useFolderLibrary, useLibraryStorage } from "@/hooks/use-folder-library";

import type { FolderDraft } from "@/lib/project/browser-folder";
import type { ProjectLibrarySnapshot } from "@/lib/project/persist";

interface LibraryEditor {
  flush: () => Promise<boolean>;
  adopt: (target: FolderDraft, saved: ProjectLibrarySnapshot) => void;
}

interface ProjectLibrary {
  editor: MutableRefObject<LibraryEditor | null>;
  storage: ReturnType<typeof useLibraryStorage>;
  folderLibrary: ReturnType<typeof useFolderLibrary>;
}

const LibraryContext = createContext<ProjectLibrary | null>(null);

/** Library can open over a mounted Trace workspace. Both must use the same
 * destination and directory handle, including after changing folders. */
export function ProjectLibraryProvider({ children }: { children: ReactNode }) {
  const editor = useRef<LibraryEditor | null>(null);
  const storage = useLibraryStorage();
  const folderLibrary = useFolderLibrary(false);
  return <LibraryContext.Provider value={{ storage, folderLibrary, editor }}>{children}</LibraryContext.Provider>;
}

export function useProjectLibrary() {
  const library = useContext(LibraryContext);
  if (!library) throw new Error("useProjectLibrary requires ProjectLibraryProvider");
  const [mode] = library.storage;
  const { refresh } = library.folderLibrary;
  // Only read the saved handle when a workspace needs the folder.
  useEffect(() => { if (mode === "folder") void refresh(); }, [mode, refresh]);
  return library;
}
