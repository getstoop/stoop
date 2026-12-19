import { describe, expect, it } from "vitest";
import { inAppPath, landing } from "./landing";

describe("inAppPath", () => {
  it("takes a path in the app", () => {
    expect(inAppPath("/s/abc123/delete-account")).toBe(true);
    expect(inAppPath("/")).toBe(true);
  });

  it("refuses anything that could leave the app", () => {
    for (const path of [
      "",
      "s/abc123",
      "//evil.example/x",
      "/\\evil.example",
      "https://evil.example",
      "stoop://open",
      "javascript:alert(1)",
      "/s/abc123 x",
    ]) {
      expect(inAppPath(path)).toBe(false);
    }
  });
});

describe("landing", () => {
  it("is the start without a way back", () => {
    expect(landing(undefined)).toBe("/");
    expect(landing("")).toBe("/");
  });

  it("is the way back when it is a path in the app", () => {
    expect(landing("/s/abc123/delete-account")).toBe("/s/abc123/delete-account");
  });

  it("is the start when the way back is not", () => {
    expect(landing("https://evil.example")).toBe("/");
    expect(landing("//evil.example")).toBe("/");
  });
});
