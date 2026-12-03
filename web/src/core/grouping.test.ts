import { create, type MessageInitShape } from "@bufbuild/protobuf";
import { timestampFromDate } from "@bufbuild/protobuf/wkt";
import { describe, expect, it } from "vitest";
import {
  type Message,
  MessageAuthorSchema,
  MessageSchema,
  SystemEventSchema,
  ThreadSummarySchema,
} from "../gen/stoop/chat/v1/message_pb";
import {
  continues,
  firstNewMessageId,
  firstUnreadReplyId,
  groupedRows,
  startsDay,
  threadRows,
} from "./grouping";

const at = (time: string, day = "2026-10-15") =>
  timestampFromDate(new Date(`${day}T${time}`));

const message = (
  id: string,
  time: string,
  extra: MessageInitShape<typeof MessageSchema> = {},
): Message => {
  const made = create(MessageSchema, extra);
  made.id = id;
  made.createdAt = at(time);
  made.author ??= create(MessageAuthorSchema, { id: "casey" });
  return made;
};

describe("continues", () => {
  const first = message("m1", "10:00:05");

  it("groups the same author within five minutes of the message before", () => {
    expect(continues(message("m2", "10:00:40"), first, undefined, false)).toBe(
      true,
    );
    expect(
      continues(
        message("m2", "10:00:40", { author: { id: "ada" } }),
        first,
        undefined,
        false,
      ),
    ).toBe(false);
    expect(continues(first, undefined, undefined, false)).toBe(false);
  });

  it("runs on across a minute boundary a few seconds apart", () => {
    expect(
      continues(
        message("m2", "14:15:02"),
        message("m1", "14:14:58"),
        undefined,
        false,
      ),
    ).toBe(true);
  });

  it("runs on at five minutes apart or less, not more, either way round", () => {
    const run = (time: string) =>
      continues(message("m2", time), first, undefined, false);
    expect(run("10:05:05")).toBe(true);
    expect(run("10:05:06")).toBe(false);
    // A row out of clock order, earlier than the one before it.
    expect(run("09:55:05")).toBe(true);
    expect(run("09:55:04")).toBe(false);
  });

  it("measures from the message before, so a run has no cap", () => {
    const times = ["10:00:00", "10:04:00", "10:08:00", "10:12:00", "10:16:00"];
    const run = times.map((time, i) => message(`m${i}`, time));
    expect(
      run.map((m, i) => continues(m, run[i - 1], undefined, false)),
    ).toEqual([false, true, true, true, true]);
  });

  it("starts afresh at midnight, however close the two", () => {
    const late = message("m1", "23:58:00");
    const early = message("m2", "00:01:00");
    early.createdAt = at("00:01:00", "2026-10-16");
    expect(continues(early, late, undefined, false)).toBe(false);
    expect(continues(early, late, undefined, true)).toBe(false);
  });

  it("starts afresh at a reply or the new-messages line", () => {
    const reply = message("m2", "10:00:40", { replyTo: { messageId: "m1" } });
    expect(continues(reply, first, undefined, false)).toBe(false);
    expect(continues(message("m2", "10:00:40"), first, "m2", false)).toBe(
      false,
    );
  });

  it("starts afresh at a system row and after one, by the same person", () => {
    const system = message("m2", "10:00:20", {
      quiet: true,
      event: { kind: { case: "memberLeft", value: {} } },
    });
    expect(continues(system, first, undefined, false)).toBe(false);
    expect(continues(message("m3", "10:00:40"), system, undefined, false)).toBe(
      false,
    );
  });

  it("starts afresh after a deleted root's placeholder, and at one", () => {
    const placeholder = message("m1", "10:00:05", { deleted: true });
    expect(
      continues(message("m2", "10:00:40"), placeholder, undefined, false),
    ).toBe(false);
    expect(
      continues(
        message("m2", "10:00:40", { deleted: true }),
        first,
        undefined,
        false,
      ),
    ).toBe(false);
  });

  it("starts afresh after a thread's summary line", () => {
    const root = message("m1", "10:00:05", {
      thread: create(ThreadSummarySchema, { replyCount: 1 }),
    });
    expect(continues(message("m2", "10:00:40"), root, undefined, false)).toBe(
      false,
    );
  });

  it("starts afresh at a thread reply in the channel, not in the thread", () => {
    const alsoSent = message("m2", "10:00:40", {
      threadRootId: "r1",
      threadRoot: { messageId: "r1" },
    });
    expect(continues(alsoSent, first, undefined, false)).toBe(false);
    expect(continues(alsoSent, first, undefined, true)).toBe(true);
  });
});

