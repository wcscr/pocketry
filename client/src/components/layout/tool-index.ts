export type Workspace = "Bin" | "Trace";
export interface Destination {
  label: string;
  area: Workspace | "App settings" | "Library";
  path: string;
  aliases: string;
  section?: string;
  focus?: string;
  needs?: "pocket" | "feet" | "bin" | "outline" | "photo";
  hint?: string;
}

export interface SearchContext {
  photo?: boolean;
  scaled?: boolean;
  region?: boolean;
  outline?: boolean;
  pocket?: boolean;
  smooth?: boolean;
  jig?: boolean;
  fullPitch?: boolean;
}

// Only public UI strings and stable destinations. Never index user content.
export const destinations: Destination[] = [
  { area: "Bin", label: "Extra pocket clearance", path: "Pockets", section: "pockets", focus: "pocket-extra", needs: "pocket", aliases: "too tight loose offset tolerance bigger fit gap allowance", hint: "Adjust the space around one pocket." },
  { area: "Bin", label: "Finger access", path: "", section: "finger-holes", aliases: "scoop finger holes slot lift out thumb grip" },
  { area: "Bin", label: "Magnet holes", path: "Construction → Base & mounting", section: "construction", focus: "magnet-holes", needs: "feet", aliases: "magnets magnetic feet" },
  { area: "Bin", label: "Bottom", path: "Construction → Base & mounting", section: "construction", focus: "select-bin-bottom", aliases: "base flat smooth gridfinity feet pegs fixture mounting" },
  { area: "Bin", label: "Interior", path: "Construction", section: "construction", focus: "bin-interior", aliases: "solid hollow fill compartments" },
  { area: "Bin", label: "Label tab", path: "Construction → Label tabs", section: "construction", focus: "bin-tab-switch", needs: "bin", aliases: "labels shelf physical tab", hint: "Add a physical support for a label." },
  { area: "Bin", label: "Surface text", path: "", section: "text", aliases: "labels lettering words font engrave emboss", hint: "Put lettering on a surface." },
  { area: "Bin", label: "Bin size", path: "", section: "size", aliases: "grid height width length dimensions units footprint" },
  { area: "Bin", label: "Pockets", path: "", section: "pockets", aliases: "list objects holes shapes depth cutouts" },
  { area: "Bin", label: "Materials & Colors", path: "", section: "materials", aliases: "filament color colour paint multicolor" },
  { area: "Bin", label: "Check fit", path: "", section: "fit", aliases: "fit test template cutaway section slice" },
  { area: "Bin", label: "Save 3MF", path: "Export", section: "export", focus: "save-3mf", aliases: "bambu studio prusa slicer painted one color multicolor separate parts printer 3mf", hint: "Choose a format before downloading." },
  { area: "Bin", label: "Download editable backup", path: "Project", section: "project", focus: "project-backup", aliases: "save file json export project restore" },
  { area: "Trace", label: "Photo", path: "", section: "source", aliases: "upload choose picture camera image replace" },
  { area: "Trace", label: "Scale", path: "", section: "scale", needs: "photo", aliases: "calibration ruler markers perspective paper" },
  { area: "Trace", label: "Region", path: "", section: "crop", needs: "photo", aliases: "crop rectangle selection bounds" },
  { area: "Trace", label: "Outline", path: "", section: "detect", needs: "photo", aliases: "detect smooth adjust sensitivity edges contour" },
  { area: "Trace", label: "Margin", path: "", section: "margin", focus: "margin", needs: "outline", aliases: "too tight loose clearance offset tolerance allowance", hint: "Offset the outline before placing it." },
  { area: "Trace", label: "Add or Export", path: "", section: "output", needs: "outline", aliases: "svg dxf add to bin send" },
  { area: "App settings", label: "Editor layout", path: "", focus: "editor-layout", aliases: "panel panels workflow standard inspector appearance" },
  { area: "App settings", label: "Enable experimental features", path: "", focus: "experimental-features", aliases: "advanced features beta" },
  { area: "App settings", label: "Straight-line tolerance", path: "Advanced settings", focus: "straight-run-tolerance", aliases: "spacing points" },
  { area: "Library", label: "Project Library", path: "", aliases: "open rename manage local folder storage" },
  { area: "Library", label: "Import library", path: "", focus: "library-import", aliases: "restore backup merge json" },
  { area: "Library", label: "Open a sample", path: "", focus: "library-samples", aliases: "examples templates gallery samples" },
];

export function findTools(query: string, workspace?: Workspace, context: SearchContext = {}) {
  const term = query.trim().toLowerCase();
  return destinations.map(item => {
    const label = item.label.toLowerCase();
    const haystack = [label, item.area, item.path, item.aliases].join(" ").toLowerCase();
    const score = (label === term ? 100 : term && label.startsWith(term) ? 30 : 0)
      + (item.area === workspace ? 10 : 0) + (item.needs === "pocket" && context.pocket ? 1 : 0);
    return { item, score, matches: term.split(/\s+/).every(word => haystack.includes(word)) };
  }).filter(result => result.matches).sort((a, b) => b.score - a.score).map(result => result.item);
}

/** Resolve again on arrival, including after a different project hydrates. */
export function resolveTool(item: Destination, context: SearchContext) {
  if (item.area === "Trace" && !context.photo) return { ...item, section: undefined, focus: "trace-photo-start", hint: "Choose a photo first." };
  if (item.area === "Trace" && item.section !== "source" && item.section !== "scale") {
    if (context.scaled === false) return { ...item, section: "scale", focus: undefined, hint: "Confirm the photo scale first." };
    if (context.region === false && !context.outline && item.section !== "crop")
      return { ...item, section: "crop", focus: undefined, hint: "Draw a region around the tool first." };
  }
  if (item.needs === "outline" && !context.outline)
    return { ...item, focus: undefined, section: "detect", hint: "Set the scale and trace an outline first." };
  if (item.needs === "pocket" && !context.pocket)
    return { ...item, focus: undefined, hint: "Select a pocket in the list first." };
  if (item.needs === "feet" && (context.smooth || context.fullPitch === false))
    return { ...item, focus: "select-bin-bottom", hint: "Magnet holes need Gridfinity feet and full 42 mm grid pitch." };
  if (item.needs === "bin" && context.jig)
    return { ...item, focus: "select-bin-bottom", hint: "Label tabs are unavailable on fixtures." };
  return item;
}
