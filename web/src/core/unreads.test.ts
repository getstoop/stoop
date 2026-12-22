import { create, type MessageInitShape } from "@bufbuild/protobuf";
import { describe, expect, it } from "vitest";
import type { Channel } from "../gen/stoop/chat/v1/channel_pb";
import {
  MessageAuthorSchema,
  MessageSchema,
} from "../gen/stoop/chat/v1/message_pb";
import {
  badgeCount,
  channelReadPatch,
  isOwnSend,
  isPostedForAuthor,
  isUnread,
  withArrival,
} from "./unreads";

const row = (init: MessageInitShape<typeof MessageSchema> = {}) => {
  const made = create(MessageSchema, init);
  made.id = "m9";
  made.author ??= create(MessageAuthorSchema, { id: "me" });
  return made;
};
const reminder = (author = "me") =>
  row({
    author: { id: author },
    content: "Order the pizza",
    event: { kind: { case: "reminder", value: {} } },
  });
const startLine = (author = "me") =>
  row({
    author: { id: author },
    content: "Movie night",
    event: { kind: { case: "eventStarted", value: { title: "Movie night" } } },
  });

describe("isPostedForAuthor", () => {
  it("is a delivered reminder and an event's start line", () => {
    expect(isPostedForAuthor(reminder())).toBe(true);
    expect(isPostedForAuthor(startLine())).toBe(true);
  });

  it("is no row its author was there to post", () => {
    expect(isPostedForAuthor(row())).toBe(false);
    for (const kind of ["poll", "pollClosed"] as const) {
      expect(
        isPostedForAuthor(
          row({ event: { kind: { case: kind, value: { question: "?" } } } }),
        ),
        kind,
      ).toBe(false);
    }
    // The card, and the line about a change someone just made, are
    // posted by a person at the keyboard.
    for (const kind of ["scheduledEvent", "eventChanged"] as const) {
      expect(
        isPostedForAuthor(
          row({ event: { kind: { case: kind, value: { title: "x" } } } }),
        ),
        kind,
      ).toBe(false);
    }
  });
});

describe("isOwnSend", () => {
  it("is a row the reader authored: a message, a poll, its closing row", () => {
    expect(isOwnSend(row(), "me")).toBe(true);
    expect(
      isOwnSend(
        row({ event: { kind: { case: "poll", value: { question: "?" } } } }),
        "me",
      ),
    ).toBe(true);
    expect(
      isOwnSend(
        row({
          event: { kind: { case: "pollClosed", value: { question: "?" } } },
        }),
        "me",
      ),
    ).toBe(true);
  });

  it("is nobody else's row, and nothing with no reader", () => {
    expect(isOwnSend(row({ author: { id: "ada" } }), "me")).toBe(false);
    expect(isOwnSend(row(), undefined)).toBe(false);
    expect(isOwnSend(row(), null)).toBe(false);
    expect(isOwnSend(row(), "")).toBe(false);
  });

  it("is not a reminder the server delivered, the reader's own included", () => {
    expect(isOwnSend(reminder(), "me")).toBe(false);
    expect(isOwnSend(reminder("ada"), "me")).toBe(false);
  });

  it("is not the start line of an event the reader planned", () => {
    expect(isOwnSend(startLine(), "me")).toBe(false);
    expect(isOwnSend(startLine("ada"), "me")).toBe(false);
  });
});

describe("withArrival", () => {
  // The rule is the marker's, not the author's: a row at or behind it is
  // read (the server sent the ChannelRead for a post from the app before
  // the post), and any other row is unread unless the channel is being
  // read, whoever wrote it.
  const held = { unreadCount: 2, lastReadMessageId: "m5" };

  it("is read when the marker already reached it", () => {
    expect(
      withArrival({ ...held, lastReadMessageId: "m9" }, row(), false),
    ).toEqual({
      lastMessageId: "m9",
      unreadCount: 0,
    });
  });

  it("counts a row past the marker unread, the reader's own included", () => {
    expect(withArrival(held, row(), false)).toEqual({
      lastMessageId: "m9",
      unreadCount: 3,
    });
    expect(withArrival(held, row({ author: { id: "ada" } }), false)).toEqual({
      lastMessageId: "m9",
      unreadCount: 3,
    });
    expect(withArrival(held, reminder(), false)).toEqual({
      lastMessageId: "m9",
      unreadCount: 3,
    });
  });

  it("reads a row past the marker as it lands in the channel being read", () => {
    expect(withArrival(held, row({ author: { id: "ada" } }), true)).toEqual({
      lastMessageId: "m9",
      lastReadMessageId: "m9",
      unreadCount: 0,
    });
  });
});

const channel = (
  id: string,
  lastMessageId = "",
  lastReadMessageId = "",
): Channel => ({ id, lastMessageId, lastReadMessageId }) as Channel;

describe("badgeCount", () => {
  it("shows the number as-is up to the cap", () => {
    expect(badgeCount(0)).toBe("0");
    expect(badgeCount(1)).toBe("1");
    expect(badgeCount(99)).toBe("99");
  });

  it("caps past 99", () => {
    expect(badgeCount(100)).toBe("99+");
    expect(badgeCount(4321)).toBe("99+");
  });
});

describe("isUnread", () => {
  it("is unread when the last message is newer than the last read", () => {
    expect(isUnread(channel("general", "02", "01"))).toBe(true);
  });

  it("is read once the marks match", () => {
    expect(isUnread(channel("general", "02", "02"))).toBe(false);
  });

  it("is unread when the channel was never read", () => {
    expect(isUnread(channel("general", "01"))).toBe(true);
  });

  it("is read when the channel has no messages at all", () => {
    expect(isUnread(channel("general"))).toBe(false);
  });

  // A stale read mark ahead of the last message (a deletion, say) must not
  // bold the row.
  it("is read when the read mark is ahead", () => {
    expect(isUnread(channel("general", "01", "02"))).toBe(false);
  });
});

describe("channelReadPatch", () => {
  const held = { lastMessageId: "m5", unreadCount: 3 } as Channel;

  it("zeroes the count when the marker reaches the newest message", () => {
    expect(channelReadPatch(held, "m5")).toEqual({
      lastReadMessageId: "m5",
      unreadCount: 0,
    });
  });

  it("leaves the count to a refetch when the marker stops short", () => {
    expect(channelReadPatch(held, "m3")).toEqual({ lastReadMessageId: "m3" });
  });
});