describe("startsDay", () => {
  it("marks the first message and the first of each day", () => {
    expect(startsDay(message("m1", "10:00:00"), undefined)).toBe(true);
    expect(
      startsDay(message("m2", "23:59:00"), message("m1", "10:00:00")),
    ).toBe(false);
    const nextDay = create(MessageSchema, {
      id: "m3",
      createdAt: timestampFromDate(new Date("2026-10-16T00:01:00")),
    });
    expect(startsDay(nextDay, message("m2", "23:59:00"))).toBe(true);
  });
});

describe("firstNewMessageId", () => {
  const from = (id: string, author: string) =>
    message(id, "10:00:00", { author: { id: author } });
  const list = [from("01", "ada"), from("02", "me"), from("03", "bea")];

  it("is the first message after the marker", () => {
    expect(firstNewMessageId(list, "01", "me")).toBe("03");
    expect(firstNewMessageId(list, "", "me")).toBe("01");
  });

  it("skips the reader's own messages", () => {
    expect(firstNewMessageId([from("02", "me")], "01", "me")).toBeUndefined();
  });

  it("does not skip the reader's reminder the server delivered", () => {
    const reminder = message("02", "10:00:00", {
      author: { id: "me" },
      content: "Order the pizza",
      event: { kind: { case: "reminder", value: {} } },
    });
    expect(firstNewMessageId([from("01", "ada"), reminder], "01", "me")).toBe(
      "02",
    );
    expect(
      groupedRows([from("01", "ada"), reminder], "01", "me").map(
        (row) => row.kind,
      ),
    ).toEqual(["day", "message", "new", "reminder"]);
  });

  it("skips quiet rows, which mark nothing unread", () => {
    const quiet = message("02", "10:00:00", {
      author: { id: "ada" },
      quiet: true,
      event: { kind: { case: "topicChanged", value: { topic: "" } } },
    });
    expect(
      firstNewMessageId(
        [from("01", "ada"), quiet, from("03", "bea")],
        "01",
        "me",
      ),
    ).toBe("03");
    expect(firstNewMessageId([quiet], "01", "me")).toBeUndefined();
  });

  it("is none when nothing is new, or no marker was taken", () => {
    expect(firstNewMessageId(list, "03", "me")).toBeUndefined();
    expect(firstNewMessageId(list, null, "me")).toBeUndefined();
  });
});

