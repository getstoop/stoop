import { create } from "@bufbuild/protobuf";
import { Code, ConnectError } from "@connectrpc/connect";
import { MessageSchema, PollSchema, SystemEventSchema } from "@stoop/gen/stoop/chat/v1/message_pb";
import { PinnedMessageSchema } from "@stoop/gen/stoop/chat/v1/pin_pb";
import { describe, expect, it } from "vitest";
import type { Pin } from "../../api/pins";
import type { ServerEvent } from "@stoop/gen/stoop/realtime/v1/realtime_pb";
import { afterAnswer, NO_PINS, pinRowLabel, pinsFailure, pinsView, staleAfter, wordsCut } from "./pinRules";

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

describe("staleAfter", () => {
  const held = [pin("m1"), pin("m2")];
  const event = (payload: object) => payload as ServerEvent["payload"];
  const pinned = (channelId: string) => event({ case: "messagePinned", value: { channelId, messageId: "m9" } });
  const deleted = (channelId: string, messageId: string) =>
    event({ case: "messageDeleted", value: { channelId, messageId } });
  const updated = (channelId: string, id: string, more: object = {}) =>
    event({ case: "messageUpdated", value: create(MessageSchema, { channelId, id, ...more }) });
  const poll = {
    event: create(SystemEventSchema, { kind: { case: "poll", value: create(PollSchema, { question: "Which book?" }) } }),
  };

  it("asks again after a reconnect", () => {
    expect(staleAfter(event({ case: "ready", value: {} }), "general", held, false)).toBe(true);
  });

  it("asks again for a pin or an unpin in this channel only", () => {
    expect(staleAfter(pinned("general"), "general", held, false)).toBe(true);
    expect(staleAfter(pinned("general"), "general", null, false)).toBe(true);
    expect(staleAfter(pinned("random"), "general", held, false)).toBe(false);
  });

  it("asks again when a message the list holds is deleted or edited", () => {
    expect(staleAfter(deleted("general", "m1"), "general", held, false)).toBe(true);
    expect(staleAfter(updated("general", "m2"), "general", held, false)).toBe(true);
  });

  it("leaves the list for a message it doesn't hold, or another channel's", () => {
    expect(staleAfter(deleted("general", "m9"), "general", held, false)).toBe(false);
    expect(staleAfter(updated("general", "m9"), "general", held, false)).toBe(false);
    expect(staleAfter(deleted("random", "m1"), "general", held, false)).toBe(false);
    expect(staleAfter(updated("random", "m1"), "general", held, false)).toBe(false);
    expect(staleAfter(deleted("general", "m1"), "general", null, false)).toBe(false);
  });

  it("asks again for any message of the channel while a request is out", () => {
    // The first load, and a pin so new the list held doesn't have it.
    expect(staleAfter(deleted("general", "m1"), "general", null, true)).toBe(true);
    expect(staleAfter(updated("general", "m1"), "general", null, true)).toBe(true);
    expect(staleAfter(deleted("general", "m9"), "general", held, true)).toBe(true);
    expect(staleAfter(updated("general", "m9"), "general", held, true)).toBe(true);
    expect(staleAfter(deleted("random", "m1"), "general", held, true)).toBe(false);
    expect(staleAfter(updated("random", "m1"), "general", held, true)).toBe(false);
  });

  it("leaves the list for a vote on a poll, pinned or with a request out", () => {
    expect(staleAfter(updated("general", "m1", poll), "general", held, false)).toBe(false);
    expect(staleAfter(updated("general", "m1", poll), "general", held, true)).toBe(false);
    expect(staleAfter(updated("general", "m1", poll), "general", null, true)).toBe(false);
  });

  it("asks again for a pinned poll deleted, however that is said", () => {
    expect(staleAfter(deleted("general", "m1"), "general", held, false)).toBe(true);
    expect(staleAfter(updated("general", "m1", { ...poll, deleted: true }), "general", held, false)).toBe(true);
  });

  it("leaves the list for any other event", () => {
    const created = event({ case: "messageCreated", value: create(MessageSchema, { channelId: "general", id: "m1" }) });
    expect(staleAfter(created, "general", held, true)).toBe(false);
  });
});

describe("wordsCut", () => {
  it("is not cut at three lines or fewer", () => {
    expect(wordsCut(22, 22)).toBe(false);
    expect(wordsCut(66, 22)).toBe(false);
  });

  it("is not cut at three lines a platform's rounding has grown", () => {
    // Android at density 2.625 and text size 1.5: three lines of
    // 32.625 points come to 99, over 97.875.
    expect(wordsCut(99, 32.625)).toBe(false);
  });

  it("is cut at four lines and more", () => {
    expect(wordsCut(88, 22)).toBe(true);
    expect(wordsCut(130.5, 32.625)).toBe(true);
  });
});
