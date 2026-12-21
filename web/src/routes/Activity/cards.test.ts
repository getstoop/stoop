import type { Timestamp } from "@bufbuild/protobuf/wkt";
import { describe, expect, it } from "vitest";
import {
  type ActivityCard,
  ActivityCardKind,
  type ActivityItem,
  ActivityKind,
  ActivitySection,
} from "../../gen/stoop/chat/v1/activity_pb";
import {
  activityMark,
  cardPlace,
  cardsReadByOpening,
  cardTarget,
  chipOf,
  isOpenCard,
  itemTarget,
  newestUnreadItemId,
  placeTarget,
  railActivityTarget,
  sectionsOf,
  stackId,
  tabFromSearch,
  tabSearch,
} from "./cards";

const at = (seconds: number): Timestamp =>
  ({
    $typeName: "google.protobuf.Timestamp",
    seconds: BigInt(seconds),
    nanos: 0,
  }) as Timestamp;

const item = (id: string, over: Partial<ActivityItem> = {}): ActivityItem =>
  ({
    id,
    kind: ActivityKind.MENTION,
    messageId: `m-${id}`,
    preview: "",
    ...over,
  }) as ActivityItem;

const card = (
  key: string,
  kind: ActivityCardKind,
  over: Partial<ActivityCard> = {},
): ActivityCard =>
  ({
    key,
    kind,
    spaceId: kind === ActivityCardKind.DM ? "" : "s1",
    channelId: "c1",
    threadRootId: "",
    unread: true,
    newCount: 1,
    atYou: false,
    items: [item(`${key}-1`)],
    itemCount: 1,
    latestAt: at(100),
    ...over,
  }) as ActivityCard;

describe("sectionsOf", () => {
  it("puts For you's new cards under Direct messages or Mentions and replies, the rest under Seen", () => {
    const cards = [
      card("old", ActivityCardKind.MENTIONS, { latestAt: at(10) }),
      card("read", ActivityCardKind.MENTIONS, {
        unread: false,
        latestAt: at(90),
      }),
      card("dm", ActivityCardKind.DM, { latestAt: at(20) }),
      card("new", ActivityCardKind.MENTIONS, { latestAt: at(80) }),
    ];
    const sections = sectionsOf("for-you", cards);
    expect(
      sections.map((s) => [s.name, s.readable, s.cards.map((c) => c.key)]),
    ).toEqual([
      ["Direct messages", ActivitySection.DIRECT_MESSAGES, ["dm"]],
      ["Mentions and replies", ActivitySection.MENTIONS, ["new", "old"]],
      ["Seen", undefined, ["read"]],
    ]);
  });

  it("gives Threads New and Seen, newest first, empty ones left out", () => {
    const cards = [
      card("a", ActivityCardKind.THREAD, { latestAt: at(5) }),
      card("b", ActivityCardKind.THREAD, { latestAt: at(9) }),
    ];
    expect(sectionsOf("threads", cards).map((s) => s.name)).toEqual(["New"]);
    expect(sectionsOf("threads", cards)[0].cards.map((c) => c.key)).toEqual([
      "b",
      "a",
    ]);
    expect(sectionsOf("threads", [])).toEqual([]);
  });
});

describe("chipOf", () => {
  it("says what is new on a conversation or a thread, red when for you", () => {
    expect(chipOf(card("d", ActivityCardKind.DM, { newCount: 2 }))).toEqual({
      label: "2 new",
      at: false,
      alert: true,
    });
    const thread = card("t", ActivityCardKind.THREAD, { newCount: 3 });
    expect(chipOf(thread)).toEqual({ label: "3 new", at: false, alert: false });
    expect(chipOf({ ...thread, atYou: true })).toEqual({
      label: "3 new",
      at: true,
      alert: true,
    });
  });

  it("counts a stack's items, red while its mentions are new", () => {
    const stack = card("m", ActivityCardKind.MENTIONS, {
      items: [item("2"), item("1")],
      itemCount: 7,
    });
    expect(chipOf(stack)).toEqual({ label: "7", at: false, alert: true });
    expect(chipOf({ ...stack, unread: false })).toEqual({
      label: "7",
      at: false,
      alert: false,
    });
    expect(chipOf(card("one", ActivityCardKind.MENTIONS))).toBe(null);
  });
});

describe("placeTarget", () => {
  it("opens a conversation or a channel plain, a thread at its root", () => {
    const items = [item("2"), item("1")];
    expect(
      placeTarget(card("d", ActivityCardKind.DM, { items }), "for-you"),
    ).toEqual({
      to: "/activity/dm/$channelId",
      params: { channelId: "c1" },
      search: {},
    });
    expect(
      placeTarget(card("m", ActivityCardKind.MENTIONS, { items }), "for-you"),
    ).toEqual({
      to: "/activity/s/$spaceId/c/$channelId",
      params: { spaceId: "s1", channelId: "c1" },
      search: {},
    });
  });

  it("opens a thread's item in the thread", () => {
    const thread = card("t", ActivityCardKind.THREAD, { threadRootId: "root" });
    expect(
      itemTarget(
        thread,
        item("r", { messageId: "reply", threadRootId: "root" }),
        "threads",
      ).search,
    ).toEqual({ tab: "threads", t: "root", m: "reply" });
  });
});