describe("groupedRows", () => {
  const now = new Date(2026, 9, 21, 12, 0);
  const dated = (id: string, when: Date, authorId = "dee"): Message =>
    create(MessageSchema, {
      id,
      channelId: "c1",
      author: { id: authorId },
      createdAt: timestampFromDate(when),
    });
  const system = (id: string, when: Date): Message => {
    const made = dated(id, when);
    made.quiet = true;
    made.event = create(SystemEventSchema, {
      kind: { case: "memberLeft", value: {} },
    });
    return made;
  };
  const drawn = (rows: ReturnType<typeof groupedRows>) =>
    rows.map((row) =>
      row.kind === "message"
        ? `${row.key}${row.continued ? " +" : ""}`
        : row.kind === "system" ||
            row.kind === "poll" ||
            row.kind === "reminder"
          ? `${row.key} (${row.kind})`
          : `[${row.label}]`,
    );

  it("puts a day line above each day and runs close messages on", () => {
    const messages = [
      dated("01", new Date(2026, 9, 20, 9, 0)),
      dated("02", new Date(2026, 9, 21, 9, 0)),
      dated("03", new Date(2026, 9, 21, 9, 0, 30)),
    ];
    expect(drawn(groupedRows(messages, null, "me", now))).toEqual([
      "[Yesterday]",
      "01",
      "[Today]",
      "02",
      "03 +",
    ]);
  });

  it("draws the New line above the first new message, sharing a day's", () => {
    const messages = [
      dated("01", new Date(2026, 9, 21, 9, 0)),
      dated("02", new Date(2026, 9, 21, 9, 0, 10)),
      dated("03", new Date(2026, 9, 21, 9, 0, 20)),
    ];
    expect(drawn(groupedRows(messages, "01", "me", now))).toEqual([
      "[Today]",
      "01",
      "[New]",
      "02",
      "03 +",
    ]);
    expect(drawn(groupedRows(messages, "", "me", now))).toEqual([
      "[Today · New]",
      "01",
      "02 +",
      "03 +",
    ]);
  });

  it("draws a system row as its own kind, between groups", () => {
    const messages = [
      dated("01", new Date(2026, 9, 21, 9, 0)),
      system("02", new Date(2026, 9, 21, 9, 0, 10)),
      dated("03", new Date(2026, 9, 21, 9, 0, 20)),
      dated("04", new Date(2026, 9, 21, 9, 0, 30)),
    ];
    expect(drawn(groupedRows(messages, "01", "me", now))).toEqual([
      "[Today]",
      "01",
      "02 (system)",
      "[New]",
      "03",
      "04 +",
    ]);
  });

  it("draws a poll as its own kind, which never runs on from a message", () => {
    const poll = (id: string, when: Date): Message => {
      const made = dated(id, when);
      made.event = create(SystemEventSchema, {
        kind: {
          case: "poll",
          value: { question: "Friday?", options: [{ id: 1, text: "A" }] },
        },
      });
      return made;
    };
    const closed = (id: string, when: Date): Message => {
      const made = dated(id, when);
      made.event = create(SystemEventSchema, {
        kind: { case: "pollClosed", value: { question: "Friday?" } },
      });
      return made;
    };
    const messages = [
      dated("01", new Date(2026, 9, 21, 9, 0)),
      poll("02", new Date(2026, 9, 21, 9, 0, 10)),
      dated("03", new Date(2026, 9, 21, 9, 0, 20)),
      closed("04", new Date(2026, 9, 21, 9, 0, 30)),
    ];
    expect(drawn(groupedRows(messages, null, "me", now))).toEqual([
      "[Today]",
      "01",
      "02 (poll)",
      "03",
      "04 (system)",
    ]);
  });

  it("draws a delivered reminder as its own kind, never run on", () => {
    const reminder = (id: string, when: Date): Message => {
      const made = dated(id, when);
      made.content = "Order the pizza";
      made.event = create(SystemEventSchema, {
        kind: { case: "reminder", value: {} },
      });
      return made;
    };
    const messages = [
      dated("01", new Date(2026, 9, 21, 9, 0)),
      reminder("02", new Date(2026, 9, 21, 9, 0, 10)),
      dated("03", new Date(2026, 9, 21, 9, 0, 20)),
    ];
    expect(drawn(groupedRows(messages, null, "me", now))).toEqual([
      "[Today]",
      "01",
      "02 (reminder)",
      "03",
    ]);
  });

  it("skips the reader's own messages for the New line", () => {
    const messages = [
      dated("01", new Date(2026, 9, 21, 9, 0), "me"),
      dated("02", new Date(2026, 9, 21, 9, 5)),
    ];
    expect(drawn(groupedRows(messages, "", "me", now))).toEqual([
      "[Today]",
      "01",
      "[New]",
      "02",
    ]);
  });
});

describe("firstUnreadReplyId", () => {
  const reply = (id: string, authorId: string) =>
    create(MessageSchema, { id, author: { id: authorId } });
  const replies = [
    reply("01", "dee"),
    reply("02", "dee"),
    reply("03", "me"),
    reply("04", "dee"),
  ];

  it("counts back over others' replies, skipping the reader's own", () => {
    expect(firstUnreadReplyId(replies, 1, "me")).toBe("04");
    expect(firstUnreadReplyId(replies, 2, "me")).toBe("02");
  });

  it("is the oldest held reply by others when fewer are held", () => {
    expect(firstUnreadReplyId(replies, 9, "me")).toBe("01");
  });

  it("is none when nothing is unread", () => {
    expect(firstUnreadReplyId(replies, 0, "me")).toBeUndefined();
    expect(firstUnreadReplyId([], 2, "me")).toBeUndefined();
  });
});

describe("threadRows", () => {
  const dated = (id: string, when: Date): Message =>
    create(MessageSchema, {
      id,
      channelId: "c1",
      author: { id: "dee" },
      createdAt: timestampFromDate(when),
    });
  const drawn = (rows: ReturnType<typeof threadRows>) =>
    rows.map((row) =>
      row.kind === "message"
        ? `${row.key}${row.continued ? " +" : ""}`
        : row.kind === "system" ||
            row.kind === "poll" ||
            row.kind === "reminder"
          ? `${row.key} (${row.kind})`
          : `[${row.label}]`,
    );

  it("draws no day lines, runs close replies on, and puts New above firstNewId", () => {
    const replies = [
      dated("01", new Date(2026, 9, 20, 9, 0)),
      dated("02", new Date(2026, 9, 21, 9, 0)),
      dated("03", new Date(2026, 9, 21, 9, 0, 30)),
      dated("04", new Date(2026, 9, 21, 9, 0, 40)),
    ];
    expect(drawn(threadRows(replies, undefined))).toEqual([
      "01",
      "02",
      "03 +",
      "04 +",
    ]);
    expect(drawn(threadRows(replies, "03"))).toEqual([
      "01",
      "02",
      "[New]",
      "03",
      "04 +",
    ]);
  });
});
