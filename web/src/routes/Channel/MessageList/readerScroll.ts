// What in the reader's input scrolls a list by hand (useReaderScroll).

const SCROLL_KEYS = new Set([
  "ArrowUp",
  "ArrowDown",
  "PageUp",
  "PageDown",
  "Home",
  "End",
]);

// Whether a press at `x` from the list's left edge is on its scrollbar,
// which sits past its client width, and not on the blank space under a
// short list's rows.
export const onScrollbar = (x: number, list: { clientWidth: number }) =>
  x >= list.clientWidth;

// Whether a key pressed with the focus there scrolls the list: in a row, or
// on the page or the list itself (`bare`). Space on a button in a row
// presses it, and with a modifier a key is a shortcut.
export function scrollsByKey(
  press: {
    key: string;
    altKey: boolean;
    ctrlKey: boolean;
    metaKey: boolean;
    shiftKey: boolean;
  },
  bare: boolean,
): boolean {
  if (press.altKey || press.ctrlKey || press.metaKey || press.shiftKey)
    return false;
  return SCROLL_KEYS.has(press.key) || (bare && press.key === " ");
}
