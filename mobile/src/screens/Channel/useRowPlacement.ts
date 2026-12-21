import { useMemo, useRef } from "react";
import type { LayoutChangeEvent } from "react-native";
import type { RowCellWatch } from "../../components/rowCells";
import { type Placement, rowPlacement } from "./landing";

// Where a message list puts a row it scrolls to (landing.ts rowPlacement):
// the rows it has drawn, by key, with their heights as its cells report
// them (RowCell, through `cells`), and the list's own height
// (`onListLayout`). `head` is how far down the header over the list
// reaches. `onLaidOut` hears of each row as it is laid out, and of the
// list's height, for a landing that waits on one (useLanding) and an
// opening deciding where it lands (openingEdge.ts).
export function useRowPlacement(head: number, onLaidOut?: () => void) {
  const heights = useRef(new Map<string, number>()).current;
  const viewport = useRef(0);
  const clearance = useRef(head);
  clearance.current = head;
  const heard = useRef(onLaidOut);
  heard.current = onLaidOut;
  return useMemo(() => {
    const cells: RowCellWatch = {
      laidOut(key, height) {
        heights.set(key, height);
        heard.current?.();
      },
      gone(key) {
        heights.delete(key);
      },
    };
    return {
      cells,
      onListLayout(event: LayoutChangeEvent) {
        viewport.current = event.nativeEvent.layout.height;
        heard.current?.();
      },
      // Whether the row is drawn and the list measured, so that a scroll
      // to it goes where rowPlacement says.
      laidOut: (key: string) => heights.has(key) && viewport.current > 0,
      // A row's height as laid out, undefined while it isn't; and the
      // list's, 0 until measured (openingEdge.ts).
      heightOf: (key: string): number | undefined => heights.get(key),
      viewport: (): number => viewport.current,
      placementOf: (key: string): Placement => rowPlacement(heights.get(key), viewport.current, clearance.current),
    };
  }, [heights]);
}
