import { create, type MessageInitShape } from "@bufbuild/protobuf";
import { timestampFromMs } from "@bufbuild/protobuf/wkt";
import {
  type ActivityCard,
  ActivityCardKind,
  ActivityCardSchema,
  type ActivityItem,
  ActivityItemSchema,
  ActivityKind,
  ActivitySection,
  ActivityTab,
} from "@stoop/gen/stoop/chat/v1/activity_pb";
import { describe, expect, it } from "vitest";
import {
  cardReadByOpening,
  cardTarget,
  chipOf,
  chipWords,
  goToLabel,
  itemTarget,
  itemWords,
  kindWord,
  placeOf,
  placeTarget,
  rowsOf,
  newestItemId,
  stackId,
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

const dm = (key: string, at: number, items: ActivityItem[]): ActivityCard =>
  create(ActivityCardSchema, {
    key,
    kind: ActivityCardKind.DM,
    channelId: "conversation",
    unread: true,
    latestAt: timestampFromMs(at),
    items,
    itemCount: items.length,
    newCount: items.length,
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
    row.kind === "head" ? `# ${row.title}` : row.kind === "caughtUp" ? "caught up" : `${row.kind} ${row.key}`,
  );

describe("rowsOf", () => {
  it("lays For you out as Mentions and replies, then Seen, newest first in each", () => {
    const cards = [
      mentions("old", 1, [item("a", { readAt: timestampFromMs(2) })], false),
      mentions("b", 5, [item("b")]),
      mentions("c", 9, [item("c")]),
    ];
    expect(shape(rowsOf(ActivityTab.FOR_YOU, cards, new Set()))).toEqual([
      "# Mentions and replies",
      "card c",
      "card b",
      "# Seen",
      "card old",
    ]);
  });

  it("names Threads' new section New and leaves an empty Seen out", () => {
    expect(shape(rowsOf(ActivityTab.THREADS, [thread("t", 1)], new Set()))).toEqual(["# New", "card t"]);
  });

  it("says caught up with no new cards, above Seen, or alone with none seen either", () => {
    expect(shape(rowsOf(ActivityTab.THREADS, [], new Set()))).toEqual(["caught up"]);
    expect(shape(rowsOf(ActivityTab.FOR_YOU, [thread("t", 1, { unread: false })], new Set()))).toEqual([
      "caught up",
      "# Seen",
      "card t",
    ]);
  });

  it("puts Direct messages above Mentions and replies, each readable by its button", () => {
    const rows = rowsOf(ActivityTab.FOR_YOU, [mentions("m", 9, [item("m")]), dm("d", 1, [item("d")])], new Set());
    expect(shape(rows)).toEqual(["# Direct messages", "card d", "# Mentions and replies", "card m"]);
    expect(rows[0]).toMatchObject({ section: ActivitySection.DIRECT_MESSAGES });
    expect(rows[2]).toMatchObject({ section: ActivitySection.MENTIONS });
  });

  it("lists an open stack's items under it, newest first, then its link; a closed one keeps them in", () => {
    const stack = mentions("s", 1, [item("2"), item("1")]);
    expect(shape(rowsOf(ActivityTab.FOR_YOU, [stack], new Set(["s"])))).toEqual([
      "# Mentions and replies",
      "card s",
      "item s:2",
      "item s:1",
      "goTo s:go",
    ]);
    const [, closed] = rowsOf(ActivityTab.FOR_YOU, [stack], new Set());
    expect(closed).toMatchObject({ kind: "card", stack: true, expanded: false });
  });

  it("makes a stack of any card of more than one item", () => {
    const rows = rowsOf(
      ActivityTab.FOR_YOU,
      [dm("d", 1, [item("2"), item("1")]), thread("t", 2, { items: [item("a"), item("b")] })],
      new Set(),
    );
    expect(rows.filter((row) => row.kind === "card").every((row) => row.kind === "card" && row.stack)).toBe(true);
  });

  it("keeps a mention stack open once it is read, its key's read state aside", () => {
    expect(stackId(mentions("mentions:c:p:unread", 1, []))).toBe("mentions:c:p");
    expect(stackId(thread("thread:root", 1))).toBe("thread:root");
    const read = mentions("mentions:c:p:read", 1, [item("2"), item("1")], false);
    const [, , card] = rowsOf(ActivityTab.FOR_YOU, [read], new Set(["mentions:c:p"]));
    expect(card).toMatchObject({ kind: "card", key: "mentions:c:p:read", expanded: true });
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

  it("opens a conversation at its own landing, and its link the same", () => {
    const card = dm("d", 1, [item("1", { kind: ActivityKind.DM })]);
    expect(cardTarget(card)).toEqual({ kind: "channel", spaceId: "", channelId: "conversation", messageId: "" });
    expect(placeTarget(card)).toEqual(cardTarget(card));
  });

  // A dm item about a reply also sent to the conversation.
  it("opens a stack's line in its thread when it is a reply in one", () => {
    const card = dm("d", 1, [item("2", { kind: ActivityKind.DM, threadRootId: "root" }), item("1")]);
    expect(itemTarget(card, card.items[0])).toEqual({
      kind: "thread",
      spaceId: "",
      channelId: "conversation",
      rootId: "root",
      messageId: "m-2",
    });
  });

  it("opens a conversation's thread on the conversation's thread screen, at its first unread reply", () => {
    expect(cardTarget(thread("t", 1, { spaceId: "", channelId: "conversation" }))).toEqual({
      kind: "thread",
      spaceId: "",
      channelId: "conversation",
      rootId: "root",
      messageId: "reply1",
    });
  });

  it("opens a mention, and a stack's line, at the message", () => {
    const card = mentions("s", 1, [item("2"), item("1")]);
    expect(cardTarget(card)).toEqual({ kind: "channel", spaceId: "s1", channelId: "general", messageId: "m-2" });
    expect(itemTarget(card, card.items[1]).messageId).toBe("m-1");
  });
});

describe("placeOf", () => {
  it("says a conversation's card, and a thread's in one, as a direct message", () => {
    expect(placeOf(dm("d", 1, []))).toBe("Direct message");
    expect(placeOf(thread("t", 1, { spaceId: "", channelId: "conversation" }), "conversation")).toBe("Direct message");
  });

  it("says a space's channel and space, or … while the name isn't known", () => {
    expect(placeOf(thread("t", 1), "general", "The Porch")).toBe("#general · The Porch");
    expect(placeOf(mentions("s", 1, []))).toBe("…");
  });
});

describe("cardReadByOpening", () => {
  const card = mentions("s", 1, [item("3"), item("2", { readAt: timestampFromMs(1) }), item("1")]);

  it("reads the whole card by its key when the newest is opened, up to the newest item it held", () => {
    expect(cardReadByOpening(card, card.items[0])).toEqual({ cardKeys: ["s"], upToItemId: "3" });
  });

  it("reads nothing for an older line, so the stack holds still", () => {
    expect(cardReadByOpening(card, card.items[2])).toBeNull();
    expect(cardReadByOpening(card, card.items[1])).toBeNull();
  });

  it("reads nothing for a conversation, a thread or a card under Seen", () => {
    expect(cardReadByOpening(dm("d", 1, [item("1")]), item("1"))).toBeNull();
    expect(cardReadByOpening(thread("t", 1), item("r9"))).toBeNull();
    expect(cardReadByOpening({ ...card, unread: false }, card.items[0])).toBeNull();
  });
});

describe("swipeRead", () => {
  it("moves a conversation's read marker up to the newest message the card showed", () => {
    expect(swipeRead(dm("d", 1, [item("2"), item("1")]))).toEqual({ channelId: "conversation", messageId: "m-2" });
  });

  it("reads a whole mention card by its key, up to the newest item it held", () => {
    expect(swipeRead(mentions("s", 1, [item("2"), item("1", { readAt: timestampFromMs(1) })]))).toEqual({
      cardKeys: ["s"],
      upToItemId: "2",
    });
  });

  it("moves a thread card's marker up to its newest reply", () => {
    expect(swipeRead(thread("t", 1))).toEqual({ threadRootId: "root", replyId: "reply9" });
  });

  it("moves a conversation's thread's marker, not the conversation's", () => {
    expect(swipeRead(thread("t", 1, { spaceId: "", channelId: "conversation" }))).toEqual({
      threadRootId: "root",
      replyId: "reply9",
    });
  });

  // A dm item about a reply also sent to the conversation names a
  // message its timeline shows.
  it("names a timeline message for a conversation, a dm item on an also-sent reply included", () => {
    const card = dm("d", 1, [item("3", { kind: ActivityKind.DM, threadRootId: "root", messageId: "m-3" }), item("1")]);
    expect(swipeRead(card)).toEqual({ channelId: "conversation", messageId: "m-3" });
  });

  // Two replies sent at once can have their items in the other order.
  it("names the newest message, not the newest item's", () => {
    const items = [
      item("r9", { kind: ActivityKind.THREAD_REPLY, messageId: "reply8" }),
      item("r8", { kind: ActivityKind.THREAD_REPLY, messageId: "reply9" }),
    ];
    expect(swipeRead(thread("t", 1, { items }))).toEqual({ threadRootId: "root", replyId: "reply9" });
  });

  it("does nothing for a card that holds nothing", () => {
    expect(swipeRead(thread("t", 1, { items: [] }))).toBeNull();
    expect(swipeRead(dm("d", 1, []))).toBeNull();
    expect(swipeRead(mentions("s", 1, []))).toBeNull();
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
    expect(chipWords(mentions("s", 1, [item("2"), item("1")]))).toBe("2 new");
    expect(chipWords(mentions("s", 1, [item("2"), item("1")], false))).toBe("2");
    expect(chipWords(thread("t", 1, { newCount: 4, atYou: true }))).toBe("@ · 4 new");
    expect(chipWords(mentions("one", 1, [item("1")]))).toBe("");
  });

  it("says nothing more of a conversation than its words", () => {
    expect(kindWord(dm("d", 1, [item("1", { kind: ActivityKind.DM })]))).toBe("");
  });
});

describe("chipOf", () => {
  it("is red N new on a new conversation", () => {
    expect(chipOf({ ...dm("d", 1, [item("1")]), newCount: 3 })).toEqual({ label: "3 new", at: false, alert: true });
  });

  it("is red on a thread only when it names you", () => {
    expect(chipOf(thread("t", 1, { newCount: 2 }))).toMatchObject({ label: "2 new", alert: false });
    expect(chipOf(thread("t", 1, { newCount: 2, atYou: true }))).toMatchObject({ at: true, alert: true });
  });

  // At you there for any unread item: nobody need have been named.
  it("is red with no @ on a conversation's thread that is at you, chip and spoken words alike", () => {
    const card = thread("t", 1, { spaceId: "", channelId: "conversation", newCount: 2, atYou: true });
    expect(chipOf(card)).toEqual({ label: "2 new", at: false, alert: true });
    expect(chipWords(card)).toBe("2 new");
  });

  it("is a stack's count, red while its mentions are new", () => {
    expect(chipOf(mentions("s", 1, [item("2"), item("1")]))).toEqual({ label: "2", at: false, alert: true });
    expect(chipOf(mentions("s", 1, [item("2"), item("1")], false))).toMatchObject({ alert: false });
    expect(chipOf(mentions("one", 1, [item("1")]))).toBeNull();
  });
});

describe("goToLabel", () => {
  it("names the place an open stack's link goes to", () => {
    expect(goToLabel(dm("d", 1, []))).toBe("Go to direct message");
    expect(goToLabel(thread("t", 1))).toBe("Go to thread");
    expect(goToLabel(mentions("s", 1, []))).toBe("Go to channel");
  });
});

describe("newestItemId", () => {
  it("is the newest item of every card a tab or section holds", () => {
    const cards = [
      mentions("a", 3, [item("0193a"), item("01920")]),
      dm("d", 2, [item("0194b"), item("01931")]),
      thread("t", 1, { items: [item("01945", { kind: ActivityKind.THREAD_REPLY })] }),
    ];
    expect(newestItemId(cards)).toBe("0194b");
  });

  it("is a card's own newest for a read of that card", () => {
    expect(newestItemId([mentions("a", 3, [item("0193a"), item("01920")])])).toBe("0193a");
  });

  it("is nothing for a list that holds no items, so nothing is read", () => {
    expect(newestItemId([])).toBe("");
    expect(newestItemId([mentions("a", 1, [])])).toBe("");
  });
});
