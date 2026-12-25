import { Virtualizer } from "@tanstack/react-virtual";
import { describe, expect, it } from "vitest";
import { measureRow } from "./measureRow";

const ESTIMATE = 24;

const list = () =>
  new Virtualizer<HTMLDivElement, HTMLDivElement>({
    count: 1,
    getScrollElement: () => null,
    getItemKey: () => "m1",
    estimateSize: () => ESTIMATE,
    scrollToFn: () => {},
    observeElementRect: () => {},
    observeElementOffset: () => {},
  });

// The list's one row, and the observer's report of it at a height.
const row = {
  getAttribute: () => "0",
} as unknown as HTMLDivElement;
const at = (height: number) =>
  ({
    borderBoxSize: [{ blockSize: height, inlineSize: 600 }],
  }) as unknown as ResizeObserverEntry;

describe("measureRow", () => {
  it("records a row that measures exactly its estimate", () => {
    const instance = list();
    expect(measureRow(row, at(ESTIMATE), instance)).toBe(ESTIMATE);
    expect(instance.itemSizeCache.get("m1")).toBe(ESTIMATE);
  });

  it("leaves a row of another height to the virtualiser", () => {
    const instance = list();
    expect(measureRow(row, at(56), instance)).toBe(56);
    expect(instance.itemSizeCache.has("m1")).toBe(false);
  });

  it("leaves a row already recorded to the virtualiser", () => {
    const instance = list();
    instance.itemSizeCache.set("m1", 56);
    expect(measureRow(row, at(ESTIMATE), instance)).toBe(ESTIMATE);
    expect(instance.itemSizeCache.get("m1")).toBe(56);
  });
});
