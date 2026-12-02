import { describe, expect, it } from "vitest";
import { CENTRED, landingStep, rowPlacement } from "./landing";

// How far the row's top ends up below the list's top, by the arithmetic
// of the list's scrollToIndex on an upside-down list: the row's foot
// sits viewPosition * (viewport - height) + viewOffset above the list's.
const topOf = (height: number, viewport: number, head: number) => {
  const { viewPosition, viewOffset } = rowPlacement(height, viewport, head);
  const foot = viewPosition * (viewport - height) + viewOffset;
  return viewport - foot - height;
};

describe("rowPlacement", () => {
  it("puts a row that fits in the middle", () => {
    expect(rowPlacement(60, 800, 110)).toEqual(CENTRED);
    expect(rowPlacement(580, 800, 110)).toEqual(CENTRED);
  });

  it("puts a row whose top would go under the header by its top, under the header", () => {
    expect(rowPlacement(600, 800, 110)).not.toEqual(CENTRED);
    expect(topOf(600, 800, 110)).toBeCloseTo(110);
    expect(topOf(689, 800, 110)).toBeCloseTo(110);
  });

  it("keeps the top under the header for a row taller than the room, or the list", () => {
    expect(topOf(690, 800, 110)).toBeCloseTo(110);
    expect(topOf(800, 800, 110)).toBeCloseTo(110);
    expect(topOf(2400, 800, 110)).toBeCloseTo(110);
    expect(rowPlacement(2400, 800, 110).viewPosition).toBe(0);
  });

  it("never asks for a share outside the room", () => {
    for (const height of [581, 600, 650, 689]) {
      const { viewPosition } = rowPlacement(height, 800, 110);
      expect(viewPosition).toBeGreaterThanOrEqual(0);
      expect(viewPosition).toBeLessThanOrEqual(0.5);
    }
  });

  it("puts a row not laid out yet, or a list not measured yet, in the middle", () => {
    expect(rowPlacement(undefined, 800, 110)).toEqual(CENTRED);
    expect(rowPlacement(600, 0, 110)).toEqual(CENTRED);
  });
});

describe("landingStep", () => {
  it("places a row that is laid out, in a new list or an old one", () => {
    expect(landingStep(true, true)).toBe("place");
    expect(landingStep(true, false)).toBe("place");
  });

  it("waits for the row in a list just mounted on its page", () => {
    expect(landingStep(false, true)).toBe("wait");
  });

  it("scrolls near a row that an older list has not drawn", () => {
    expect(landingStep(false, false)).toBe("near");
  });
});
