import { create } from "@bufbuild/protobuf";
import { timestampFromDate } from "@bufbuild/protobuf/wkt";
import { describe, expect, it } from "vitest";
import {
  type Message,
  MessageSchema,
  SystemEventSchema,
  ThreadSummarySchema,
} from "../../../gen/stoop/chat/v1/message_pb";
import {
  estimateSize,
  indexOfMessage,
  indexOfNewLine,
  isOwnPost,
  type ListItem,
  listItems,
} from "./items";

const now = new Date(2026, 9, 21, 12, 0);

const message = (id: string, at: Date, authorId = "dee"): Message =>
  create(MessageSchema, {
    id,
    channelId: "c1",
    author: { id: authorId },
    createdAt: timestampFromDate(at),
  });

const rows = (items: ListItem[]) =>
  items.map((item) => {
    switch (item.kind) {
      case "message":
        return `${item.key}${item.continued ? " +" : ""}${item.blocked ? " (opened)" : ""}`;
      case "blocked":
        return `${item.message.id} (blocked)`;
      case "head":
        return item.rootId ? `<head root=${item.rootId}>` : "<head>";
      case "foot":
        return "<foot>";
      case "system":
        return `${item.key} (system)`;
      case "poll":
        return `${item.key} (poll)${item.blocked ? " (opened)" : ""}`;
      case "reminder":
        return `${item.key} (reminder)${item.blocked ? " (opened)" : ""}`;
      case "event":
        return `${item.key} (event)${item.blocked ? " (opened)" : ""}`;
      case "eventLine":
        return `${item.key} (event line)`;
      default:
        return `[${item.label}]`;
    }
  });

const system = (id: string, at: Date): Message => {
  const made = message(id, at);
  made.quiet = true;
  made.event = create(SystemEventSchema, {
    kind: { case: "memberLeft", value: {} },
  });
  return made;
};

describe("system rows", () => {
  const at = (minute: number, second: number) =>
    new Date(2026, 9, 21, 9, minute, second);
  const items = listItems({
    messages: [
      message("01", at(0, 0)),
      system("02", at(0, 10)),
      message("03", at(0, 20)),
    ],
    firstNewId: undefined,
    inThread: false,
    now,
  });

  it("are items of their own, and break a run of messages", () => {
    expect(rows(items)).toEqual([
      "<head>",
      "[Today]",
      "01",
      "02 (system)",
      "03",
      "<foot>",
    ]);
  });

  it("are found by a jump, and have a height before measuring", () => {
    expect(indexOfMessage(items, "02")).toBe(3);
    expect(estimateSize(items[3])).toBeGreaterThan(0);
  });
});

describe("reminders", () => {
  const at = (second: number) => new Date(2026, 9, 21, 9, 0, second);
  // The same author all within a minute: a message would continue the
  // one before it, a reminder never does, nor is continued.
  const reminder = (id: string): Message => {
    const made = message(id, at(10));
    made.event = create(SystemEventSchema, {
      kind: { case: "reminder", value: {} },
    });
    return made;
  };
  const items = listItems({
    messages: [message("01", at(0)), reminder("02"), message("03", at(20))],
    firstNewId: undefined,
    inThread: false,
    now,
  });

  it("are items of their own that break a run", () => {
    expect(rows(items)).toEqual([
      "<head>",
      "[Today]",
      "01",
      "02 (reminder)",
      "03",
      "<foot>",
    ]);
  });

  it("are found by a jump, with room for a line of text", () => {
    expect(indexOfMessage(items, "02")).toBe(3);
    expect(estimateSize(items[3])).toBeGreaterThan(40);
  });
});

describe("an event's lines", () => {
  const at = (second: number) => new Date(2026, 9, 21, 9, 0, second);
  const line = (id: string, kind: "eventStarted" | "eventChanged") => {
    const made = message(id, at(10));
    made.event = create(SystemEventSchema, {
      kind: { case: kind, value: { title: "Movie night" } },
    });
    return made;
  };
  const items = listItems({
    messages: [
      message("01", at(0)),
      line("02", "eventStarted"),
      line("03", "eventChanged"),
      message("04", at(20)),
    ],
    firstNewId: undefined,
    inThread: false,
    blocked: new Set(["dee"]),
    now,
  });

  it("are items of their own, shown whoever posted them", () => {
    expect(rows(items)).toEqual([
      "<head>",
      "[Today]",
      "01 (blocked)",
      "02 (event line)",
      "03 (event line)",
      "04 (blocked)",
      "<foot>",
    ]);
  });

  it("are found by a jump, at a reminder's size", () => {
    expect(indexOfMessage(items, "03")).toBe(4);
    expect(estimateSize(items[4])).toBeGreaterThanOrEqual(52);
  });
});

