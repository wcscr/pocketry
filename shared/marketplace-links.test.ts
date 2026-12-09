import { expect, it } from "vitest";
import { MAKERWORLD_PROFILE_URL, PRINTABLES_PROFILE_URL } from "./marketplace-links";

it("points at the published marketplace profiles", () => {
  expect(MAKERWORLD_PROFILE_URL).toBe("https://makerworld.com/en/@pocketryapp");
  expect(PRINTABLES_PROFILE_URL).toBe("https://www.printables.com/@PocketryApp_5811856");
});
