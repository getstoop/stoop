import { describe, expect, it } from "vitest";
import { isPageOutdated } from "./webBuild";

describe("isPageOutdated", () => {
  it("is out of date when the server names another build", () => {
    expect(isPageOutdated("build-2", "build-1")).toBe(true);
  });

  it("is current when the builds match", () => {
    expect(isPageOutdated("build-1", "build-1")).toBe(false);
  });

  it("is never out of date when either side has no id", () => {
    expect(isPageOutdated("", "build-1")).toBe(false);
    expect(isPageOutdated("build-2", "")).toBe(false);
  });
});
