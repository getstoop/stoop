import { describe, expect, it, vi } from "vitest";
import { clipSpeed, cycleClipSpeed, rateFor, subscribeClipSpeed } from "./clipSpeed";

// One module, one speed: the cases run in order on it.
describe("the speed voice clips play at", () => {
  it("starts at 1x", () => {
    expect(clipSpeed()).toBe(1);
  });

  it("cycles 1x, 1.5x, 2x and round again, telling its listeners", () => {
    const listener = vi.fn();
    const stop = subscribeClipSpeed(listener);
    expect(cycleClipSpeed()).toBe(1.5);
    expect(clipSpeed()).toBe(1.5);
    expect(cycleClipSpeed()).toBe(2);
    expect(listener).toHaveBeenCalledTimes(2);
    stop();
    expect(cycleClipSpeed()).toBe(1);
    expect(listener).toHaveBeenCalledTimes(2);
  });

  it("is a voice clip's rate and never another file's", () => {
    cycleClipSpeed();
    expect(rateFor(true)).toBe(1.5);
    expect(rateFor(false)).toBe(1);
  });
});
