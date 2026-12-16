import type { Timestamp } from "@bufbuild/protobuf/wkt";
import { describe, expect, it } from "vitest";
import {
  type ActivityCard,
  ActivityCardKind,
  type ActivityItem,
  ActivityKind,
} from "../../gen/stoop/chat/v1/activity_pb";
import {
  activityMark,
  cardTarget,
  idsReadByOpening,
  isOpenCard,
  itemTarget,
  railActivityTarget,
  sectionsOf,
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
    spaceId: "s1",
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
  it("puts For you's new cards under Mentions and replies, the rest under Seen", () => {
    const cards = [
      card("old", ActivityCardKind.MENTIONS, { latestAt: at(10) }),
      card("read", ActivityCardKind.MENTIONS, {
        unread: false,
        latestAt: at(90),
      }),
      card("new", ActivityCardKind.MENTIONS, { latestAt: at(80) }),
    ];
    const sections = sectionsOf("for-you", cards);
    expect(
      sections.map((s) => [s.name, s.counted, s.cards.map((c) => c.key)]),
    ).toEqual([
      ["Mentions and replies", true, ["new", "old"]],
      ["Seen", false, ["read"]],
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

describe("cardTarget", () => {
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

describe("idsReadByOpening", () => {
  const stack = card("s", ActivityCardKind.MENTIONS, {
    items: [item("3"), item("2"), item("1")],
    itemCount: 3,
  });

  it("reads the whole stack from its newest item", () => {
    expect(idsReadByOpening(stack, stack.items[0])).toEqual(["3", "2", "1"]);
  });

  it("reads nothing by id for an older item of a stack", () => {
    expect(idsReadByOpening(stack, stack.items[2])).toEqual([]);
  });

  it("reads a single mention", () => {
    const one = card("o", ActivityCardKind.MENTIONS);
    expect(idsReadByOpening(one, one.items[0])).toEqual(["o-1"]);
  });

  it("reads nothing by id for a read stack or a thread", () => {
    expect(
      idsReadByOpening({ ...stack, unread: false }, stack.items[0]),
    ).toEqual([]);
    const thread = card("t", ActivityCardKind.THREAD);
    expect(idsReadByOpening(thread, thread.items[0])).toEqual([]);
  });
});

describe("isOpenCard", () => {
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
  it("counts what is addressed to the reader, else dots an unread thread", () => {
    expect(activityMark(3, true)).toBe(3);
    expect(activityMark(0, true)).toBe("dot");
    expect(activityMark(0, false)).toBe(null);
  });
});