describe("polls", () => {
  const at = (second: number) => new Date(2026, 9, 21, 9, 0, second);
  const poll = (id: string, options: number): Message => {
    const made = message(id, at(10));
    made.event = create(SystemEventSchema, {
      kind: {
        case: "poll",
        value: {
          question: "Friday?",
          options: Array.from({ length: options }, (_, index) => ({
            id: index + 1,
            text: `Option ${index + 1}`,
          })),
        },
      },
    });
    return made;
  };
  // All by the same author within the minute.
  const items = listItems({
    messages: [message("01", at(0)), poll("02", 3), message("03", at(20))],
    firstNewId: undefined,
    inThread: false,
    now,
  });

  it("are items of their own, never continuing or continued", () => {
    expect(rows(items)).toEqual([
      "<head>",
      "[Today]",
      "01",
      "02 (poll)",
      "03",
      "<foot>",
    ]);
  });

  it("are found by a jump, and grow with their options before measuring", () => {
    expect(indexOfMessage(items, "02")).toBe(3);
    const ten = listItems({
      messages: [poll("04", 10)],
      firstNewId: undefined,
      inThread: false,
      now,
    });
    expect(estimateSize(ten[2])).toBeGreaterThan(estimateSize(items[3]));
    expect(estimateSize(items[3])).toBeGreaterThan(estimateSize(items[2]));
  });
});

describe("listItems", () => {
  const messages = [
    message("01", new Date(2026, 9, 20, 9, 0)),
    message("02", new Date(2026, 9, 21, 9, 0)),
    message("03", new Date(2026, 9, 21, 9, 0, 30)),
  ];

  it("bookends the rows with the head and the foot", () => {
    expect(
      rows(listItems({ messages: [], firstNewId: undefined, inThread: false })),
    ).toEqual(["<head>", "<foot>"]);
  });

  it("puts a day line above each day and runs a minute's messages on", () => {
    expect(
      rows(
        listItems({ messages, firstNewId: undefined, inThread: false, now }),
      ),
    ).toEqual([
      "<head>",
      "[Yesterday]",
      "01",
      "[Today]",
      "02",
      "03 +",
      "<foot>",
    ]);
  });

  it("draws the New line above the first new message, sharing a day's", () => {
    const items = listItems({
      messages,
      firstNewId: "02",
      inThread: false,
      now,
    });
    expect(rows(items)).toEqual([
      "<head>",
      "[Yesterday]",
      "01",
      "[Today · New messages]",
      "02",
      "03 +",
      "<foot>",
    ]);
    const line = items[3];
    expect(line.kind === "new" && line.startsDay).toBe(true);
    expect(indexOfNewLine(items)).toBe(3);
  });

  it("a New line inside a day stands alone and breaks the run", () => {
    const items = listItems({
      messages,
      firstNewId: "03",
      inThread: false,
      now,
    });
    expect(rows(items)).toEqual([
      "<head>",
      "[Yesterday]",
      "01",
      "[Today]",
      "02",
      "[New messages]",
      "03",
      "<foot>",
    ]);
    const line = items[5];
    expect(line.kind === "new" && line.startsDay).toBe(false);
  });

  it("a thread has no day lines and its root on the head when shown", () => {
    const items = listItems({
      messages,
      firstNewId: undefined,
      inThread: true,
      rootShownId: "root",
      now,
    });
    expect(rows(items)).toEqual([
      "<head root=root>",
      "01",
      "02",
      "03 +",
      "<foot>",
    ]);
    expect(indexOfNewLine(items)).toBe(-1);
  });
});

describe("a thread's reply count and the unread line", () => {
  const thread = (over: {
    firstNewId?: string;
    replyCount?: number;
    rootShownId?: string;
  }) => {
    const items = listItems({
      messages: [
        message("01", new Date(2026, 9, 20, 9, 0)),
        message("02", new Date(2026, 9, 21, 9, 0)),
      ],
      firstNewId: "01",
      inThread: true,
      rootShownId: "root",
      replyCount: 120,
      now,
      ...over,
    });
    const [head] = items;
    const line = items[indexOfNewLine(items)];
    return {
      onLine: head.kind === "head" && head.countOnLine,
      label: line?.kind === "new" ? line.label : undefined,
    };
  };

  it("share one divider above the first reply, which follows the count", () => {
    expect(thread({})).toEqual({
      onLine: true,
      label: "120 replies · New messages",
    });
    expect(thread({ replyCount: 1 }).label).toBe("1 reply · New messages");
  });

  it("are two with the line further down, or the root not shown", () => {
    const apart = { onLine: false, label: "New messages" };
    expect(thread({ firstNewId: "02" })).toEqual(apart);
    expect(thread({ rootShownId: undefined })).toEqual(apart);
  });

  it("leave the count on the head with no line", () => {
    expect(thread({ firstNewId: undefined })).toEqual({
      onLine: false,
      label: undefined,
    });
  });
});

