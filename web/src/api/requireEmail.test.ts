import { describe, expect, it } from "vitest";
import {
  requireEmailApplies,
  requireEmailInForce,
  requireEmailNote,
} from "./requireEmail";

const status = (
  requireEmail: boolean,
  passwordResetAvailable: boolean,
  emailEnabled = passwordResetAvailable,
) => ({
  requireEmail,
  passwordResetAvailable,
  emailEnabled,
});

describe("requireEmailInForce", () => {
  it("is on only while the server can send links", () => {
    expect(requireEmailInForce(status(true, true))).toBe(true);
    expect(requireEmailInForce(status(true, false))).toBe(false);
    expect(requireEmailInForce(status(false, true))).toBe(false);
    expect(requireEmailInForce(undefined)).toBe(false);
  });
});

describe("requireEmailApplies", () => {
  it("never applies to a server admin", () => {
    expect(requireEmailApplies(status(true, true), false)).toBe(true);
    expect(requireEmailApplies(status(true, true), true)).toBe(false);
    expect(requireEmailApplies(status(true, false), false)).toBe(false);
  });
});

describe("requireEmailNote", () => {
  it("points at Email while email is off", () => {
    expect(requireEmailNote(status(false, false))).toEqual({
      missing: "email",
      on: false,
    });
    expect(requireEmailNote(status(true, false))).toEqual({
      missing: "email",
      on: true,
    });
  });

  it("points at the public address while email is on but links can't be sent", () => {
    expect(requireEmailNote(status(false, false, true))).toEqual({
      missing: "public-address",
      on: false,
    });
    expect(requireEmailNote(status(true, false, true))).toEqual({
      missing: "public-address",
      on: true,
    });
  });

  it("says nothing while the server can send links", () => {
    expect(requireEmailNote(status(false, true))).toBeNull();
    expect(requireEmailNote(status(true, true))).toBeNull();
    expect(requireEmailNote(undefined)).toBeNull();
  });
});
