import { describe, expect, it } from "vitest";
import { canSend, stepFor } from "./steps";

describe("stepFor", () => {
  it("follows the gate", () => {
    expect(stepFor("add", false)).toBe("add");
    expect(stepFor("sent", false)).toBe("sent");
  });

  it("asks for a new sign-in once the server has said so, whatever the gate", () => {
    expect(stepFor("add", true)).toBe("confirm");
    expect(stepFor("sent", true)).toBe("confirm");
  });
});

describe("canSend", () => {
  it("needs something typed", () => {
    expect(canSend("")).toBe(false);
    expect(canSend("   ")).toBe(false);
    expect(canSend("ada@example.com")).toBe(true);
    // The server says what's wrong with an address, not the app.
    expect(canSend("not an address")).toBe(true);
  });
});
