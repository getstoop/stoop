// Whether the list follows its end, and whether it is there: the pure
// half of the list's bottom (MessageList/index.tsx). The rule is in
// docs/architecture/web.md → The message list.
//
// `away` is a tally, not one reading against the last: the reader's own
// scroll is the one change that takes the position up and the end
// further off by the same amount, so adding it up catches a reader
// leaving a pixel at a time, which no two readings show.

// Within this of the end counts as at it.
export const NEAR_BOTTOM = 120;
// A scroll event this much further from the end is the reader moving
// away, not rounding.
const MOVED = 2;

// `away`: how far the reader's own scrolling has taken the list up since
// the list was last sent to its end.
export type Bottom = {
  following: boolean;
  gap: number;
  top: number;
  away: number;
};

// Where the list stands just after it scrolled itself to its end.
export const sentToEnd = (reading: Pick<Reading, "gap" | "top">): Bottom => ({
  following: true,
  gap: reading.gap,
  top: reading.top,
  away: 0,
});

// Where the list is: how far its scroll is from the end, its scroll
// position, and whether the end's row (the foot) is in the DOM.
export type Reading = { gap: number; top: number; footShown: boolean };

// What gave the reading: the list as it stands (a scroll event, a change
// of rows or sizes), a scroll the list made to the end, or a landing on a
// row, after which the list follows only if it is at the bottom.
export type Cause = "seen" | "toEnd" | "toRow";

export const isNear = (reading: Reading): boolean =>
  reading.footShown && reading.gap < NEAR_BOTTOM;

export function bottomAfter(
  bottom: Bottom,
  reading: Reading,
  cause: Cause,
): Bottom {
  const near = isNear(reading);
  // The reader's own movement since the last reading: up and the end
  // further off by as much (or down and nearer), whatever else changed.
  const up = Math.min(bottom.top - reading.top, reading.gap - bottom.gap);
  const down = Math.min(reading.top - bottom.top, bottom.gap - reading.gap);
  let away = Math.max(0, bottom.away + Math.max(0, up) - Math.max(0, down));
  let following = bottom.following;
  if (cause === "toEnd") {
    following = true;
    away = 0;
  } else if (near) {
    // Back within the threshold from further off: the gap is all the
    // reader's to take back.
    if (!following) away = reading.gap;
    following = true;
  } else if (cause === "toRow") following = false;
  else if (away >= NEAR_BOTTOM - MOVED || up > MOVED) following = false;
  if (!following) away = reading.gap;
  return { following, gap: reading.gap, top: reading.top, away };
}

// Whether the list should scroll on to its end now: it follows and is
// not there yet.
export const owesFollow = (bottom: Bottom, reading: Reading): boolean =>
  bottom.following && !isNear(reading);

// What a list tells the view's status (setAtBottom): whether it follows
// its end, a follow scroll still on its way there included, and whether
// it is at the end now. The reads wait for the end; an arrival is shown
// read while the list follows, so a tall one, measured before the scroll
// that follows it, is not taken for the reader leaving.
export type Said = { atBottom: boolean; atEnd: boolean };

export const saidOf = (near: boolean, followingOn: boolean): Said => ({
  atBottom: near || followingOn,
  atEnd: near,
});

// Whether a list tells the view's status where it is (setAtBottom): when
// its own reading changed since it last told, or the status says
// otherwise while nobody else holds it (it was cleared, or this list
// holds it). A list never overrides another list's value on its own
// unchanged reading, so two lists of one view do not take turns; and a
// cleared status is told again at once by a list that knows.
export function shouldTell(
  said: Said,
  told: Said | undefined,
  status: { atBottom?: boolean; atEnd?: boolean; atBottomBy?: object },
  me: object,
): boolean {
  if (told?.atBottom !== said.atBottom || told.atEnd !== said.atEnd)
    return true;
  const free = status.atBottomBy === undefined || status.atBottomBy === me;
  return (
    free && (status.atBottom !== said.atBottom || status.atEnd !== said.atEnd)
  );
}
