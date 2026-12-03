import { type RefObject, useCallback, useRef } from "react";
import type { FlatList } from "react-native";
import { CENTRED, type Placement } from "./landing";

// A list's onScrollToIndexFailed, for a scroll to a row not measured yet:
// get near, then try again once drawn, for the same row, since a page or an
// arrival may have moved it meanwhile (a row gone meanwhile is nothing to
// land on). The second try puts the row where `placementOf` says, by its
// key (useRowPlacement), or in the middle.
export function useScrollRetry<Row extends { key: string }>(
  list: RefObject<FlatList<Row> | null>,
  rows: Row[],
  placementOf?: (key: string) => Placement,
) {
  // The latest rows, for the try after they may have shifted.
  const latest = useRef(rows);
  latest.current = rows;
  return useCallback(
    ({ index }: { index: number }) => {
      const key = latest.current[index]?.key;
      list.current?.scrollToOffset({ offset: index * 60, animated: false });
      setTimeout(() => {
        const again = latest.current.findIndex((row) => row.key === key);
        if (again < 0 || key === undefined) return;
        list.current?.scrollToIndex({ index: again, animated: false, ...(placementOf?.(key) ?? CENTRED) });
      }, 100);
    },
    [list, placementOf],
  );
}
