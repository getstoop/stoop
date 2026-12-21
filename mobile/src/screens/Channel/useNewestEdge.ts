import { useCallback, useMemo, useState } from "react";
import { edgeAt, edgeEvents, isAway } from "./newestEdge";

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
