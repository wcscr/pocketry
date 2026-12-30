import { z } from "zod";
import type { ValidationIssue } from "./validate";

/** A declaration belongs to two specific placements, never a shape or a warning category. */
const pocketId = z.string().min(1);
export const intentionalOverlapsSchema = z.array(z.tuple([pocketId, pocketId]));
export type PocketPair = z.infer<typeof intentionalOverlapsSchema>[number];

/** Drop deleted pockets, duplicate declarations and ambiguous IDs on import and save. */
export function livePocketPairs(pairs: readonly PocketPair[], cutouts: readonly { id: string; role?: string }[]): PocketPair[] {
  if (!pairs.length) return [];
  const ids = new Set<string>(), invalid = new Set<string>();
  for (const { id, role } of cutouts) {
    if (ids.has(id) || role === "hole") invalid.add(id);
    ids.add(id);
  }
  const unique = new Map<string, PocketPair>();
  for (const [a, b] of pairs) {
    if (a === b || !ids.has(a) || !ids.has(b) || invalid.has(a) || invalid.has(b)) continue;
    const pair: PocketPair = a < b ? [a, b] : [b, a];
    unique.set(JSON.stringify(pair), pair);
  }
  return [...unique.values()];
}

/** Only actual overlap advisories can be acknowledged. Errors and thin walls are independent. */
export function isPocketOverlap(issue: ValidationIssue): issue is ValidationIssue & { cutoutIds: PocketPair } {
  return issue.severity === "warning" && issue.cutoutIds?.length === 2
    && (issue.code === "cutout-overlap" || issue.code === "tilted-pocket-overlap");
}
