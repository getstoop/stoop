import { describe, expect, it } from "vitest";
import { listAnswered, NONE_OPENED, openedIn, type OpenedRows, withRow } from "./openedRows";

const nothing: OpenedRows = { scope: "c1", ids: NONE_OPENED };

describe("the rows opened on a screen", () => {
  it("opens a row and puts it back", () => {
    const one = withRow(nothing, "c1", "m1", true);
    expect([...openedIn(one, "c1")]).toEqual(["m1"]);
    const two = withRow(one, "c1", "m2", true);
    expect([...openedIn(two, "c1")].sort()).toEqual(["m1", "m2"]);
    const back = withRow(two, "c1", "m1", false);
    expect([...openedIn(back, "c1")]).toEqual(["m2"]);
  });

  it("keeps what is held when nothing changes", () => {
    const one = withRow(nothing, "c1", "m1", true);
    expect(withRow(one, "c1", "m1", true)).toBe(one);
    expect(withRow(one, "c1", "m2", false)).toBe(one);
    expect(openedIn(one, "c1")).toBe(openedIn(one, "c1"));
  });

  it("never changes a set already handed out", () => {
    const one = withRow(nothing, "c1", "m1", true);
    const held = openedIn(one, "c1");
    withRow(one, "c1", "m2", true);
    withRow(one, "c1", "m1", false);
    expect([...held]).toEqual(["m1"]);
    expect(NONE_OPENED.size).toBe(0);
  });

  it("starts with none in another channel or thread", () => {
    const one = withRow(nothing, "c1", "m1", true);
    expect(openedIn(one, "c2").size).toBe(0);
    const other = withRow(one, "c2", "m9", true);
    expect([...openedIn(other, "c2")]).toEqual(["m9"]);
    // Back where it was, what was opened there is gone.
    expect(openedIn(other, "c1").size).toBe(0);
    expect([...openedIn(withRow(one, "c2", "m1", false), "c2")]).toEqual([]);
  });
});

describe("whether the block list has answered", () => {
  it("has not before the first load answers", () => {
    expect(listAnswered(undefined, undefined)).toBe(false);
  });

  it("has once it holds its rows, even none", () => {
    expect(listAnswered([], undefined)).toBe(true);
    expect(listAnswered([{ id: "bo" }], undefined)).toBe(true);
  });

  it("has when the load failed, so the messages still show", () => {
    expect(listAnswered(undefined, new Error("out of reach"))).toBe(true);
  });
});
