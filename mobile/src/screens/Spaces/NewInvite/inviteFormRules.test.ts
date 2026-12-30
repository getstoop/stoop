import { Code, ConnectError } from "@connectrpc/connect";
import { describe, expect, it, vi } from "vitest";
import { EXPIRY_OPTIONS, inviteRefusal, inviteSettings, NEW_INVITE } from "./inviteFormRules";

vi.mock("../../../api/servers", () => ({}));

describe("inviteSettings", () => {
  it("starts at seven days, one use, with no label", () => {
    expect(inviteSettings(NEW_INVITE)).toEqual({
      label: "",
      expiresIn: { seconds: 604800n },
      maxUses: 1,
    });
    expect(EXPIRY_OPTIONS.find((option) => option.seconds === NEW_INVITE.expiry)?.label).toBe("7 days");
  });

  it("leaves the expiry out for Never", () => {
    expect(inviteSettings({ ...NEW_INVITE, expiry: 0 })?.expiresIn).toBeUndefined();
  });

  it("trims the label", () => {
    expect(inviteSettings({ ...NEW_INVITE, label: "  Tuesday book club " })?.label).toBe("Tuesday book club");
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
      expect(inviteSettings({ ...NEW_INVITE, maxUses, unlimited: true })).toMatchObject({ maxUses: undefined });
    }
  });
});

describe("inviteRefusal", () => {
  const server = { origin: "https://chat.example.org" };

  it("gives the server's words as a sentence", () => {
    const err = new ConnectError("a label is at most 60 characters", Code.InvalidArgument);
    expect(inviteRefusal(err, server)).toBe("A label is at most 60 characters.");
  });

  it("says when the server wasn't reached", () => {
    expect(inviteRefusal(new ConnectError("timed out", Code.DeadlineExceeded), server)).toBe(
      "Couldn't reach chat.example.org. Try again.",
    );
  });
});
