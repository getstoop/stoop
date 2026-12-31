import { describe, expect, it } from "vitest";
import { isTap, TAP_SLOP } from "./tap";

describe("isTap", () => {
  it("is a tap where the finger came down, and a little to either side", () => {
    expect(isTap(120, 120)).toBe(true);
    expect(isTap(120, 120 + TAP_SLOP)).toBe(true);
    expect(isTap(120, 120 - TAP_SLOP)).toBe(true);
  });

  it("is a swipe further across, either way", () => {
    expect(isTap(120, 120 + TAP_SLOP + 1)).toBe(false);
    expect(isTap(120, 120 - TAP_SLOP - 1)).toBe(false);
    expect(isTap(300, 40)).toBe(false);
  });

  it("is a tap when the press is not a touch", () => {
    expect(isTap(null, 120)).toBe(true);
    expect(isTap(null, undefined)).toBe(true);
    // A touch that went elsewhere, then a screen reader's click.
    expect(isTap(300, undefined)).toBe(true);
  });
});
