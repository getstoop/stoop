import { Code, ConnectError } from "@connectrpc/connect";
import { describe, expect, it } from "vitest";
import { inviteCodeOf, joinFailure } from "./invites";

describe("inviteCodeOf", () => {
  it("keeps a code as typed, less the space around it", () => {
    expect(inviteCodeOf("  aB3-x_9 ")).toBe("aB3-x_9");
  });

  it("takes the code from a pasted link, with or without its scheme", () => {
    expect(inviteCodeOf("https://chat.example.org/join/aB3-x_9?space=Garden")).toBe("aB3-x_9");
    expect(inviteCodeOf("chat.example.org/join/aB3-x_9/")).toBe("aB3-x_9");
  });

  it("leaves what is not an invite link for the server to refuse", () => {
    expect(inviteCodeOf("chat.example.org")).toBe("chat.example.org");
    expect(inviteCodeOf("https://chat.example.org/join/a%zz")).toBe("https://chat.example.org/join/a%zz");
  });
});

describe("joinFailure", () => {
  it("gives the server's words for a refusal", () => {
    const removed = new ConnectError("you've been removed from this space and can't rejoin", Code.PermissionDenied);
    expect(joinFailure(removed)).toEqual({
      kind: "refused",
      message: "you've been removed from this space and can't rejoin",
    });
    expect(joinFailure(new ConnectError("this invite has been used up", Code.ResourceExhausted))).toEqual({
      kind: "refused",
      message: "this invite has been used up",
    });
  });

  it("says the session is over only when the server does", () => {
    expect(joinFailure(new ConnectError("sign in first", Code.Unauthenticated))).toEqual({ kind: "ended" });
  });

  it("takes anything else for the server not being reached", () => {
    expect(joinFailure(new ConnectError("timed out", Code.DeadlineExceeded))).toEqual({ kind: "unreachable" });
    expect(joinFailure(new ConnectError("no route", Code.Unavailable))).toEqual({ kind: "unreachable" });
    expect(joinFailure(new ConnectError("boom", Code.Internal))).toEqual({ kind: "unreachable" });
    expect(joinFailure(new TypeError("Network request failed"))).toEqual({ kind: "unreachable" });
  });
});
