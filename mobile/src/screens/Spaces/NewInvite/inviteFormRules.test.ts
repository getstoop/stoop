import { Code, ConnectError } from "@connectrpc/connect";
import { describe, expect, it, vi } from "vitest";
import { inviteRefusal } from "./inviteFormRules";

vi.mock("../../../api/servers", () => ({}));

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
