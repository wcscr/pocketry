import { artworkSchema } from "./artwork";
import { z } from "zod";
import { localFontSchema } from "./local-font";
import { hardwareSymbol, hardwareSymbolIdSchema } from "./hardware-symbols";

export const textColorSchema = z.string().regex(/^#[0-9a-fA-F]{6}$/, "Use a six-digit hex color.");
export const SURFACE_TEXT_FONTS = [
  { id: "sans", name: "Sans" },
  { id: "sans-bold", name: "Sans Bold" },
  { id: "helvetiker", name: "Helvetiker" },
  { id: "helvetiker-bold", name: "Helvetiker Bold" },
  { id: "mono", name: "Monospace" },
] as const;

export const surfaceTextPositionSchema = z.object({
  x: z.number().finite().min(-672).max(672), y: z.number().finite().min(-672).max(672),
}).strict();

/** Optional settings for a symbol placed with lettering. */
export const surfaceTextSymbolFields = {
  symbol: hardwareSymbolIdSchema.optional(),
  symbolRotationDeg: z.number().finite().min(-180).max(180).optional(),
  symbolSizeMm: z.number().finite().min(2).max(40).optional(),
  symbolGapMm: z.number().finite().min(0).max(40).optional(),
};

/** Planar lettering in the bin's y-up millimetre frame. */
const surfaceTextFields = z.object({
  id: z.string().min(1).max(100),
  /** Optional object-list name, independent of the printed wording. */
  name: z.string().trim().min(1).optional(),
  text: z.string().max(120)
    .refine(value => !/[\u0000-\u001f\u007f]/.test(value), "Use a single line of text."),
  ...surfaceTextSymbolFields,
  position: surfaceTextPositionSchema,
  /** Position is the bin-space projection of the anchor. The Z coordinate follows the selected floor. */
  pocket: z.object({ id: z.string().min(1).max(100), section: z.union([z.literal(0), z.literal(1)]), upright: z.boolean() }).strict().optional(),
  artwork: artworkSchema.optional(),
  widthMm: z.number().min(0.2).max(672).optional(),
  ink: z.union([z.literal("surface"), textColorSchema]).optional(),
  /** Absent uses solid fill when available; hollow bins always use label tabs. */
  surface: z.enum(["bin", "label-tab"]).optional(),
  /** Retain a removed shelf's identity until it returns or the user moves the label. */
  orphanedTab: z.object({
    key: z.string().regex(/^(outer|r\d{1,2}c\d{1,2})$/),
    offset: z.object({ x: z.number().finite(), y: z.number().finite() }).strict(),
    rotationDeg: z.union([z.literal(0), z.literal(90)]),
  }).strict().optional(),
  font: z.union([z.enum(["sans", "sans-bold", "mono", "helvetiker", "helvetiker-bold"]), localFontSchema]).default("sans"),
  /** Font em size; glyph height depends on the characters. */
  sizeMm: z.number().finite().min(2).max(40).default(6),
  /** Omitted for existing raised lettering. */
  style: z.enum(["inset", "raised", "deboss"]).optional(),
  /** Height above the surface for raised text, depth below it for inset or engraved artwork. */
  heightMm: z.number().finite().min(0.2).max(5).default(0.5),
  rotationDeg: z.number().finite().min(-180).max(180).default(0),
}).strict();

const hasContent = (label: z.infer<typeof surfaceTextFields>) => label.artwork
  ? !!label.widthMm && !label.symbol && !label.text
  : label.widthMm === undefined && (!!label.symbol || label.text.trim().length > 0);
const contentError = { message: "Enter some text or choose a symbol.", path: ["text"] };
export const surfaceTextSchema = surfaceTextFields.refine(hasContent, contentError);
/** Older projects stored color per label; BinSpec migrates it to the shared text color. */
export const surfaceTextWithLegacyColorSchema = surfaceTextFields.extend({ color: textColorSchema.optional() }).refine(hasContent, contentError);

export type SurfaceText = z.infer<typeof surfaceTextSchema>;

/** Hollow bins have no selectable fill surface, including for older saved labels. */
export function surfaceTextSurface(spec: { fill: "none" | "solid" }, label?: Pick<SurfaceText, "surface">): "bin" | "label-tab" {
  return spec.fill === "none" ? "label-tab" : label?.surface ?? "bin";
}

export function surfaceTextRaisedHeight(label: SurfaceText): number {
  return label.style === "inset" || label.style === "deboss" ? 0 : label.heightMm;
}

/** Retain the original spacing for labels without an explicit gap. */
export function surfaceTextSymbolGap(label: SurfaceText): number {
  return label.symbolGapMm ?? label.sizeMm * 0.25;
}

/** Prefer a custom name, then wording, then the symbol name for symbol-only labels. */
export function surfaceTextName(label: SurfaceText): string {
  return label.name ?? label.artwork?.name ?? (label.text.trim() ? label.text : label.symbol ? hardwareSymbol(label.symbol).name : label.text);
}

/** Keep rotations continuous across the pointer-angle seam and inside the saved range. */
export function normalizeSurfaceTextRotation(degrees: number): number {
  return ((degrees + 180) % 360 + 360) % 360 - 180;
}
