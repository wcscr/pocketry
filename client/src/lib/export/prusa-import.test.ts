import { afterEach, describe, expect, it, vi } from "vitest";
import { supportsPrusaSlicer, uploadToPrusa } from "./prusa-import";

const file = "https://slicer.printables.com/import/temp/abc-123.3mf";
const desktop = "prusaslicer://open?file=" + encodeURIComponent(file);
const easy = "https://www.printables.com/slice?file_url=" + encodeURIComponent(file);
const success = { file_url: file, prusaslicer_url: desktop, easyprint_url: easy };
const model = new Blob(["test model"], { type: "model/3mf" });

/** Keep transport tests entirely offline, including error and timeout responses. */
function transport() {
  const xhr = {
    open: vi.fn(), send: vi.fn(), setRequestHeader: vi.fn(),
    status: 200, response: success as unknown, responseType: "",
    upload: { onprogress: (_event: Partial<ProgressEvent>) => {} },
    onload() {}, onerror() {}, ontimeout() {}, onabort() {},
    abort: vi.fn(() => xhr.onabort()),
  };
  vi.stubGlobal("XMLHttpRequest", class { constructor() { return xhr; } });
  return xhr;
}

afterEach(() => vi.unstubAllGlobals());

describe("Prusa browser import", () => {
  it.each([
    ["Macintosh", 0, true], ["Windows NT", 10, true], ["X11 Linux", 0, true],
    ["Macintosh", 5, false], ["Android", 1, false], ["iPhone", 1, false],
    ["iPad", 1, false], ["CrOS", 0, false],
  ] as const)("checks %s with %i touch points", (userAgent, maxTouchPoints, expected) => {
    expect(supportsPrusaSlicer({ userAgent, maxTouchPoints })).toBe(expected);
  });

  it.each(["easyprint", "prusaslicer"] as const)("sends a generic file and public attribution for %s", async target => {
    const xhr = transport();
    const progress = vi.fn();
    const transfer = uploadToPrusa(target, model, new AbortController().signal, progress);
    expect(xhr.open).toHaveBeenCalledWith("POST", "https://slicer.printables.com/import");
    expect(xhr.setRequestHeader).toHaveBeenCalledWith("Accept", "application/json");
    expect(xhr.responseType).toBe("json");
    const body: FormData = xhr.send.mock.calls[0][0];
    expect([...body.keys()]).toEqual(["file", "file_source_name", "file_source_url"]);
    expect(body.get("file_source_name")).toBe("Pocketry");
    expect(body.get("file_source_url")).toBe("https://pocketry.xyz/");
    const attachment = body.get("file") as File;
    expect(attachment.name).toBe("Pocketry.3mf");
    expect(attachment.type).toBe("model/3mf");
    expect(await attachment.text()).toBe(await model.text());
    xhr.upload.onprogress({ lengthComputable: true, loaded: 1, total: 4 });
    expect(progress).toHaveBeenCalledWith(25);
    xhr.response = { ...success, prusaslicer_url: desktop + "&extra=discard", easyprint_url: easy + "&extra=discard" };
    xhr.onload();
    const href = await transfer;
    expect(href).not.toContain("extra");
    if (target === "prusaslicer") expect(href).toBe(desktop);
    else {
      expect(href.startsWith(easy)).toBe(true);
      expect(new URL(href).searchParams.get("file_source_url")).toBe("https://pocketry.xyz/");
    }
  });

  it.each(["easyprint", "prusaslicer"] as const)("accepts the live key/filename response for %s", async target => {
    const xhr = transport();
    for (const [type, name] of [["model/stl", "Pocketry-fit-check.stl"], ["model/3mf", "Pocketry.3mf"]]) {
      const file_url = "https://slicer.printables.com/import/temp/00000000-0000-4000-8000-000000000000/" + name;
      const transfer = uploadToPrusa(target, new Blob(["shape"], { type }), new AbortController().signal, vi.fn());
      xhr.response = {
        file_url, file_name: name,
        easyprint_url: "https://www.printables.com/slice?" + new URLSearchParams({
          file_url, file_name: name, file_source_name: "Pocketry", file_source_url: "https://pocketry.xyz/",
        }),
        prusaslicer_url: "prusaslicer://open?file=" + encodeURIComponent(file_url),
      };
      xhr.onload();
      const link = new URL(await transfer);
      expect(link.searchParams.get(target === "easyprint" ? "file_url" : "file")).toBe(file_url);
    }
  });

  it.each(["other.3mf", "Pocketry-fit-check.stl", "../Pocketry.3mf", "%2FPocketry.3mf", "Pocketry.3mf?x=1"])(
    "rejects an unexpected file in the temporary directory (%s)", async suffix => {
      const xhr = transport();
      const file_url = "https://slicer.printables.com/import/temp/abc/" + suffix;
      const transfer = uploadToPrusa("prusaslicer", model, new AbortController().signal, vi.fn());
      xhr.response = { file_url, prusaslicer_url: "prusaslicer://open?file=" + encodeURIComponent(file_url) };
      xhr.onload();
      await expect(transfer).rejects.toThrow("valid model link");
    });

  it.each([
    null, {}, { file_url: "https://untrusted.example/model.3mf" },
    { prusaslicer_url: "javascript:alert(1)" }, { prusaslicer_url: desktop + "&file=other" },
    { prusaslicer_url: desktop.replace("abc", "xyz") },
    { easyprint_url: easy.replace(".com/", ".com.example/") },
    { easyprint_url: easy.replace("/slice", "/other") },
    { easyprint_url: easy.replace("abc", "xyz") },
  ])("rejects invalid responses and mismatched models (%j)", async patch => {
    const xhr = transport();
    const target = patch && "easyprint_url" in patch ? "easyprint" : "prusaslicer";
    const transfer = uploadToPrusa(target, model, new AbortController().signal, vi.fn());
    xhr.response = patch && Object.keys(patch).length ? { ...success, ...patch } : patch;
    xhr.onload();
    await expect(transfer).rejects.toThrow("valid model link");
  });

  it.each(["easyprint", "prusaslicer"] as const)("sends only the test STL to %s and rejects a swapped extension", async target => {
    const test = new Blob(["test solid"], { type: "model/stl" });
    const send = () => uploadToPrusa(target, test, new AbortController().signal, vi.fn());
    const xhr = transport();
    const transfer = send();
    const body: FormData = xhr.send.mock.calls[0][0];
    const attachment = body.get("file") as File;
    expect(attachment.name).toBe("Pocketry-fit-check.stl");
    expect(attachment.type).toBe("model/stl");
    expect(await attachment.text()).toBe("test solid");
    xhr.response = { file_url: file.replace(".3mf", ".stl"), easyprint_url: easy.replace(".3mf", ".stl"),
      prusaslicer_url: desktop.replace(".3mf", ".stl") };
    xhr.onload();
    expect(await transfer).toContain("abc-123.stl");
    const swapped = send();
    xhr.response = success;
    xhr.onload();
    await expect(swapped).rejects.toThrow("valid model link");
  });

  it("blocks empty, oversized and already canceled requests before sending", async () => {
    const xhr = transport();
    const controller = new AbortController();
    const send = (blob: Blob) => uploadToPrusa("easyprint", blob, controller.signal, vi.fn());
    await expect(send(new Blob())).rejects.toThrow("empty");
    await expect(send(new Blob(["{}"], { type: "application/json" }))).rejects.toThrow("3MF model or an STL");
    await expect(send({ size: 100_000_001 } as Blob)).rejects.toThrow("100 MB");
    controller.abort();
    await expect(send(model)).rejects.toMatchObject({ name: "AbortError" });
    expect(xhr.send).not.toHaveBeenCalled();
  });

  it.each(["network", "timeout", "abort", "413", "500"])("does not retry on %s", async reason => {
    const xhr = transport();
    const controller = new AbortController();
    const transfer = uploadToPrusa("easyprint", model, controller.signal, vi.fn());
    if (reason === "network") xhr.onerror();
    else if (reason === "timeout") xhr.ontimeout();
    else if (reason === "abort") controller.abort();
    else { xhr.status = Number(reason); xhr.onload(); }
    await expect(transfer).rejects.toThrow();
    expect(xhr.send).toHaveBeenCalledTimes(1);
    if (reason === "abort") expect(xhr.abort).toHaveBeenCalledOnce();
  });
});
