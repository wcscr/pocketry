import { createContext, useContext, useEffect, type ReactNode } from "react";
import { useFolderLibrary, useLibraryStorage } from "@/hooks/use-folder-library";

interface ProjectLibrary {
  storage: ReturnType<typeof useLibraryStorage>;
  folderLibrary: ReturnType<typeof useFolderLibrary>;
}

const LibraryContext = createContext<ProjectLibrary | null>(null);

/** Library can open over a mounted Trace workspace. Both must use the same
 * destination and directory handle, including after changing folders. */
export function ProjectLibraryProvider({ children }: { children: ReactNode }) {
  const storage = useLibraryStorage();
  const folderLibrary = useFolderLibrary(false);
  return <LibraryContext.Provider value={{ storage, folderLibrary }}>{children}</LibraryContext.Provider>;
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
