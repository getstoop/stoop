import { describe, expect, it } from "vitest";
import { inviteCodeFieldShown, loginHeading } from "./heading";

describe("loginHeading", () => {
  it("greets a plain sign-in by mode", () => {
    expect(loginHeading("login", false, false)).toBe("Welcome back.");
    expect(loginHeading("register", false, false)).toBe("Pull up a seat.");
  });

  it("names the next step on an invite landing", () => {
    expect(loginHeading("register", true, false)).toBe(
      "Create an account to join.",
    );
    expect(loginHeading("login", true, false)).toBe("Log in to join.");
  });

  it("falls back to the plain greeting when the invite was refused", () => {
    expect(loginHeading("login", true, true)).toBe("Welcome back.");
    expect(loginHeading("register", true, true)).toBe("Pull up a seat.");
  });
});

describe("inviteCodeFieldShown", () => {
  const base = {
    mode: "register" as const,
    codeRequired: true,
    invited: false,
    linkCode: "",
  };

  it("asks for a code the policy requires", () => {
    expect(inviteCodeFieldShown(base)).toBe(true);
  });

  it("never shows on the log-in form", () => {
    expect(inviteCodeFieldShown({ ...base, mode: "login" })).toBe(false);
  });

  it("hides a code the link brought", () => {
    expect(
      inviteCodeFieldShown({ ...base, invited: true, linkCode: "abc123" }),
    ).toBe(false);
  });

  it("offers it on an invite landing whose link had no code", () => {
    expect(
      inviteCodeFieldShown({ ...base, codeRequired: false, invited: true }),
    ).toBe(true);
  });

  it("stays away on an open server without an invite", () => {
    expect(inviteCodeFieldShown({ ...base, codeRequired: false })).toBe(false);
  });
});
