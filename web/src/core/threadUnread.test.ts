import { create, type MessageInitShape } from "@bufbuild/protobuf";
import { describe, expect, it } from "vitest";
import {
  MessageAuthorSchema,
  MessageSchema,
  ThreadSummarySchema,
} from "../gen/stoop/chat/v1/message_pb";
import {
  asksAtYou,
  mutedOverlay,
  namesMe,
  readOverlay,
  threadNewAfterId,
  viewerHalfAfter,
} from "./threadUnread";

const root = (init: MessageInitShape<typeof MessageSchema> = {}) => {
  const made = create(MessageSchema, init);
  made.id = "root";
  made.author ??= create(MessageAuthorSchema, { id: "them" });
  return made;
};
const summary = (
  replyCount: number,
  lastBy: string,
  half: {
    participating?: boolean;
    muted?: boolean;
    unreadCount?: number;
    atYou?: boolean;
    lastReadMessageId?: string;
  } = {},
) =>
  create(ThreadSummarySchema, {
    replyCount,
    recentAuthors: [{ id: lastBy }],
    ...half,
  });

describe("viewerHalfAfter", () => {
  it("counts a first reply on my own message", () => {
    expect(
      viewerHalfAfter(
        root({ author: { id: "me" } }),
        summary(1, "dee"),
        "me",
        false,
        false,
      ),
    ).toEqual({
      participating: true,
      muted: false,
      unreadCount: 1,
      atYou: false,
      lastReadMessageId: "",
    });
  });

  it("counts a first reply where I was named, not where @channel was", () => {
    const named = root({ mentionUserIds: ["me"] });
    expect(
      viewerHalfAfter(named, summary(1, "dee"), "me", false, false).unreadCount,
    ).toBe(1);
    const everyone = root({
      mentionUserIds: ["me"],
      mentionsEntireChannel: true,
    });
    expect(
      viewerHalfAfter(everyone, summary(1, "dee"), "me", false, false)
        .unreadCount,
    ).toBe(0);
  });

  it("adds others' replies, not mine, and joins me when I reply", () => {
    const held = root({
      thread: summary(2, "dee", { participating: true, unreadCount: 1 }),
    });
    expect(
      viewerHalfAfter(held, summary(4, "dee"), "me", false, false).unreadCount,
    ).toBe(3);
    expect(
      viewerHalfAfter(held, summary(3, "me"), "me", false, false).unreadCount,
    ).toBe(1);
    const outside = root({ thread: summary(2, "dee") });
    expect(
      viewerHalfAfter(outside, summary(3, "me"), "me", false, false)
        .participating,
    ).toBe(true);
  });

  it("counts me in when a reply named me", () => {
    const outside = root({ thread: summary(2, "dee") });
    expect(
      viewerHalfAfter(outside, summary(3, "dee"), "me", false, false)
        .unreadCount,
    ).toBe(0);
    expect(
      viewerHalfAfter(outside, summary(3, "dee"), "me", true, false),
    ).toEqual({
      participating: true,
      muted: false,
      unreadCount: 1,
      atYou: false,
      lastReadMessageId: "",
    });
  });

  it("counts a reply for a reader not in the thread only in a one-to-one", () => {
    const half = (
      held: ReturnType<typeof root>,
      by: string,
      oneToOne: boolean,
    ) => viewerHalfAfter(held, summary(3, by), "me", false, oneToOne);
    const outside = root({ thread: summary(2, "dee", { unreadCount: 2 }) });
    expect(half(outside, "dee", true)).toMatchObject({
      participating: false,
      unreadCount: 3,
    });
    expect(half(outside, "me", true).unreadCount, "my own").toBe(2);
    const none = root({ thread: summary(2, "dee") });
    expect(half(none, "dee", false).unreadCount, "elsewhere").toBe(0);
    const muted = root({ thread: summary(2, "dee", { muted: true }) });
    expect(half(muted, "dee", true).unreadCount, "muted").toBe(0);
    expect(
      viewerHalfAfter(root(), summary(1, "dee"), "me", false, true),
      "the first reply",
    ).toMatchObject({ participating: false, unreadCount: 1 });
  });

  it("counts nothing in a muted thread, and never more than the replies left", () => {
    const muted = root({
      thread: summary(2, "dee", { participating: true, muted: true }),
    });
    expect(
      viewerHalfAfter(muted, summary(3, "dee"), "me", false, false),
    ).toEqual({
      participating: true,
      muted: true,
      unreadCount: 0,
      atYou: false,
      lastReadMessageId: "",
    });
    const after = root({
      thread: summary(3, "dee", { participating: true, unreadCount: 3 }),
    });
    expect(
      viewerHalfAfter(after, summary(2, "dee"), "me", false, false).unreadCount,
    ).toBe(2);
  });
});

