/** Stable public URLs omit project parameters and editor fragments. */
export const EDITOR_CANONICAL_ORIGIN = "https://pocketry.xyz";
export const EDITOR_CANONICAL_PATHS = {
  trace: "/",
  bin: "/bin",
  fixture: "/ultim8",
  help: "/help/ultim8",
  feedback: "/feedback",
  about: "/about",
} as const;

/** Public copy shared by the editor tabs and the static HTML build. */
export const EDITOR_METADATA = {
  trace: {
    title: "Pocketry – Free Gridfinity Bin Generator & Tool Cutouts",
    description: "Make simple or divided Gridfinity bins, or trace a tool photo for custom cutouts. Export STL or 3MF free in your browser. No account or CAD experience needed.",
  },
  bin: {
    title: "Gridfinity Bin Designer – Dividers, Labels & Custom Cutouts | Pocketry",
    description: "Choose a bin size, add dividers, scoops and labels, or arrange custom tool cutouts. Preview your Gridfinity bin in 3D and download an STL or 3MF.",
  },
} as const;
