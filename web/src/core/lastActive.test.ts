import { describe, expect, it } from "vitest";
import { lastActivePhrase } from "./lastActive";

// Local-time constructor: the helper counts the reader's calendar days.
const now = new Date(2026, 11, 15, 9, 30);
const daysBack = (days: number, hour = 12) =>
  new Date(2026, 11, 15 - days, hour);

describe("lastActivePhrase", () => {
  it("says today for any time on the same calendar day", () => {
    expect(lastActivePhrase(new Date(2026, 11, 15, 0, 1), now)).toBe("today");
    expect(lastActivePhrase(new Date(2026, 11, 15, 9, 29), now)).toBe("today");
  });

  it("counts calendar days, not 24-hour spans", () => {
    expect(lastActivePhrase(new Date(2026, 11, 14, 23, 59), now)).toBe(
      "yesterday",
    );
    expect(lastActivePhrase(new Date(2026, 11, 14, 0, 0), now)).toBe(
      "yesterday",
    );
    expect(lastActivePhrase(new Date(2026, 11, 13, 23, 59), now)).toBe(
      "2 days ago",
    );
  });

  it("counts days up to six", () => {
    expect(lastActivePhrase(daysBack(2), now)).toBe("2 days ago");
    expect(lastActivePhrase(daysBack(6), now)).toBe("6 days ago");
  });

  it("counts whole weeks from 7 to 29 days", () => {
    expect(lastActivePhrase(daysBack(7), now)).toBe("1 week ago");
    expect(lastActivePhrase(daysBack(13), now)).toBe("1 week ago");
    expect(lastActivePhrase(daysBack(14), now)).toBe("2 weeks ago");
    expect(lastActivePhrase(daysBack(29), now)).toBe("4 weeks ago");
  });

  it("counts 30-day months from 30 to 364 days", () => {
    expect(lastActivePhrase(daysBack(30), now)).toBe("1 month ago");
    expect(lastActivePhrase(daysBack(59), now)).toBe("1 month ago");
    expect(lastActivePhrase(daysBack(60), now)).toBe("2 months ago");
    expect(lastActivePhrase(daysBack(364), now)).toBe("12 months ago");
  });

  it("says over a year from 365 days", () => {
    expect(lastActivePhrase(daysBack(365), now)).toBe("over a year ago");
    expect(lastActivePhrase(daysBack(2000), now)).toBe("over a year ago");
  });

  it("ignores a daylight-saving hour", () => {
    // Spans the March and November changes in zones that have them.
    const spring = new Date(2026, 2, 10, 0, 30);
    expect(lastActivePhrase(new Date(2026, 2, 3, 0, 30), spring)).toBe(
      "1 week ago",
    );
    const autumn = new Date(2026, 10, 2, 23, 30);
    expect(lastActivePhrase(new Date(2026, 10, 1, 0, 0), autumn)).toBe(
      "yesterday",
    );
  });

  it("says today for a time a fast clock puts ahead of now", () => {
    expect(lastActivePhrase(new Date(2026, 11, 16, 8), now)).toBe("today");
  });
});
