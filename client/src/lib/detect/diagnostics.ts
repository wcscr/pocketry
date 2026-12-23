// Only fixed codes cross into reports. Never record messages, paths, stacks or URLs.
const stages = ["starting", "opencv", "segmentation", "model-request", "model-body", "model-verification",
  "model-import", "inference", "reconstruction", "retry", "coarse-pass", "edge-cleanup", "outline", "cleanup"] as const;
const failures = ["model-http", "model-size", "model-integrity", "model-failed", "model-timeout",
  "opencv-failed", "teed-failed", "retry-failed", "cleanup-timeout", "processing-timeout", "failed"] as const;
const fallbacks = ["teed-unavailable", "selection-too-tight", "open-or-unsupported-boundary", "fragmented-outline"] as const;
const events = [...stages, ...failures, ...fallbacks, "js", "model-verified", "model-reused", "alpha-mask"] as const;
export type DetectionEvent = typeof events[number];
export function isDetectionEvent(value: string): value is DetectionEvent {
  return events.some(code => code === value);
}

type ModelStatus = "not-requested" | "loading" | "verified" | "reused" | "failed" | "timed-out" | "interrupted";
type Detector = "teed" | "color";
export interface DetectionAttempt {
  requested: Detector | "auto";
  detector: Detector | "alpha-mask";
  backend?: "opencv" | "js";
  width: number;
  height: number;
  highDetail: boolean;
  model: ModelStatus;
  coarseModel?: ModelStatus;
  stage: typeof stages[number];
  retry?: boolean;
  fallback?: typeof fallbacks[number] | "user-selected-color";
  error?: { code: typeof failures[number]; stage: typeof stages[number] };
  extended?: boolean;
  outcome: "running" | "completed" | "cancelled" | "switched" | "failed" | "timed-out";
  elapsedMs: number;
}

/** Lives only in the page for one photo revision, outside undo history and saved drafts. */
export function createDetectionLog() {
  const recent: Array<() => DetectionAttempt> = [];
  return {
    snapshot: () => recent.map(read => read()),
    start(requested: DetectionAttempt["requested"], detector: Detector, { width, height }: { width: number; height: number }, highDetail = false) {
      const started = performance.now();
      const elapsed = () => Math.round(performance.now() - started);
      const entry: DetectionAttempt = { requested, detector, width, height, highDetail, model: "not-requested",
        stage: "starting", outcome: "running", elapsedMs: 0 };
      recent.push(() => ({ ...entry, elapsedMs: entry.outcome === "running" ? elapsed() : entry.elapsedMs }));
      if (recent.length > 3) recent.shift();
      let model: "model" | "coarseModel" = "model";
      const record = (event: DetectionEvent) => {
        if (entry.outcome !== "running") return;
        const stage = stages.find(code => code === event);
        if (stage) entry.stage = stage;
        if (event === "opencv" || event === "js") entry.backend = event;
        if (event === "retry") entry.retry = true;
        if (event === "coarse-pass") model = "coarseModel";
        if (event === "model-request") entry[model] = "loading";
        if (event === "model-verified") entry[model] = "verified";
        if (event === "model-reused" && entry[model] !== "verified") entry[model] = "reused";
        if (event === "alpha-mask") entry.detector = event;
        const fallback = fallbacks.find(code => code === event);
        if (fallback) {
          entry.fallback = fallback;
          entry.detector = "color";
        }
        const failure = failures.find(code => code === event);
        if (failure) {
          if (entry[model] === "loading") entry[model] = failure === "model-timeout" ? "timed-out" : "failed";
          // Keep a specific model error when its caller reports a generic failure.
          if (!entry.error || failure.endsWith("-timeout")) entry.error = { code: failure, stage: entry.stage };
        }
      };
      return {
        record,
        extend() { entry.extended = true; },
        finish(outcome: DetectionAttempt["outcome"]) {
          if (outcome === "switched" && (entry.outcome === "running" || entry.outcome === "timed-out")) {
            entry.fallback = "user-selected-color";
          }
          if (entry.outcome !== "running") return;
          if (entry[model] === "loading") entry[model] = "interrupted";
          entry.outcome = outcome;
          entry.elapsedMs = elapsed();
        },
      };
    },
  };
}
