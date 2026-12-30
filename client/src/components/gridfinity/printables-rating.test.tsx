import { afterEach, expect, it, vi } from "vitest";
import {
  dismissPrintablesRating, preparePrintablesEntry, recordPrintablesExport, showPrintablesRating,
} from "@/lib/printables";

function enter(path: string) {
  window.history.replaceState({ saved: true }, "", path);
  preparePrintablesEntry();
}

afterEach(() => {
  vi.useRealTimers();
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
  recordPrintablesExport();
  expect(showPrintablesRating()).toBe(true);
});

it.each([
  "/#editor", "/#ultim8-fixtures", "/#printables=../file", "/#printables=tray&source=bad",
  "/#source=https%3A%2F%2Fexample.org", "/?source=bad#printables=tray",
  "/bin?sample=original#printables=tray", "/#sample=other", "/?from=other",
])("leaves unrelated or ambiguous links alone at %s", path => {
  enter(path);
  expect(window.location.href).toBe(window.location.origin + path);
  recordPrintablesExport();
  expect(showPrintablesRating()).toBe(false);
  expect(window.localStorage.length).toBe(0);
});

it.each(["/?from=printables", "/#printables", "/#printables=wiha-drivers"])(
  "keeps the card after export across panel changes and Printables launches from %s", path => {
    enter(path);
    expect(window.location.search).not.toContain("from=");
    expect(window.location.hash).toBe("");
    window.history.pushState(null, "", "/bin");
    expect(showPrintablesRating()).toBe(false);
    recordPrintablesExport();
    expect(showPrintablesRating()).toBe(true);
    enter("/");
    expect(showPrintablesRating()).toBe(false);
    enter(path);
    expect(showPrintablesRating()).toBe(true);
  },
);

it("snoozes for 30 days from the decision even with intervening exports", () => {
  vi.useFakeTimers();
  const day = 24 * 60 * 60 * 1000;
  const now = Date.now();
  enter("/#printables");
  recordPrintablesExport();
  dismissPrintablesRating("later");
  vi.setSystemTime(now + 30 * day - 1);
  enter("/?from=printables");
  recordPrintablesExport();
  expect(showPrintablesRating()).toBe(false);
  vi.setSystemTime(now + 30 * day);
  expect(showPrintablesRating()).toBe(true);
  dismissPrintablesRating("never");
  vi.setSystemTime(now + 500 * day);
  enter("/#printables");
  recordPrintablesExport();
  expect(showPrintablesRating()).toBe(false);
});

it.each([
  ["https://www.printables.com/", true], ["https://printables.com/model/123", true],
  ["https://printables.com.example.org/", false], ["https://example.org/printables.com/", false],
] as const)("checks the actual referring site for direct links from %s", (referrer, expected) => {
  vi.spyOn(document, "referrer", "get").mockReturnValue(referrer);
  enter("/bin?sample=pocketry-sample-wiha-drivers");
  recordPrintablesExport();
  expect(showPrintablesRating()).toBe(expected);
});

it("doesn't carry an unused reminder to a direct visit", () => {
  enter("/?from=printables");
  enter("/");
  recordPrintablesExport();
  expect(showPrintablesRating()).toBe(false);
});

it("skips the reminder if storage is unavailable", () => {
  enter("/?from=printables");
  vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => { throw new Error("blocked"); });
  recordPrintablesExport();
  expect(showPrintablesRating()).toBe(false);
});

it("honors dismissal for this page if storage later becomes read-only", () => {
  enter("/#printables");
  recordPrintablesExport();
  vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => { throw new Error("blocked"); });
  dismissPrintablesRating("never");
  recordPrintablesExport();
  expect(showPrintablesRating()).toBe(false);
});
