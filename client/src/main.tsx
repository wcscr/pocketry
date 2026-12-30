
import { createRoot } from "react-dom/client";
import App from "./App";
import "./index.css";
import { preloadManifold } from "./lib/manifold/runtime";
import { preloadOpenCV } from "./lib/opencv";
import { migrateLibraryStorage } from "./hooks/use-folder-library";
// Use the same alias as export controls. Vite versions relative entry imports separately.
import { preparePrintablesEntry } from "@/lib/printables";

preparePrintablesEntry();
// Snapshot the pre-upgrade choice before any route can change App settings.
migrateLibraryStorage();
createRoot(document.getElementById("root")!).render(<App />);

// Start preloading OpenCV in background (non-blocking)
console.log("[App] Starting OpenCV preload in background...");
preloadOpenCV()
  .then(() => console.log("[App] OpenCV preloaded successfully"))
  .catch((error) => console.error("[App] OpenCV preload failed:", error));

// Warm the geometry kernel too — it backs outline offsetting and STL export.
preloadManifold();
