// Whether the list follows its end, and whether it is there: the pure
// half of the list's bottom (MessageList/index.tsx).
//
// Following is the list's intent: arrivals and rows growing at the end
// are scrolled to, and the pill hides. It starts on reaching the bottom
// or being sent there (a landing at the bottom, the pill, the reader's
// own send), and ends only when the reader moves away: the scroll
// position gone up and the end further off than at the last reading,
// whether its scroll event has arrived yet or not. Content growing at the
// end moves only the end; rows changing above move both, the end no
// further; the list's own scrolls only come closer. At the
// bottom is the truth the reads go by: within NEAR_BOTTOM of the end with
// the end's row drawn. While the list follows but is not there yet (rows
// arrived or grew, the follow still under way), nothing is read; it is
// read once the list arrives. The view's status hears both (saidOf).

// Within this of the end counts as at it.
export const NEAR_BOTTOM = 120;
// A scroll event this much further from the end is the reader moving
// away, not rounding.
const MOVED = 2;

export type Bottom = { following: boolean; gap: number; top: number };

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
  let following = bottom.following;
  if (cause === "toEnd" || near) following = true;
  else if (cause === "toRow") following = false;
  else if (reading.top < bottom.top - MOVED && reading.gap > bottom.gap + MOVED)
    following = false;
  return { following, gap: reading.gap, top: reading.top };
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
