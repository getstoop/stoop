// A voice clip's player as both apps work it out: how tall each bar is
// drawn, where a press or a key seeks to, the speeds, and the words for
// the time. Nothing here touches an audio element.

import { clipLength, clock } from "./clips";

// ---- Bars ----

// The least a bar is drawn at, as a share of the full height: silence
// still shows a line.
export const BAR_FLOOR = 0.1;

// The least a clip's loudest bar counts as, of 255: a quarter of full
// scale. A clip quieter than that throughout is drawn low, not stretched
// to full height as if it were loud.
export const PEAK_FLOOR = 64;

// A clip's loudness bytes as bar heights, 0..1, scaled to the clip's own
// loudest bar: the bytes are stored as measured, so a quiet recording
// would otherwise draw flat. A near-silent one is scaled to PEAK_FLOOR
// instead, so a room's noise does not draw as speech.
export function normaliseBars(waveform: ArrayLike<number>): number[] {
  let peak = PEAK_FLOOR;
  for (let bar = 0; bar < waveform.length; bar++) {
    if (waveform[bar] > peak) peak = waveform[bar];
  }
  return Array.from(waveform, (level) => Math.max(BAR_FLOOR, level / peak));
}

// How many of the bars, from the left, are behind the playhead.
export function playedBars(progress: number, bars: number): number {
  return Math.round(Math.min(1, Math.max(0, progress)) * bars);
}

// ---- Time ----

// A length an audio element reports, in seconds: 0 while it is unknown
// (NaN) or unbounded (Infinity, a file with no length in its header).
export function knownSeconds(value: number): number {
  return Number.isFinite(value) && value > 0 ? value : 0;
}

// The clip's length in seconds: what its attachment says, else what the
// player has found out, else 0.
export function clipSeconds(durationMs: number, playerSeconds: number): number {
  return durationMs > 0 ? durationMs / 1000 : knownSeconds(playerSeconds);
}

// How far through, 0..1; 0 while the length is unknown.
export function clipProgress(current: number, total: number): number {
  if (total <= 0) return 0;
  return Math.min(1, Math.max(0, knownSeconds(current) / total));
}

// "0:15 / 0:42"; the elapsed time alone while the length is unknown. The
// length is worded as clipLength words it everywhere else, and the
// elapsed time never passes it.
export function clipTimes(current: number, total: number): string {
  const elapsed = Math.floor(knownSeconds(current));
  const length = clipLength(total * 1000);
  if (!length) return clock(elapsed);
  const whole = Math.max(Math.floor(total + 0.5), 1);
  return `${clock(Math.min(elapsed, whole))} / ${length}`;
}

// The same for a screen reader's slider: "15 seconds of 42".
export function clipTimeWords(current: number, total: number): string {
  const elapsed = Math.floor(knownSeconds(current));
  if (total <= 0) return `${elapsed} seconds`;
  const whole = Math.max(Math.floor(total + 0.5), 1);
  return `${Math.min(elapsed, whole)} seconds of ${whole}`;
}

// ---- Seeking ----

// A press at x on a track that starts at left and is width wide, as a
// share of the clip, 0..1.
export function seekShare(x: number, left: number, width: number): number {
  if (width <= 0) return 0;
  return Math.min(1, Math.max(0, (x - left) / width));
}

// The arrow keys move this far.
export const SEEK_STEP_SECONDS = 5;

// Where a key pressed on the slider seeks to, in seconds; null for a key
// that is not the slider's, and for any key while the length is unknown.
export function seekByKey(
  key: string,
  current: number,
  total: number,
): number | null {
  if (total <= 0) return null;
  const clamp = (seconds: number) => Math.min(total, Math.max(0, seconds));
  switch (key) {
    case "ArrowLeft":
    case "ArrowDown":
      return clamp(current - SEEK_STEP_SECONDS);
    case "ArrowRight":
    case "ArrowUp":
      return clamp(current + SEEK_STEP_SECONDS);
    case "Home":
      return 0;
    case "End":
      return total;
    default:
      return null;
  }
}

// ---- Speed ----

export const CLIP_SPEEDS: readonly number[] = [1, 1.5, 2];

// The speed after this one, round again to the first; a speed that is
// not one of them starts over.
export function nextSpeed(speed: number): number {
  return CLIP_SPEEDS[(CLIP_SPEEDS.indexOf(speed) + 1) % CLIP_SPEEDS.length];
}

// "1.5x"
export function speedLabel(speed: number): string {
  return `${speed}x`;
}

// "Playback speed, 1.5 times"
export function speedWords(speed: number): string {
  return `Playback speed, ${speed} times`;
}
