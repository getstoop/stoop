import { create, type MessageInitShape } from "@bufbuild/protobuf";
import { MessageAuthorSchema, MessageSchema } from "@stoop/gen/stoop/chat/v1/message_pb";
import { ServerEventSchema } from "@stoop/gen/stoop/realtime/v1/realtime_pb";
import { describe, expect, it } from "vitest";
import { readsOwnPost, refetchesActivity } from "./feed";

const row = (init: MessageInitShape<typeof MessageSchema>) => {
  const made = create(MessageSchema, init);
  made.channelId = "c1";
  made.author ??= create(MessageAuthorSchema, { id: "me" });
  return made;
};

// A payload of any case, its fields left at their defaults.
const event = (payload: { case: string; value: object }) => create(ServerEventSchema, { payload } as never);

describe("refetchesActivity", () => {
  it("asks again for an item, a read, a deletion and a mute", () => {
    for (const kind of [
      "activityItemCreated",
      "channelRead",
      "threadRead",
      "messageDeleted",
      "channelDeleted",
      "spaceDeleted",
      "channelMuted",
      "spaceMuted",
      "threadMuted",
    ]) {
      expect(refetchesActivity(event({ case: kind, value: {} }), "me"), kind).toBe(true);
    }
  });

  it("asks again for a message updated as deleted, and no other update", () => {
    expect(refetchesActivity(event({ case: "messageUpdated", value: row({ deleted: true }) }), "me")).toBe(true);
    expect(refetchesActivity(event({ case: "messageUpdated", value: row({}) }), "me")).toBe(false);
  });

  it("asks again for the reader's own post only", () => {
    expect(refetchesActivity(event({ case: "messageCreated", value: row({}) }), "me")).toBe(true);
    expect(
      refetchesActivity(event({ case: "messageCreated", value: row({ author: { id: "them" } }) }), "me"),
    ).toBe(false);
  });

  it("asks again when the reader's own role or membership changed", () => {
    expect(refetchesActivity(event({ case: "memberRemoved", value: { userId: "me" } }), "me")).toBe(true);
    expect(refetchesActivity(event({ case: "memberRoleChanged", value: { userId: "me" } }), "me")).toBe(true);
    expect(refetchesActivity(event({ case: "memberRemoved", value: { userId: "them" } }), "me")).toBe(false);
    expect(refetchesActivity(event({ case: "memberRemoved", value: { userId: "me" } }), undefined)).toBe(false);
  });

  it("leaves reports and everything else alone", () => {
    expect(refetchesActivity(event({ case: "reportsChanged", value: {} }), "me")).toBe(false);
    expect(refetchesActivity(event({ case: "reactionsChanged", value: {} }), "me")).toBe(false);
  });
});

describe("readsOwnPost", () => {
  it("is the reader's own message, and nobody else's", () => {
    expect(readsOwnPost(row({}), "me")).toBe(true);
    expect(readsOwnPost(row({ author: { id: "them" } }), "me")).toBe(false);
    expect(readsOwnPost(row({}), undefined)).toBe(false);
  });

  it("counts a reply only in its thread, which moves the thread's marker", () => {
    expect(readsOwnPost(row({ threadRootId: "root", inChannel: false }), "me")).toBe(true);
  });

  it("skips quiet system rows only: the reader's poll and its closing row count", () => {
    const quiet = row({ quiet: true, event: { kind: { case: "channelRenamed", value: {} } } });
    const poll = row({ event: { kind: { case: "poll", value: { question: "Friday?" } } } });
    const closed = row({ event: { kind: { case: "pollClosed", value: { question: "Friday?" } } } });
    expect(readsOwnPost(quiet, "me")).toBe(false);
    expect(readsOwnPost(poll, "me")).toBe(true);
    expect(readsOwnPost(closed, "me")).toBe(true);
  });

  it("is not the reader's reminder the server delivered", () => {
    const reminder = row({ content: "Order the pizza", event: { kind: { case: "reminder", value: {} } } });
    expect(readsOwnPost(reminder, "me")).toBe(false);
  });
});
