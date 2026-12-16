import { create, type MessageInitShape } from "@bufbuild/protobuf";
import { timestampFromMs } from "@bufbuild/protobuf/wkt";
import { ActivityCardKind, ActivityCardSchema, ActivityTab } from "@stoop/gen/stoop/chat/v1/activity_pb";
import { MessageAuthorSchema, MessageSchema } from "@stoop/gen/stoop/chat/v1/message_pb";
import { ServerEventSchema } from "@stoop/gen/stoop/realtime/v1/realtime_pb";
import { describe, expect, it } from "vitest";
import { activityBadge, cardsAfterRead, readsOwnPost, refetchesActivity, threadsMark } from "./feed";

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

describe("cardsAfterRead", () => {
  const read = timestampFromMs(1);
  const mention = (key: string, ids: string[], over: MessageInitShape<typeof ActivityCardSchema> = {}) =>
    create(ActivityCardSchema, {
      key,
      kind: ActivityCardKind.MENTIONS,
      unread: true,
      newCount: ids.length,
      items: ids.map((id) => ({ id })),
      ...over,
    });
  const thread = (root: string) =>
    create(ActivityCardSchema, {
      key: `thread:${root}`,
      kind: ActivityCardKind.THREAD,
      threadRootId: root,
      unread: true,
      newCount: 4,
      atYou: true,
      firstUnreadMessageId: "r1",
      items: [{ id: "t9" }],
    });

  it("reads a stack whose items were all read, and leaves the rest new", () => {
    const cards = [mention("a", ["1", "2"]), mention("b", ["3", "4"])];
    const [a, b] = cardsAfterRead(cards, ActivityTab.FOR_YOU, { ids: ["1", "2", "3"] });
    expect(a).toMatchObject({ unread: false, newCount: 0 });
    expect(a.items.every((item) => item.readAt)).toBe(true);
    expect(b).toMatchObject({ unread: true, newCount: 1 });
  });

  it("reads every new card of the tab Mark all read named, and no other tab's", () => {
    const cards = [mention("a", ["1"]), thread("root")];
    expect(cardsAfterRead(cards, ActivityTab.FOR_YOU, { tab: ActivityTab.FOR_YOU }).every((c) => !c.unread)).toBe(true);
    expect(cardsAfterRead(cards, ActivityTab.THREADS, { tab: ActivityTab.FOR_YOU })).toBe(cards);
  });

  it("reads a thread card by its marker, with its count and @ gone", () => {
    const [card] = cardsAfterRead([thread("root")], ActivityTab.THREADS, { threadRootId: "root" });
    expect(card).toMatchObject({ unread: false, newCount: 0, atYou: false, firstUnreadMessageId: "" });
    const other = [thread("other")];
    expect(cardsAfterRead(other, ActivityTab.THREADS, { threadRootId: "root" })).toBe(other);
  });

  it("leaves read cards and untouched cards as they were", () => {
    const cards = [mention("a", ["1"], { unread: false, items: [{ id: "1", readAt: read }] })];
    expect(cardsAfterRead(cards, ActivityTab.FOR_YOU, { ids: ["1"] })).toBe(cards);
  });
});

describe("badge marks", () => {
  it("number the Threads side's mentions and replies, or dot new replies alone", () => {
    expect(threadsMark({ forYou: 0, threads: 2, threadsUnread: true })).toBe(2);
    expect(threadsMark({ forYou: 3, threads: 0, threadsUnread: true })).toBe("dot");
    expect(threadsMark({ forYou: 3, threads: 0, threadsUnread: false })).toBeNull();
  });

  it("number the Activity tab with both sides added up, or dot new thread replies alone", () => {
    expect(activityBadge({ forYou: 1, threads: 2, threadsUnread: true })).toBe(3);
    expect(activityBadge({ forYou: 1, threads: 0, threadsUnread: true })).toBe(1);
    expect(activityBadge({ forYou: 0, threads: 0, threadsUnread: true })).toBe("dot");
    expect(activityBadge({ forYou: 0, threads: 0, threadsUnread: false })).toBeNull();
  });
});
