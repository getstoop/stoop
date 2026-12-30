import { describe, expect, it } from "vitest";
import {
  EXPIRY_OPTIONS,
  inviteCaution,
  inviteSettings,
  NEW_INVITE,
} from "./inviteForm";

describe("inviteSettings", () => {
  it("starts at seven days, one use, with no label", () => {
    expect(inviteSettings(NEW_INVITE)).toEqual({
      label: "",
      expiresIn: { seconds: 604800n },
      maxUses: 1,
    });
    expect(
      EXPIRY_OPTIONS.find((option) => option.seconds === NEW_INVITE.expiry)
        ?.label,
    ).toBe("7 days");
  });

  it("leaves the expiry out for Never", () => {
    expect(
      inviteSettings({ ...NEW_INVITE, expiry: 0 })?.expiresIn,
    ).toBeUndefined();
  });

  it("trims the label", () => {
    expect(
      inviteSettings({ ...NEW_INVITE, label: "  Tuesday book club " })?.label,
    ).toBe("Tuesday book club");
  });

  it("takes a whole number of uses", () => {
    expect(inviteSettings({ ...NEW_INVITE, maxUses: " 5 " })?.maxUses).toBe(5);
  });

  it("refuses anything else", () => {
    for (const maxUses of ["", "  ", "0", "-1", "1.5", "ten"]) {
      expect(inviteSettings({ ...NEW_INVITE, maxUses })).toBeNull();
    }
  });

  it("leaves the uses out when unlimited, whatever the number says", () => {
    for (const maxUses of ["1", "", "ten"]) {
      expect(
        inviteSettings({ ...NEW_INVITE, maxUses, unlimited: true }),
      ).toMatchObject({ maxUses: undefined });
    }
  });
});

describe("inviteCaution", () => {
  it("says nothing of an invite that ends both ways", () => {
    expect(inviteCaution(NEW_INVITE)).toBeNull();
  });

  it("says each way an invite is open-ended, and both", () => {
    const unlimited = inviteCaution({ ...NEW_INVITE, unlimited: true });
    const never = inviteCaution({ ...NEW_INVITE, expiry: 0 });
    const both = inviteCaution({ ...NEW_INVITE, unlimited: true, expiry: 0 });
    expect(unlimited).toContain("Any number of people");
    expect(never).toContain("never expires");
    expect(both).toContain("never expires and any number of people");
    expect(new Set([unlimited, never, both]).size).toBe(3);
  });
});
