import { useEffect, useState } from "react";
import { artworkOutline, artworkSchema, type Artwork } from "@shared/gridfinity/artwork";
import { importSvgShape } from "@/lib/geometry/svg-import";
import { outlineBounds } from "@/lib/geometry/outline";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Dialog, DialogContent, DialogTitle, DialogDescription, DialogHeader } from "@/components/ui/dialog";
import { useToast } from "@/hooks/use-toast";

const KEY = "pocketry.artwork.v1";
function read() {
  return artworkSchema
    .array()
    .max(100)
    .parse(JSON.parse(localStorage.getItem(KEY) ?? "[]"));
}
function store(entries: Artwork[]) {
  if (entries.length > 100) throw new Error("Remove a logo before saving another.");
  localStorage.setItem(KEY, JSON.stringify(entries));
}

/** Only closed, parsed paths enter the DOM, never the original XML. */
export function LogoPreview({ art }: { art: Artwork }) {
  const shapes = artworkOutline(art.data);
  const b = outlineBounds(shapes)!;
  const path = shapes
    .flatMap((s) => [s.outer, ...s.holes])
    .map((r) => "M" + r.map((p) => p.x + "," + -p.y).join("L") + "Z")
    .join("");
  return (
    <svg
      aria-label={art.name}
      role="img"
      className="h-full w-full p-1"
      viewBox={[b.minX, -b.maxY, b.maxX - b.minX, b.maxY - b.minY].join(" ")}
    >
      <path fill="currentColor" d={path} />
    </svg>
  );
}

export function SaveArtwork({ art }: { art: Artwork }) {
  const { toast } = useToast();
  return (
    <Button
      variant="outline"
      size="sm"
      type="button"
      onClick={() => {
        try {
          const entries = read();
          if (!entries.some((a) => a.data === art.data)) store([...entries, art]);
          toast({ title: "Logo in artwork library" });
        } catch {
          toast({ title: "Could not save logo locally", variant: "destructive" });
        }
      }}
    >
      Save to artwork library
    </Button>
  );
}

export function ArtworkLibrary({
  onPlace,
  replace = false,
  disabled = false,
  onClose,
}: {
  onPlace: (artwork: Artwork, width: number) => void;
  replace?: boolean;
  disabled?: boolean;
  onClose?: () => void;
}) {
  const [entries, setEntries] = useState<Artwork[]>([]);
  const [open, setOpen] = useState(false);
  const [pending, setPending] = useState<Artwork>();
  const [failure, setFailure] = useState("");
  const [selected, setSelected] = useState<number>();
  const [save, setSave] = useState(false);
  const [busy, setBusy] = useState(false);
  const report = (err: unknown) => setFailure(err instanceof Error ? err.message : "Could not read artwork.");
  const update = (items: Artwork[]) => {
    store(items);
    setEntries(items);
  };
  const show = () => {
    setPending(undefined);
    setFailure("");
    setSelected(undefined);
    setOpen(true);
    try {
      setEntries(read());
    } catch (err) {
      report(err);
    }
  };
  // A toolbar invocation mounts the picker directly after closing the Add menu.
  useEffect(() => {
    if (onClose) show();
  }, []);
  const close = () => {
    setOpen(false);
    onClose?.();
  };
  async function load(file: File) {
    setPending(undefined);
    setFailure("");
    setBusy(true);
    try {
      if (file.size > 2 * 1024 * 1024) throw new Error("Simplify the SVG to under 2 MB.");
      const shape = importSvgShape(await file.text(), { toleranceMm: 0.015 });
      setPending(
        artworkSchema.parse({
          name: file.name.replace(/\.svg$/i, "") || "Logo",
          data: JSON.stringify(shape.outlineMm),
        }),
      );
      setSave(false);
    } catch (err) {
      report(err);
    } finally {
      setBusy(false);
    }
  }
  return (
    <>
      {!onClose && (
        <Button type="button" disabled={disabled || busy} variant="outline" size="sm" onClick={show}>
          {replace ? "Replace logo" : "Import SVG or use library"}
        </Button>
      )}
      <Dialog
        open={open}
        onOpenChange={(value) => {
          if (!value) close();
        }}
      >
        <DialogContent className="max-h-[85dvh] overflow-y-auto">
          <DialogHeader>
            <DialogTitle>Artwork library</DialogTitle>
            <DialogDescription>
              Import a closed SVG as one color. Convert strokes and text to paths first. Each project keeps its own
              copy.
            </DialogDescription>
          </DialogHeader>
          <Input
            type="file"
            accept=".svg,image/svg+xml"
            aria-label="Import SVG logo"
            disabled={busy}
            onChange={(e) => {
              const file = e.target.files?.[0];
              e.target.value = "";
              if (file) void load(file);
            }}
          />
          {failure && (
            <p role="alert" className="text-sm text-destructive">
              {failure}
            </p>
          )}
          {pending && (
            <div className="grid gap-3 rounded-md border p-3">
              <div className="h-24">
                <LogoPreview art={pending} />
              </div>
              <Input
                aria-label="Logo name"
                value={pending.name}
                maxLength={150}
                onChange={(e) => setPending({ ...pending, name: e.target.value })}
              />
              <label className="flex items-center gap-2 text-sm">
                <input type="checkbox" checked={save} onChange={(e) => setSave(e.target.checked)} />
                {selected === undefined ? "Save to this browser’s library" : "Update library copy"}
              </label>
              <Button
                disabled={!pending.name.trim() || busy}
                onClick={() => {
                  try {
                    const art = artworkSchema.parse(pending);
                    if (save) {
                      const current = read();
                      if (selected !== undefined && current[selected]?.data !== entries[selected]?.data)
                        throw new Error("Library changed. Reopen it to refresh.");
                      if (selected !== undefined) current[selected] = art;
                      else if (!current.some((a) => a.data === art.data)) current.push(art);
                      update(current);
                    }
                    const b = outlineBounds(artworkOutline(art.data))!;
                    const w = b.maxX - b.minX;
                    onPlace(art, Math.max(0.2, Math.min(w, 672, (672 * w) / (b.maxY - b.minY))));
                    close();
                  } catch (err) {
                    report(err);
                  }
                }}
              >
                {replace ? "Replace in project" : "Place logo"}
              </Button>
            </div>
          )}
          {entries.map((art, i) => (
            <div key={i} className="flex items-center gap-2 border-t py-2">
              <button
                type="button"
                disabled={busy}
                className="flex min-w-0 flex-1 items-center gap-2 text-left text-sm"
                onClick={() => {
                  setPending(art);
                  setSelected(i);
                  setSave(false);
                  setFailure("");
                }}
              >
                <span className="h-10 w-12 shrink-0">
                  <LogoPreview art={art} />
                </span>
                <span className="truncate">{art.name}</span>
              </button>
              <Button
                type="button"
                variant="ghost"
                size="sm"
                onClick={() => {
                  if (!window.confirm("Remove " + art.name + " from this library? Saved projects keep their copies."))
                    return;
                  try {
                    const current = read();
                    if (current[i]?.data !== art.data) throw new Error("Library changed. Reopen it to refresh.");
                    update(current.filter((_, n) => n !== i));
                    setSelected(undefined);
                    setPending(undefined);
                  } catch (err) {
                    report(err);
                  }
                }}
              >
                Remove
              </Button>
            </div>
          ))}
        </DialogContent>
      </Dialog>
    </>
  );
}
