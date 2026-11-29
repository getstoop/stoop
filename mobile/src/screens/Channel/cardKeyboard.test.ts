import { describe, expect, it } from "vitest";
import { KEYBOARD_ASKS, KEYBOARD_SETTLE_MS, keyboardWasPutAway } from "./cardKeyboard";

const LAST_ASK = KEYBOARD_ASKS[KEYBOARD_ASKS.length - 1];

describe("a keyboard going under the composer's card", () => {
  it("closes the card when the keyboard had been up for it a while: the member put it away", () => {
    expect(keyboardWasPutAway(5000, 4800)).toBe(true);
    expect(keyboardWasPutAway(600, KEYBOARD_SETTLE_MS)).toBe(true);
  });

  // What a Pixel says after a Stop within half a second of the start:
  // the card back 230 ms after the keyboard began to go, "shown" 30 ms
  // on, "gone" 60 ms after that.
  it("is not the card's when it follows the keyboard's showing at once", () => {
    expect(keyboardWasPutAway(90, 60)).toBe(false);
    expect(keyboardWasPutAway(200, KEYBOARD_SETTLE_MS - 1)).toBe(false);
  });

  it("is not the card's when no keyboard has come up for it yet", () => {
    expect(keyboardWasPutAway(0, null)).toBe(false);
    expect(keyboardWasPutAway(120, null)).toBe(false);
    expect(keyboardWasPutAway(LAST_ASK, null)).toBe(false);
  });

  it("closes a card that never had a keyboard once it has stopped asking for one", () => {
    expect(keyboardWasPutAway(LAST_ASK + 1, null)).toBe(true);
  });

  it("asks again a few times, each later than the last", () => {
    expect(KEYBOARD_ASKS.length).toBeGreaterThan(1);
    expect([...KEYBOARD_ASKS].sort((one, other) => one - other)).toEqual([...KEYBOARD_ASKS]);
  });
});
