import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, expect, it, vi } from "vitest";
import { preparePrintablesEntry, takePrintablesReminder } from "@/lib/printables";
import { modelExportNotice } from "./printables-rating";

function enter(path: string) {
  window.history.replaceState({ saved: true }, "", path);
  preparePrintablesEntry();
}

afterEach(() => {
  vi.restoreAllMocks();
  window.localStorage.clear();
  enter("/");
});

it("routes a Printables launch to the existing sample flow before Welcome mounts", () => {
  enter("/?layout=workflow&from=printables#printables=wolfbox-mf70-airduster-kit");
  expect(window.location.pathname).toBe("/bin");
  expect(window.location.search).toBe("?layout=workflow&sample=pocketry-sample-wolfbox-mf70-airduster-kit");
  expect(window.location.hash).toBe("");
  expect(window.history.state).toEqual({ saved: true });
  expect(takePrintablesReminder()).toBe(true);
});

it.each([
  "/#editor", "/#ultim8-fixtures", "/#printables=../file", "/#printables=tray&source=bad",
  "/#source=https%3A%2F%2Fexample.org", "/?source=bad#printables=tray",
  "/bin?sample=original#printables=tray", "/#sample=other", "/?from=other",
])("leaves unrelated or ambiguous links alone at %s", path => {
  enter(path);
  expect(window.location.href).toBe(window.location.origin + path);
  expect(modelExportNotice("Done")).toEqual({ title: "Saved", description: "Done" });
  expect(window.localStorage.length).toBe(0);
});

it.each(["/?from=printables", "/#printables", "/#printables=wiha-drivers"])(
  "shows one optional link across workspace changes and later launches from %s", path => {
    enter(path);
    expect(window.location.search).not.toContain("from=");
    expect(window.location.hash).toBe("");
    window.history.pushState(null, "", "/bin");
    const notice = modelExportNotice("Exported as STL.");
    const html = renderToStaticMarkup(<>{notice.description}</>);
    expect(html).toContain("Exported as STL.");
    expect(html).toContain("Rate Pocketry on Printables");
    expect(html).toContain('href="https://www.printables.com/app/kR9b4Zp-pocketry-gridfinity-bins-from-tool-photos/comments"');
    expect(html).toContain('target="_blank" rel="noopener noreferrer"');
    expect(takePrintablesReminder()).toBe(false);
    enter(path);
    expect(takePrintablesReminder()).toBe(false);
  },
);

it.each([
  ["https://www.printables.com/", true], ["https://printables.com/model/123", true],
  ["https://printables.com.example.org/", false], ["https://example.org/printables.com/", false],
] as const)("checks the actual referring site for direct links from %s", (referrer, expected) => {
  vi.spyOn(document, "referrer", "get").mockReturnValue(referrer);
  enter("/bin?sample=pocketry-sample-wiha-drivers");
  expect(takePrintablesReminder()).toBe(expected);
});

it("doesn't carry an unused reminder to a direct visit", () => {
  enter("/?from=printables");
  enter("/");
  expect(takePrintablesReminder()).toBe(false);
});

it("skips the reminder if storage is unavailable", () => {
  enter("/?from=printables");
  vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => { throw new Error("blocked"); });
  expect(modelExportNotice("Done")).toEqual({ title: "Saved", description: "Done" });
});
