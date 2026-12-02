import { describe, expect, it } from "vitest";
import { headingText } from "./statusGroups";

describe("headingText", () => {
  it("counts who is online at rest", () => {
    expect(headingText(48, 5, 48, false)).toBe("5/48 online");
  });

  it("counts matches while searching", () => {
    expect(headingText(48, 5, 3, true)).toBe("3 of 48 match");
  });

  it("says so when a search matches nothing", () => {
    expect(headingText(48, 5, 0, true)).toBe("0 of 48 match");
  });
});
