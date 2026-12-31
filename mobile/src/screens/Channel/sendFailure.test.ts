import { Code, ConnectError } from "@connectrpc/connect";
import { describe, expect, it } from "vitest";
import { NOT_SAVED, NOT_SENT, saveFailure, sendFailure } from "./sendFailure";

describe("sendFailure", () => {
  it("asks for the connection to be checked when no answer came", () => {
    // What the transport makes of a fetch that threw, and of its own deadline.
    const thrown = ConnectError.from(new TypeError("fetch failed: java.io.IOException: unexpected end of stream"));
    expect(thrown.code).toBe(Code.Unknown);
    expect(sendFailure(thrown)).toBe(NOT_SENT);
    expect(sendFailure(new ConnectError("the operation timed out", Code.DeadlineExceeded))).toBe(NOT_SENT);
    expect(sendFailure(new ConnectError("HTTP 502", Code.Unavailable))).toBe(NOT_SENT);
    expect(sendFailure(new TypeError("Network request failed"))).toBe(NOT_SENT);
  });

  it("keeps the server's own words for a refusal", () => {
    expect(sendFailure(new ConnectError("you can't post in this channel", Code.PermissionDenied))).toBe(
      "you can't post in this channel",
    );
    expect(sendFailure(new ConnectError("message is too long", Code.InvalidArgument))).toBe("message is too long");
    expect(
      sendFailure(
        new ConnectError("the server can't check your sign-in right now; try again in a moment", Code.Unavailable),
      ),
    ).toBe("the server can't check your sign-in right now; try again in a moment");
  });
});

describe("saveFailure", () => {
  it("asks for the connection to be checked when no answer came", () => {
    expect(saveFailure(ConnectError.from(new TypeError("fetch failed: java.io.IOException")))).toBe(NOT_SAVED);
    expect(saveFailure(new ConnectError("the operation timed out", Code.DeadlineExceeded))).toBe(NOT_SAVED);
    expect(saveFailure(new ConnectError("HTTP 502", Code.Unavailable))).toBe(NOT_SAVED);
    expect(saveFailure(new TypeError("Network request failed"))).toBe(NOT_SAVED);
  });

  it("keeps the server's own words for a refusal", () => {
    expect(saveFailure(new ConnectError("message is too long", Code.InvalidArgument))).toBe("message is too long");
    expect(saveFailure(new ConnectError("you can only edit your own messages", Code.PermissionDenied))).toBe(
      "you can only edit your own messages",
    );
    expect(
      saveFailure(
        new ConnectError("the server can't check your sign-in right now; try again in a moment", Code.Unavailable),
      ),
    ).toBe("the server can't check your sign-in right now; try again in a moment");
  });
});
