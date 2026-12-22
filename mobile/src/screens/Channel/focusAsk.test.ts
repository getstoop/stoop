import { describe, expect, it } from "vitest";
import { askPending, sameAsk } from "./focusAsk";

const engine = {};

describe("sameAsk", () => {
  it("is not the same before any ask", () => {
    expect(sameAsk(null, { engine, id: "m1" })).toBe(false);
  });

  it("is the same for the params as they stand, render after render", () => {
    expect(sameAsk({ engine, id: "m1" }, { engine, id: "m1" })).toBe(true);
    expect(sameAsk({ engine, id: "m1", at: "1" }, { engine, id: "m1", at: "1" })).toBe(true);
  });

  it("is another ask for another message", () => {
    expect(sameAsk({ engine, id: "m1" }, { engine, id: "m2" })).toBe(false);
  });

  it("is another ask on another log", () => {
    expect(sameAsk({ engine, id: "m1" }, { engine: {}, id: "m1" })).toBe(false);
  });

  it("is another ask for the same message asked for anew", () => {
    expect(sameAsk({ engine, id: "m1", at: "1" }, { engine, id: "m1", at: "2" })).toBe(false);
    expect(sameAsk({ engine, id: "m1" }, { engine, id: "m1", at: "1" })).toBe(false);
  });
});

describe("askPending", () => {
  const ask = { engine, id: "m1" };

  it("is not pending with no ask", () => {
    expect(askPending(null, null, null)).toBe(false);
    expect(askPending(null, ask, ask)).toBe(false);
  });

  it("is pending from the first render until its jump settles", () => {
    expect(askPending({ engine, id: "m1" }, null, null)).toBe(true);
    expect(askPending({ engine, id: "m1" }, ask, null)).toBe(true);
    expect(askPending({ engine, id: "m1" }, ask, ask)).toBe(false);
  });

  it("is pending again for a new ask, before and after its jump starts", () => {
    const next = { engine, id: "m2" };
    expect(askPending(next, ask, ask)).toBe(true);
    expect(askPending(next, next, ask)).toBe(true);
    expect(askPending(next, next, next)).toBe(false);
  });

  it("is pending on another log", () => {
    expect(askPending({ engine: {}, id: "m1" }, ask, ask)).toBe(true);
  });

  // The screen went to another channel and back: the last ask is dropped.
  it("is pending for the same ask made anew", () => {
    expect(askPending({ engine, id: "m1" }, null, ask)).toBe(true);
    expect(askPending({ engine, id: "m1" }, { engine, id: "m1" }, ask)).toBe(true);
  });
});