describe("cardTarget", () => {
  it("opens a conversation at its first unread message", () => {
    expect(cardTarget(card("d", ActivityCardKind.DM), "for-you")).toEqual({
      to: "/activity/dm/$channelId",
      params: { channelId: "c1" },
      search: {},
    });
  });

  it("opens a thread at its root, landing on its first unread reply", () => {
    const thread = card("t", ActivityCardKind.THREAD, {
      threadRootId: "root",
      newCount: 3,
      firstUnreadMessageId: "first",
      items: [item("r", { messageId: "newest" })],
    });
    expect(cardTarget(thread, "threads")).toEqual({
      to: "/activity/s/$spaceId/c/$channelId",
      params: { spaceId: "s1", channelId: "c1" },
      search: { tab: "threads", t: "root", m: "first" },
    });
    // Read: the root alone, and the panel opens at the newest.
    expect(
      cardTarget(
        { ...thread, unread: false, firstUnreadMessageId: "" },
        "threads",
      ).search,
    ).toEqual({ tab: "threads", t: "root" });
  });

  // A conversation's thread has its own card on Threads, with no space.
  it("opens a conversation's thread in the conversation, at its first unread reply", () => {
    const thread = card("t", ActivityCardKind.THREAD, {
      spaceId: "",
      channelId: "d1",
      threadRootId: "root",
      firstUnreadMessageId: "first",
    });
    expect(cardTarget(thread, "threads")).toEqual({
      to: "/activity/dm/$channelId",
      params: { channelId: "d1" },
      search: { tab: "threads", t: "root", m: "first" },
    });
    expect(
      itemTarget(
        thread,
        item("r", { messageId: "reply", threadRootId: "root" }),
        "threads",
      ),
    ).toEqual({
      to: "/activity/dm/$channelId",
      params: { channelId: "d1" },
      search: { tab: "threads", t: "root", m: "reply" },
    });
  });

  it("opens a single mention at its message", () => {
    const c = card("m", ActivityCardKind.MENTIONS);
    expect(cardTarget(c, "for-you")).toEqual(
      itemTarget(c, c.items[0], "for-you"),
    );
    expect(itemTarget(c, c.items[0], "for-you").search).toEqual({
      m: "m-m-1",
    });
  });
});

describe("newestUnreadItemId", () => {
  // Item ids are UUIDv7: their order is their time.
  const dm = card("dm:c1", ActivityCardKind.DM, {
    items: [item("0193-b"), item("0193-a")],
  });
  const mention = card("mentions:c2:bea:unread", ActivityCardKind.MENTIONS, {
    items: [item("0193-c")],
  });
  const seen = card("mentions:c3:cy:read", ActivityCardKind.MENTIONS, {
    unread: false,
    items: [item("0193-z")],
  });

  it("is the newest item the tab's new cards hold", () => {
    expect(newestUnreadItemId([dm, mention, seen])).toBe("0193-c");
  });

  it("is a card's own newest item for that card", () => {
    expect(newestUnreadItemId([dm])).toBe("0193-b");
  });

  it("is nothing for a list with no new items", () => {
    expect(newestUnreadItemId([])).toBe("");
    expect(newestUnreadItemId([seen])).toBe("");
    expect(newestUnreadItemId([{ ...dm, items: [] }])).toBe("");
  });
});

describe("cardsReadByOpening", () => {
  const stack = card("mentions:c1:bea:unread", ActivityCardKind.MENTIONS, {
    items: [item("3"), item("2"), item("1")],
    itemCount: 9,
  });

  it("reads the whole card, by key, from its newest item", () => {
    expect(cardsReadByOpening(stack, stack.items[0])).toEqual([stack.key]);
  });

  it("reads nothing for an older item of a stack", () => {
    expect(cardsReadByOpening(stack, stack.items[2])).toEqual([]);
  });

  it("reads a single mention, and a conversation opened anyhow", () => {
    const one = card("o", ActivityCardKind.MENTIONS);
    expect(cardsReadByOpening(one, one.items[0])).toEqual(["o"]);
    const dm = card("dm:c1", ActivityCardKind.DM, {
      items: [item("2"), item("1")],
    });
    expect(cardsReadByOpening(dm, dm.items[0])).toEqual(["dm:c1"]);
    expect(cardsReadByOpening(dm, "place")).toEqual(["dm:c1"]);
    expect(cardsReadByOpening(stack, "place")).toEqual([]);
  });

  it("reads nothing for a seen card or a thread", () => {
    expect(
      cardsReadByOpening({ ...stack, unread: false }, stack.items[0]),
    ).toEqual([]);
    const thread = card("t", ActivityCardKind.THREAD);
    expect(cardsReadByOpening(thread, thread.items[0])).toEqual([]);
  });
});

