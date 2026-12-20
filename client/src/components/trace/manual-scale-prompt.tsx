import { hasCalibrationEndpoints } from "@shared/geometry/scale";
import { hasPendingManualCalibration, useTrace } from "@/state/trace-store";

/** Keep the next action visible even with the inspector or mobile drawer closed. */
export function ManualScalePrompt({ mobile }: { mobile: boolean }): JSX.Element | null {
  const trace = useTrace();
  if (!trace.imageUrl || trace.processing || trace.pendingAutoCalibration ||
      trace.mode === "perspective" || trace.manualPerspectivePoints.length ||
      !hasPendingManualCalibration(trace)) return null;

  const draft = trace.draftCalibration;
  const step = hasCalibrationEndpoints(draft) ? 3 : draft?.startX !== undefined ? 2 : 1;
  const action = mobile ? "Tap" : "Click";
  const title = step === 3 ? "Confirm the real distance"
    : trace.autoScaleMissed && !trace.calibration ? "Scale couldn’t be detected automatically" : "Set scale manually";
  const instruction = step === 1 ? `Choose a length you know. ${action} the first point on the photo.`
    : step === 2 ? `${action} the second point at the other end of that length.`
    : "Enter the distance in mm and choose Confirm scale.";

  return <div role="status" aria-atomic="true" data-testid="manual-scale-prompt"
    className={`${step === 1 ? "manual-scale-waiting " : ""}flex shrink-0 items-center justify-center gap-3 border-b border-amber-500/50 bg-amber-50 px-3 py-2 text-sm leading-snug max-[360px]:text-xs text-amber-950 dark:bg-amber-950 dark:text-amber-50`}>
    <span className="shrink-0 rounded-md bg-amber-200 px-2 py-1 font-semibold tabular-nums dark:bg-amber-800">{step} / 3</span>
    <div>
      <p className="font-semibold">{title}</p>
      <p>{instruction}</p>
    </div>
  </div>;
}
