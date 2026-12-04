import { describe, expect, it } from "vitest";
import { popoverAbove } from "./popoverAbove";

const anchor = (left: number, top = 700) => ({ left, width: 24, top });

describe("popoverAbove", () => {
  it("centres the panel over its button, above it", () => {
    const box = popoverAbove(anchor(500), 340, { width: 1600, height: 800 });
    expect(box.left).toBe(500 + 12 - 170);
    expect(box.width).toBe(340);
    expect(box.bottom).toBe(800 - 700 + 6);
    expect(box.maxHeight).toBe(700 - 6 - 8);
  });

  it("keeps clear of the window's edges", () => {
    expect(
      popoverAbove(anchor(0), 340, { width: 1600, height: 800 }).left,
    ).toBe(8);
    expect(
      popoverAbove(anchor(1590), 340, { width: 1600, height: 800 }).left,
    ).toBe(1600 - 340 - 8);
  });

  it("narrows to fit a phone", () => {
    const box = popoverAbove(anchor(300), 340, { width: 320, height: 640 });
    expect(box.width).toBe(304);
    expect(box.left).toBe(8);
    const at360 = popoverAbove(anchor(200), 340, { width: 360, height: 640 });
    expect(at360.width).toBe(340);
    expect(at360.left).toBe(12);
  });
});
