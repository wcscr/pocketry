/** Browser-only transfer contract: https://slicer.printables.com/developers/import */
export type SlicerTarget = "easyprint" | "prusaslicer";

const IMPORT_URL = "https://slicer.printables.com/import";
const INVALID_RESPONSE = "Prusa did not return a valid model link.";

/** Screen width and touch support alone cannot distinguish a desktop from a tablet. */
export function supportsPrusaSlicer({ userAgent, maxTouchPoints }: Pick<Navigator, "userAgent" | "maxTouchPoints">): boolean {
  return !/Android|iPhone|iPad|iPod|CrOS/i.test(userAgent)
    && !(/Macintosh/i.test(userAgent) && maxTouchPoints > 1);
}

/** The same generic filename is used in transit, on retry and for the local fallback. */
export function slicerFileName(model: Blob): string {
  if (model.type === "model/stl") return "Pocketry-fit-check.stl";
  if (model.type === "model/3mf") return "Pocketry.3mf";
  throw new Error("Choose a 3MF model or an STL fit check.");
}

/** Only open the requested destination, pointing back to this response's temporary file. */
function destination(response: unknown, target: SlicerTarget, fileName: string): string {
  if (!response || typeof response !== "object") throw new Error(INVALID_RESPONSE);
  const data = response as Record<string, unknown>;
  const file = data.file_url;
  const link = data[target + "_url"];
  if (typeof file !== "string" || typeof link !== "string") throw new Error(INVALID_RESPONSE);
  // The live service returns /temp/<key>/<filename>. The developer guide also
  // documents /temp/<key>.<ext>. Accept only our exact name or its extension.
  const path = /^https:\/\/slicer\.printables\.com\/import\/temp\/[\w-]+([/.][\w.-]+)$/.exec(file);
  if (!path || (path[1] !== "/" + fileName && path[1] !== fileName.slice(fileName.lastIndexOf(".")))) {
    throw new Error(INVALID_RESPONSE);
  }
  const desktop = target === "prusaslicer";
  const base = desktop ? "prusaslicer://open" : "https://www.printables.com/slice";
  const field = desktop ? "file" : "file_url";
  if (!link.startsWith(base + "?")) throw new Error(INVALID_RESPONSE);
  const params = new URL(link).searchParams;
  if (params.get(field) !== file || params.getAll(field).length !== 1) throw new Error(INVALID_RESPONSE);
  // Rebuild the link with just the model and our own attribution. Never pass arbitrary
  // arguments from a remote response into the operating system's protocol handler.
  const safe = new URLSearchParams({ [field]: file });
  if (!desktop) {
    safe.set("file_name", fileName);
    safe.set("file_source_name", "Pocketry");
    safe.set("file_source_url", "https://pocketry.xyz/");
  }
  return base + "?" + safe;
}

/** Request JSON to avoid navigating away from the editor. XHR exposes upload progress. */
export async function uploadToPrusa(
  target: SlicerTarget, model: Blob, signal: AbortSignal, onProgress: (percent: number) => void,
): Promise<string> {
  if (!model.size) throw new Error("The model is empty.");
  if (model.size > 100_000_000) throw new Error("This file exceeds Prusa’s 100 MB limit.");
  signal.throwIfAborted();
  const fileName = slicerFileName(model);
  const form = new FormData();
  form.append("file", model, fileName);
  form.append("file_source_name", "Pocketry");
  form.append("file_source_url", "https://pocketry.xyz/");
  const request = new XMLHttpRequest();
  const abort = () => request.abort();
  try {
    const data = await new Promise<unknown>((resolve, reject) => {
      request.open("POST", IMPORT_URL);
      request.setRequestHeader("Accept", "application/json");
      request.responseType = "json";
      request.timeout = 180_000;
      request.upload.onprogress = event => {
        if (event.lengthComputable && event.total > 0) onProgress(Math.round(100 * event.loaded / event.total));
      };
      request.onload = () => {
        if (request.status === 200) resolve(request.response);
        else if (request.status === 413) reject(new Error("This file exceeds Prusa’s 100 MB limit."));
        else reject(new Error("Prusa could not accept the upload."));
      };
      request.onerror = () => reject(new Error("Could not reach Prusa. Check your connection."));
      request.ontimeout = () => reject(new Error("The upload to Prusa timed out."));
      request.onabort = () => reject(signal.reason);
      signal.addEventListener("abort", abort, { once: true });
      request.send(form);
    });
    signal.throwIfAborted();
    return destination(data, target, fileName);
  } finally {
    signal.removeEventListener("abort", abort);
  }
}
