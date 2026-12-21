import { describe, expect, it } from "vitest";
import { threadLine } from "./threadLine";

const thread = (over: Partial<Parameters<typeof threadLine>[0]> = {}) => ({
  replyCount: 3,
  unreadCount: 1,
  atYou: true,
  muted: false,
  ...over,
});

describe("threadLine", () => {
  it("names a space's thread at you with the @ and says so", () => {
    expect(threadLine(thread(), false)).toEqual({
      unread: 1,
      alert: true,
      at: true,
      label: "3 replies, 1 new, mentions you, open the thread",
    });
  });

  // Any unread reply in a conversation is at you because it is a
  // conversation, not because it names you.
  it("draws a conversation's thread at you red, with no @ and no mention", () => {
    expect(threadLine(thread(), true)).toEqual({
      unread: 1,
      alert: true,
      at: false,
      label: "3 replies, 1 new, open the thread",
    });
  });

  it("is plain when nothing is at you", () => {
    expect(threadLine(thread({ atYou: false }), false)).toMatchObject({
      alert: false,
      at: false,
      label: "3 replies, 1 new, open the thread",
    });
    expect(
      threadLine(thread({ unreadCount: 0, muted: true, replyCount: 1 }), true),
    ).toEqual({
      unread: 0,
      alert: false,
      at: false,
      label: "1 reply, muted, open the thread",
    });
  });
});
