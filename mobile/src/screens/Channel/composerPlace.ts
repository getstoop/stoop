// Where the composer stands over the foot of the screen, with the typing
// line (TypingLine) in its own room under it. That room is there whether
// or not anyone types, so the composer and the list's clearance never
// move for it.

// The typing line's height.
export const TYPING_LINE = 18;
// Between the line and the composer, and the least under the line on a
// screen with no inset.
const AIR = 4;
// Between the line and the keyboard.
const OVER_KEYS = 2;
// The tallest inset that is only a strip for a handle (an iPhone's home
// indicator). A taller one is Android's bar of buttons.
const HANDLE_STRIP = 34;

// How far the composer's foot is above the keyboard while that is up.
export const COMPOSER_OVER_KEYS = OVER_KEYS + TYPING_LINE + AIR;

// How far the line's foot and the composer's are above the screen's while
// the keyboard is down. A handle is drawn in the lower half of its strip,
// so the line starts just over that half; it stands clear of buttons.
export function composerPlace(insetBottom: number): { line: number; composer: number } {
  const clear = insetBottom > HANDLE_STRIP ? insetBottom : insetBottom / 2 + 1;
  const line = Math.max(clear, AIR);
  return { line, composer: line + TYPING_LINE + AIR };
}
