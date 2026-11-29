import { describe, expect, it } from "vitest";
import {
  BAR_FLOOR,
  clipProgress,
  clipSeconds,
  clipTimes,
  clipTimeWords,
  knownSeconds,
  nextSpeed,
  normaliseBars,
  PEAK_FLOOR,
  playedBars,
  seekByKey,
  seekShare,
  speedLabel,
  speedWords,
} from "./clipPlayer";

describe("normaliseBars", () => {
  it("scales to the clip's own loudest bar", () => {
    expect(normaliseBars(Uint8Array.of(80, 160, 40))).toEqual([0.5, 1, 0.25]);
    // Exactly at the peak's floor is still the clip's own peak.
    expect(normaliseBars(Uint8Array.of(PEAK_FLOOR, 32))).toEqual([1, 0.5]);
  });

  it("draws a near-silent clip low, against a quarter of full scale", () => {
    expect(normaliseBars(Uint8Array.of(16, 32, 45))).toEqual([
      16 / PEAK_FLOOR,
      32 / PEAK_FLOOR,
      45 / PEAK_FLOOR,
    ]);
    expect(Math.max(...normaliseBars(Uint8Array.of(8, 12, 10)))).toBeLessThan(
      0.2,
    );
  });

  it("keeps a quiet bar at the floor", () => {
    expect(normaliseBars(Uint8Array.of(0, 1, 200))).toEqual([
      BAR_FLOOR,
      BAR_FLOOR,
      1,
    ]);
  });

  it("draws silence as a line", () => {
    expect(normaliseBars(new Uint8Array(3))).toEqual([
      BAR_FLOOR,
      BAR_FLOOR,
      BAR_FLOOR,
    ]);
  });

  it("has no bars for no waveform", () => {
    expect(normaliseBars(new Uint8Array(0))).toEqual([]);
  });
});

describe("playedBars", () => {
  it("counts the bars behind the playhead", () => {
    expect(playedBars(0, 64)).toBe(0);
    expect(playedBars(0.5, 64)).toBe(32);
    expect(playedBars(1, 64)).toBe(64);
  });

  it("stays within the bars", () => {
    expect(playedBars(-1, 64)).toBe(0);
    expect(playedBars(3, 64)).toBe(64);
  });
});

describe("clip time", () => {
  it("takes an unknown or unbounded length as none", () => {
    expect(knownSeconds(Number.NaN)).toBe(0);
    expect(knownSeconds(Number.POSITIVE_INFINITY)).toBe(0);
    expect(knownSeconds(-1)).toBe(0);
    expect(knownSeconds(12.5)).toBe(12.5);
  });

  it("prefers the attachment's length to the player's", () => {
    expect(clipSeconds(42_000, 41.2)).toBe(42);
    expect(clipSeconds(0, 41.2)).toBe(41.2);
    expect(clipSeconds(0, Number.POSITIVE_INFINITY)).toBe(0);
    expect(clipSeconds(0, Number.NaN)).toBe(0);
  });

  it("works out how far through", () => {
    expect(clipProgress(21, 42)).toBe(0.5);
    expect(clipProgress(50, 42)).toBe(1);
    expect(clipProgress(5, 0)).toBe(0);
    expect(clipProgress(Number.NaN, 42)).toBe(0);
  });

  it("words elapsed and total", () => {
    expect(clipTimes(15.9, 42)).toBe("0:15 / 0:42");
    expect(clipTimes(0, 64.4)).toBe("0:00 / 1:04");
  });

  it("never shows more elapsed than the length", () => {
    expect(clipTimes(42.4, 41.6)).toBe("0:42 / 0:42");
    expect(clipTimes(3, 0.2)).toBe("0:01 / 0:01");
  });

  it("shows the elapsed time alone while the length is unknown", () => {
    expect(clipTimes(15, 0)).toBe("0:15");
    expect(clipTimes(Number.NaN, 0)).toBe("0:00");
  });

  it("words the slider's value", () => {
    expect(clipTimeWords(15.2, 42)).toBe("15 seconds of 42");
    expect(clipTimeWords(15.2, 0)).toBe("15 seconds");
  });
});

describe("seeking", () => {
  it("turns a press into a share of the clip", () => {
    expect(seekShare(150, 100, 200)).toBe(0.25);
    expect(seekShare(50, 100, 200)).toBe(0);
    expect(seekShare(400, 100, 200)).toBe(1);
    expect(seekShare(150, 100, 0)).toBe(0);
  });

  it("steps five seconds with the arrows, within the clip", () => {
    expect(seekByKey("ArrowRight", 10, 42)).toBe(15);
    expect(seekByKey("ArrowLeft", 10, 42)).toBe(5);
    expect(seekByKey("ArrowLeft", 2, 42)).toBe(0);
    expect(seekByKey("ArrowRight", 40, 42)).toBe(42);
  });

  it("jumps to either end", () => {
    expect(seekByKey("Home", 10, 42)).toBe(0);
    expect(seekByKey("End", 10, 42)).toBe(42);
  });

  it("does nothing while the length is unknown", () => {
    expect(seekByKey("Home", 3, 0)).toBeNull();
    expect(seekByKey("End", 3, 0)).toBeNull();
    expect(seekByKey("ArrowRight", 3, 0)).toBeNull();
  });

  it("leaves other keys alone", () => {
    expect(seekByKey("Tab", 10, 42)).toBeNull();
    expect(seekByKey(" ", 10, 42)).toBeNull();
  });
});

describe("speed", () => {
  it("cycles 1, 1.5, 2 and round again", () => {
    expect(nextSpeed(1)).toBe(1.5);
    expect(nextSpeed(1.5)).toBe(2);
    expect(nextSpeed(2)).toBe(1);
  });

  it("starts over from a speed it does not know", () => {
    expect(nextSpeed(3)).toBe(1);
  });

  it("words the button", () => {
    expect(speedLabel(1.5)).toBe("1.5x");
    expect(speedWords(1.5)).toBe("Playback speed, 1.5 times");
    expect(speedWords(1)).toBe("Playback speed, 1 times");
  });
});
