// When a list whose range stops short of the newest message asks for the
// page beyond its newest edge: as the reader scrolls toward that edge, and
// not for having landed near it. A page that passes the reader's marker
// marks the channel read (readPass), so where the reader landed on an old
// message, one that loaded with nobody scrolling could read the channel
// unprompted.
//
// The list's own ask (onStartReached) can't be left to it after a landing.
// It comes once for the length the list has, while the landing is still
// owed, when it is refused (channelEngine retryNewer), and is not repeated
// within half a screen of the edge, where a landing can end; and it comes
// again when an older page changes the length, with nobody scrolling. So
// from a landing on it is held, until the list has moved toward the
// newest from where it landed, and is made then if the edge is near.
//
// Offsets are the upside-down list's: 0 at its newest edge.

// How far counts as having moved, or as at the edge: more than the
// composer's height settling moves the rows.
const SLACK = 16;
// How near the edge the list asks from, as a share of its height.
export const NEAR = 0.5;

export function createNewerAsk(ask: () => void) {
  let offset = 0;
  let height = 0;
  // Where the last landing ended, while the reader has not moved on.
  let landedAt: number | null = null;

  // A landing at the very edge leaves nowhere to scroll: it asks at once.
  const check = () => {
    if (landedAt === null || (offset > SLACK && offset >= landedAt - SLACK)) return;
    landedAt = null;
    if (offset <= Math.max(SLACK, NEAR * height)) ask();
  };

  return {
    scrolled(toOffset: number, listHeight: number) {
      offset = toOffset;
      height = listHeight;
      check();
    },
    landed() {
      landedAt = offset;
      check();
    },
    // The list's own ask.
    reached() {
      if (landedAt === null) ask();
    },
  };
}
