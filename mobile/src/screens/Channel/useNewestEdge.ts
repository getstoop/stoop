import { useCallback, useState } from "react";
import { edgeAt, isAway } from "./newestEdge";

// Whether the list mounted as `mount` is scrolled away from its newest
// edge (newestEdge.ts), and what its onScroll reports to.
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
  return { away: isAway(edge, mount), scrolledTo };
}
