import { describe, expect, it } from "vitest";
import { PASSWORDS_DONT_MATCH, passwordMismatch } from "./confirmPassword";

describe("passwordMismatch", () => {
  it("passes when the two match", () => {
    expect(
      passwordMismatch("correct horse battery", "correct horse battery"),
    ).toBeNull();
  });

  it("refuses when they differ, in the words the mobile app uses", () => {
    expect(
      passwordMismatch("correct horse battery", "correct horse batterx"),
    ).toBe(PASSWORDS_DONT_MATCH);
    expect(PASSWORDS_DONT_MATCH).toBe("The passwords don't match.");
  });

  it("refuses an empty confirmation and a difference in case or spacing", () => {
    expect(passwordMismatch("correct horse battery", "")).toBe(
      PASSWORDS_DONT_MATCH,
    );
    expect(passwordMismatch("Hunter2hunter2", "hunter2hunter2")).toBe(
      PASSWORDS_DONT_MATCH,
    );
    expect(passwordMismatch("hunter2hunter2", "hunter2hunter2 ")).toBe(
      PASSWORDS_DONT_MATCH,
    );
  });
});
