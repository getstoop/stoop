import { type RefObject, useEffect } from "react";
import { isTypingTarget } from "../../../api/shortcuts";
import { onScrollbar, scrollsByKey, scrollsByWheel } from "./readerScroll";

// Tells when the reader scrolls the list by hand: the wheel, a finger, the
// scrollbar or a key. Not from the scroll event, which landings, arrivals
// and rows changing height raise too. Nothing is listened for without
// `onScroll`.
export function useReaderScroll(
  listRef: RefObject<HTMLDivElement | null>,
  onScroll: (() => void) | undefined,
) {
  useEffect(() => {
    const list = listRef.current;
    if (!list || !onScroll) return;
    // A press on a message leaves the focus on the page, and the keys then
    // scroll what was pressed: this list, or something else.
    let pressedHere = false;
    const wheel = (event: WheelEvent) => {
      if (scrollsByWheel(event)) onScroll();
    };
    const press = (event: PointerEvent) => {
      const { target } = event;
      pressedHere = target instanceof Node && list.contains(target);
      const offsetFromLeft = event.clientX - list.getBoundingClientRect().left;
      if (target === list && onScrollbar(offsetFromLeft, list)) onScroll();
    };
    const key = (event: KeyboardEvent) => {
      const { target } = event;
      if (!(target instanceof HTMLElement) || isTypingTarget(target)) return;
      const page = target === document.body;
      if (page ? !pressedHere : !list.contains(target)) return;
      if (scrollsByKey(event, page || target === list)) onScroll();
    };
    list.addEventListener("wheel", wheel, { passive: true });
    list.addEventListener("touchmove", onScroll, { passive: true });
    window.addEventListener("pointerdown", press, { capture: true });
    window.addEventListener("keydown", key);
    return () => {
      list.removeEventListener("wheel", wheel);
      list.removeEventListener("touchmove", onScroll);
      window.removeEventListener("pointerdown", press, { capture: true });
      window.removeEventListener("keydown", key);
    };
  }, [listRef, onScroll]);
}