describe("indexOfMessage", () => {
  const messages = [
    message("01", new Date(2026, 9, 21, 9, 0)),
    message("02", new Date(2026, 9, 21, 10, 0)),
  ];

  it("finds a message's row", () => {
    const items = listItems({
      messages,
      firstNewId: undefined,
      inThread: false,
      now,
    });
    expect(indexOfMessage(items, "02")).toBe(3);
    expect(indexOfMessage(items, "nope")).toBe(-1);
  });

  it("lands a jump to the shown root on the head, and nowhere when hidden", () => {
    const shown = listItems({
      messages,
      firstNewId: undefined,
      inThread: true,
      rootShownId: "root",
    });
    expect(indexOfMessage(shown, "root")).toBe(0);
    const hidden = listItems({
      messages,
      firstNewId: undefined,
      inThread: true,
    });
    expect(indexOfMessage(hidden, "root")).toBe(-1);
  });
});

describe("estimateSize", () => {
  it("guesses a continued row shorter than a first one", () => {
    const first = message("01", now);
    const items = listItems({
      messages: [first, message("02", now)],
      firstNewId: undefined,
      inThread: false,
      now,
    });
    const [head, day, one, two, foot] = items;
    expect(estimateSize(two)).toBeLessThan(estimateSize(one));
    for (const item of [head, day, foot]) {
      expect(estimateSize(item)).toBeGreaterThan(0);
    }
  });
});

describe("isOwnPost", () => {
  const at = new Date(2026, 9, 21, 9, 0);
  const of = (
    kind:
      | "poll"
      | "pollClosed"
      | "memberLeft"
      | "reminder"
      | "scheduledEvent"
      | "eventStarted"
      | "eventChanged"
      | undefined,
    authorId = "dee",
  ) => {
    const made = message("01", at, authorId);
    if (
      kind === "scheduledEvent" ||
      kind === "eventStarted" ||
      kind === "eventChanged"
    )
      made.event = create(SystemEventSchema, {
        kind: { case: kind, value: { title: "Movie night" } },
      });
    if (kind === "poll")
      made.event = create(SystemEventSchema, {
        kind: { case: "poll", value: { question: "Friday?" } },
      });
    if (kind === "pollClosed")
      made.event = create(SystemEventSchema, {
        kind: { case: "pollClosed", value: { question: "Friday?" } },
      });
    if (kind === "reminder")
      made.event = create(SystemEventSchema, {
        kind: { case: "reminder", value: {} },
      });
    if (kind === "memberLeft")
      made.event = create(SystemEventSchema, {
        kind: { case: "memberLeft", value: {} },
      });
    return made;
  };

  it("is my message, my poll and my poll's closing row", () => {
    expect(isOwnPost(of(undefined), "dee")).toBe(true);
    expect(isOwnPost(of("poll"), "dee")).toBe(true);
    expect(isOwnPost(of("pollClosed"), "dee")).toBe(true);
  });

  it("is my event and the line about my change to one", () => {
    expect(isOwnPost(of("scheduledEvent"), "dee")).toBe(true);
    expect(isOwnPost(of("eventChanged"), "dee")).toBe(true);
    // The start line is the creator's, posted by the server.
    expect(isOwnPost(of("eventStarted"), "dee")).toBe(false);
    expect(isOwnPost(of("scheduledEvent", "eve"), "dee")).toBe(false);
  });

  it("is not another system row of mine, nor anyone else's row", () => {
    expect(isOwnPost(of("memberLeft"), "dee")).toBe(false);
    // A reminder of mine the server delivered: the list does not follow it.
    expect(isOwnPost(of("reminder"), "dee")).toBe(false);
    expect(isOwnPost(of("pollClosed", "eve"), "dee")).toBe(false);
    expect(isOwnPost(of("poll", "eve"), "dee")).toBe(false);
    expect(isOwnPost(of(undefined), undefined)).toBe(false);
    expect(isOwnPost(undefined, "dee")).toBe(false);
  });
});

