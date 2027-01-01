import { describe, expect, it } from "vitest";
import { COMPOSER_OVER_KEYS, composerPlace, TYPING_LINE } from "./composerPlace";

describe("composerPlace", () => {
  it("puts the line over an iPhone's home indicator and the composer over the line", () => {
    expect(composerPlace(34)).toEqual({ line: 18, composer: 40 });
  });

  it("puts the line over Android's gesture handle", () => {
    expect(composerPlace(24)).toEqual({ line: 13, composer: 35 });
  });

  it("keeps the line off the edge of a screen with no inset", () => {
    expect(composerPlace(0)).toEqual({ line: 4, composer: 26 });
  });

  it("stands the line clear of Android's bar of buttons", () => {
    expect(composerPlace(48)).toEqual({ line: 48, composer: 70 });
  });

  it("fits the line between the composer and the keyboard, as far from the composer as with it down", () => {
    const { line, composer } = composerPlace(34);
    const lineOverKeys = COMPOSER_OVER_KEYS - (composer - line);
    expect(COMPOSER_OVER_KEYS).toBe(24);
    expect(lineOverKeys).toBe(2);
    expect(lineOverKeys + TYPING_LINE).toBeLessThan(COMPOSER_OVER_KEYS);
  });
});
