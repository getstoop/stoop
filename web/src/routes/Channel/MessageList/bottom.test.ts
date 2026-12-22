import { describe, expect, it } from "vitest";
import {
  type Bottom,
  bottomAfter,
  isNear,
  NEAR_BOTTOM,
  owesFollow,
  saidOf,
  sentToEnd,
  shouldTell,
} from "./bottom";

// A list 5000px tall: `gap` from the end, scrolled to `top`.
const at = (gap: number, footShown = true, top = 5000 - gap) => ({
  gap,
  top,
  footShown,
});
const FOLLOWING: Bottom = sentToEnd({ gap: 0, top: 5000 });

describe("the list's bottom", () => {
  it("is at it only within the threshold with the end's row drawn", () => {
    expect(isNear(at(NEAR_BOTTOM - 1))).toBe(true);
    expect(isNear(at(NEAR_BOTTOM))).toBe(false);
    // Scrolled to the end, but the last rows not rendered yet (a
    // catch-up's): not there, so nothing is read.
    expect(isNear(at(0, false))).toBe(false);
  });

  // Several rows, or a tall one, arrive with no scroll: the end moves,
  // the scroll position doesn't. The list keeps following and owes a
  // scroll on to the end, reading nothing meanwhile.
  it("keeps following while rows grow at the end, and owes the follow", () => {
    const grown = bottomAfter(FOLLOWING, at(600, true, 5000), "seen");
    expect(grown.following).toBe(true);
    expect(owesFollow(grown, at(600, true, 5000))).toBe(true);
    const there = bottomAfter(grown, at(0, true, 5600), "seen");
    expect(owesFollow(there, at(0, true, 5600))).toBe(false);
  });

  // Rows changing above the view (a page pruned, an image above): the
  // position moves, the end stays as far.
  it("keeps following when rows above change", () => {
    expect(bottomAfter(FOLLOWING, at(0, true, 4200), "seen").following).toBe(
      true,
    );
  });

  // Whether its scroll event has come yet or not: a commit between the
  // reader's scroll and its event must not pull them back.
  it("stops following when the reader scrolls away, even mid-follow", () => {
    const grown = bottomAfter(FOLLOWING, at(600, true, 5000), "seen");
    const up = bottomAfter(grown, at(1400, true, 4200), "seen");
    expect(up.following).toBe(false);
    expect(owesFollow(up, at(1400, true, 4200))).toBe(false);
    // Rows arriving after that do not bring it back.
    expect(bottomAfter(up, at(1800, true, 4200), "seen").following).toBe(false);
  });

  it("follows again on reaching the bottom, by any cause", () => {
    const away: Bottom = { following: false, gap: 900, top: 4100, away: 900 };
    expect(bottomAfter(away, at(500), "seen").following).toBe(false);
    expect(bottomAfter(away, at(40), "seen").following).toBe(true);
  });

  // The pill, or the reader's own send: following before the list is
  // there, whether or not its last rows are drawn yet.
  it("follows when sent to the end", () => {
    const away: Bottom = { following: false, gap: 900, top: 4100, away: 900 };
    expect(bottomAfter(away, at(900, false), "toEnd").following).toBe(true);
  });

  // A trackpad or the scrollbar: a pixel at a time, no one step past the
  // rounding, all the way out of the threshold. The first reading past it
  // is already not following, so the list never scrolls back to the end.
  it("stops following on a slow scroll away, at the threshold", () => {
    let state = FOLLOWING;
    for (let gap = 1; gap < NEAR_BOTTOM; gap++) {
      state = bottomAfter(state, at(gap), "seen");
      expect(state.following, `${gap}px up`).toBe(true);
      expect(owesFollow(state, at(gap)), `no follow ${gap}px up`).toBe(false);
    }
    state = bottomAfter(state, at(NEAR_BOTTOM), "seen");
    expect(state.following).toBe(false);
    expect(owesFollow(state, at(NEAR_BOTTOM))).toBe(false);
    state = bottomAfter(state, at(200), "seen");
    expect(state.following).toBe(false);
  });

  // Resting 60px up inside the threshold: nothing to scroll to, however
  // often the list reads again with nothing changed.
  it("owes nothing while resting inside the threshold", () => {
    let state = bottomAfter(FOLLOWING, at(60), "seen");
    for (let step = 0; step < 10; step++) {
      state = bottomAfter(state, at(60), "seen");
      expect(state.following).toBe(true);
      expect(owesFollow(state, at(60))).toBe(false);
    }
  });

  // The reader 60px up, then a preview grows the last row past the
  // threshold: content growing is not the reader moving, so the list
  // follows it to the end.
  it("follows content growing past the threshold when the reader is near", () => {
    const resting = bottomAfter(FOLLOWING, at(60), "seen");
    const grown = bottomAfter(resting, at(400, true, resting.top), "seen");
    expect(grown.following).toBe(true);
    expect(owesFollow(grown, at(400, true, resting.top))).toBe(true);
  });

  // The list's own scrolls come closer and rows changing above move the
  // position with the end: neither adds to the reader's movement.
  it("counts neither the list's own scroll nor rows above as moving away", () => {
    // Rows above shrink, a pixel at a time, far past the threshold.
    let state = FOLLOWING;
    for (let step = 1; step <= 300; step++) {
      state = bottomAfter(state, at(0, true, 5000 - step), "seen");
    }
    expect(state.following).toBe(true);
    expect(state.away).toBe(0);
    // A tall arrival, then the follow scroll part of the way.
    state = bottomAfter(state, at(900, true, 4700), "seen");
    state = bottomAfter(state, at(400, true, 5200), "seen");
    expect(state.following).toBe(true);
    expect(owesFollow(state, at(400, true, 5200))).toBe(true);
  });

  it("takes back movement down from the reader's tally", () => {
    let state = bottomAfter(FOLLOWING, at(100), "seen");
    state = bottomAfter(state, at(20), "seen");
    expect(state.away).toBe(20);
    // A row grows at the end past the threshold: still the reader's 20px.
    const grown = at(150, true, state.top);
    state = bottomAfter(state, grown, "seen");
    expect(state.following).toBe(true);
    expect(owesFollow(state, grown)).toBe(true);
  });

  // A landing on the New line or a linked message.
  it("follows after a landing on a row only when that is the bottom", () => {
    expect(bottomAfter(FOLLOWING, at(700), "toRow").following).toBe(false);
    expect(bottomAfter(FOLLOWING, at(30), "toRow").following).toBe(true);
  });
});

