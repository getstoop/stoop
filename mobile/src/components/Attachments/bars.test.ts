import { WAVEFORM_BARS } from "@stoop/core/clips";
import { describe, expect, it } from "vitest";
import { fewerBars, playerBars } from "./bars";

describe("a clip's bars on the phone", () => {
  it("draws fewer bars as the tallest of each share", () => {
    expect(fewerBars([0.1, 0.9, 0.4, 0.2], 2)).toEqual([0.9, 0.4]);
    expect(fewerBars([0.1, 0.2], 4)).toEqual([0.1, 0.2]);
    expect(fewerBars([], 32)).toEqual([]);
    expect(fewerBars(new Array(WAVEFORM_BARS).fill(0.5), 32)).toHaveLength(32);
  });

  it("draws as many in the timeline as fit beside the controls", () => {
    // The words' width in a row on a 390pt-wide phone.
    expect(playerBars(318)).toBe(39);
    expect(playerBars(480)).toBe(WAVEFORM_BARS);
    // Never so few that the clip's shape is lost, nor more than it has.
    expect(playerBars(200)).toBe(16);
    expect(playerBars(0)).toBe(16);
    expect(playerBars(2000)).toBe(WAVEFORM_BARS);
  });
});
