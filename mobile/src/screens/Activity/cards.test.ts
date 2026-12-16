import { create, type MessageInitShape } from "@bufbuild/protobuf";
import { timestampFromMs } from "@bufbuild/protobuf/wkt";
import {
  type ActivityCard,
  ActivityCardKind,
  ActivityCardSchema,
  type ActivityItem,
  ActivityItemSchema,
  ActivityKind,
  ActivityTab,
} from "@stoop/gen/stoop/chat/v1/activity_pb";
import { describe, expect, it } from "vitest";
import {
  cardTarget,
  chipWords,
  idsReadByOpening,
  itemTarget,
  itemWords,
  kindWord,
  rowsOf,
  swipeRead,
} from "./cards";

const item = (id: string, over: MessageInitShape<typeof ActivityItemSchema> = {}): ActivityItem =>
  create(ActivityItemSchema, { id, kind: ActivityKind.MENTION, messageId: `m-${id}`, ...over });

const mentions = (key: string, at: number, items: ActivityItem[], unread = true): ActivityCard =>
  create(ActivityCardSchema, {
    key,
    kind: ActivityCardKind.MENTIONS,
    spaceId: "s1",
    channelId: "general",
    unread,
    latestAt: timestampFromMs(at),
    items,
    itemCount: items.length,
  });

const thread = (key: string, at: number, over: MessageInitShape<typeof ActivityCardSchema> = {}): ActivityCard =>
  create(ActivityCardSchema, {
    key,
    kind: ActivityCardKind.THREAD,
    spaceId: "s1",
    channelId: "general",
    threadRootId: "root",
    unread: true,
    latestAt: timestampFromMs(at),
    items: [item("r9", { kind: ActivityKind.THREAD_REPLY, messageId: "reply9" })],
    firstUnreadMessageId: "reply1",
    ...over,
  });

const shape = (rows: ReturnType<typeof rowsOf>) =>
  rows.map((row) =>
    row.kind === "head" ? `# ${row.title} ${row.count ?? ""}`.trim() : row.kind === "caughtUp" ? "caught up" : `${row.kind} ${row.key}`,
  );

describe("rowsOf", () => {
  it("lays For you out as Mentions and replies, then Seen, newest first in each", () => {
    const cards = [
      mentions("old", 1, [item("a", { readAt: timestampFromMs(2) })], false),
      mentions("b", 5, [item("b")]),
      mentions("c", 9, [item("c")]),
    ];
    expect(shape(rowsOf(ActivityTab.FOR_YOU, cards, new Set()))).toEqual([
      "# Mentions and replies 2",
      "card c",
      "card b",
      "# Seen",
      "card old",
    ]);
  });

  it("names Threads' new section New and leaves an empty Seen out", () => {
    expect(shape(rowsOf(ActivityTab.THREADS, [thread("t", 1)], new Set()))).toEqual(["# New 1", "card t"]);
  });

  it("says caught up with no new cards, above Seen, or alone with none seen either", () => {
    expect(shape(rowsOf(ActivityTab.THREADS, [], new Set()))).toEqual(["caught up"]);
    expect(shape(rowsOf(ActivityTab.FOR_YOU, [thread("t", 1, { unread: false })], new Set()))).toEqual([
      "caught up",
      "# Seen",
      "card t",
    ]);
  });

  it("lists an open stack's items under it, newest first; a closed one keeps them in", () => {
    const stack = mentions("s", 1, [item("2"), item("1")]);
    expect(shape(rowsOf(ActivityTab.FOR_YOU, [stack], new Set(["s"])))).toEqual([
      "# Mentions and replies 1",
      "card s",
      "item s:2",
      "item s:1",
    ]);
    const [, closed] = rowsOf(ActivityTab.FOR_YOU, [stack], new Set());
    expect(closed).toMatchObject({ kind: "card", stack: true, expanded: false });
  });

  it("never opens a single mention as a stack", () => {
    const [, single] = rowsOf(ActivityTab.FOR_YOU, [mentions("one", 1, [item("1")])], new Set(["one"]));
    expect(single).toMatchObject({ kind: "card", stack: false, expanded: false });
  });
});

