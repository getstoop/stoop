import { create, type MessageInitShape } from "@bufbuild/protobuf";
import { describe, expect, it } from "vitest";
import type { Channel } from "../gen/stoop/chat/v1/channel_pb";
import {
  MessageAuthorSchema,
  MessageSchema,
  SystemEventSchema,
  TopicChangedSchema,
} from "../gen/stoop/chat/v1/message_pb";
import {
  badgeCount,
  channelReadPatch,
  channelReadTarget,
  isFollowing,
  isOwnSend,
  isPostedForAuthor,
  isUnread,
  markerOnArrival,
  newestToRead,
  threadReadTarget,
  viewReadTarget,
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

describe("markerOnArrival", () => {
  // A conversation's record takes only this: no count.
  const held = { lastReadMessageId: "m5" };

  it("moves the newest message, and the marker only while reading", () => {
    expect(markerOnArrival(held, row(), false)).toEqual({
      lastMessageId: "m9",
    });
    expect(markerOnArrival(held, row(), true)).toEqual({
      lastMessageId: "m9",
      lastReadMessageId: "m9",
    });
    expect(markerOnArrival({ lastReadMessageId: "m9" }, row(), true)).toEqual({
      lastMessageId: "m9",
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

const message = (id: string) => create(MessageSchema, { id, content: "hi" });
// A topic set: quiet, as every system message is so far.
const systemRow = (id: string) =>
  create(MessageSchema, {
    id,
    quiet: true,
    event: create(SystemEventSchema, {
      kind: {
        case: "topicChanged",
        value: create(TopicChangedSchema, { topic: "Friday nights" }),
      },
    }),
  });

describe("newestToRead", () => {
  it("is the newest row when it is a message", () => {
    expect(newestToRead([message("4"), systemRow("5"), message("6")])).toBe(
      "6",
    );
  });

  it("passes over quiet rows to the newest message", () => {
    expect(newestToRead([message("4"), systemRow("5"), systemRow("6")])).toBe(
      "4",
    );
  });

  it("is the channel's last message when the page shown holds only quiet rows", () => {
    expect(newestToRead([systemRow("5"), systemRow("6")], "4", "6")).toBe("4");
  });

  it("is the newest shown message when the channel's last message is older", () => {
    expect(
      newestToRead([message("4"), message("6"), systemRow("7")], "5", "7"),
    ).toBe("6");
  });

  // A header that answered before the rows (a reconnect's catch-up): its
  // last message has not reached the screen, so it is never marked.
  it("never passes the newest row the log holds", () => {
    expect(newestToRead([message("4"), systemRow("5")], "8", "5")).toBe("4");
    expect(newestToRead([systemRow("5"), systemRow("6")], "8", "6")).toBe("");
  });

  it("is nothing with no rows, whatever the channel's last message", () => {
    expect(newestToRead([], "4", "")).toBe("");
    expect(newestToRead([], "4")).toBe("");
  });

  it("is nothing with no message to read", () => {
    expect(newestToRead([systemRow("5")])).toBe("");
    expect(newestToRead([])).toBe("");
  });
});

describe("viewReadTarget", () => {
  const live = { newestId: "6", hasNewer: false };

  it("names the newest row the view draws", () => {
    expect(viewReadTarget([message("4"), message("6")], live, true)).toBe("6");
  });

  // A thread opened around an older reply, or a timeline scrolled back
  // past its pruned newest end: what is beyond is not on screen.
  it("names nothing while the view stops short of the newest row", () => {
    expect(
      viewReadTarget(
        [message("4"), message("6")],
        { newestId: "6", hasNewer: true },
        true,
      ),
    ).toBe("");
  });

  it("names nothing before the view is open", () => {
    expect(viewReadTarget([message("4")], undefined, true)).toBe("");
  });

  // Scrolled up with every row loaded, or not landed yet: a message that
  // arrives is counted on the pill, not brought into view, so not read.
  it("names nothing while the list is away from its bottom", () => {
    expect(viewReadTarget([message("4"), message("6")], live, false)).toBe("");
  });
});

describe("isFollowing", () => {
  it("follows only at the bottom of a view that reaches its newest row", () => {
    expect(isFollowing({ hasNewer: false }, true)).toBe(true);
    expect(isFollowing({ hasNewer: false }, false)).toBe(false);
    expect(isFollowing({ hasNewer: true }, true)).toBe(false);
    expect(isFollowing(undefined, true)).toBe(false);
  });
});

describe("channelReadTarget", () => {
  const view = { newestId: "6", hasNewer: false };
  const channel = (lastMessageId: string, lastReadMessageId: string) => ({
    lastMessageId,
    lastReadMessageId,
  });

  it("names the newest row drawn past the marker", () => {
    expect(
      channelReadTarget(
        channel("6", "4"),
        [message("4"), message("6")],
        view,
        true,
        false,
      ),
    ).toBe("6");
  });

  // The channels query answered after a wake, before the log's catch-up:
  // its last message is not on screen, so the read stops at what is.
  it("never names a last message the log does not hold yet", () => {
    expect(
      channelReadTarget(
        channel("9", "4"),
        [message("4"), message("6")],
        view,
        true,
        false,
      ),
    ).toBe("6");
    expect(
      channelReadTarget(
        channel("9", "6"),
        [message("4"), message("6")],
        view,
        true,
        false,
      ),
    ).toBe("");
  });

  it("sends nothing while newer rows are not loaded", () => {
    expect(
      channelReadTarget(
        channel("9", "4"),
        [message("4"), message("6")],
        { newestId: "6", hasNewer: true },
        true,
        false,
      ),
    ).toBe("");
  });

  it("reads to the last message under a newest page of only quiet rows", () => {
    expect(
      channelReadTarget(
        channel("4", "3"),
        [systemRow("5"), systemRow("6")],
        view,
        true,
        false,
      ),
    ).toBe("4");
    expect(
      channelReadTarget(
        channel("4", "4"),
        [systemRow("5"), systemRow("6")],
        view,
        true,
        false,
      ),
    ).toBe("");
  });

  // ws.ts showed it read as it landed; the server has not heard yet.
  it("names a message shown read on arrival", () => {
    expect(
      channelReadTarget(
        channel("6", "6"),
        [message("4"), message("6")],
        view,
        true,
        true,
      ),
    ).toBe("6");
  });

  // A mention arriving while the reader is scrolled up stays unread
  // until they are back at the bottom, whatever the rows hold.
  it("sends nothing while the timeline is away from its bottom", () => {
    expect(
      channelReadTarget(
        channel("6", "4"),
        [message("4"), message("6")],
        view,
        false,
        false,
      ),
    ).toBe("");
    expect(
      channelReadTarget(
        channel("6", "6"),
        [message("4"), message("6")],
        view,
        false,
        true,
      ),
    ).toBe("");
  });

  it("sends nothing for a channel already read", () => {
    expect(
      channelReadTarget(
        channel("6", "6"),
        [message("4"), message("6")],
        view,
        true,
        false,
      ),
    ).toBe("");
  });
});

describe("threadReadTarget", () => {
  const root = message("1");
  const reply = (id: string) =>
    create(MessageSchema, { id, content: "hi", threadRootId: "1" });

  it("names the newest reply the panel draws, never the root", () => {
    expect(
      threadReadTarget(
        [root, reply("2"), reply("3")],
        "1",
        {
          newestId: "3",
          hasNewer: false,
        },
        true,
      ),
    ).toBe("3");
    expect(
      threadReadTarget([root], "1", { newestId: null, hasNewer: false }, true),
    ).toBe("");
  });

  // On a resume the root's refresh can land first, its summary counting a
  // reply the list has not drawn: the read stays at the list's newest,
  // whatever the summary says, and a reply the server has beyond the list
  // is never named.
  it("stays at the list's newest when the server holds a newer reply", () => {
    const resumed = create(MessageSchema, {
      id: "1",
      thread: { replyCount: 3, unreadCount: 1 },
    });
    expect(
      threadReadTarget(
        [resumed, reply("2"), reply("3")],
        "1",
        {
          newestId: "3",
          hasNewer: false,
        },
        true,
      ),
    ).toBe("3");
  });

  it("names nothing for a thread opened around an older reply", () => {
    expect(
      threadReadTarget(
        [root, reply("2"), reply("3")],
        "1",
        {
          newestId: "3",
          hasNewer: true,
        },
        true,
      ),
    ).toBe("");
  });

  it("names nothing while the panel is scrolled up from its newest reply", () => {
    expect(
      threadReadTarget(
        [root, reply("2"), reply("3")],
        "1",
        { newestId: "3", hasNewer: false },
        false,
      ),
    ).toBe("");
  });

  it("names nothing before the replies' first page", () => {
    expect(
      threadReadTarget(
        [root],
        "1",
        {
          newestId: null,
          hasNewer: true,
        },
        true,
      ),
    ).toBe("");
    expect(threadReadTarget([root], "1", undefined, true)).toBe("");
  });
});
