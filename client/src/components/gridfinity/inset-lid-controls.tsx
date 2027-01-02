import { useEffect, useState } from "react";
import type { BinSpec } from "@shared/gridfinity/types";
import { ArtworkLibrary, LogoPreview, SaveArtwork } from "./artwork-library";
import { LID_TOOL_MARGIN_MM, LID_ENGRAVING_MM, insetLidError } from "@shared/gridfinity/recessed-border";
import { Switch } from "@/components/ui/switch";
import { Button } from "@/components/ui/button";
import { DraftNumberInput } from "@/components/ui/draft-number-input";
import { downloadBlob } from "@/lib/download";
import { writeBinarySTL } from "@/lib/export/stl-writer";
import { extractPrintableMeshData } from "@/lib/mesh/mesh-data";
import { writeLidThreeMf } from "@/lib/gridfinity/lid-materials";
import { buildInsetLid } from "@/lib/gridfinity/inset-lid";
import { useBin } from "@/state/bin-store";
import { RadioGroup, RadioGroupItem } from "@/components/ui/radio-group";

/** A separate download keeps the lid out of the bin and its material partition. */
export function InsetLidControls({
  spec,
  change,
}: {
  spec: BinSpec;
  change: (lid: NonNullable<NonNullable<BinSpec["recessedBorder"]>["lid"]>) => void;
}) {
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState("");
  const { materials, dispatch } = useBin();
  const lid = spec.recessedBorder!.lid!;
  const band = !materials.colorStackingRim ? "off" : lid.bandOnLid ? "lid" : "base";
  function placeBand(value: string) {
    // One history step moves the accent without changing its thickness or the deck.
    dispatch({ type: "PATCH_SPEC", historyLabel: "Move color band",
      patch: { recessedBorder: { ...spec.recessedBorder!,
        lid: { ...lid, bandOnLid: value === "off" ? lid.bandOnLid : value === "lid" } } },
      materialPatch: {
        colorStackingRim: value !== "off",
        ...(!materials.raisedTopColor && (value === "off" || !materials.colorStackingRim) && {
          raisedTopColor: materials.colorStackingRim ? materials.stackingRimColor : materials.binColor,
        }),
      },
    });
  }
  const problem = insetLidError(spec);
  useEffect(() => setFailure(""), [spec]);
  const { loadedHeightMm = 0, engraving } = lid;
  const gap = Number((lid.headroomMm - loadedHeightMm).toFixed(3));
  const recommended = Math.ceil((loadedHeightMm + LID_TOOL_MARGIN_MM) * 10) / 10;
  const projectLogos = spec.surfaceTexts.flatMap(label => label.artwork ? [label.artwork] : []);
  async function save(format: "strip" | "stl" | "3mf") {
    setBusy(true);
    setFailure("");
    try {
      const { withKernel } = await import("@/lib/manifold/runtime");
      if (format === "3mf") {
        const data = await withKernel(kernel => writeLidThreeMf(kernel, spec, materials));
        downloadBlob(new Blob([new Uint8Array(data)], { type: "model/3mf" }), "inset-lid.3mf");
        return;
      }
      const strip = format === "strip";
      const data = await withKernel((kernel) =>
        writeBinarySTL(extractPrintableMeshData(kernel, buildInsetLid(kernel, spec, strip))),
      );
      downloadBlob(new Blob([data], { type: "model/stl" }), strip ? "lid-fit-strip.stl" : "inset-lid.stl");
    } catch (error) {
      setFailure(error instanceof Error ? error.message : "Lid export failed.");
    } finally {
      setBusy(false);
    }
  }
  return (
    <div className="space-y-2 border-t pt-2 text-xs">
      <label className="flex items-center justify-between gap-2">
        Inside height above rim
        <span>
          <DraftNumberInput
            aria-label="Lid headroom in millimeters"
            className="h-8 w-20 text-right"
            min={2}
            max={150}
            step={0.5}
            value={lid.headroomMm}
            onValueChange={(headroomMm) => change({ ...lid, headroomMm })}
          />{" "}
          mm
        </span>
      </label>
      <label className="flex items-center justify-between gap-2">
        Tallest object above rim
        <span>
          <DraftNumberInput
            aria-label="Tallest object above rim in millimeters"
            className="h-8 w-20 text-right"
            min={0}
            max={300}
            step={0.1}
            value={loadedHeightMm}
            onValueChange={(height) => change({ ...lid, loadedHeightMm: height || undefined })}
          />{" "}
          mm
        </span>
      </label>
      {loadedHeightMm > 0 ? (
        <div className="space-y-1">
          {gap > 0 && (
            <p role="status" className={gap < LID_TOOL_MARGIN_MM ? "text-amber-700 dark:text-amber-300" : ""}>
              {gap} mm above the tallest object. Recheck after moving or resizing pockets.
            </p>
          )}
          {gap < LID_TOOL_MARGIN_MM && recommended <= 150 && (
            <Button type="button" size="sm" variant="outline" onClick={() => change({ ...lid, headroomMm: recommended })}>
              Allow {LID_TOOL_MARGIN_MM} mm above tools
            </Button>
          )}
        </div>
      ) : (
        <p className="text-muted-foreground">Measure from the rim to the highest point of your loaded bin. Leave zero to skip this check.</p>
      )}
      <div className="flex items-center justify-between gap-2">
        <label htmlFor="lid-contact-ribs">Contact ribs</label>
        <Switch id="lid-contact-ribs" checked={!!lid.contactRibs}
          onCheckedChange={enabled => change({ ...lid, contactRibs: enabled || undefined })} />
      </div>
      {lid.contactRibs ? (
        <>
          <fieldset className="space-y-1">
            <legend className="font-medium">Color band</legend>
            <RadioGroup aria-label="Color band placement" value={band} onValueChange={placeBand} className="flex gap-3">
              {(["Base", "Lid", "Off"] as const).map(label => (
                <label key={label} className="flex cursor-pointer items-center gap-1 py-1">
                  <RadioGroupItem value={label.toLowerCase()} aria-label={label + " color band"} />{label}
                </label>
              ))}
            </RadioGroup>
            <p className="text-muted-foreground">
              {band === "lid" && `Lid reveal is ${Math.min(lid.headroomMm, materials.stackingRimThicknessMm)} mm tall. `}
              Change color and depth in Materials &amp; Colors. Use 3MF to keep colors.
            </p>
          </fieldset>
          <label className="flex items-center justify-between gap-2">
            Interference per rib
            <span>
              <DraftNumberInput
                aria-label="Interference per rib in millimeters"
                className="h-8 w-20 text-right"
                min={0}
                max={0.1}
                step={0.005}
                value={lid.ribInterferenceMm ?? 0}
                onValueChange={(ribInterferenceMm) => change({ ...lid, ribInterferenceMm })}
              />{" "}
              mm
            </span>
          </label>
          <p className="text-muted-foreground">
            At zero, the tips just touch the outer channel wall. Increase slightly for a firmer grip.
            The guide clears the wall by 0.20 mm between ribs. Test the fit strip first.
          </p>
        </>
      ) : (
        <label className="flex items-center justify-between gap-2">
          Clearance per side
          <span>
            <DraftNumberInput
              aria-label="Lid clearance in millimeters"
              className="h-8 w-20 text-right"
              min={0.15}
              max={1}
              step={0.05}
              value={lid.clearanceMm}
              onValueChange={(clearanceMm) => change({ ...lid, clearanceMm })}
            />{" "}
            mm
          </span>
        </label>
      )}
      <fieldset className="space-y-2 border-y py-2">
        <legend className="font-medium">Recessed lid logo</legend>
        <p className="text-muted-foreground">Centered on the outside, {LID_ENGRAVING_MM} mm deep. The fit strip stays plain.</p>
        {engraving ? (
          <>
            <div className="h-16 rounded-md bg-muted text-foreground">
              <LogoPreview art={engraving.artwork} />
            </div>
            <label className="flex items-center justify-between gap-2">
              <span className="min-w-0 break-words">{engraving.artwork.name} width</span>
              <span className="shrink-0">
                <DraftNumberInput aria-label="Lid logo width in millimeters" className="h-8 w-20 text-right"
                  min={0.2} max={672} step={0.5} value={engraving.widthMm}
                  onValueChange={(widthMm) => change({ ...lid, engraving: { ...engraving, widthMm } })} /> mm
              </span>
            </label>
            <div className="flex flex-wrap gap-2">
              <SaveArtwork art={engraving.artwork} />
              <Button type="button" size="sm" variant="outline" onClick={() => change({ ...lid, engraving: undefined })}>
                Remove logo
              </Button>
            </div>
          </>
        ) : (
          <div className="flex flex-wrap gap-2">
            {projectLogos.map((artwork, i) => projectLogos.findIndex(a => a.data === artwork.data) === i && (
              <Button key={i} type="button" size="sm" variant="outline" className="max-w-full"
                onClick={() => change({ ...lid, engraving: { artwork, widthMm: 18 } })}>
                <span className="truncate">Use {artwork.name}</span>
              </Button>
            ))}
            <ArtworkLibrary onPlace={(artwork, widthMm) => change({ ...lid, engraving: { artwork, widthMm } })} />
          </div>
        )}
      </fieldset>
      <p className="text-muted-foreground">
        Check that tools clear the sides and channel. Test the strip before printing the lid face down.
      </p>
      <div className="flex flex-wrap gap-2">
        <Button type="button" variant="outline" size="sm" disabled={busy || !!problem} onClick={() => save("strip")}>
          Fit strip STL
        </Button>
        <Button type="button" variant="outline" size="sm" disabled={busy || !!problem} onClick={() => save("stl")}>
          Lid STL
        </Button>
        <Button type="button" variant="outline" size="sm" disabled={busy || !!problem} onClick={() => save("3mf")}>
          Lid 3MF
        </Button>
      </div>
      {(problem || failure) && (
        <p role="alert" className="text-destructive">
          {problem || failure}
        </p>
      )}
    </div>
  );
}
