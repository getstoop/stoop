import { describe, expect, it } from "vitest";
import { tenureLabel } from "./tenure";

const now = new Date(2026, 11, 2, 12);

describe("tenureLabel", () => {
  it("says years and months past a year", () => {
    expect(tenureLabel(new Date(2025, 2, 14), now)).toBe("1 year, 8 months");
    expect(tenureLabel(new Date(2024, 1, 2), now)).toBe("2 years, 10 months");
  });

  it("drops the months on an anniversary", () => {
    expect(tenureLabel(new Date(2025, 11, 2), now)).toBe("1 year");
    expect(tenureLabel(new Date(2023, 11, 1), now)).toBe("3 years");
  });

  it("says months and days under a year", () => {
    expect(tenureLabel(new Date(2026, 8, 20), now)).toBe("2 months, 12 days");
    expect(tenureLabel(new Date(2026, 10, 2), now)).toBe("1 month");
  });

  it("says days under a month", () => {
    expect(tenureLabel(new Date(2026, 10, 3), now)).toBe("29 days");
    expect(tenureLabel(new Date(2026, 11, 1, 23), now)).toBe("1 day");
  });

  it("borrows the length of the month before", () => {
    // 31 January to 1 March 2026: February has 28 days.
    expect(tenureLabel(new Date(2026, 0, 31), new Date(2026, 2, 1))).toBe(
      "1 month, 1 day",
    );
  });

  it("says joined today on the first day, and for a date ahead of the clock", () => {
    expect(tenureLabel(new Date(2026, 11, 2, 1), now)).toBe("Joined today");
    expect(tenureLabel(new Date(2026, 11, 3), now)).toBe("Joined today");
    expect(tenureLabel(new Date(2027, 0, 1), now)).toBe("Joined today");
  });
});
