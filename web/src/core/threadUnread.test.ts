import { create, type MessageInitShape } from "@bufbuild/protobuf";
import { describe, expect, it } from "vitest";
import {
  MessageAuthorSchema,
  MessageSchema,
  ThreadSummarySchema,
} from "../gen/stoop/chat/v1/message_pb";
import { emptyLog } from "./channelLog/types";
import {
  asksAtYou,
  mutedOverlay,
  namesMe,
  readOverlay,
  threadReadClears,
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
      ),
    ).toEqual({
      participating: true,
      muted: false,
      unreadCount: 1,
      atYou: false,
    });
  });

  it("counts a first reply where I was named, not where @channel was", () => {
    const named = root({ mentionUserIds: ["me"] });
    expect(
      viewerHalfAfter(named, summary(1, "dee"), "me", false).unreadCount,
    ).toBe(1);
    const everyone = root({
      mentionUserIds: ["me"],
      mentionsEntireChannel: true,
    });
    expect(
      viewerHalfAfter(everyone, summary(1, "dee"), "me", false).unreadCount,
    ).toBe(0);
  });

  it("adds others' replies, not mine, and joins me when I reply", () => {
    const held = root({
      thread: summary(2, "dee", { participating: true, unreadCount: 1 }),
    });
    expect(
      viewerHalfAfter(held, summary(4, "dee"), "me", false).unreadCount,
    ).toBe(3);
    expect(
      viewerHalfAfter(held, summary(3, "me"), "me", false).unreadCount,
    ).toBe(1);
    const outside = root({ thread: summary(2, "dee") });
    expect(
      viewerHalfAfter(outside, summary(3, "me"), "me", false).participating,
    ).toBe(true);
  });

  it("counts me in when a reply named me", () => {
    const outside = root({ thread: summary(2, "dee") });
    expect(
      viewerHalfAfter(outside, summary(3, "dee"), "me", false).unreadCount,
    ).toBe(0);
    expect(viewerHalfAfter(outside, summary(3, "dee"), "me", true)).toEqual({
      participating: true,
      muted: false,
      unreadCount: 1,
      atYou: false,
    });
  });

  it("counts nothing in a muted thread, and never more than the replies left", () => {
    const muted = root({
      thread: summary(2, "dee", { participating: true, muted: true }),
    });
    expect(viewerHalfAfter(muted, summary(3, "dee"), "me", false)).toEqual({
      participating: true,
      muted: true,
      unreadCount: 0,
      atYou: false,
    });
    const after = root({
      thread: summary(3, "dee", { participating: true, unreadCount: 3 }),
    });
    expect(
      viewerHalfAfter(after, summary(2, "dee"), "me", false).unreadCount,
    ).toBe(2);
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
      viewerHalfAfter(counted(false), summary(3, "dee"), "me", true).atYou,
    ).toBe(false);
    expect(
      viewerHalfAfter(counted(true), summary(3, "dee"), "me", false).atYou,
    ).toBe(true);
    const muted = root({
      thread: summary(2, "dee", {
        participating: true,
        muted: true,
        atYou: true,
      }),
    });
    expect(viewerHalfAfter(muted, summary(3, "dee"), "me", false).atYou).toBe(
      false,
    );
    expect(readOverlay).toEqual({ unreadCount: 0, atYou: false });
  });

  it("asks only when a reply goes while the line is at me", () => {
    const asks = (
      held: ReturnType<typeof root>,
      next: ReturnType<typeof summary>,
    ) => asksAtYou(held, next, viewerHalfAfter(held, next, "me", false));
    expect(asks(counted(true), summary(1, "dee")), "a reply gone").toBe(true);
    expect(asks(counted(false), summary(1, "dee"))).toBe(false);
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

describe("threadReadClears", () => {
  const line = (over: MessageInitShape<typeof ThreadSummarySchema>) =>
    create(MessageSchema, {
      id: "r0",
      thread: create(ThreadSummarySchema, {
        replyCount: 2,
        participating: true,
        unreadCount: 1,
        ...over,
      }),
    });
  const reply = (id: string, deleted = false) =>
    create(MessageSchema, { id, threadRootId: "r0", deleted });
  const logOf = (...rows: ReturnType<typeof reply>[]) => ({
    ...emptyLog("c1"),
    rows: new Map(rows.map((row) => [row.id, row])),
  });

  it("clears at or past the newest of every reply the summary counts", () => {
    const log = logOf(line({}), reply("r1"), reply("r2"));
    expect(threadReadClears(log, "r0", "r2")).toBe(true);
    expect(threadReadClears(log, "r0", "r3")).toBe(true);
  });

  it("cannot tell short of a held reply", () => {
    expect(
      threadReadClears(logOf(line({}), reply("r1"), reply("r2")), "r0", "r1"),
    ).toBe(false);
  });

  it("cannot tell when the summary counts replies not held", () => {
    expect(threadReadClears(logOf(line({}), reply("r1")), "r0", "r1")).toBe(
      false,
    );
    expect(threadReadClears(logOf(line({})), "r0", "r9")).toBe(false);
  });

  it("cannot tell without a marker", () => {
    expect(
      threadReadClears(logOf(line({}), reply("r1"), reply("r2")), "r0", ""),
    ).toBe(false);
  });

  it("leaves deleted replies out, as the summary does", () => {
    const log = logOf(line({ replyCount: 1 }), reply("r1"), reply("r2", true));
    expect(threadReadClears(log, "r0", "r1")).toBe(true);
  });

  it("clears a line already clear, and a root not held", () => {
    expect(threadReadClears(logOf(line({ unreadCount: 0 })), "r0", "")).toBe(
      true,
    );
    expect(threadReadClears(logOf(), "r0", "")).toBe(true);
  });
});
