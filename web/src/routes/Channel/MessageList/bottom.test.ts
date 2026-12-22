import { describe, expect, it } from "vitest";
import {
  type Bottom,
  bottomAfter,
  isNear,
  NEAR_BOTTOM,
  owesFollow,
  saidOf,
  shouldTell,
} from "./bottom";

// A list 5000px tall: `gap` from the end, scrolled to `top`.
const at = (gap: number, footShown = true, top = 5000 - gap) => ({
  gap,
  top,
  footShown,
});
const FOLLOWING: Bottom = { following: true, gap: 0, top: 5000 };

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
    const away: Bottom = { following: false, gap: 900, top: 4100 };
    expect(bottomAfter(away, at(500), "seen").following).toBe(false);
    expect(bottomAfter(away, at(40), "seen").following).toBe(true);
  });

  // The pill, or the reader's own send: following before the list is
  // there, whether or not its last rows are drawn yet.
  it("follows when sent to the end", () => {
    const away: Bottom = { following: false, gap: 900, top: 4100 };
    expect(bottomAfter(away, at(900, false), "toEnd").following).toBe(true);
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
