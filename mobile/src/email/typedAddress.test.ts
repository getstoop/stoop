import { beforeEach, describe, expect, it } from "vitest";
import { forgetTyped, keepTyped, typedFor } from "./typedAddress";

describe("typed address", () => {
  beforeEach(() => {
    forgetTyped("elm");
    forgetTyped("oak");
  });

  it("starts empty", () => {
    expect(typedFor("elm")).toBe("");
  });

  it("gives back what was typed for that server, and the newest of it", () => {
    keepTyped("elm", "ada@example.com");
    expect(typedFor("elm")).toBe("ada@example.com");
    keepTyped("elm", "grace@example.com");
    expect(typedFor("elm")).toBe("grace@example.com");
  });

  it("is still there for a second mount of the step after the sign-in", () => {
    keepTyped("elm", "ada@example.com");
    // Under the sign-in screen as the new session is saved, then again
    // as that screen closes.
    expect(typedFor("elm")).toBe("ada@example.com");
    expect(typedFor("elm")).toBe("ada@example.com");
    forgetTyped("elm");
    expect(typedFor("elm")).toBe("");
  });

  it("never shows one server's address on another", () => {
    keepTyped("elm", "ada@example.com");
    expect(typedFor("oak")).toBe("");
  });

  it("forgets one server's and keeps the others'", () => {
    keepTyped("elm", "ada@example.com");
    keepTyped("oak", "grace@example.com");
    forgetTyped("elm");
    expect(typedFor("elm")).toBe("");
    expect(typedFor("oak")).toBe("grace@example.com");
  });
});
