// A voice clip's bars as the phone draws them, as plain arithmetic: the
// 64 a clip carries (core/clips) are more than a phone's row has room
// for, so fewer are drawn. Their heights are core/clipPlayer
// normaliseBars; ClipBars.tsx draws them.

// Bars as fewer bars, each the tallest of its share.
export function fewerBars(bars: readonly number[], count: number): number[] {
  if (bars.length <= count) return [...bars];
  return Array.from({ length: count }, (_, bar) => {
    const from = Math.floor((bar * bars.length) / count);
    const to = Math.max(from + 1, Math.floor(((bar + 1) * bars.length) / count));
    return Math.max(...bars.slice(from, to));
  });
}

// A bar's width, and the least it takes with the gap after it.
export const BAR_WIDTH = 2;
const BAR_PITCH = 3;
// What the player's row holds beside its bars: Play, the time, the
// speed and the gaps between.
const PLAYER_CHROME = 200;
const FEWEST = 16;
const MOST = 64;

// How many bars the timeline's player draws at this width: what fits
// beside its controls, worked out from the width it is given so the row
// needs no measuring.
export function playerBars(width: number): number {
  return Math.min(MOST, Math.max(FEWEST, Math.floor((width - PLAYER_CHROME) / BAR_PITCH)));
}
