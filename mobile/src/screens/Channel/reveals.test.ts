import { describe, expect, it } from "vitest";
import { reveals } from "./reveals";

// Scrolled away from the newest message, with everything to "5" seen.
const away = { loaded: true, seenTo: "5", hasNewer: false, atEdge: false, holding: false };

describe("reveals", () => {
  it("is so for a message already seen, wherever the list is now", () => {
    expect(reveals("5", away)).toBe(true);
    expect(reveals("4", { ...away, hasNewer: true })).toBe(true);
  });

  it("is so for one still to land with the reader at the newest message", () => {
    expect(reveals("6", { ...away, atEdge: true })).toBe(true);
  });

  it("is so while the list is held at its edge, though it is off it just now", () => {
    expect(reveals("6", { ...away, holding: true })).toBe(true);
  });

  it("is not so with the reader scrolled away", () => {
    expect(reveals("6", away)).toBe(false);
  });

  it("is not so where the range stops short of the newest message, at its edge or held there", () => {
    expect(reveals("6", { ...away, hasNewer: true, atEdge: true, holding: true })).toBe(false);
  });

  it("is not so before the channel has loaded, even for a message seen", () => {
    expect(reveals("6", { ...away, loaded: false, atEdge: true, holding: true })).toBe(false);
    expect(reveals("5", { ...away, loaded: false })).toBe(false);
  });
});
