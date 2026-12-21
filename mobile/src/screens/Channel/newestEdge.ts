import { atNewestEdge } from "./markable";

// Where an upside-down list is, as its last scroll event said: further
// from its newest edge than it follows a row from (`away`), or not. Held
// with the list it was said of (`mount`): a list mounted afresh starts at
// its newest edge, with no scroll event yet, so it is not away. Nothing
// else goes into it, so a list at its newest edge is never away.
export type Edge = { mount: string; away: boolean };

export const edgeAt = (mount: string, offset: number): Edge => ({ mount, away: !atNewestEdge(offset) });

export const isAway = (edge: Edge, mount: string): boolean => edge.mount === mount && edge.away;

// What a list's scroll callbacks carry.
type OffsetEvent = { nativeEvent: { contentOffset: { y: number } } };

// The list's callbacks that report where it is: every scroll frame, and
// where it comes to rest after a drag or a fling, since a throttled frame
// can be dropped for good (Android) and the last one may be the one back
// at the edge.
export function edgeEvents(scrolledTo: (offset: number) => void) {
  const report = (event: OffsetEvent) => scrolledTo(event.nativeEvent.contentOffset.y);
  return { onScroll: report, onScrollEndDrag: report, onMomentumScrollEnd: report };
}

// The newest row the list has brought to its edge itself: on an arrival
// while the list is at its edge, the screen scrolls there (Android's
// maintainVisibleContentPosition does not reliably), and the row is read
// only once it has. Held with the list it was said of: the first row a
// list shows (its opening, a replaced range, an empty one's first
// message) is where the list already is.
export type Followed = { mount: string; newest: string };

export function followArrival(
  was: Followed,
  mount: string,
  newest: string,
  away: boolean,
): { followed: Followed; scroll: boolean } {
  if (!newest || (was.mount === mount && was.newest === newest)) return { followed: was, scroll: false };
  if (was.mount !== mount || !was.newest) return { followed: { mount, newest }, scroll: false };
  if (away) return { followed: was, scroll: false };
  return { followed: { mount, newest }, scroll: true };
}

// Whether the newest row is where the list is, so it may be read: the
// first a list shows, or one it has followed to its edge.
export const broughtIntoView = (was: Followed, mount: string, newest: string): boolean =>
  was.mount !== mount || !was.newest || was.newest === newest;
