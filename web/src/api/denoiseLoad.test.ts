import { describe, expect, it } from "vitest";
import {
  FRAME_BUDGET_MS,
  isLate,
  isOverrun,
  LATE_SHARE,
  LOAD_WINDOW_FRAMES,
} from "./denoiseLoad";

describe("isLate", () => {
  it("is a frame that took longer than the sound it holds", () => {
    expect(isLate(0)).toBe(false);
    expect(isLate(FRAME_BUDGET_MS)).toBe(false);
    expect(isLate(FRAME_BUDGET_MS + 1)).toBe(true);
  });
});

describe("isOverrun", () => {
  const frames = LOAD_WINDOW_FRAMES;

  it("lets a window with no late frames pass", () => {
    expect(isOverrun({ frames, late: 0 })).toBe(false);
  });

  it("lets stray late frames pass", () => {
    expect(isOverrun({ frames, late: 5 })).toBe(false);
    expect(isOverrun({ frames, late: frames * LATE_SHARE - 1 })).toBe(false);
  });

  it("trips at the share and past it", () => {
    expect(isOverrun({ frames, late: frames * LATE_SHARE })).toBe(true);
    expect(isOverrun({ frames, late: frames })).toBe(true);
  });

  it("says nothing of a window with no frames", () => {
    expect(isOverrun({ frames: 0, late: 0 })).toBe(false);
  });
});
