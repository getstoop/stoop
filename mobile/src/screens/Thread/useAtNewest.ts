import { useCallback, useEffect, useReducer, useRef } from "react";
import { atNewest, edgeAfter, NOT_LANDED } from "./atNewest";

// How long the opening's landing waits for the list's scroll before it is
// taken as made: none comes when the list was there already (as the
// channel's useLanding waits).
const SETTLE_MS = 250;

// Whether the thread's list is at its newest edge, following new replies
// (atNewest.ts): `land` once the opening has landed, `onScroll` from the
// list's onScroll.
export function useAtNewest() {
  const [edge, tell] = useReducer(edgeAfter, NOT_LANDED);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const disarm = useCallback(() => {
    if (timer.current) clearTimeout(timer.current);
    timer.current = null;
  }, []);
  useEffect(() => disarm, [disarm]);

  const land = useCallback(
    (scrolls: boolean) => {
      disarm();
      tell({ type: "land", scrolls });
      if (scrolls) {
        timer.current = setTimeout(() => {
          timer.current = null;
          tell({ type: "settle" });
        }, SETTLE_MS);
      }
    },
    [disarm],
  );
  const onScroll = useCallback(
    (offset: number) => {
      disarm();
      tell({ type: "scrolled", offset });
    },
    [disarm],
  );

  return { atNewest: atNewest(edge), land, onScroll };
}
