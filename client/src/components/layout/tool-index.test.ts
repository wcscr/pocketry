import { describe, expect, it } from "vitest";
import { destinations, findTools, resolveTool } from "./tool-index";

describe("local tool search", () => {
  it.each(destinations)("can find $area → $label by its exact label", item => {
    expect(findTools(item.label, item.area === "Bin" ? "Trace" : "Bin")[0]).toBe(item);
    if (item.area === "Bin" || item.area === "Trace") expect(item.section).toBeTruthy();
  });
  it("ranks the active workspace for task language and separates labels from lettering", () => {
    expect(findTools("too tight", "Bin")[0].label).toBe("Extra pocket clearance");
    expect(findTools("TOO  tight", "Trace")[0].label).toBe("Margin");
    expect(findTools("labels", "Bin").map(result => result.label)).toEqual(["Label tab", "Surface text"]);
    expect(findTools("scoop")[0].label).toBe("Finger access");
    for (const term of ["Bambu", "Prusa", "One color", "Separate parts"]) {
      expect(findTools(term)[0].focus).toBe("save-3mf");
    }
    expect(findTools("Multicolor").map(item => item.label)).toEqual(["Materials & Colors", "Save 3MF"]);
    expect(findTools("missing.xx")).toEqual([]);
  });
  it("resolves prerequisites again at selection without changing the design", () => {
    const magnets = findTools("magnets")[0];
    expect(resolveTool(magnets, { smooth: true })).toMatchObject({ focus: "select-bin-bottom", hint: expect.stringContaining("feet") });
    expect(resolveTool(magnets, { fullPitch: true }).focus).toBe("magnet-holes");
    expect(resolveTool(findTools("Label tab")[0], { jig: true }).hint).toContain("fixtures");
    const clearance = findTools("too tight", "Bin")[0];
    expect(resolveTool(clearance, {}).focus).toBeUndefined();
    expect(resolveTool(clearance, { pocket: true }).focus).toBe("pocket-extra");
    const margin = findTools("Margin")[0];
    expect(resolveTool(margin, { photo: false }).focus).toBe("trace-photo-start");
    expect(resolveTool(margin, { photo: true, scaled: false }).section).toBe("scale");
    expect(resolveTool(margin, { photo: true, scaled: true, region: false }).section).toBe("crop");
    expect(resolveTool(margin, { photo: true }).section).toBe("detect");
    expect(resolveTool(margin, { photo: true, outline: true }).focus).toBe("margin");
  });
});
