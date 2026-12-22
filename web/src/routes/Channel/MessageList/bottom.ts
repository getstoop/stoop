// Whether the list follows its end, and whether it is there: the pure
// half of the list's bottom (MessageList/index.tsx).
//
// Following is the list's intent: arrivals and rows growing at the end
// are scrolled to, and the pill hides. It starts on reaching the bottom
// or being sent there (a landing at the bottom, the pill, the reader's
// own send), and ends only when the reader moves away. The reader's own
// scroll is the one change that takes the position up and the end
// further off by the same amount: content growing at the end moves only
// the end, rows changing above move the position and the end with it
// (the end no further), and the list's own scrolls only come closer. So
// each reading adds what the reader moved up since the last one, less
// what they moved down, to `away`, which the list's own scroll to the
// end sets back to nothing; following ends once that reaches the
// threshold, however slowly it got there (a trackpad, the scrollbar, a
// pixel at a time), so the first reading past it is already not
// following and the list never scrolls back down to the end under the
// reader. Inside the threshold the list scrolls nowhere on its own
// between arrivals: a reader resting 60px up stays there. One quick
// step up and away also ends it, whether its scroll event has arrived
// yet or not, so a reader scrolling up while a tall arrival's follow is
// still under way is not pulled back. At the bottom is the truth the
// reads go by: within NEAR_BOTTOM of the end with the end's row drawn.
// While the list follows but is not there yet (rows arrived or grew, the
// follow still under way), nothing is read; it is read once the list
// arrives. The view's status hears both (saidOf).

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
