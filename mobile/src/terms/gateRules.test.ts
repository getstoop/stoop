import { describe, expect, it } from "vitest";
import { gateFor, gateShown, hasPassed, markPassed } from "./gateRules";

const ready = (acceptedTermsVersion: number) => ({ state: "ready" as const, user: { acceptedTermsVersion } });

describe("gateFor", () => {
  it("asks an account that has accepted nothing for the first time", () => {
    expect(gateFor(ready(0), 1)).toBe("first");
  });

  it("asks again when the bundled terms are newer than the ones accepted", () => {
    expect(gateFor(ready(1), 2)).toBe("changed");
  });

  it("opens for an account that accepted these terms or later ones", () => {
    expect(gateFor(ready(2), 2)).toBe("open");
    expect(gateFor(ready(1000000), 2)).toBe("open");
  });

  it("shows no gate without an answer: the screens say what happened", () => {
    expect(gateFor({ state: "ended" }, 1)).toBe("unchecked");
    expect(gateFor({ state: "failed" }, 1)).toBe("unchecked");
  });

  it("reads the bundled version when given none", () => {
    expect(gateFor(ready(0))).toBe("first");
    expect(gateFor(ready(1000000))).toBe("open");
  });
});

describe("gateShown", () => {
  it("is the gate only for an account that has to accept", () => {
    expect(gateShown("first")).toBe(true);
    expect(gateShown("changed")).toBe(true);
    expect(gateShown("loading")).toBe(false);
    expect(gateShown("open")).toBe(false);
    expect(gateShown("unchecked")).toBe(false);
  });
});

describe("passed sessions", () => {
  it("remembers a session, and only that one", () => {
    expect(hasPassed("aaaaaa/1")).toBe(false);
    markPassed("aaaaaa/1");
    expect(hasPassed("aaaaaa/1")).toBe(true);
    // The next sign-in under the same ID may be another account's.
    expect(hasPassed("aaaaaa/2")).toBe(false);
  });
});
