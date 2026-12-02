import { describe, expect, it } from "vitest";
import { insideCodeOrSpoiler } from "./markup";

describe("insideCodeOrSpoiler", () => {
  it("is in code or a spoiler still open", () => {
    expect(insideCodeOrSpoiler("see `@sa")).toBe(true);
    expect(insideCodeOrSpoiler("see ||@sa")).toBe(true);
    expect(insideCodeOrSpoiler("see `x` and @sa")).toBe(false);
    expect(insideCodeOrSpoiler("see ||x|| and @sa")).toBe(false);
  });

  it("takes no marker from code or an escape", () => {
    expect(insideCodeOrSpoiler("Check `||` with @sa")).toBe(false);
    expect(insideCodeOrSpoiler("a \\` b @sa")).toBe(false);
    expect(insideCodeOrSpoiler("a \\|| b @sa")).toBe(false);
    expect(insideCodeOrSpoiler("Compare a || b with @sa")).toBe(false);
    expect(insideCodeOrSpoiler("||secret || @sa")).toBe(true);
  });
});
