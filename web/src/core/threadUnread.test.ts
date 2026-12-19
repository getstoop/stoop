import { create, type MessageInitShape } from "@bufbuild/protobuf";
import { describe, expect, it } from "vitest";
import {
  MessageAuthorSchema,
  MessageSchema,
  ThreadSummarySchema,
} from "../gen/stoop/chat/v1/message_pb";
import {
  mutedOverlay,
  noteOf,
  readOverlay,
  viewerHalfAfter,
  withNote,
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
        undefined,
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
      viewerHalfAfter(named, summary(1, "dee"), "me", undefined).unreadCount,
    ).toBe(1);
    const everyone = root({
      mentionUserIds: ["me"],
      mentionsEntireChannel: true,
    });
    expect(
      viewerHalfAfter(everyone, summary(1, "dee"), "me", undefined).unreadCount,
    ).toBe(0);
  });

  it("adds others' replies, not mine, and joins me when I reply", () => {
    const held = root({
      thread: summary(2, "dee", { participating: true, unreadCount: 1 }),
    });
    expect(
      viewerHalfAfter(held, summary(4, "dee"), "me", undefined).unreadCount,
    ).toBe(3);
    expect(
      viewerHalfAfter(held, summary(3, "me"), "me", undefined).unreadCount,
    ).toBe(1);
    const outside = root({ thread: summary(2, "dee") });
    expect(
      viewerHalfAfter(outside, summary(3, "me"), "me", undefined).participating,
    ).toBe(true);
  });

  it("counts me in when a reply named me", () => {
    const named = { named: true, atMe: true };
    const outside = root({ thread: summary(2, "dee") });
    expect(
      viewerHalfAfter(outside, summary(3, "dee"), "me", undefined).unreadCount,
    ).toBe(0);
    expect(viewerHalfAfter(outside, summary(3, "dee"), "me", named)).toEqual({
      participating: true,
      muted: false,
      unreadCount: 1,
      atYou: true,
    });
  });

  it("counts nothing in a muted thread, and never more than the replies left", () => {
    const muted = root({
      thread: summary(2, "dee", { participating: true, muted: true }),
    });
    expect(viewerHalfAfter(muted, summary(3, "dee"), "me", undefined)).toEqual({
      participating: true,
      muted: true,
      unreadCount: 0,
      atYou: false,
    });
    const after = root({
      thread: summary(3, "dee", { participating: true, unreadCount: 3 }),
    });
    expect(
      viewerHalfAfter(after, summary(2, "dee"), "me", undefined).unreadCount,
    ).toBe(2);
  });
});

describe("at you", () => {
  const atMe = { named: false, atMe: true };
  const counted = root({
    thread: summary(2, "dee", { participating: true, unreadCount: 1 }),
  });

  it("turns on with a reply at me in a thread that counts for me", () => {
    expect(viewerHalfAfter(counted, summary(3, "dee"), "me", atMe).atYou).toBe(
      true,
    );
    expect(
      viewerHalfAfter(counted, summary(3, "dee"), "me", undefined).atYou,
    ).toBe(false);
  });

  it("stays on through later replies until the thread is read", () => {
    const on = root({
      thread: summary(3, "dee", {
        participating: true,
        unreadCount: 2,
        atYou: true,
      }),
    });
    expect(viewerHalfAfter(on, summary(4, "dee"), "me", undefined).atYou).toBe(
      true,
    );
    expect(readOverlay).toEqual({ unreadCount: 0, atYou: false });
  });

  it("stays off where the reply doesn't count: outside the thread or muted", () => {
    const outside = root({ thread: summary(2, "dee") });
    expect(viewerHalfAfter(outside, summary(3, "dee"), "me", atMe).atYou).toBe(
      false,
    );
    const muted = root({
      thread: summary(2, "dee", { participating: true, muted: true }),
    });
    expect(viewerHalfAfter(muted, summary(3, "dee"), "me", atMe).atYou).toBe(
      false,
    );
  });
});

describe("noteOf", () => {
  const reply = { threadRootId: "root", author: { id: "dee" } };

  it("names me for a mention by name, not @channel or @here", () => {
    const named = { ...reply, mentionUserIds: ["me"] };
    expect(noteOf(create(MessageSchema, named), "me")).toEqual({
      named: true,
      atMe: true,
    });
    expect(
      noteOf(create(MessageSchema, { ...named, mentionsHere: true }), "me"),
    ).toEqual({ named: false, atMe: true });
    expect(
      noteOf(
        create(MessageSchema, { ...named, mentionsEntireChannel: true }),
        "me",
      ),
    ).toEqual({ named: false, atMe: true });
  });

  it("is at me for a reply to my message", () => {
    const quoting = { ...reply, replyTo: { author: { id: "me" } } };
    expect(noteOf(create(MessageSchema, quoting), "me")).toEqual({
      named: false,
      atMe: true,
    });
  });

  it("is nothing for a plain reply, my own, a top-level message or no reader", () => {
    expect(noteOf(create(MessageSchema, reply), "me")).toBeUndefined();
    const mine = {
      threadRootId: "root",
      author: { id: "me" },
      replyTo: { author: { id: "me" } },
    };
    expect(noteOf(create(MessageSchema, mine), "me")).toBeUndefined();
    expect(
      noteOf(create(MessageSchema, { mentionUserIds: ["me"] }), "me"),
    ).toBeUndefined();
    const named = { ...reply, mentionUserIds: ["me"] };
    expect(noteOf(create(MessageSchema, named), undefined)).toBeUndefined();
  });
});

describe("withNote", () => {
  it("keeps what either reply meant", () => {
    const atMe = { named: false, atMe: true };
    const named = { named: true, atMe: false };
    expect(withNote(undefined, atMe)).toEqual(atMe);
    expect(withNote(atMe, named)).toEqual({ named: true, atMe: true });
  });
});

describe("noteOf, blocked", () => {
  it("names me for a blocked author's reply but is not at me", () => {
    const named = {
      threadRootId: "root",
      author: { id: "dee" },
      mentionUserIds: ["me"],
    };
    expect(noteOf(create(MessageSchema, named), "me", true)).toEqual({
      named: true,
      atMe: false,
    });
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