describe("stackId", () => {
  it("is the same for a mention card new and seen", () => {
    expect(
      stackId(card("mentions:c1:bea:unread", ActivityCardKind.MENTIONS)),
    ).toBe(stackId(card("mentions:c1:bea:read", ActivityCardKind.MENTIONS)));
    expect(stackId(card("dm:c1", ActivityCardKind.DM))).toBe("dm:c1");
  });
});

describe("cardPlace", () => {
  it("names a conversation's thread by the conversation", () => {
    expect(cardPlace(card("t", ActivityCardKind.THREAD, { spaceId: "" }))).toBe(
      "conversation",
    );
    expect(cardPlace(card("t", ActivityCardKind.THREAD))).toBe("channel");
    expect(cardPlace(card("d", ActivityCardKind.DM))).toBe("direct-message");
    expect(cardPlace(card("m", ActivityCardKind.MENTIONS))).toBe("channel");
  });
});

describe("isOpenCard", () => {
  it("lights a conversation's thread by the panel's root", () => {
    const thread = card("t", ActivityCardKind.THREAD, {
      spaceId: "",
      channelId: "d1",
      threadRootId: "r",
    });
    expect(isOpenCard(thread, { channelId: "d1", threadRootId: "r" })).toBe(
      true,
    );
    expect(isOpenCard(thread, { channelId: "d1" })).toBe(false);
  });

  it("lights a thread by the panel's root", () => {
    const thread = card("t", ActivityCardKind.THREAD, { threadRootId: "r" });
    expect(isOpenCard(thread, { channelId: "c1", threadRootId: "r" })).toBe(
      true,
    );
    expect(isOpenCard(thread, { channelId: "c1" })).toBe(false);
  });

  it("lights a mention card holding the message opened from it", () => {
    const c = card("m", ActivityCardKind.MENTIONS);
    expect(isOpenCard(c, { channelId: "c1", messageId: "m-m-1" })).toBe(true);
    expect(isOpenCard(c, { channelId: "c1" })).toBe(false);
  });
});

describe("railActivityTarget", () => {
  it("carries the open channel or conversation into Activity", () => {
    expect(railActivityTarget("/s/s1/c/c1")).toEqual({
      to: "/activity/s/$spaceId/c/$channelId",
      params: { spaceId: "s1", channelId: "c1" },
    });
    expect(railActivityTarget("/dm/c2")).toEqual({
      to: "/activity/dm/$channelId",
      params: { channelId: "c2" },
    });
    expect(railActivityTarget("/activity/dm/c2")).toEqual({
      to: "/activity/dm/$channelId",
      params: { channelId: "c2" },
    });
  });

  it("opens Activity empty from any other page", () => {
    for (const path of ["/profile", "/s/s1", "/s/s1/events", "/dm/u/u1", "/"]) {
      expect(railActivityTarget(path)).toEqual({ to: "/activity" });
    }
  });
});

describe("activityMark", () => {
  it("is red for the reader, else white for an unread thread", () => {
    expect(activityMark(true, true)).toBe("alert");
    expect(activityMark(true, false)).toBe("alert");
    expect(activityMark(false, true)).toBe("unread");
    expect(activityMark(false, false)).toBe(null);
  });
});

describe("cardPlace", () => {
  it("names a conversation's thread by the conversation", () => {
    expect(cardPlace(card("t", ActivityCardKind.THREAD, { spaceId: "" }))).toBe(
      "conversation",
    );
    expect(cardPlace(card("t", ActivityCardKind.THREAD))).toBe("channel");
    expect(cardPlace(card("d", ActivityCardKind.DM))).toBe("direct-message");
    expect(cardPlace(card("m", ActivityCardKind.MENTIONS))).toBe("channel");
  });
});

describe("isOpenCard", () => {
  it("lights a conversation's thread by the panel's root", () => {
    const thread = card("t", ActivityCardKind.THREAD, {
      spaceId: "",
      channelId: "d1",
      threadRootId: "r",
    });
    expect(isOpenCard(thread, { channelId: "d1", threadRootId: "r" })).toBe(
      true,
    );
    expect(isOpenCard(thread, { channelId: "d1" })).toBe(false);
  });

  it("lights a conversation by its channel", () => {
    const dm = card("d", ActivityCardKind.DM);
    expect(isOpenCard(dm, { channelId: "c1" })).toBe(true);
    expect(isOpenCard(dm, { channelId: "c2" })).toBe(false);
  });
});

describe("tabFromSearch and tabSearch", () => {
  it("reads the three tabs, For you by default", () => {
    expect(tabFromSearch("threads")).toBe("threads");
    expect(tabFromSearch("reactions")).toBe("reactions");
    expect(tabFromSearch(undefined)).toBe("for-you");
    expect(tabFromSearch("other")).toBe("for-you");
  });

  it("leaves For you out of the address", () => {
    expect(tabSearch("for-you")).toBeUndefined();
    expect(tabSearch("threads")).toBe("threads");
    expect(tabSearch("reactions")).toBe("reactions");
  });
});
