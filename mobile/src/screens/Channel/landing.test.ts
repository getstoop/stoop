import type { Landing } from "@stoop/core/channelScreen";
import { describe, expect, it } from "vitest";
import {
  CENTRED,
  type LandingEffect,
  type LandingEvent,
  type LandingState,
  landingNext,
  NO_LANDING,
  rowPlacement,
} from "./landing";

// Where the list's scrollToIndex leaves a row, by its arithmetic on an
// upside-down list: `offset` is how far the row's foot is from the
// list's newest edge, and the scroll asked for is never short of that
// edge while a share is asked for. Returns the scroll, and how far the
// row's top ends up below the list's top.
const scrolled = (height: number, viewport: number, head: number, offset: number) => {
  const { viewPosition, viewOffset } = rowPlacement(height, viewport, head);
  const scroll = Math.max(0, offset - viewPosition * (viewport - height)) - viewOffset;
  return { scroll, top: viewport - (offset - scroll) - height };
};

describe("rowPlacement", () => {
  it("puts a row that fits in the middle", () => {
    expect(rowPlacement(60, 800, 110)).toEqual(CENTRED);
    expect(rowPlacement(580, 800, 110)).toEqual(CENTRED);
  });

  it("puts a row whose top would go under the header by its top, under the header", () => {
    expect(rowPlacement(600, 800, 110)).not.toEqual(CENTRED);
    expect(scrolled(600, 800, 110, 3000).top).toBeCloseTo(110);
    expect(scrolled(689, 800, 110, 3000).top).toBeCloseTo(110);
  });

  it("keeps the top under the header for a row taller than the room, or the list", () => {
    expect(scrolled(690, 800, 110, 3000).top).toBeCloseTo(110);
    expect(scrolled(800, 800, 110, 3000).top).toBeCloseTo(110);
    expect(scrolled(2400, 800, 110, 3000).top).toBeCloseTo(110);
    expect(rowPlacement(2400, 800, 110).viewPosition).toBe(0);
  });

  it("never scrolls past the newest edge for a row near it", () => {
    // The newest row, 80 above the list's foot (the composer's room).
    for (const height of [60, 600, 650, 689, 690, 800, 2400]) {
      expect(scrolled(height, 800, 110, 80).scroll).toBeGreaterThanOrEqual(0);
    }
    // One that fits under the header there stays at the edge, lower than
    // asked; a taller one still shows its top.
    expect(scrolled(600, 800, 110, 80)).toEqual({ scroll: 0, top: 120 });
    expect(scrolled(2400, 800, 110, 80).top).toBeCloseTo(110);
  });

  it("puts a row not laid out yet, or a list not measured yet, in the middle", () => {
    expect(rowPlacement(undefined, 800, 110)).toEqual(CENTRED);
    expect(rowPlacement(600, 0, 110)).toEqual(CENTRED);
  });
});

// A landing run through its events, with everything it said to do.
function run(events: LandingEvent[], from: LandingState = NO_LANDING) {
  let state = from;
  const effects: LandingEffect[] = [];
  for (const event of events) {
    const next = landingNext(state, event);
    state = next.state;
    effects.push(...next.effects);
  }
  return { state, effects, did: effects.map((effect) => effect.type) };
}

const target: Landing = { id: "m1" };
const asked = (
  over: Partial<Extract<LandingEvent, { type: "landing" }>> = {},
): Extract<LandingEvent, { type: "landing" }> => ({
  type: "landing",
  landOn: target,
  row: { key: "k1", laidOut: false },
  opening: true,
  onTop: true,
  ...over,
});
const count = (did: string[], type: string) => did.filter((done) => done === type).length;

