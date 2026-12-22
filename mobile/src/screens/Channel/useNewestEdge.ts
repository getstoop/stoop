import { type RefObject, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { type FlatList, PixelRatio, Platform } from "react-native";
import { AT_LATEST } from "./markable";
import { broughtIntoView, edgeAt, edgeEvents, type Followed, followArrival, isAway, pagedUnseen } from "./newestEdge";

// The list's own follow of a row arriving at its edge
// (maintainVisibleContentPosition's autoscrollToTopThreshold): in points
// on iOS, in physical pixels on Android, where AT_LATEST alone covers
// only some 30 of the 80 points the screen counts as at the edge.
export const FOLLOW_THRESHOLD = Platform.OS === "android" ? Math.round(AT_LATEST * PixelRatio.get()) : AT_LATEST;

// Whether the list mounted as `mount` is scrolled away from its newest
// edge (newestEdge.ts): `events` for the list's scroll callbacks, and
// `atEdge` for a scroll to the edge the screen made itself (the jump
// back, a send), which may raise no event (one from where it already
// was) and is known all the same.
export function useNewestEdge(mount: string) {
  const [edge, setEdge] = useState(() => edgeAt(mount, 0));
  const scrolledTo = useCallback(
    (offset: number) =>
      setEdge((was) => {
        const next = edgeAt(mount, offset);
        return was.mount === next.mount && was.away === next.away ? was : next;
      }),
    [mount],
  );
  const events = useMemo(() => edgeEvents(scrolledTo), [scrolledTo]);
  const atEdge = useCallback(() => scrolledTo(0), [scrolledTo]);
  return { away: isAway(edge, mount), events, atEdge };
}

// A row arriving while the list is at its edge is followed there
// (followArrival): on Android the screen issues the scroll to the edge
// itself, since the platform's follow covers only part of the band; on
// iOS the platform's own slide does it, which a scroll from here would cut
// short. Says whether the newest row (`newest`, its id) may be read: from
// the render after the follow was issued. `paging` while the newest row
// may have come by a newer page, which is neither followed nor read
// until the reader has left the edge and come back (followArrival);
// `paged` while the newest row is such a page's (pagedUnseen).
export function useFollowArrivals<T>({
  list,
  mount,
  newest,
  away,
  paging = false,
  atEdge,
}: {
  list: RefObject<FlatList<T> | null>;
  mount: string;
  newest: string;
  away: boolean;
  paging?: boolean;
  atEdge: () => void;
}): { broughtIn: boolean; paged: boolean } {
  const [followed, setFollowed] = useState<Followed>({ mount: "", newest: "" });
  const latest = useRef(followed);
  useEffect(() => {
    const step = followArrival(latest.current, mount, newest, away, paging);
    if (step.follow && Platform.OS === "android") {
      list.current?.scrollToOffset({ offset: 0, animated: false });
      atEdge();
    }
    if (step.followed !== latest.current) {
      latest.current = step.followed;
      setFollowed(step.followed);
    }
  }, [list, mount, newest, away, paging, atEdge]);
  return { broughtIn: broughtIntoView(followed, mount, newest), paged: pagedUnseen(followed, mount, newest) };
}
