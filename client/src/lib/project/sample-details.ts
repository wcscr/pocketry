import catalog from "../../../../samples/catalog.json";

export interface SampleDetails {
  description: string;
  tools: string[];
  keywords?: string[];
}

// The backup schema is strict. Display metadata never enters the import payload.
export const sampleDetails = new Map<string, SampleDetails>(
  Object.entries(catalog).map(([slug, entry]) => [`pocketry-sample-${slug}`, {
    description: entry.description, tools: entry.tools, keywords: "keywords" in entry ? entry.keywords : undefined,
  }]),
);
