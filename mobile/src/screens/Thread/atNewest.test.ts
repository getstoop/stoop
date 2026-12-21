import { describe, expect, it } from "vitest";
import { AT_LATEST } from "../Channel/markable";
import { atNewest, type Edge, type EdgeEvent, edgeAfter, NOT_LANDED } from "./atNewest";

const after = (...events: EdgeEvent[]): Edge => events.reduce(edgeAfter, NOT_LANDED);

describe("a thread list's newest edge", () => {
  // The list sits at its newest edge before the opening lands on the
  // "New" line above it: nothing is read meanwhile.
  it("is not at its newest before the opening lands", () => {
    expect(atNewest(NOT_LANDED)).toBe(false);
    expect(atNewest(after({ type: "scrolled", offset: 0 }))).toBe(false);
  });

  it("is at its newest at once when the opening stays at the edge", () => {
    expect(atNewest(after({ type: "land", scrolls: false }))).toBe(true);
  });

  // Landed on a "New" line with replies below it out of view.
  it("is not at its newest once the landing has scrolled up from the edge", () => {
    const landed = after({ type: "land", scrolls: true });
    expect(atNewest(landed)).toBe(false);
    expect(atNewest(edgeAfter(landed, { type: "scrolled", offset: 600 }))).toBe(false);
  });

  // The line landed on fits above the newest reply: the list stays at
  // the edge and raises no scroll.
  it("takes the landing as made when no scroll comes", () => {
    const landed = after({ type: "land", scrolls: true });
    expect(atNewest(edgeAfter(landed, { type: "settle" }))).toBe(true);
  });

  it("follows the reader scrolling away and back", () => {
    const landed = after({ type: "land", scrolls: false });
    const away = edgeAfter(landed, { type: "scrolled", offset: AT_LATEST + 1 });
    expect(atNewest(away)).toBe(false);
    expect(atNewest(edgeAfter(away, { type: "scrolled", offset: AT_LATEST }))).toBe(true);
    // A late settle after the scroll changes nothing.
    expect(edgeAfter(away, { type: "settle" })).toBe(away);
  });
});
