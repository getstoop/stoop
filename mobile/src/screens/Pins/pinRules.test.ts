import { create } from "@bufbuild/protobuf";
import { Code, ConnectError } from "@connectrpc/connect";
import { MessageSchema } from "@stoop/gen/stoop/chat/v1/message_pb";
import { PinnedMessageSchema } from "@stoop/gen/stoop/chat/v1/pin_pb";
import { describe, expect, it } from "vitest";
import type { Pin } from "../../api/pins";
import { afterAnswer, NO_PINS, pinRowLabel, pinsFailure, pinsView } from "./pinRules";

const pin = (id: string) => create(PinnedMessageSchema, { message: create(MessageSchema, { id }) }) as Pin;

describe("pinsFailure", () => {
  it("reads the sign-in ending and the channel lost from the server's code", () => {
    expect(pinsFailure(new ConnectError("no", Code.Unauthenticated))).toBe("ended");
    expect(pinsFailure(new ConnectError("no", Code.NotFound))).toBe("gone");
    expect(pinsFailure(new ConnectError("no", Code.PermissionDenied))).toBe("gone");
  });

  it("takes anything else as the server out of reach", () => {
    expect(pinsFailure(new ConnectError("slow", Code.DeadlineExceeded))).toBe("failed");
    expect(pinsFailure(new Error("offline"))).toBe("failed");
  });
});

describe("afterAnswer", () => {
  it("holds the pins answered, in the server's order", () => {
    const held = afterAnswer(NO_PINS, { pins: [pin("m2"), pin("m1")] });
    expect(held.pins?.map((each) => each.message.id)).toEqual(["m2", "m1"]);
    expect(held.failure).toBeNull();
  });

  it("holds the failure when there is no list to show", () => {
    expect(afterAnswer(NO_PINS, { failure: "failed" })).toEqual({ pins: null, failure: "failed" });
  });

  it("keeps a list already shown when a later request can't reach the server", () => {
    const shown = { pins: [pin("m1")], failure: null };
    expect(afterAnswer(shown, { failure: "failed" })).toBe(shown);
  });

  it("drops the list when the sign-in has ended or the channel has gone", () => {
    const shown = { pins: [pin("m1")], failure: null };
    expect(afterAnswer(shown, { failure: "ended" })).toEqual({ pins: null, failure: "ended" });
    expect(afterAnswer(shown, { failure: "gone" })).toEqual({ pins: null, failure: "gone" });
  });

  it("recovers from a failure with the next answer", () => {
    expect(afterAnswer({ pins: null, failure: "failed" }, { pins: [] })).toEqual({ pins: [], failure: null });
  });
});

describe("pinsView", () => {
  it("says the channel's own loss before anything of the list's", () => {
    expect(pinsView("gone", true, { pins: [pin("m1")], failure: null })).toBe("gone");
    expect(pinsView("ended", false, { pins: null, failure: "failed" })).toBe("ended");
  });

  it("says why the list failed", () => {
    expect(pinsView(null, true, { pins: null, failure: "failed" })).toBe("failed");
  });

  it("is loading until the channel and the list are both in", () => {
    expect(pinsView(null, false, { pins: [pin("m1")], failure: null })).toBe("loading");
    expect(pinsView(null, true, NO_PINS)).toBe("loading");
  });

  it("tells an empty list from one with pins", () => {
    expect(pinsView(null, true, { pins: [], failure: null })).toBe("none");
    expect(pinsView(null, true, { pins: [pin("m1")], failure: null })).toBe("list");
  });
});

describe("pinRowLabel", () => {
  it("says who, when, what and who pinned it", () => {
    expect(pinRowLabel("Priya Shah", "Nov 12, 6:41 PM", "We meet Thursday", "June Lee")).toBe(
      "Priya Shah, Nov 12, 6:41 PM: We meet Thursday. Pinned by June Lee",
    );
  });

  it("leaves out what the message doesn't have", () => {
    expect(pinRowLabel("Priya Shah", "", "", "someone")).toBe("Priya Shah. Pinned by someone");
  });
});