describe("rows by someone blocked", () => {
  // Everything within a minute, so only the block breaks a run.
  const at = (second: number) => new Date(2026, 9, 21, 9, 0, second);
  const blocked = new Set(["bea"]);
  const withEvent = (
    made: Message,
    kind: "poll" | "reminder" | "memberLeft" | "pollClosed" | "pin",
  ): Message => {
    made.event =
      kind === "poll" || kind === "pollClosed"
        ? create(SystemEventSchema, {
            kind: { case: kind, value: { question: "Friday?" } },
          })
        : create(SystemEventSchema, { kind: { case: kind, value: {} } });
    return made;
  };
  const build = (
    messages: Message[],
    opened: string[] = [],
    inThread = false,
    rootShownId?: string,
  ) =>
    listItems({
      messages,
      firstNewId: undefined,
      inThread,
      rootShownId,
      blocked,
      opened: new Set(opened),
      now,
    });

  it("are a placeholder each, never collapsed, and nothing runs on round them", () => {
    const items = build([
      message("01", at(0)),
      message("02", at(5)),
      message("03", at(10), "bea"),
      message("04", at(15), "bea"),
      message("05", at(20), "bea"),
      message("06", at(25)),
      message("07", at(30)),
    ]);
    expect(rows(items)).toEqual([
      "<head>",
      "[Today]",
      "01",
      "02 +",
      "03 (blocked)",
      "04 (blocked)",
      "05 (blocked)",
      "06",
      "07 +",
      "<foot>",
    ]);
  });

  it("an opened one is its full row, never continued, and the next is still hidden", () => {
    const messages = [
      message("01", at(0), "bea"),
      message("02", at(5), "bea"),
      message("03", at(10), "bea"),
    ];
    expect(rows(build(messages, ["02"]))).toEqual([
      "<head>",
      "[Today]",
      "01 (blocked)",
      "02 (opened)",
      "03 (blocked)",
      "<foot>",
    ]);
    // Two opened in a row: each heads its own group.
    expect(rows(build(messages, ["01", "02"]))).toEqual([
      "<head>",
      "[Today]",
      "01 (opened)",
      "02 (opened)",
      "03 (blocked)",
      "<foot>",
    ]);
  });

  it("are found by a jump and keep their day and New lines", () => {
    const items = listItems({
      messages: [message("01", at(0)), message("02", at(5), "bea")],
      firstNewId: "02",
      inThread: false,
      blocked,
      now,
    });
    expect(rows(items)).toEqual([
      "<head>",
      "[Today]",
      "01",
      "[New messages]",
      "02 (blocked)",
      "<foot>",
    ]);
    expect(indexOfMessage(items, "02")).toBe(4);
    expect(estimateSize(items[4])).toBeLessThan(30);
    // Not the key its opened row is measured under.
    expect(items[4].key).not.toBe("02");
  });

  it("a root with a thread is a placeholder that keeps its message", () => {
    const root = message("01", at(0), "bea");
    root.thread = create(ThreadSummarySchema, { replyCount: 3 });
    const items = build([root, message("02", at(5))]);
    expect(rows(items)).toEqual([
      "<head>",
      "[Today]",
      "01 (blocked)",
      "02",
      "<foot>",
    ]);
    const item = items[2];
    expect(item.kind === "blocked" && item.message.thread?.replyCount).toBe(3);
  });

  it("replies in a thread are placeholders too", () => {
    const items = build(
      [message("01", at(0)), message("02", at(5), "bea")],
      [],
      true,
      "root",
    );
    expect(rows(items)).toEqual([
      "<head root=root>",
      "01",
      "02 (blocked)",
      "<foot>",
    ]);
  });

  it("their poll, delivered reminder and event are placeholders that open to their own rows", () => {
    const card = message("03", at(10), "bea");
    card.event = create(SystemEventSchema, {
      kind: { case: "scheduledEvent", value: { title: "Movie night" } },
    });
    const messages = [
      withEvent(message("01", at(0), "bea"), "poll"),
      withEvent(message("02", at(5), "bea"), "reminder"),
      card,
    ];
    expect(rows(build(messages))).toEqual([
      "<head>",
      "[Today]",
      "01 (blocked)",
      "02 (blocked)",
      "03 (blocked)",
      "<foot>",
    ]);
    expect(rows(build(messages, ["01", "02", "03"]))).toEqual([
      "<head>",
      "[Today]",
      "01 (poll) (opened)",
      "02 (reminder) (opened)",
      "03 (event) (opened)",
      "<foot>",
    ]);
  });

  it("other system rows about them, and a deleted root, are untouched", () => {
    const deleted = message("04", at(15), "bea");
    deleted.deleted = true;
    const items = build([
      withEvent(message("01", at(0), "bea"), "memberLeft"),
      withEvent(message("02", at(5), "bea"), "pollClosed"),
      withEvent(message("03", at(10), "bea"), "pin"),
      deleted,
    ]);
    expect(rows(items)).toEqual([
      "<head>",
      "[Today]",
      "01 (system)",
      "02 (system)",
      "03 (system)",
      "04",
      "<foot>",
    ]);
  });

  it("nobody blocked changes nothing", () => {
    const items = listItems({
      messages: [message("01", at(0), "bea"), message("02", at(5), "bea")],
      firstNewId: undefined,
      inThread: false,
      now,
    });
    expect(rows(items)).toEqual(["<head>", "[Today]", "01", "02 +", "<foot>"]);
  });
});
