import { Lock, Unlock } from "lucide-react";
import { Button } from "./button";
import { DraftNumberInput } from "./draft-number-input";
import { HelpHint } from "./help-hint";
import { Label } from "./label";

type Axis = "x" | "y";
export interface SizeScale {
  scaleX: number;
  scaleY: number;
  aspectRatioLocked: boolean;
}

const MIN = 0.05;
const MAX = 20;

function linkedFactor(size: SizeScale, axis: Axis, requested: number): number {
  const current = axis === "x" ? size.scaleX : size.scaleY;
  return Math.min(MAX / size.scaleX, MAX / size.scaleY,
    Math.max(MIN / size.scaleX, MIN / size.scaleY, requested / current));
}

/** A locked edit scales both axes by the same factor, including after re-locking a custom ratio. */
export function changeSizeScale(size: SizeScale, axis: Axis, percent: number) {
  if (!Number.isFinite(percent)) return null;
  const requested = Math.min(MAX, Math.max(MIN, percent / 100));
  const current = axis === "x" ? size.scaleX : size.scaleY;
  // Blur commits the previewed value again. Ignore floating-point roundoff.
  if (Math.abs(requested - current) < 1e-12) return null;
  if (!size.aspectRatioLocked) return axis === "x" ? { scaleX: requested } : { scaleY: requested };
  const factor = linkedFactor(size, axis, requested);
  return { scaleX: size.scaleX * factor, scaleY: size.scaleY * factor };
}

interface Props {
  subject: "outline" | "pocket";
  size: SizeScale;
  widthMm: number;
  lengthMm: number;
  clearanceMm?: number;
  profileLengthAxis?: Axis;
  sizeHint: string;
  scaleHint: string;
  toggleLock: () => void;
  reset: () => void;
  setScale: (axis: Axis, percent: number) => void;
}

/** Trace and Bin share dimensions, proportions and percentage controls. Clearance stays outside the scale. */
export function SizeAndScaleInputs({
  subject, size, widthMm, lengthMm, clearanceMm = 0, profileLengthAxis, sizeHint, scaleHint,
  toggleLock, reset, setScale,
}: Props): JSX.Element {
  // A linked edit may reach the other axis's limit first. Commit the actual
  // value to the field as well as the model, even when blur follows a preview.
  const normalize = (axis: Axis, extent: number, extra = 0) => (value: number) => {
    const requested = (value - extra) / extent;
    if (!size.aspectRatioLocked || !extent || requested < MIN || requested > MAX) return value;
    const scale = axis === "x" ? size.scaleX : size.scaleY;
    const limited = scale * linkedFactor(size, axis, requested);
    return Math.abs(limited - requested) < 1e-12 ? value : limited * extent + extra;
  };
  const dimension = (axis: Axis) => profileLengthAxis
    ? axis === profileLengthAxis ? "Profile length" : "Profile height"
    : `${subject === "pocket" ? "Pocket" : "Outline"} ${axis === "x" ? "width" : "length"}`;
  const symbol = (axis: Axis) => profileLengthAxis
    ? axis === profileLengthAxis ? "L" : "H"
    : axis === "x" ? "W" : "L";
  return (
    <div className="space-y-1.5">
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-1">
          <p className="text-xs font-medium">{profileLengthAxis ? "Source profile dimensions" : "Dimensions"}</p>
          <HelpHint label={`${subject} size`}>{sizeHint}</HelpHint>
        </div>
        <Button
          type="button"
          variant={size.aspectRatioLocked ? "secondary" : "outline"}
          size="sm"
          className="h-6 shrink-0 gap-1 px-1.5 text-[11px]"
          aria-label={`${size.aspectRatioLocked ? "Unlock" : "Lock"} ${subject} aspect ratio`}
          aria-pressed={size.aspectRatioLocked}
          onClick={toggleLock}
        >
          {size.aspectRatioLocked ? <Lock className="h-3 w-3" /> : <Unlock className="h-3 w-3" />}
          Keep proportions
        </Button>
      </div>
      <div className="grid grid-cols-2 gap-2">
        {(["x", "y"] as const).map((axis) => {
          const extent = axis === "x" ? widthMm : lengthMm;
          const scale = axis === "x" ? size.scaleX : size.scaleY;
          return (
            <Label key={axis} className="flex min-w-0 items-center gap-1 text-xs">
              {symbol(axis)}
              <DraftNumberInput
                className="h-8 min-w-0"
                aria-label={`${dimension(axis)} in millimeters`}
                value={Math.max(0, extent * scale + 2 * clearanceMm)}
                displayPrecision={2}
                normalize={normalize(axis, extent, 2 * clearanceMm)}
                min={Math.max(0, extent * MIN + 2 * clearanceMm)}
                max={Math.max(0, extent * MAX + 2 * clearanceMm)}
                step={0.1}
                onValueChange={(value) => setScale(axis, (value - 2 * clearanceMm) / extent * 100)}
              />
              <span className="text-[11px] text-muted-foreground">mm</span>
            </Label>
          );
        })}
      </div>
      <div className="flex items-center justify-between gap-2 pt-1">
        <div className="flex items-center gap-1">
          <p className="text-xs font-medium">Scale</p>
          <HelpHint label={`${subject} scale`}>{scaleHint}</HelpHint>
        </div>
        {(size.scaleX !== 1 || size.scaleY !== 1) && (
          <Button type="button" variant="ghost" size="sm" className="h-5 px-1.5 text-[11px]" onClick={reset}>Reset 100%</Button>
        )}
      </div>
      <div className="grid grid-cols-2 gap-2">
        {(["x", "y"] as const).map((axis) => (
          <Label key={axis} className="flex min-w-0 items-center gap-1 text-xs">
            {symbol(axis)}
            <DraftNumberInput
              className="h-8 min-w-0"
              aria-label={`${dimension(axis)} scale percent`}
              data-testid={`input-${subject}-scale-${axis}`}
              value={(axis === "x" ? size.scaleX : size.scaleY) * 100}
              displayPrecision={1}
              normalize={normalize(axis, 100)}
              min={MIN * 100} max={MAX * 100} step={1}
              onValueChange={(percent) => setScale(axis, percent)}
            />
            <span className="text-[11px] text-muted-foreground">%</span>
          </Label>
        ))}
      </div>
    </div>
  );
}
