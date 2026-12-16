export type InspectCalibrationStatus =
  | "calibrated"
  | "calibrated-strip"
  | "paper-corners"
  | "manual-ruler"
  | "foreign-sheet"
  | "invalid-strip"
  | "no-markers";

export type ProvenanceCalibrationStatus = InspectCalibrationStatus | "svg-canvas";

const PROVENANCE_CALIBRATION_STATUSES = new Set<ProvenanceCalibrationStatus>([
  "calibrated",
  "calibrated-strip",
  "paper-corners",
  "manual-ruler",
  "no-markers",
  "svg-canvas",
]);

/** Read the same trace binding during folder lookup and worker validation. */
export function extractProvenanceMeta(svgText: string): {
  sourceSha256?: string;
  calibrationStatus?: ProvenanceCalibrationStatus;
  detector?: string;
} {
  const match = svgText.match(/<!--\s*Pocketry trace provenance:\s*([\s\S]*?)-->/);
  if (!match) return {};
  const fields: Record<string, string> = {};
  for (const token of match[1].trim().split(/\s+/)) {
    const eq = token.indexOf("=");
    if (eq > 0) fields[token.slice(0, eq)] = token.slice(eq + 1);
  }
  const rawSha = fields.sourcePhotoSha256;
  const sourceSha256 = rawSha && /^[0-9a-f]{64}$/i.test(rawSha) ? rawSha.toLowerCase() : undefined;
  const rawCal = fields.calibration as ProvenanceCalibrationStatus | undefined;
  const calibrationStatus = rawCal && PROVENANCE_CALIBRATION_STATUSES.has(rawCal) ? rawCal : undefined;
  return {
    sourceSha256,
    calibrationStatus,
    detector: fields.detector,
  };
}
