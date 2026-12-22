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

// The newest row the list has followed to its edge: on an arrival while
// the list is at its edge (`follow`), Android's screen issues the scroll
// there itself (its maintainVisibleContentPosition misses most of the
// band) and iOS's list slides there on its own; either way the row is read
// from the render after the follow was issued, not once the scroll has
// happened. Held with the list it was said of: the first row a list shows
// (its opening, a replaced range, an empty one's first message) is where
// the list already is.
//
// A newer page is not an arrival (`paging`: the range stopped short of
// the newest message, the render that brought the last page included).
// Its rows land beyond the edge the reader is at, and the scroll event
// that says so comes after the render, so `away` is not yet true:
// following would skip the page, land at the next edge and ask for the
// page after, to the newest and a read of it all. They are noted as
// `paged` and neither followed nor read until the reader has been away
// and come back to the edge, or a message arrives after them with the
// list at its edge.
export type Followed = { mount: string; newest: string; paged?: { newest: string; left: boolean } };

export function followArrival(
  was: Followed,
  mount: string,
  newest: string,
  away: boolean,
  paging = false,
): { followed: Followed; follow: boolean } {
  if (!newest || (was.mount === mount && was.newest === newest)) return { followed: was, follow: false };
  if (was.mount !== mount || !was.newest) return { followed: { mount, newest }, follow: false };
  if (paging || was.paged) {
    const left = (was.paged?.left ?? false) || (away && !paging);
    const arrival = !paging && !!was.paged && was.paged.newest !== newest;
    if ((left || arrival) && !away && !paging) return { followed: { mount, newest }, follow: true };
    if (was.paged?.newest === newest && was.paged.left === left) return { followed: was, follow: false };
    return { followed: { ...was, paged: { newest, left } }, follow: false };
  }
  if (away) return { followed: was, follow: false };
  return { followed: { mount, newest }, follow: true };
}

// Whether the newest row is a newer page's, still waiting beyond the
// edge the list was at, neither followed nor read (`paged`). Android's
// platform follow is kept off the while (Channel/index.tsx): its
// keeping of the rows in view for the page can run after the render
// that turns the follow back on, and it then scrolls to the edge when
// the list was within the follow's reach before the page, as it was
// when the last page landed: over the unseen page, to a read of it.
// Not in the render that brings a message after the
// page: at the edge the platform's follow takes the list to it, as it
// does any arrival.
export const pagedUnseen = (was: Followed, mount: string, newest: string): boolean =>
  was.mount === mount && was.paged?.newest === newest;

// Whether the newest row may be read: the first a list shows, or one
// whose follow to the edge has been issued.
export const broughtIntoView = (was: Followed, mount: string, newest: string): boolean =>
  was.mount !== mount || !was.newest || was.newest === newest;
