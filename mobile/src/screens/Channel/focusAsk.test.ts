import { describe, expect, it } from "vitest";
import { sameAsk } from "./focusAsk";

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