describe("where a card opens", () => {
  it("opens a new thread at its first unread reply", () => {
    expect(cardTarget(thread("t", 1))).toEqual({
      kind: "thread",
      spaceId: "s1",
      channelId: "general",
      rootId: "root",
      messageId: "reply1",
    });
  });

  it("opens a read thread at its newest reply", () => {
    expect(cardTarget(thread("t", 1, { unread: false, firstUnreadMessageId: "" })).messageId).toBe("reply9");
  });

  it("opens a mention, and a stack's line, at the message", () => {
    const card = mentions("s", 1, [item("2"), item("1")]);
    expect(cardTarget(card)).toEqual({ kind: "channel", spaceId: "s1", channelId: "general", messageId: "m-2" });
    expect(itemTarget(card, card.items[1]).messageId).toBe("m-1");
  });
});

describe("idsReadByOpening", () => {
  const card = mentions("s", 1, [item("3"), item("2", { readAt: timestampFromMs(1) }), item("1")]);

  it("reads the whole stack's unread items when the newest is opened", () => {
    expect(idsReadByOpening(card, card.items[0])).toEqual(["3", "1"]);
  });

  it("reads an older unread item alone, and nothing for a read one", () => {
    expect(idsReadByOpening(card, card.items[2])).toEqual(["1"]);
    expect(idsReadByOpening(card, card.items[1])).toEqual([]);
  });

  it("reads nothing for a thread or a card under Seen", () => {
    expect(idsReadByOpening(thread("t", 1), item("r9"))).toEqual([]);
    expect(idsReadByOpening({ ...card, unread: false }, card.items[0])).toEqual([]);
  });
});

describe("swipeRead", () => {
  it("reads a mention card's unread items by id", () => {
    const card = mentions("s", 1, [item("2"), item("1", { readAt: timestampFromMs(1) })]);
    expect(swipeRead(card)).toEqual({ ids: ["2"] });
  });

  it("moves a thread card's marker", () => {
    expect(swipeRead(thread("t", 1))).toEqual({ threadRootId: "root" });
  });

  it("does nothing under Seen", () => {
    expect(swipeRead(thread("t", 1, { unread: false }))).toBeNull();
  });
});

describe("itemWords", () => {
  it("lights the reader's handle", () => {
    const { tag, parts } = itemWords(item("1", { preview: "hi @ada, look" }), "ada");
    expect(tag).toBe("");
    expect(parts).toEqual([
      { text: "hi ", mention: false },
      { text: "@ada", mention: true },
      { text: ", look", mention: false },
    ]);
  });

  it("tags @channel and @here once, taking the token out of the words", () => {
    const channel = itemWords(item("1", { preview: "@channel room is booked", mentionsEntireChannel: true }), "ada");
    expect(channel.tag).toBe("@channel");
    expect(channel.parts).toEqual([{ text: "room is booked", mention: false }]);
    expect(itemWords(item("2", { preview: "hey @here", mentionsHere: true }), "ada").tag).toBe("@here");
  });
});

describe("what a screen reader hears", () => {
  it("says a thread card's kind, and a mention's or a reply's by its item", () => {
    const card = mentions("s", 1, [item("2", { kind: ActivityKind.REPLY }), item("1")]);
    expect(kindWord(thread("t", 1))).toBe("Thread reply");
    expect(kindWord(card)).toBe("Reply");
    expect(kindWord(card, card.items[1])).toBe("Mention");
  });

  it("says a new stack's count as new, a read one's bare, and a new thread's with its @", () => {
    expect(chipWords(mentions("s", 1, [item("2"), item("1")]), true)).toBe("2 new");
    expect(chipWords(mentions("s", 1, [item("2"), item("1")], false), true)).toBe("2");
    expect(chipWords(thread("t", 1, { newCount: 4, atYou: true }), false)).toBe("@ · 4 new");
    expect(chipWords(mentions("one", 1, [item("1")]), false)).toBe("");
  });
});
