import { describe, expect, it } from "vitest";
import { backParam, inAppPath, landing } from "./landing";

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
    expect(landing(undefined, "abc123")).toBe("/");
    expect(landing("", "abc123")).toBe("/");
  });

  it("is the way back when it is a screen on the server signed in to", () => {
    expect(landing("/s/abc123/delete-account", "abc123")).toBe("/s/abc123/delete-account");
  });

  it("is the start for a screen on another saved server", () => {
    expect(landing("/s/zzz999/delete-account", "abc123")).toBe("/");
    expect(landing("/s/abc1234/delete-account", "abc123")).toBe("/");
  });

  it("is the start for a path outside the server's screens or the app", () => {
    expect(landing("/servers", "abc123")).toBe("/");
    expect(landing("https://evil.example", "abc123")).toBe("/");
    expect(landing("//evil.example", "abc123")).toBe("/");
  });
});

describe("backParam", () => {
  it("is the path given once", () => {
    expect(backParam("/s/abc123/delete-account")).toBe("/s/abc123/delete-account");
  });

  it("is none when missing, empty or repeated", () => {
    expect(backParam(undefined)).toBeUndefined();
    expect(backParam("")).toBeUndefined();
    expect(backParam(["/s/abc123/delete-account", "/s/zzz999/x"])).toBeUndefined();
  });
});
