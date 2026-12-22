import { create } from "@bufbuild/protobuf";
import { Code, ConnectError } from "@connectrpc/connect";
import { CHANNEL, id, message, page as pageOf } from "@stoop/core/channelLog/testing";
import { ChannelSchema } from "@stoop/gen/stoop/chat/v1/channel_pb";
import { describe, expect, it, vi } from "vitest";
import { openingPage, type Paging } from "./openingPage";

const TOTAL = 400;
const PAGE = 50;
const none = () => false;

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
  return { list, newest, open: () => openingPage(list, newest, header) };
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