describe("the read marker", () => {
  it("stays through replies, mine and others', and moves with a read", () => {
    const held = root({
      thread: summary(2, "dee", {
        participating: true,
        lastReadMessageId: "r2",
      }),
    });
    for (const by of ["dee", "me"]) {
      expect(
        viewerHalfAfter(held, summary(3, by), "me", false, false)
          .lastReadMessageId,
      ).toBe("r2");
    }
    expect(readOverlay("r3")).toEqual({
      unreadCount: 0,
      atYou: false,
      lastReadMessageId: "r3",
    });
  });
});

describe("threadNewAfterId", () => {
  const opened = (half: Parameters<typeof summary>[2]) =>
    threadNewAfterId(root({ thread: summary(9, "dee", half) }));

  it("is the read marker, or the root of a thread never read", () => {
    expect(opened({ unreadCount: 3, lastReadMessageId: "r6" })).toBe("r6");
    expect(opened({ unreadCount: 9 })).toBe("root");
  });

  it("is the root of a thread never read that the reader is not in", () => {
    expect(opened({})).toBe("root");
  });

  it("is no line with nothing unread, or no replies", () => {
    expect(opened({ lastReadMessageId: "r6" })).toBeNull();
    // Every reply is their own.
    expect(opened({ participating: true })).toBeNull();
    expect(threadNewAfterId(root())).toBeNull();
  });

  it("is no line in a muted thread, never read or not", () => {
    expect(opened({ muted: true })).toBeNull();
    expect(opened({ muted: true, participating: true })).toBeNull();
    expect(opened({ muted: true, lastReadMessageId: "r6" })).toBeNull();
  });
});

describe("namesMe", () => {
  it("is a reply naming me, not @here or a top-level message", () => {
    const reply = { threadRootId: "root", mentionUserIds: ["me"] };
    expect(namesMe(create(MessageSchema, reply), "me")).toBe(true);
    expect(
      namesMe(create(MessageSchema, { ...reply, mentionsHere: true }), "me"),
    ).toBe(false);
    expect(
      namesMe(create(MessageSchema, { mentionUserIds: ["me"] }), "me"),
    ).toBe(false);
    expect(namesMe(create(MessageSchema, reply), undefined)).toBe(false);
  });
});

describe("mutedOverlay", () => {
  it("clears the count on muting and leaves it on unmuting", () => {
    expect(mutedOverlay(true)).toEqual({
      muted: true,
      unreadCount: 0,
      atYou: false,
    });
    expect(mutedOverlay(false)).toEqual({ muted: false });
  });
});

describe("at you", () => {
  const counted = (atYou: boolean) =>
    root({
      thread: summary(2, "dee", { participating: true, unreadCount: 1, atYou }),
    });

  it("is kept from the server's answer, never set by a reply", () => {
    expect(
      viewerHalfAfter(counted(false), summary(3, "dee"), "me", true, false)
        .atYou,
    ).toBe(false);
    expect(
      viewerHalfAfter(counted(true), summary(3, "dee"), "me", false, false)
        .atYou,
    ).toBe(true);
    const muted = root({
      thread: summary(2, "dee", {
        participating: true,
        muted: true,
        atYou: true,
      }),
    });
    expect(
      viewerHalfAfter(muted, summary(3, "dee"), "me", false, false).atYou,
    ).toBe(false);
  });

  it("asks only when a reply goes while the line shows unread", () => {
    const asks = (
      held: ReturnType<typeof root>,
      next: ReturnType<typeof summary>,
    ) => asksAtYou(held, next, viewerHalfAfter(held, next, "me", false, false));
    expect(asks(counted(true), summary(1, "dee")), "a reply gone").toBe(true);
    expect(asks(counted(false), summary(1, "dee")), "not at me").toBe(true);
    const read = root({ thread: summary(2, "dee", { participating: true }) });
    expect(asks(read, summary(1, "dee")), "none unread").toBe(false);
    expect(asks(counted(false), summary(3, "dee")), "a new reply").toBe(false);
    expect(asks(counted(true), summary(3, "dee"))).toBe(false);
    const muted = root({
      thread: summary(2, "dee", {
        participating: true,
        muted: true,
        atYou: true,
      }),
    });
    expect(asks(muted, summary(1, "dee")), "muted").toBe(false);
  });
});
