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
  type Feed,
  forYouMark,
  markLabel,
  notificationsRead,
  refetchesActivity,
  showsCurrentList,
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

  // A post that read anything says so first, with ChannelRead or
  // ThreadRead: the message itself asks for nothing, whoever wrote it.
  it("leaves a new message to the read that came before it", () => {
    expect(refetchesActivity(event({ case: "messageCreated", value: row({}) }), "me")).toBe(false);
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
    expect(notificationsRead({ cardKeys: ["mentions:c:p:unread"], upToItemId: "7" }, ids)).toEqual({ itemIds: ids });
    expect(notificationsRead({ ids: ["1"] }, ["1"])).toEqual({ itemIds: ["1"] });
  });

  it("clears a tab's or a section's by where they are, no further than the cutoff sent", () => {
    const read = { tab: ActivityTab.FOR_YOU, section: ActivitySection.MENTIONS, upToItemId: "7" };
    expect(notificationsRead(read, [])).toEqual({
      activityTab: ActivityTab.FOR_YOU,
      section: ActivitySection.MENTIONS,
      upToItemId: "7",
    });
  });
});

describe("markLabel", () => {
  it("says Unread messages while a dot shows, red or neutral", () => {
    expect(markLabel("Activity", "alert")).toBe("Activity, Unread messages");
    expect(markLabel("Threads", "unread")).toBe("Threads, Unread messages");
    expect(markLabel("For you", null)).toBe("For you");
  });
});

describe("showsCurrentList", () => {
  const card = create(ActivityCardSchema, { key: "k", kind: ActivityCardKind.MENTIONS, unread: true });
  const ready = (over: Partial<Extract<Feed, { state: "ready" }>> = {}): Feed => ({
    state: "ready",
    token: "session",
    reader: { id: "me", username: "me" },
    cards: { [ActivityTab.FOR_YOU]: [card] },
    flags: { forYouAlert: true, threadsAlert: false, threadsUnread: false },
    ...over,
  });

  it("is false while the first load is out", () => {
    expect(showsCurrentList({ state: "loading" }, ActivityTab.FOR_YOU)).toBe(false);
    // A tab shown for the first time: the spinner, no cards of its own.
    expect(showsCurrentList(ready({ current: ActivityTab.FOR_YOU }), ActivityTab.THREADS)).toBe(false);
  });

  it("is false over a copy held from before while the tab loads again", () => {
    // Shown again after another tab, or back from the background.
    expect(showsCurrentList(ready(), ActivityTab.FOR_YOU)).toBe(false);
    expect(showsCurrentList(ready({ current: ActivityTab.THREADS }), ActivityTab.FOR_YOU)).toBe(false);
  });

  it("is false when the load failed", () => {
    expect(showsCurrentList({ state: "failed" }, ActivityTab.FOR_YOU)).toBe(false);
    expect(showsCurrentList(ready({ cards: {}, failed: ActivityTab.FOR_YOU }), ActivityTab.FOR_YOU)).toBe(false);
    expect(showsCurrentList({ state: "ended" }, ActivityTab.FOR_YOU)).toBe(false);
  });

  it("is true once a load for the tab has landed", () => {
    expect(showsCurrentList(ready({ current: ActivityTab.FOR_YOU }), ActivityTab.FOR_YOU)).toBe(true);
    // An empty list is current too.
    expect(
      showsCurrentList(ready({ cards: { [ActivityTab.THREADS]: [] }, current: ActivityTab.THREADS }), ActivityTab.THREADS),
    ).toBe(true);
  });
});