describe("telling the view's status", () => {
  const me = {};
  const other = {};
  const AT = { atBottom: true, atEnd: true };
  const AWAY = { atBottom: false, atEnd: false };

  it("tells when its own reading changed", () => {
    expect(
      shouldTell(AT, AWAY, { atBottom: false, atBottomBy: other }, me),
    ).toBe(true);
  });

  // A thread panel remounting on the same thread: the old view's close
  // cleared the status after the new list told it.
  it("tells again when the status was cleared under it", () => {
    expect(shouldTell(AT, AT, {}, me)).toBe(true);
    expect(
      shouldTell(AT, AT, { atBottom: false, atEnd: false, atBottomBy: me }, me),
    ).toBe(true);
  });

  it("stays quiet when the status already says so", () => {
    expect(
      shouldTell(AT, AT, { atBottom: true, atEnd: true, atBottomBy: me }, me),
    ).toBe(false);
  });

  // Two lists of one view (a voice room's chat between the panel and the
  // page): neither overrides the other on an unchanged reading.
  it("never overrides another list's value on an unchanged reading", () => {
    expect(
      shouldTell(
        AWAY,
        AWAY,
        { atBottom: true, atEnd: true, atBottomBy: other },
        me,
      ),
    ).toBe(false);
    expect(
      shouldTell(
        AT,
        AT,
        { atBottom: false, atEnd: false, atBottomBy: other },
        me,
      ),
    ).toBe(false);
  });

  // A tall arrival, measured before the scroll that follows it: still
  // following, not at the end, so it is shown read and not read yet.
  it("says following, not at the end, while a follow is on its way", () => {
    const said = saidOf(false, true);
    expect(said).toEqual({ atBottom: true, atEnd: false });
    expect(
      shouldTell(said, AT, { atBottom: true, atEnd: true, atBottomBy: me }, me),
    ).toBe(true);
  });

  it("says away when neither near nor following", () => {
    expect(saidOf(false, false)).toEqual(AWAY);
    expect(saidOf(true, false)).toEqual(AT);
  });
});
