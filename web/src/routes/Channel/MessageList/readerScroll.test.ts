import { describe, expect, it } from "vitest";
import { onScrollbar, scrollsByKey } from "./readerScroll";

const plain = {
  altKey: false,
  ctrlKey: false,
  metaKey: false,
  shiftKey: false,
};

describe("onScrollbar", () => {
  const list = { clientWidth: 600 };

  it("is so past the client width", () => {
    expect(onScrollbar(600, list)).toBe(true);
    expect(onScrollbar(610, list)).toBe(true);
  });

  it("is not so on the blank space under the rows", () => {
    expect(onScrollbar(0, list)).toBe(false);
    expect(onScrollbar(599, list)).toBe(false);
  });
});

describe("scrollsByKey", () => {
  it("is so for the keys that scroll", () => {
    for (const key of ["ArrowUp", "ArrowDown", "PageUp", "PageDown"])
      expect(scrollsByKey({ ...plain, key }, false)).toBe(true);
    expect(scrollsByKey({ ...plain, key: "End" }, true)).toBe(true);
    expect(scrollsByKey({ ...plain, key: "a" }, true)).toBe(false);
  });

  it("takes Space only where it presses nothing", () => {
    expect(scrollsByKey({ ...plain, key: " " }, true)).toBe(true);
    expect(scrollsByKey({ ...plain, key: " " }, false)).toBe(false);
  });

  it("leaves a key with a modifier to its shortcut", () => {
    const callVolume = { ...plain, ctrlKey: true, shiftKey: true };
    expect(scrollsByKey({ ...callVolume, key: "ArrowUp" }, true)).toBe(false);
    for (const modifier of ["altKey", "ctrlKey", "metaKey", "shiftKey"])
      expect(
        scrollsByKey({ ...plain, [modifier]: true, key: "ArrowDown" }, true),
      ).toBe(false);
  });
});
