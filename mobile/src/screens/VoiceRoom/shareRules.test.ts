import { describe, expect, it } from "vitest";
import type { Picture } from "../../call/video";
import { clamp, fitted, panLimit, shareBehindTile, shareLabel, shareOnTop, zoomAbout } from "./shareRules";

const picture = (userId: string, source: Picture["source"]): Picture => ({ userId, source, track: {} });

describe("shares on the Stage", () => {
  it("has none on top while nobody shares", () => {
    expect(shareOnTop([])).toBeUndefined();
    expect(shareOnTop([picture("priya", "camera")])).toBeUndefined();
  });

  it("puts the newest share on top", () => {
    const first = picture("priya", "screen");
    const second = picture("theo", "screen");
    expect(shareOnTop([first, picture("priya", "camera")])).toBe(first);
    expect(shareOnTop([first, picture("sam", "camera"), second])).toBe(second);
    // The newest ends: the one before it is back on top.
    expect(shareOnTop([first, picture("sam", "camera")])).toBe(first);
  });

  it("opens from a tile only the share of its owner that is not on top", () => {
    const first = picture("priya", "screen");
    const second = picture("theo", "screen");
    const all = [first, picture("sam", "camera"), second];
    expect(shareBehindTile(all, "priya")).toBe(first);
    expect(shareBehindTile(all, "theo")).toBeUndefined();
    expect(shareBehindTile(all, "sam")).toBeUndefined();
    expect(shareBehindTile([first], "priya")).toBeUndefined();
    expect(shareBehindTile([], "priya")).toBeUndefined();
  });

  it("names a share after its owner", () => {
    expect(shareLabel("Priya Shah")).toBe("Priya Shah's screen");
  });
});

describe("a share full screen", () => {
  const portrait = { width: 400, height: 900 };
  const landscape = { width: 900, height: 400 };

  it("fits the whole share in the box, as large as it goes", () => {
    expect(fitted(16 / 9, portrait)).toEqual({ width: 400, height: 225 });
    expect(fitted(2, landscape)).toEqual({ width: 800, height: 400 });
    // A tall window shared.
    expect(fitted(0.5, portrait)).toEqual({ width: 400, height: 800 });
  });

  it("takes a share of unknown shape as 16:9", () => {
    expect(fitted(0, portrait)).toEqual({ width: 400, height: 225 });
    expect(fitted(Number.NaN, portrait)).toEqual({ width: 400, height: 225 });
  });

  it("lets a zoomed share move until its edge meets the box's", () => {
    const shown = { width: 400, height: 225 };
    expect(panLimit(shown, 1, portrait)).toEqual({ x: 0, y: 0 });
    // Wider than the box, still shorter: sideways only.
    expect(panLimit(shown, 2, portrait)).toEqual({ x: 200, y: 0 });
    expect(panLimit(shown, 4, portrait)).toEqual({ x: 600, y: 0 });
    expect(panLimit({ width: 400, height: 800 }, 2, portrait)).toEqual({ x: 200, y: 350 });
  });

  it("keeps a move inside its limit", () => {
    expect(clamp(50, 200)).toBe(50);
    expect(clamp(250, 200)).toBe(200);
    expect(clamp(-250, 200)).toBe(-200);
    expect(clamp(30, 0)).toBe(0);
  });

  it("keeps the point under the fingers under them through a pinch", () => {
    // From rest, about the middle: nothing moves.
    expect(zoomAbout({ scale: 1, x: 0, y: 0 }, { x: 0, y: 0 }, 2)).toEqual({ x: 0, y: 0 });
    // About a point right of the middle: the share moves left by as
    // much as that point would have moved right.
    expect(zoomAbout({ scale: 1, x: 0, y: 0 }, { x: 100, y: -50 }, 2)).toEqual({ x: -100, y: 50 });
    // Already zoomed and moved.
    expect(zoomAbout({ scale: 2, x: -100, y: 50 }, { x: 100, y: -50 }, 4)).toEqual({ x: -300, y: 150 });
  });
});
