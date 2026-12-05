import { z } from "zod";

/** Side-entry defaults for 6 × 2 mm magnets, print-checked in PLA, PETG and PCTG. */
export const refinedMagnetSchema = z.object({
  diameterMm: z.number().finite().min(4).max(8).default(6.25),
  thicknessMm: z.number().finite().min(1).max(3.5).default(2.1),
  captiveHeightMm: z.number().finite().min(.2).max(1.2).default(.4),
  sideAccess: z.enum(["left", "right"]).default("right"),
  easyRelease: z.enum(["off", "auto"]).default("auto"),
  cornerOnly: z.boolean().default(true),
  /** Eight smooth friction contacts; 0.15 mm holds a pushed-in 6 × 2 mm magnet. */
  crushDepthMm: z.number().finite().min(0).max(.3).default(.15),
}).strict();
export type RefinedMagnetSettings = z.infer<typeof refinedMagnetSchema>;
export const DEFAULT_REFINED_MAGNETS: Readonly<RefinedMagnetSettings> = Object.freeze(refinedMagnetSchema.parse({}));
export const REFINED_MAGNET_HEIGHT_ALLOWANCE_MM = .1;
export const MIN_REFINED_MAGNET_ROOF_MM = 1.2;
