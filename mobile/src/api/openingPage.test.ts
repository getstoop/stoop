import { create } from "@bufbuild/protobuf";
import { Code, ConnectError } from "@connectrpc/connect";
import { channelItems, emptyLog, opened as openedLog } from "@stoop/core/channelLog";
import { CHANNEL, id, message, page as pageOf } from "@stoop/core/channelLog/testing";
import { firstNewMessageId } from "@stoop/core/grouping";
import { ChannelSchema } from "@stoop/gen/stoop/chat/v1/channel_pb";
import { DirectMessageSchema } from "@stoop/gen/stoop/chat/v1/chat_pb";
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
// alone when `threaded`. `dm` makes it a direct message, `total` shorter;
// rows below `floor` are past retention and not swept yet.
function channel(
  marker: number | null,
  {
    quiet = none,
    mine = none,
    gone = [],
    threaded = false,
    dm = false,
    total = TOTAL,
    floor = "",
  }: {
    quiet?: (at: number) => boolean;
    mine?: (at: number) => boolean;
    gone?: number[];
    threaded?: boolean;
    dm?: boolean;
    total?: number;
    floor?: string;
  } = {},
) {
  const rows = Array.from({ length: total }, (_, at) =>
    message(id(at), { quiet: quiet(at), author: { id: mine(at) ? "me" : "them" } }),
  ).filter((_, at) => !gone.includes(at));
  const markerId = marker === null ? "" : id(marker);
  const page = (start: number, end: number, edges = {}) =>
    pageOf(rows.slice(Math.max(0, start), end), { hasOlder: true, hasNewer: end < rows.length, floor, ...edges });
  const list = vi.fn(async ({ aroundId, afterId }: Paging) => {
    if (afterId) {
      const from = rows.findIndex((row) => row.id > afterId);
      return from < 0 ? page(rows.length, rows.length) : page(from, from + PAGE);
    }
    const at = rows.findIndex((row) => row.id === aroundId);
    if (at >= 0) return page(at - PAGE / 2, at + PAGE / 2);
    if (!threaded) throw new ConnectError("message not found", Code.NotFound);
    return { ...page(0, PAGE), threadRootId: id(0) };
  });
  const header = {
    myUserId: "me",
    dm: dm ? create(DirectMessageSchema) : undefined,
    channel: create(ChannelSchema, {
      id: CHANNEL,
      lastReadMessageId: markerId,
      unreadCount: rows.filter((row) => row.id > markerId && !row.quiet).length,
    }),
  };
  const newest = page(rows.length - PAGE, rows.length, { hasOlder: rows.length > PAGE });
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

  it("is the newest page for a space's channel never opened", async () => {
    const { list, newest, open } = channel(null);
    expect(await open()).toBe(newest);
    expect(list).not.toHaveBeenCalled();
  });

  it("is the oldest page, with nothing before it, for a direct message never opened", async () => {
    for (const total of [PAGE + 1, TOTAL]) {
      const { list, open } = channel(null, { dm: true, total });
      const { messages, hasOlder, hasNewer } = await open();
      expect(messages[0].id).toBe(id(0));
      expect(firstNewMessageId(messages, "", "me")).toBe(id(0));
      expect({ hasOlder, hasNewer }).toEqual({ hasOlder: false, hasNewer: true });
      expect(list.mock.calls).toEqual([[{ afterId: "00000000-0000-0000-0000-000000000000" }]]);
    }
  });

  it("is the newest page for a direct message never opened that fits in it", async () => {
    for (const total of [3, PAGE]) {
      const { list, newest, open } = channel(null, { dm: true, total });
      expect(await open()).toBe(newest);
      expect(list).not.toHaveBeenCalled();
    }
  });

  it("starts at the retention floor, the first message the reader can be shown", async () => {
    // Above the whole oldest page, inside it, and inside the newest.
    for (const first of [120, 20, 380]) {
      const { list, open } = channel(null, { dm: true, floor: `${id(first - 1)}x` });
      const res = await open();
      const shown = channelItems(openedLog(emptyLog(CHANNEL), { generation: 0, res }));
      expect(shown[0].id).toBe(id(first));
      expect(shown).toHaveLength(Math.min(PAGE, TOTAL - first));
      expect(firstNewMessageId(shown, "", "me")).toBe(id(first));
      expect({ hasOlder: res.hasOlder, hasNewer: res.hasNewer }).toEqual({ hasOlder: false, hasNewer: first < 350 });
      expect(list).toHaveBeenCalledTimes(1);
    }
  });

  it("is the newest page for a direct message never opened with nothing left above the floor", async () => {
    const { newest, open } = channel(null, { dm: true, floor: `${id(TOTAL)}x` });
    expect(await open()).toBe(newest);
  });

  it("goes by the marker in a direct message that has one, as in a channel", async () => {
    const near = channel(349, { dm: true });
    expect(await near.open()).toBe(near.newest);
    expect(near.list).not.toHaveBeenCalled();
    const far = channel(100, { dm: true });
    expect((await far.open()).messages[0].id).toBe(id(75));
    expect(far.list.mock.calls).toEqual([[{ aroundId: id(100) }]]);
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

  it("is that page too for a reader who is not in it, and so has no count", async () => {
    const { list, newest } = channel(null);
    const summary = create(ThreadSummarySchema, { replyCount: TOTAL });
    const page = await openingReplies(list, newest, { rootId: ROOT, summary, myUserId: "me" });
    expect(page.messages[0].id).toBe(id(0));
    expect(page.hasOlder).toBe(false);
  });

  it("is the newest page of a thread never read that fits it", async () => {
    const { list, newest, openReplies } = channel(null, { total: 40 });
    expect(await openReplies()).toBe(newest);
    expect(list).not.toHaveBeenCalled();
  });

  // A first reply of the reader's own may leave them with no marker.
  it("is the oldest page when the reader's own replies come first, with the others' after them", async () => {
    const { messages } = await channel(null, { mine: (at) => at < 3 }).openReplies();
    expect(messages[0].id).toBe(id(0));
    expect(firstNewMessageId(messages, "", "me")).toBe(id(3));
  });
});
