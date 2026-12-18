import { readFileSync } from "node:fs";
import { parseProjectDoc } from "@shared/gridfinity/project";

export const labeledSamples = [
  {
    slug: "ultim8-accessory-bin",
    wording: [
      "L 5.0", "5/5 5.0", "6/4 5.0", "7/3 5.0", "CAM 5.0",
      "L 2.4", "5/5 2.4", "6/4 2.4", "7/3 2.4", "CAM 2.4",
      "CLIPS", "PLATES", "MAGNETS",
    ],
  },
  { slug: "six-compartment-bin", wording: ["M2", "M2.5", "M3", "M4", "M5", "M6"] },
  { slug: "craftsman-tape-measure", wording: ["Craftsman 25' Tape"] },
  { slug: "craftsman-hex-key-sets", wording: ["SAE", "Metric", "*"] },
  { slug: "wiha-drivers", wording: ["Wiha Drivers"] },
  { slug: "dewalt-right-angle-tools", wording: ["Dewalt Right Angle Adapters"] },
  { slug: "wire-strippers", wording: ["Wire Stripper"] },
  { slug: "mouldline-remover", wording: ["Mouldline", "Remover"] },
  { slug: "ryobi-cutter", wording: ["Ryobi Cutter"] },
  { slug: "bessey-gerber", wording: ["Bessey", "Gerber"] },
];

export function loadLabeledSample(slug: string) {
  const file = readFileSync(new URL(`../../../../samples/${slug}/${slug}.pocketry.json`, import.meta.url), "utf8");
  const raw: unknown = JSON.parse(file);
  const project = parseProjectDoc(raw)!;
  return { file, raw, project };
}
