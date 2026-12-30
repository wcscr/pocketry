import { useState } from "react";
import type { BinSpec } from "@shared/gridfinity/types";
import { insetLidError } from "@shared/gridfinity/recessed-border";
import { Button } from "@/components/ui/button";
import { DraftNumberInput } from "@/components/ui/draft-number-input";
import { downloadBlob } from "@/lib/download";
import { writeBinarySTL } from "@/lib/export/stl-writer";
import { extractPrintableMeshData } from "@/lib/mesh/mesh-data";
import { buildInsetLid } from "@/lib/gridfinity/inset-lid";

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
  const lid = spec.recessedBorder!.lid!;
  const problem = insetLidError(spec);
  async function save(strip: boolean) {
    setBusy(true);
    setFailure("");
    try {
      const { withKernel } = await import("@/lib/manifold/runtime");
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
      <p className="text-muted-foreground">
        Keep the channel clear. Allow room for tools and raised labels. Test the strip before printing the lid face
        down.
      </p>
      <div className="flex flex-wrap gap-2">
        <Button type="button" variant="outline" size="sm" disabled={busy || !!problem} onClick={() => save(true)}>
          Fit strip STL
        </Button>
        <Button type="button" variant="outline" size="sm" disabled={busy || !!problem} onClick={() => save(false)}>
          Lid STL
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
