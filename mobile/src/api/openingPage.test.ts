import { create } from "@bufbuild/protobuf";
import { Code, ConnectError } from "@connectrpc/connect";
import { CHANNEL, id, message, page as pageOf } from "@stoop/core/channelLog/testing";
import { firstNewMessageId } from "@stoop/core/grouping";
import { ChannelSchema } from "@stoop/gen/stoop/chat/v1/channel_pb";
import { ThreadSummarySchema } from "@stoop/gen/stoop/chat/v1/message_pb";
import { describe, expect, it, vi } from "vitest";
import { openingPage, openingReplies, type Paging } from "./openingPage";

const TOTAL = 400;
const PAGE = 50;
const none = () => false;
// Before every reply, as a root is.
const ROOT = "a-root";

// A channel of TOTAL messages, paged as the server pages it, for a reader
// whose marker is at `marker`. `quiet` rows mark nothing unread, `mine`
// are the reader's own, `gone` lists those deleted, or shown in a thread
// alone when `threaded`.
function channel(
  marker: number | null,
  {
    quiet = none,
    mine = none,
    gone = [],
    threaded = false,
  }: { quiet?: (at: number) => boolean; mine?: (at: number) => boolean; gone?: number[]; threaded?: boolean } = {},
) {
  const rows = Array.from({ length: TOTAL }, (_, at) =>
    message(id(at), { quiet: quiet(at), author: { id: mine(at) ? "me" : "them" } }),
  ).filter((_, at) => !gone.includes(at));
  const markerId = marker === null ? "" : id(marker);
  const page = (start: number, end: number, edges = {}) =>
    pageOf(rows.slice(Math.max(0, start), end), { hasOlder: true, hasNewer: end < rows.length, ...edges });
  const list = vi.fn(async ({ aroundId, afterId }: Paging) => {
    if (afterId) {
      const from = rows.findIndex((row) => row.id > afterId);
      return page(from, from + PAGE);
    }
    const at = rows.findIndex((row) => row.id === aroundId);
    if (at >= 0) return page(at - PAGE / 2, at + PAGE / 2);
    if (!threaded) throw new ConnectError("message not found", Code.NotFound);
    return { ...page(0, PAGE), threadRootId: id(0) };
  });
  const header = {
    myUserId: "me",
    channel: create(ChannelSchema, {
      id: CHANNEL,
      lastReadMessageId: markerId,
      unreadCount: rows.filter((row) => row.id > markerId && !row.quiet).length,
    }),
  };
  const newest = page(rows.length - PAGE, rows.length);
  // The same rows as a thread's replies, counted as the server counts
  // them: others' alone.
  const summary = create(ThreadSummarySchema, {
    lastReadMessageId: markerId,
    unreadCount: rows.filter((row) => row.id > markerId && row.author?.id !== "me").length,
  });
  return {
    list,
    newest,
    open: () => openingPage(list, newest, header),
    openReplies: () => openingReplies(list, newest, { rootId: ROOT, summary, myUserId: "me" }),
  };
}

describe("openingPage", () => {
  it("is the newest page while that holds all that is new, exactly a page of it too", async () => {
    for (const marker of [TOTAL - 1, 380, 350, 349]) {
      const { list, newest, open } = channel(marker);
      expect(await open()).toBe(newest);
      expect(list).not.toHaveBeenCalled();
    }
  });

  it("is the page around the marker from one more new than that", async () => {
    for (const marker of [348, 100]) {
      const { list, open } = channel(marker);
      const opened = await open();
      expect(opened.messages[0].id).toBe(id(marker - 25));
      expect(opened.messages.map((row) => row.id)).toContain(id(marker + 1));
      expect(list.mock.calls).toEqual([[{ aroundId: id(marker) }]]);
    }
  });

  it("is the newest page for a channel never opened", async () => {
    const { list, newest, open } = channel(null);
    expect(await open()).toBe(newest);
    expect(list).not.toHaveBeenCalled();
  });

  it("starts after a marker whose message is gone, or shows only in a thread", async () => {
    for (const threaded of [false, true]) {
      const { list, open } = channel(100, { gone: [100], threaded });
      expect((await open()).messages[0].id).toBe(id(101));
      expect(list.mock.calls).toEqual([[{ aroundId: id(100) }], [{ afterId: id(100) }]]);
    }
  });

  it("is the newest page, after one try, when the marker's has nothing new", async () => {
    const { list, newest, open } = channel(100, {
      quiet: (at) => at > 100 && at <= 160,
      mine: (at) => at > 160 && at <= 190,
    });
    expect(await open()).toBe(newest);
    expect(list).toHaveBeenCalledTimes(1);
  });

  it("fails, to be tried again, when the page around the marker does", async () => {
    const { list, open } = channel(100);
    list.mockRejectedValue(new ConnectError("", Code.Unavailable));
    await expect(open()).rejects.toThrow();
  });
});

describe("openingReplies", () => {
  it("is the newest page while that holds all that is new, exactly a page of it too", async () => {
    for (const marker of [TOTAL - 1, 380, 349]) {
      const { list, newest, openReplies } = channel(marker);
      expect(await openReplies()).toBe(newest);
      expect(list).not.toHaveBeenCalled();
    }
  });

  it("is the page around the marker from one more new than that, or after it when its reply is gone", async () => {
    for (const marker of [348, 100]) {
      const { openReplies } = channel(marker);
      const { messages, hasNewer } = await openReplies();
      expect(messages[0].id).toBe(id(marker - 25));
      expect(messages.map((row) => row.id)).toContain(id(marker + 1));
      expect(hasNewer).toBe(true);
    }
    expect((await channel(100, { gone: [100] }).openReplies()).messages[0].id).toBe(id(101));
  });

  it("leaves the reader's own replies out of what the page holds, as the server's count does", async () => {
    const mine = (at: number) => at === 390;
    const { newest, openReplies } = channel(349, { mine });
    expect(await openReplies()).toBe(newest);
    expect((await channel(348, { mine }).openReplies()).messages[0].id).toBe(id(323));
  });

  it("is the oldest page, with nothing before it, for a thread never read", async () => {
    const { list, openReplies } = channel(null);
    const { messages, hasOlder, hasNewer } = await openReplies();
    expect(messages[0].id).toBe(id(0));
    expect({ hasOlder, hasNewer }).toEqual({ hasOlder: false, hasNewer: true });
    expect(list.mock.calls).toEqual([[{ afterId: ROOT }]]);
  });

  // A first reply of the reader's own may leave them with no marker.
  it("is the oldest page when the reader's own replies come first, with the others' after them", async () => {
    const { messages } = await channel(null, { mine: (at) => at < 3 }).openReplies();
    expect(messages[0].id).toBe(id(0));
    expect(firstNewMessageId(messages, "", "me")).toBe(id(3));
  });
});
