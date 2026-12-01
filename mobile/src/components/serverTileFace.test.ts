import { describe, expect, it } from "vitest";
import { tileFace, tileLetter } from "./serverTileFace";

describe("tileFace", () => {
  it("is the letter for a server with no icon", () => {
    expect(tileFace("", "", "")).toBe("letter");
  });

  it("is the letter for a server saved before icons were kept", () => {
    expect(tileFace(undefined, "", "")).toBe("letter");
  });

  it("keeps the letter under the icon while it loads", () => {
    expect(tileFace("icon-1", "", "")).toBe("loading");
  });

  it("is the icon alone once it has loaded", () => {
    expect(tileFace("icon-1", "icon-1", "")).toBe("icon");
  });

  it("goes back to the letter when the icon won't load", () => {
    expect(tileFace("icon-1", "", "icon-1")).toBe("letter");
  });

  it("gives a new icon its own chance, over the letter, whatever the last one did", () => {
    expect(tileFace("icon-2", "icon-1", "")).toBe("loading");
    expect(tileFace("icon-2", "", "icon-1")).toBe("loading");
  });
});

describe("tileLetter", () => {
  it("is the first letter of the name, in capitals", () => {
    expect(tileLetter("  maple street")).toBe("M");
  });

  it("is nothing for no name", () => {
    expect(tileLetter("")).toBe("");
  });
});