describe("landingNext", () => {
  it("lands at the bottom at once, on top", () => {
    const { state, did } = run([asked({ landOn: "bottom", row: null })]);
    expect(did).toEqual(["bottom", "landed"]);
    expect(state.phase).toBe("done");
  });

  it("holds a bottom landing until the screen is on top", () => {
    const under = run([asked({ landOn: "bottom", row: null, onTop: false })]);
    expect(under.did).toEqual([]);
    const back = run([asked({ landOn: "bottom", row: null })], under.state);
    expect(back.did).toEqual(["bottom", "landed"]);
  });

  it("waits for the row in a list mounted for it, places it once laid out, and lands on the scroll", () => {
    const waiting = run([asked()]);
    expect(waiting.did).toEqual(["arm"]);
    expect(waiting.effects[0]).toEqual({ type: "arm", timer: "giveUp" });
    const placed = run([{ type: "laidOut", key: "k1" }], waiting.state);
    expect(placed.effects).toEqual([
      { type: "disarm", timer: "giveUp" },
      { type: "place", key: "k1" },
      { type: "show", landOn: target },
      { type: "flash", id: "m1" },
      { type: "arm", timer: "settle" },
    ]);
    const landed = run([{ type: "scrolled" }, { type: "scrolled" }, { type: "timer", timer: "settle" }], placed.state);
    expect(landed.effects).toEqual([{ type: "disarm", timer: "settle" }, { type: "landed" }]);
  });

  it("is not said made before the list has scrolled", () => {
    const { did } = run([asked(), { type: "laidOut", key: "k1" }]);
    expect(did).not.toContain("landed");
  });

  it("lands once when no scroll comes, the list being there already", () => {
    const { did } = run([
      asked({ row: { key: "k1", laidOut: true } }),
      { type: "timer", timer: "settle" },
      { type: "scrolled" },
      { type: "timer", timer: "settle" },
    ]);
    expect(did).toEqual(["place", "show", "flash", "arm", "landed"]);
  });

  it("places the New line as a row, with no ring", () => {
    const line: Landing = { newLine: true };
    const row = { key: "new-m1", laidOut: false };
    const { effects } = run([
      asked({ landOn: line, row }),
      { type: "laidOut", key: "new-m1" },
      { type: "scrolled" },
    ]);
    expect(effects).toEqual([
      { type: "arm", timer: "giveUp" },
      { type: "disarm", timer: "giveUp" },
      { type: "place", key: "new-m1" },
      { type: "show", landOn: line },
      { type: "arm", timer: "settle" },
      { type: "disarm", timer: "settle" },
      { type: "landed" },
    ]);
  });

  it("lands on another channel's New line after one still under way", () => {
    const first = run([asked({ landOn: { newLine: true } })]);
    const second = run([asked({ landOn: { newLine: true }, row: { key: "new-m2", laidOut: true } })], first.state);
    expect(second.effects).toContainEqual({ type: "place", key: "new-m2" });
  });

  it("takes no notice of another row laid out, or of a scroll while waiting", () => {
    const { did, state } = run([asked(), { type: "laidOut", key: "k2" }, { type: "scrolled" }]);
    expect(did).toEqual(["arm"]);
    expect(state.phase).toBe("waiting");
  });

  it("scrolls near a row an older list has not drawn, once, however the rows change", () => {
    const { did } = run([asked({ opening: false }), asked({ opening: false }), asked({ opening: false })]);
    expect(did).toEqual(["near", "arm"]);
  });

  it("does not time the wait again while the same landing waits", () => {
    const { effects } = run([asked(), asked(), asked({ row: { key: "k9", laidOut: false } }), asked()]);
    expect(effects).toEqual([{ type: "arm", timer: "giveUp" }]);
  });

  it("shows the list and lands when the row never lays out, rows changing or not", () => {
    const { did, state } = run([asked(), asked(), asked(), { type: "timer", timer: "giveUp" }]);
    expect(did).toEqual(["arm", "place", "show", "flash", "arm"]);
    expect(state.phase).toBe("settling");
    expect(run([{ type: "timer", timer: "settle" }], state).did).toEqual(["landed"]);
  });

  it("does not place again while it settles, or once made", () => {
    const settling = run([asked({ row: { key: "k1", laidOut: true } })]);
    expect(run([asked({ row: { key: "k1", laidOut: true } })], settling.state).did).toEqual([]);
    const made = run([{ type: "scrolled" }], settling.state);
    expect(run([asked({ row: { key: "k1", laidOut: true } })], made.state).did).toEqual([]);
  });

  it("shows the list and lands at once when no row shows the message", () => {
    const { did, state } = run([asked({ row: null })]);
    expect(did).toEqual(["show", "landed"]);
    expect(state.phase).toBe("done");
  });

  it("stops the wait when the row goes from the list", () => {
    const { effects } = run([asked(), asked({ row: null })]);
    expect(effects).toEqual([
      { type: "arm", timer: "giveUp" },
      { type: "disarm", timer: "giveUp" },
      { type: "show", landOn: target },
      { type: "landed" },
    ]);
  });

  it("places the row under another screen, and rings and lands once back on top", () => {
    const under = run([asked({ onTop: false }), { type: "laidOut", key: "k1" }]);
    expect(under.did).toEqual(["arm", "disarm", "place", "show"]);
    expect(under.state.phase).toBe("quiet");
    const back = run([asked({ row: { key: "k1", laidOut: true } }), { type: "scrolled" }], under.state);
    expect(back.did).toEqual(["place", "show", "flash", "arm", "disarm", "landed"]);
  });

  it("shows a list under another screen whose row never lays out, and lands once back on top", () => {
    const under = run([asked({ onTop: false }), asked({ onTop: false }), { type: "timer", timer: "giveUp" }]);
    expect(under.did).toEqual(["arm", "place", "show"]);
    const back = run([asked(), { type: "timer", timer: "settle" }], under.state);
    expect(back.did).toEqual(["place", "show", "flash", "arm", "landed"]);
  });

  it("drops a landing under way for another, its timers with it", () => {
    const second: Landing = { id: "m2" };
    const waiting = run([asked()]);
    const next = run([asked({ landOn: second, row: { key: "k2", laidOut: false } })], waiting.state);
    expect(next.effects).toEqual([
      { type: "disarm", timer: "giveUp" },
      { type: "disarm", timer: "settle" },
      { type: "arm", timer: "giveUp" },
    ]);
    // The first row laid out now is nothing to it.
    expect(run([{ type: "laidOut", key: "k1" }], next.state).did).toEqual([]);
    const placed = run([{ type: "laidOut", key: "k2" }], next.state);
    expect(placed.effects).toContainEqual({ type: "flash", id: "m2" });
    expect(placed.effects).toContainEqual({ type: "show", landOn: second });
  });

  it("drops a row's landing for a bottom one that arrives under another screen", () => {
    const waiting = run([asked()]);
    const bottom = run([asked({ landOn: "bottom", row: null, onTop: false })], waiting.state);
    expect(bottom.did).toEqual(["disarm", "disarm"]);
    // Neither the old wait running out nor the old row laid out does anything.
    const late = run([{ type: "timer", timer: "giveUp" }, { type: "laidOut", key: "k1" }, { type: "scrolled" }], bottom.state);
    expect(late.did).toEqual([]);
    expect(run([asked({ landOn: "bottom", row: null })], bottom.state).did).toEqual(["bottom", "landed"]);
  });

  it("stops its timers when the log's landing goes, or the screen does", () => {
    const waiting = run([asked()]);
    for (const event of [asked({ landOn: null, row: null }), { type: "gone" } as const]) {
      const { state, did } = run([event], waiting.state);
      expect(did).toEqual(["disarm", "disarm"]);
      expect(state).toEqual(NO_LANDING);
      expect(run([{ type: "timer", timer: "giveUp" }, { type: "laidOut", key: "k1" }], state).did).toEqual([]);
    }
    expect(run([{ type: "gone" }]).did).toEqual([]);
  });

  it("says a landing made exactly once, whatever follows", () => {
    const { did } = run([
      asked(),
      { type: "laidOut", key: "k1" },
      { type: "scrolled" },
      asked({ row: { key: "k1", laidOut: true } }),
      { type: "laidOut", key: "k1" },
      { type: "timer", timer: "settle" },
      { type: "timer", timer: "giveUp" },
      { type: "scrolled" },
    ]);
    expect(count(did, "landed")).toBe(1);
    expect(count(did, "flash")).toBe(1);
  });
});
