import { describe, expect, it } from "vitest";
import { AT_LATEST, markable } from "./markable";
import { fitsAtEdge, type Opening, type OpeningEvent, openingAfter } from "./openingEdge";

const after = (...events: OpeningEvent[]): Opening => events.reduce(openingAfter, "deciding" as Opening);

describe("fitsAtEdge", () => {
  it("fits when the rows through the landing row fit the room", () => {
    expect(fitsAtEdge([100, 40, 30], 400)).toBe(true);
    expect(fitsAtEdge([], 400)).toBe(true);
  });

  it("does not once the rows known already overflow, laid out or not beyond", () => {
    expect(fitsAtEdge([300, 200, undefined], 400)).toBe(false);
  });

  it("can't tell while a row before the overflow, or the room, is unmeasured", () => {
    expect(fitsAtEdge([100, undefined, 500], 400)).toBeUndefined();
    expect(fitsAtEdge([100], 0)).toBeUndefined();
  });
});

describe("an opening on a row", () => {
  // Nothing is read before the rows say where the landing goes.
  it("is not free while deciding", () => {
    expect(after()).toBe("deciding");
    expect(after({ type: "measured", fits: undefined })).toBe("deciding");
    // A scroll event at the edge, queued from mount, decides nothing.
    expect(after({ type: "scrolled", offset: 0 })).toBe("deciding");
  });

  // Nothing unread, or a few that all fit on screen: read as before.
  it("is free when the run to the landing row fits at the edge", () => {
    expect(after({ type: "measured", fits: true })).toBe("free");
  });

  // Opened at a "New" line with unread below the fold.
  it("is held when it does not, whatever scroll events say at the edge", () => {
    const held = after({ type: "measured", fits: false });
    expect(held).toBe("held");
    expect(openingAfter(held, { type: "scrolled", offset: 0 })).toBe("held");
    expect(openingAfter(held, { type: "scrolled", offset: AT_LATEST })).toBe("held");
    // A later measure changes nothing.
    expect(openingAfter(held, { type: "measured", fits: true })).toBe("held");
  });

  it("is released once the list is seen away from the edge, or taken", () => {
    const held = after({ type: "measured", fits: false });
    expect(openingAfter(held, { type: "scrolled", offset: AT_LATEST + 1 })).toBe("free");
    expect(openingAfter(held, { type: "taken" })).toBe("free");
  });

  it("starts again for another place shown", () => {
    expect(after({ type: "measured", fits: true }, { type: "reset" })).toBe("deciding");
  });
});

// The opening's read, as a screen works it out: the rows newest first
// through the "New" line (or the focused reply), the room between the
// composer and the header, and what markable then names.
describe("what an opening reads", () => {
  const ROOM = 500;
  const read = (heights: (number | undefined)[], ...after: OpeningEvent[]) => {
    const opening = after.reduce(openingAfter, openingAfter("deciding", { type: "measured", fits: fitsAtEdge(heights, ROOM) }));
    return markable("m40", true, opening === "free");
  };

  it("reads nothing at a New line with unread below the fold, until the newest edge", () => {
    const below = Array.from({ length: 40 }, () => 60);
    expect(read(below)).toBe("");
    // Its own landing scroll, and a stale one at the edge, read nothing.
    expect(read(below, { type: "scrolled", offset: 0 })).toBe("");
    // Seen away, then back at the edge by the reader's scroll: the
    // opening is made and the list's offset (the screen's `away`) says.
    expect(read(below, { type: "scrolled", offset: 900 }, { type: "scrolled", offset: 0 })).toBe("m40");
  });

  it("reads at once with nothing unread: no line, the list at its newest edge", () => {
    expect(read([])).toBe("m40");
  });

  it("reads at once with a few unread that all fit on screen", () => {
    expect(read([60, 60, 30])).toBe("m40");
  });

  it("waits while the rows through the line are not laid out yet", () => {
    expect(read([60, undefined, 30])).toBe("");
  });
});
