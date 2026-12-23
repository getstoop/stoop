import { id, rows } from "@stoop/core/channelLog/testing";
import { threadRows } from "@stoop/core/grouping";
import { describe, expect, it } from "vitest";
import { countAndNewLabel, countLabel, newUnderHead } from "./countLine";

// A thread's rows as its list holds them, newest first.
const listed = (firstNew?: string, blocked?: ReadonlySet<string>) =>
  threadRows(rows(1, 5), firstNew, blocked).reverse();

describe("the count line", () => {
  it("says how many replies, alone or with the New line", () => {
    expect([0, 1, 120].map(countLabel)).toEqual(["No replies yet", "1 reply", "120 replies"]);
    expect([1, 120].map(countAndNewLabel)).toEqual(["1 reply · New", "120 replies · New"]);
  });
});

describe("newUnderHead", () => {
  it("is the New line above the first reply, a blocked one too, while the head is shown", () => {
    expect(newUnderHead(listed(id(1)), true)?.key).toBe(`new-${id(1)}`);
    expect(newUnderHead(listed(id(1), new Set(["them"])), true)?.key).toBe(`new-${id(1)}`);
    expect(newUnderHead(listed(id(1)), false)).toBeUndefined();
  });

  it("is none for a line further down, no line, or no replies", () => {
    expect(newUnderHead(listed(id(2)), true)).toBeUndefined();
    expect(newUnderHead(listed(), true)).toBeUndefined();
    expect(newUnderHead([], true)).toBeUndefined();
  });
});
