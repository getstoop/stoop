import { describe, expect, it } from "vitest";
import { readingPlace } from "./readingPlace";

// A timeline 400px tall at y=100, its rows given as [id, top, bottom].
function root(
  scroll: { top: number; height: number },
  rows: [string, number, number][],
) {
  const list = {
    scrollTop: scroll.top,
    scrollHeight: scroll.height,
    clientHeight: 400,
    getBoundingClientRect: () => ({ top: 100, height: 400 }),
    querySelectorAll: () =>
      rows.map(([id, top, bottom]) => ({
        id: `msg-${id}`,
        getBoundingClientRect: () => ({ top, bottom }),
      })),
  };
  return { querySelector: () => list } as unknown as ParentNode;
}

describe("readingPlace", () => {
  const rows: [string, number, number][] = [
    ["a", 100, 250],
    ["b", 250, 320],
    ["c", 320, 500],
  ];

  it("names the message at the middle of a timeline scrolled back", () => {
    expect(readingPlace(root({ top: 0, height: 2000 }, rows))).toBe("b");
  });

  it("names the message below a divider at the middle", () => {
    const divided: [string, number, number][] = [
      ["a", 100, 280],
      ["b", 320, 420],
    ];
    expect(readingPlace(root({ top: 0, height: 2000 }, divided))).toBe("b");
  });

  it("names the last message above when none is below the middle", () => {
    const short: [string, number, number][] = [["a", 100, 200]];
    expect(readingPlace(root({ top: 0, height: 2000 }, short))).toBe("a");
  });

  it("names nothing at the newest", () => {
    expect(readingPlace(root({ top: 1550, height: 2000 }, rows))).toBe(
      undefined,
    );
  });

  it("names nothing without a timeline", () => {
    const empty = { querySelector: () => null } as unknown as ParentNode;
    expect(readingPlace(empty)).toBe(undefined);
  });
});
