import { create, type MessageInitShape } from "@bufbuild/protobuf";
import { timestampNow } from "@bufbuild/protobuf/wkt";
import { describe, expect, it } from "vitest";
import { IdentityKind } from "../gen/stoop/access/v1/access_pb";
import { InstanceRole } from "../gen/stoop/auth/v1/auth_pb";
import { InstanceUserSchema } from "../gen/stoop/instance/v1/user_pb";
import {
  peopleWithoutEmail,
  requireEmailApplies,
  requireEmailConfirmBody,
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

describe("peopleWithoutEmail", () => {
  const user = (fields: MessageInitShape<typeof InstanceUserSchema>) =>
    create(InstanceUserSchema, {
      kind: IdentityKind.PERSON,
      role: InstanceRole.MEMBER,
      ...fields,
    });

  it("counts active people who are not admins and have no address", () => {
    const users = [
      user({ username: "ada" }),
      user({ username: "bea" }),
      user({ username: "cy", email: "cy@example.com" }),
      user({ username: "admin", role: InstanceRole.ADMIN }),
      user({ username: "owner", role: InstanceRole.ADMIN, owner: true }),
      user({ username: "bot", kind: IdentityKind.BOT }),
      user({ username: "gone", deactivatedAt: timestampNow() }),
      user({ username: "deleted", deletedAt: timestampNow() }),
    ];
    expect(peopleWithoutEmail(users)).toBe(2);
  });

  it("is nothing before the list has loaded", () => {
    expect(peopleWithoutEmail(undefined)).toBe(0);
  });
});

describe("requireEmailConfirmBody", () => {
  it("says how many will be asked and that their links count", () => {
    expect(requireEmailConfirmBody(1)).toBe(
      "1 person will be asked for an email address. Their links count against this server's hourly email limit.",
    );
    expect(requireEmailConfirmBody(12)).toMatch(
      /^12 people will be asked for an email address\./,
    );
  });

  it("gives no count when the accounts list could not be read", () => {
    expect(requireEmailConfirmBody(null)).toBe(
      "People without an email address will be asked for one. Their links count against this server's hourly email limit.",
    );
  });

  it("says nobody is asked now when everyone has one", () => {
    expect(requireEmailConfirmBody(0)).toBe(
      "New accounts will be asked for an email address.",
    );
  });
});
