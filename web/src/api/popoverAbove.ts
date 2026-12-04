// Where a panel fixed to the viewport goes above the button that opens
// it (the voice controls' device menus and volume panel): centred over
// the button, no wider than the window allows, clear of its edges, and
// no taller than the room above the button, so a phone's short screen
// scrolls the panel rather than pushing it off the top.

// The width the voice controls' panels are drawn at where there is room.
export const PANEL_WIDTH = 340;

const EDGE = 8;
const GAP = 6;

export type PopoverBox = {
  left: number;
  bottom: number;
  width: number;
  maxHeight: number;
};

export function popoverAbove(
  anchor: Pick<DOMRect, "left" | "width" | "top">,
  width: number,
  viewport: { width: number; height: number },
): PopoverBox {
  const fit = Math.max(0, Math.min(width, viewport.width - 2 * EDGE));
  const left = Math.min(
    Math.max(EDGE, anchor.left + anchor.width / 2 - fit / 2),
    viewport.width - fit - EDGE,
  );
  return {
    left,
    bottom: viewport.height - anchor.top + GAP,
    width: fit,
    maxHeight: Math.max(0, anchor.top - GAP - EDGE),
  };
}
