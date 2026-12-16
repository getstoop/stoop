import { create, type MessageInitShape } from "@bufbuild/protobuf";
import { timestampFromMs } from "@bufbuild/protobuf/wkt";
import { ActivityCardKind, ActivityCardSchema, ActivitySection, ActivityTab } from "@stoop/gen/stoop/chat/v1/activity_pb";
import { MessageAuthorSchema, MessageSchema } from "@stoop/gen/stoop/chat/v1/message_pb";
import { ServerEventSchema } from "@stoop/gen/stoop/realtime/v1/realtime_pb";
import { describe, expect, it } from "vitest";
import {
  activityBadge,
  activityReadFlags,
  cardsAfterRead,
  forYouMark,
  markLabel,
  notificationsRead,
  readsOwnPost,
  refetchesActivity,
  threadsMark,
} from "./feed";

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
      "activityRead",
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

  it("reads one section of For you: conversations, or mentions and replies", () => {
    const dm = mention("dm:c", ["9"], { kind: ActivityCardKind.DM });
    const cards = [dm, mention("a", ["1"])];
    const dms = cardsAfterRead(cards, ActivityTab.FOR_YOU, {
      tab: ActivityTab.FOR_YOU,
      section: ActivitySection.DIRECT_MESSAGES,
    });
    expect(dms.map((c) => c.unread)).toEqual([false, true]);
    const mentions = cardsAfterRead(cards, ActivityTab.FOR_YOU, {
      tab: ActivityTab.FOR_YOU,
      section: ActivitySection.MENTIONS,
    });
    expect(mentions.map((c) => c.unread)).toEqual([true, false]);
  });

  it("keeps a card new while its count says more are unread than it holds", () => {
    const [card] = cardsAfterRead([mention("dm:c", ["9", "8"], { kind: ActivityCardKind.DM, newCount: 7 })], ActivityTab.FOR_YOU, {
      ids: ["9", "8"],
    });
    expect(card).toMatchObject({ unread: true, newCount: 5 });
  });

  it("reads whole cards by key, however many items they hold", () => {
    const cards = [mention("a", ["1"], { newCount: 9 }), mention("b", ["2"])];
    expect(cardsAfterRead(cards, ActivityTab.FOR_YOU, { cardKeys: ["a"] }).map((c) => c.unread)).toEqual([false, true]);
  });

  it("reads a conversation's card by its channel's marker", () => {
    const cards = [mention("dm:c", ["9"], { kind: ActivityCardKind.DM, channelId: "c", newCount: 7 }), mention("a", ["1"])];
    const after = cardsAfterRead(cards, ActivityTab.FOR_YOU, { channelId: "c" });
    expect(after.map((c) => c.unread)).toEqual([false, true]);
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
  const flags = (forYouAlert: boolean, threadsAlert: boolean, threadsUnread: boolean) => ({
    forYouAlert,
    threadsAlert,
    threadsUnread,
  });

  it("are red for For you when anything there is new", () => {
    expect(forYouMark(flags(true, false, false))).toBe("alert");
    expect(forYouMark(flags(false, true, true))).toBeNull();
  });

  it("are red for Threads when a thread names you, else the unread dot", () => {
    expect(threadsMark(flags(false, true, true))).toBe("alert");
    expect(threadsMark(flags(true, false, true))).toBe("unread");
    expect(threadsMark(flags(true, false, false))).toBeNull();
  });

  it("are red on the Activity tab for either alert, else the unread dot", () => {
    expect(activityBadge(flags(true, false, false))).toBe("alert");
    expect(activityBadge(flags(false, true, true))).toBe("alert");
    expect(activityBadge(flags(false, false, true))).toBe("unread");
    expect(activityBadge(flags(false, false, false))).toBeNull();
  });
});

describe("activityReadFlags", () => {
  it("takes what the badges show from a read elsewhere", () => {
    const read = event({ case: "activityRead", value: { forYouAlert: false, threadsAlert: true, threadsUnread: true } });
    expect(activityReadFlags(read)).toEqual({ forYouAlert: false, threadsAlert: true, threadsUnread: true });
  });

  it("is nothing for any other event", () => {
    expect(activityReadFlags(event({ case: "channelRead", value: {} }))).toBeNull();
  });
});

describe("notificationsRead", () => {
  it("clears a whole card's notifications by the ids the server read, past the five it holds", () => {
    const ids = ["1", "2", "3", "4", "5", "6", "7"];
    expect(notificationsRead({ cardKeys: ["mentions:c:p:unread"] }, ids)).toEqual({ itemIds: ids });
    expect(notificationsRead({ ids: ["1"] }, ["1"])).toEqual({ itemIds: ["1"] });
  });

  it("clears a tab's or a section's by where they are", () => {
    const read = { tab: ActivityTab.FOR_YOU, section: ActivitySection.MENTIONS };
    expect(notificationsRead(read, [])).toEqual({ activityTab: ActivityTab.FOR_YOU, section: ActivitySection.MENTIONS });
  });
});

describe("markLabel", () => {
  it("says Unread messages while a dot shows, red or neutral", () => {
    expect(markLabel("Activity", "alert")).toBe("Activity, Unread messages");
    expect(markLabel("Threads", "unread")).toBe("Threads, Unread messages");
    expect(markLabel("For you", null)).toBe("For you");
  });
});
