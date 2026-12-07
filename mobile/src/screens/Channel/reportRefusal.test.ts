import { Code, ConnectError } from "@connectrpc/connect";
import { describe, expect, it } from "vitest";
import { reportRefusal, userReportFailure } from "./reportRefusal";

describe("reportRefusal", () => {
  it("says the hourly limit in plain words", () => {
    expect(reportRefusal(new ConnectError("too many reports; try again later", Code.ResourceExhausted))).toBe(
      "You've sent too many reports in the last hour. Try again later.",
    );
  });

  it("says a message gone meanwhile can't be reported", () => {
    expect(reportRefusal(new ConnectError("message not found", Code.NotFound))).toBe(
      "This message is no longer available, so it can't be reported.",
    );
  });

  it("gives the server's own words for anything else, as a sentence", () => {
    expect(reportRefusal(new ConnectError("note is too long", Code.InvalidArgument))).toBe(
      "Couldn't send the report. Note is too long.",
    );
    expect(reportRefusal(new ConnectError("Not allowed!", Code.PermissionDenied))).toBe(
      "Couldn't send the report. Not allowed!",
    );
  });

  it("asks to try again when the server never answered", () => {
    expect(reportRefusal(new ConnectError("fetch failed", Code.Unavailable))).toBe("Couldn't send the report. Try again.");
    expect(reportRefusal(new TypeError("Network request failed"))).toBe("Couldn't send the report. Try again.");
  });
});

describe("userReportFailure", () => {
  it("says the hourly limit and a person gone in plain words", () => {
    expect(userReportFailure(new ConnectError("too many", Code.ResourceExhausted))).toBe(
      "You've sent too many reports in the last hour. Try again later.",
    );
    expect(userReportFailure(new ConnectError("user not found", Code.NotFound))).toBe(
      "This person is no longer available, so they can't be reported.",
    );
  });

  it("gives the server's own words, or asks to try again, for anything else", () => {
    expect(userReportFailure(new ConnectError("you can't report yourself", Code.FailedPrecondition))).toBe(
      "Couldn't send the report. You can't report yourself.",
    );
    expect(userReportFailure(new TypeError("Network request failed"))).toBe("Couldn't send the report. Try again.");
  });
});
