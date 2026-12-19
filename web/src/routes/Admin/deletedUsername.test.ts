import { describe, expect, it } from "vitest";
import { deletedUsername } from "./deletedUsername";

describe("deletedUsername", () => {
  it("is deleted_ and the first six characters of the ID", () => {
    expect(deletedUsername("3f9a12c4-7d1e-4b2a-9c3d-0e1f2a3b4c5d")).toBe(
      "deleted_3f9a12",
    );
  });

  it("lowercases and drops what a username can't hold", () => {
    expect(deletedUsername("3F-9A12C4")).toBe("deleted_3f9a12");
  });

  it("is always a valid username", () => {
    expect(deletedUsername("3f9a12c4-7d1e-4b2a-9c3d-0e1f2a3b4c5d")).toMatch(
      /^[a-z0-9_]{3,32}$/,
    );
  });
});
