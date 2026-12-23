import { create } from "@bufbuild/protobuf";
import { Code, ConnectError } from "@connectrpc/connect";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { channelItems, threadItems } from "../core/channelLog";
import { firstNewMessageId } from "../core/grouping";
import { ThreadSummarySchema } from "../gen/stoop/chat/v1/message_pb";
import { useConnectionStore } from "../stores/connection";
import {
  applyEvent,
  catchUp,
  closeThread,
  forget,
  HISTORY_PAGE,
  holdRow,
  isLive,
  jumpTo,
  jumpToLatest,
  loadNewer,
  loadOlder,
  openChannel,
  openThread,
  patchRow,
  patchThread,
  reconnected,
  useChannelLogStore,
} from "./channelLog";
import { REQUEST_TIMEOUT_MS } from "./channelLogCatchUp";
import {
  answer,
  CHANNEL,
  deleteOnServer,
  editOnServer,
  event,
  id,
  logOf,
  markThreadOnServer,
  next,
  pinOnServer,
  postOnServer,
  replyOnServer,
  resetServer,
  server,
  settle,
  sweepOnServer,
  TOTAL,
} from "./channelLogTestServer";

const { listMessages, listChanges } = vi.hoisted(() => ({
  listMessages: vi.fn(),
  listChanges: vi.fn(),
}));
vi.mock("./clients", () => ({ chatClient: { listMessages, listChanges } }));
vi.mock("./origin", () => ({ serverOrigin: () => "http://test" }));

const VIEW = { channelId: CHANNEL };
const ids = () => channelItems(logOf()).map((row) => row.id);
const statusOf = (key = CHANNEL) => useChannelLogStore.getState().status[key];

beforeEach(() => resetServer(listMessages, listChanges));
afterEach(() => vi.useRealTimers());

describe("opening", () => {
  it("loads the newest page and takes the channel's seq", async () => {
    await openChannel(CHANNEL);
    expect(ids()).toHaveLength(HISTORY_PAGE);
    expect(ids()[HISTORY_PAGE - 1]).toBe(id(TOTAL - 1));
    expect(logOf().seq).toBe(TOTAL);
    expect(logOf().channel).toMatchObject({ hasOlder: true, hasNewer: false });
    expect(statusOf()?.loading).toBe(false);
  });

  it("shows loading while the page is out", async () => {
    server.holding = true;
    const opening = openChannel(CHANNEL);
    expect(statusOf()?.loading).toBe(true);
    await answer();
    await opening;
    expect(statusOf()?.loading).toBe(false);
  });

  it("draws nothing until the page around a marker further back is in", async () => {
    server.holding = true;
    const opening = openChannel(CHANNEL, {
      markerId: id(100),
      myUserId: "me",
    });
    await answer();
    expect(ids()).toEqual([]);
    expect(statusOf()?.loading).toBe(true);
    await answer();
    await opening;
    expect(ids()[0]).toBe(id(75));
    expect(logOf().channel).toMatchObject({ hasOlder: true, hasNewer: true });
    expect(statusOf()).toEqual({ loading: false, landOn: null });
  });

  it("lands again on the line when the log held a range already", async () => {
    await openChannel(CHANNEL);
    await openChannel(CHANNEL, {
      markerId: id(100),
      myUserId: "me",
    });
    expect(ids()[0]).toBe(id(75));
    expect(statusOf()?.landOn).toBe("new");
  });

  it("lands on the newest page too when a list came back to a range", async () => {
    await openChannel(CHANNEL, { markerId: id(100), myUserId: "me" });
    const reader = { markerId: id(399), myUserId: "me" };
    await openChannel(CHANNEL, reader, true);
    expect(logOf().channel.hasNewer).toBe(false);
    expect(statusOf()?.landOn).toBe("new");
  });

  it("opens a thread beside the channel", async () => {
    await openChannel(CHANNEL);
    postOnServer("r1", { threadRootId: id(390), inChannel: false });
    await openThread(CHANNEL, id(390));
    expect(threadItems(logOf(), id(390)).map((row) => row.id)).toEqual([
      id(390),
      "r1",
    ]);
    expect(listMessages).toHaveBeenLastCalledWith(
      expect.objectContaining({ threadId: id(390) }),
    );
  });
});

describe("a thread longer than a page", () => {
  const ROOT = id(390);
  const reply = (index: number) => `r${String(index).padStart(3, "0")}`;
  const opened = async (markerId?: string) => {
    for (let index = 0; index < 120; index++)
      postOnServer(
        reply(index),
        { threadRootId: ROOT, inChannel: false },
        false,
      );
    await openThread(
      CHANNEL,
      ROOT,
      markerId ? { markerId, myUserId: "me" } : undefined,
    );
    return logOf().threads[ROOT];
  };

  it("opens on its newest page with nothing new", async () => {
    expect(await opened()).toMatchObject({
      oldestId: reply(70),
      hasOlder: true,
      hasNewer: false,
    });
  });

  it("opens on the page around the read marker", async () => {
    expect(await opened(reply(40))).toMatchObject({
      oldestId: reply(15),
      newestId: reply(64),
      hasNewer: true,
    });
  });

  it("opens on its first page when never read", async () => {
    expect(await opened(ROOT)).toMatchObject({
      oldestId: reply(0),
      newestId: reply(49),
      hasOlder: false,
      hasNewer: true,
    });
  });
});

describe("a gap", () => {
  it("asks for the changes since the held seq and clears the flag", async () => {
    await openChannel(CHANNEL);
    postOnServer(next(0), {}, false);
    editOnServer(id(390), "reworded", false);
    postOnServer(next(1));
    expect(logOf().needsCatchUp).toBe(true);
    await settle();
    expect(listChanges).toHaveBeenCalledTimes(1);
    expect(listChanges).toHaveBeenCalledWith(
      expect.objectContaining({ channelId: CHANNEL, sinceSeq: BigInt(TOTAL) }),
      { timeoutMs: REQUEST_TIMEOUT_MS },
    );
    expect(ids().slice(-2)).toEqual([next(0), next(1)]);
    expect(logOf().rows.get(id(390))?.content).toBe("reworded");
    expect(logOf().seq).toBe(TOTAL + 3);
    expect(logOf().needsCatchUp).toBe(false);
  });

  it("pages the changes while the server has more", async () => {
    await openChannel(CHANNEL);
    server.changesPage = 2;
    for (const offset of [0, 1, 2, 3, 4]) postOnServer(next(offset), {}, false);
    postOnServer(next(5));
    await settle();
    expect(listChanges).toHaveBeenCalledTimes(3);
    expect(listChanges.mock.calls.map(([req]) => Number(req.sinceSeq))).toEqual(
      [TOTAL, TOTAL + 2, TOTAL + 4],
    );
    expect(ids().slice(-6)).toEqual([0, 1, 2, 3, 4, 5].map(next));
    expect(logOf().seq).toBe(TOTAL + 6);
  });

  it("runs another pass for an event seen while the pass was out", async () => {
    await openChannel(CHANNEL);
    postOnServer(next(0), {}, false);
    server.holding = true;
    // The gap starts the pass, whose answer is fixed here, through TOTAL+2.
    postOnServer(next(1));
    expect(listChanges).toHaveBeenCalledTimes(1);
    // Two more while it is out, one of them missed.
    postOnServer(next(2), {}, false);
    postOnServer(next(3));
    await answer();
    expect(logOf().seq).toBe(TOTAL + 2);
    expect(logOf().needsCatchUp).toBe(true);
    expect(listChanges).toHaveBeenCalledTimes(2);
    expect(listChanges).toHaveBeenLastCalledWith(
      expect.objectContaining({ sinceSeq: BigInt(TOTAL + 2) }),
      { timeoutMs: REQUEST_TIMEOUT_MS },
    );
    await answer();
    expect(ids().slice(-4)).toEqual([0, 1, 2, 3].map(next));
    expect(logOf().seq).toBe(TOTAL + 4);
    expect(logOf().needsCatchUp).toBe(false);
  });

  it("catches up a gap seen before the first page", async () => {
    server.holding = true;
    // The page's answer is fixed at TOTAL; a message is missed and the
    // next one's event arrives, both before the page lands.
    const opening = openChannel(CHANNEL);
    postOnServer(next(0), {}, false);
    postOnServer(next(1));
    server.holding = false;
    await answer();
    await opening;
    await settle();
    expect(listChanges).toHaveBeenCalledWith(
      expect.objectContaining({ sinceSeq: BigInt(TOTAL) }),
      { timeoutMs: REQUEST_TIMEOUT_MS },
    );
    expect(ids().slice(-2)).toEqual([next(0), next(1)]);
    expect(logOf().seq).toBe(TOTAL + 2);
    expect(logOf().needsCatchUp).toBe(false);
  });

  it("applies a deletion that arrived through the catch-up", async () => {
    await openChannel(CHANNEL);
    deleteOnServer(id(395), false);
    postOnServer(next(0));
    await settle();
    expect(ids()).not.toContain(id(395));
  });

  it("retries a failed catch-up while the socket is open", async () => {
    vi.useFakeTimers();
    await openChannel(CHANNEL);
    listChanges.mockRejectedValueOnce(new Error("unavailable"));
    postOnServer(next(0), {}, false);
    postOnServer(next(1));
    await vi.advanceTimersByTimeAsync(999);
    expect(listChanges).toHaveBeenCalledTimes(1);
    expect(logOf().needsCatchUp).toBe(true);
    await vi.advanceTimersByTimeAsync(1);
    expect(listChanges).toHaveBeenCalledTimes(2);
    expect(logOf().needsCatchUp).toBe(false);
    expect(ids()).toContain(next(0));
  });

  it("gives up a failed catch-up once the socket is down", async () => {
    vi.useFakeTimers();
    await openChannel(CHANNEL);
    listChanges.mockRejectedValueOnce(new Error("unavailable"));
    useConnectionStore.setState({ status: "reconnecting" });
    postOnServer(next(0), {}, false);
    postOnServer(next(1));
    await vi.advanceTimersByTimeAsync(20_000);
    expect(listChanges).toHaveBeenCalledTimes(1);
    expect(logOf().needsCatchUp).toBe(true);
  });

  it("stops a catch-up the server refuses", async () => {
    vi.useFakeTimers();
    await openChannel(CHANNEL);
    listChanges.mockRejectedValueOnce(
      new ConnectError("not yours", Code.PermissionDenied),
    );
    postOnServer(next(0), {}, false);
    postOnServer(next(1));
    await vi.advanceTimersByTimeAsync(60_000);
    expect(listChanges).toHaveBeenCalledTimes(1);
    expect(logOf().needsCatchUp).toBe(true);
  });
});

describe("reconnect", () => {
  // A thread on the server's copy of a row in the newest page.
  const withThread = (rootId: string, over: { unreadCount?: number }) => {
    server.rows = server.rows.map((row) =>
      row.id === rootId
        ? {
            ...row,
            thread: create(ThreadSummarySchema, { replyCount: 1, ...over }),
          }
        : row,
    );
  };
  it("catches up a channel that was empty when opened", async () => {
    server.rows = [];
    server.seq = 0;
    await openChannel(CHANNEL);
    expect(logOf().seq).toBe(0);
    postOnServer(next(0), {}, false);
    reconnected();
    await settle();
    expect(listChanges).toHaveBeenCalledWith(
      expect.objectContaining({ channelId: CHANNEL, sinceSeq: 0n }),
      { timeoutMs: REQUEST_TIMEOUT_MS },
    );
    expect(ids()).toEqual([next(0)]);
    expect(logOf().seq).toBe(1);
  });

  it("refreshes each view's newest page and an open thread's root for the reader's half, which no seq carries", async () => {
    await openChannel(CHANNEL);
    // A thread on a root older than the channel's newest page, as the
    // panel holds one opened from the activity feed.
    const root = server.rows.find((row) => row.id === id(100));
    if (!root) throw new Error("no row");
    holdRow(CHANNEL, root);
    replyOnServer(id(100), next(0));
    await openThread(CHANNEL, id(100));
    expect(logOf().rows.get(id(100))?.thread).toMatchObject({
      replyCount: 1,
      unreadCount: 0,
      muted: false,
    });
    // Read and muted on another device while this socket was down: the
    // server's copy says so at the same seq, so the catch-up brings
    // nothing for it and the root's page does.
    markThreadOnServer(id(100), { unreadCount: 3, muted: true });
    const seq = logOf().seq;
    listMessages.mockClear();
    reconnected();
    await settle();
    expect(listChanges).toHaveBeenCalledTimes(1);
    expect(
      listMessages.mock.calls.map(([req]) => [
        req.threadId,
        req.aroundId ?? "",
      ]),
    ).toEqual([
      ["", ""],
      [id(100), ""],
      ["", id(100)],
    ]);
    expect(logOf().rows.get(id(100))?.thread).toMatchObject({
      replyCount: 1,
      unreadCount: 3,
      muted: true,
    });
    expect(logOf().seq).toBe(seq);
    expect(logOf().channel.generation).toBe(1);
    expect(logOf().threads[id(100)].generation).toBe(1);
  });

  it("asks again for a refresh that failed, until it applies", async () => {
    vi.useFakeTimers();
    withThread(id(390), { unreadCount: 2 });
    await openChannel(CHANNEL);
    expect(logOf().rows.get(id(390))?.thread?.unreadCount).toBe(2);
    markThreadOnServer(id(390), { unreadCount: 0 });
    listMessages.mockClear();
    listMessages.mockRejectedValueOnce(new Error("unavailable"));
    reconnected();
    await vi.advanceTimersByTimeAsync(999);
    expect(listMessages).toHaveBeenCalledTimes(1);
    expect(logOf().rows.get(id(390))?.thread?.unreadCount).toBe(2);
    await vi.advanceTimersByTimeAsync(1);
    expect(listMessages).toHaveBeenCalledTimes(2);
    expect(logOf().rows.get(id(390))?.thread?.unreadCount).toBe(0);
    await vi.advanceTimersByTimeAsync(60_000);
    expect(listMessages).toHaveBeenCalledTimes(2);
  });

  it("stops asking for a failed refresh once the log is forgotten", async () => {
    vi.useFakeTimers();
    await openChannel(CHANNEL);
    listMessages.mockClear();
    listMessages.mockRejectedValue(new Error("unavailable"));
    reconnected();
    await vi.advanceTimersByTimeAsync(1000);
    expect(listMessages).toHaveBeenCalledTimes(2);
    forget(CHANNEL);
    await vi.advanceTimersByTimeAsync(60_000);
    expect(listMessages).toHaveBeenCalledTimes(2);
  });

  it("keeps one refresh retrying per view when two reconnects share a catch-up", async () => {
    vi.useFakeTimers();
    await openChannel(CHANNEL);
    listMessages.mockClear();
    listMessages.mockRejectedValue(new Error("unavailable"));
    server.holding = true;
    reconnected();
    await vi.advanceTimersByTimeAsync(0);
    // Dropped and back while the first catch-up is still out.
    reconnected();
    expect(listChanges).toHaveBeenCalledTimes(1);
    server.holding = false;
    server.held.shift()?.();
    await vi.advanceTimersByTimeAsync(0);
    expect(listMessages, "each reconnect's own refresh").toHaveBeenCalledTimes(
      2,
    );
    await vi.advanceTimersByTimeAsync(1000);
    expect(listMessages, "only the later one retries").toHaveBeenCalledTimes(3);
    await vi.advanceTimersByTimeAsync(2000);
    expect(listMessages).toHaveBeenCalledTimes(4);
  });

  it("times out a catch-up that never answers, and a later reconnect's refresh still runs", async () => {
    vi.useFakeTimers();
    // A dead connection after a sleep: nothing comes back until the
    // request's own limit fails it, as the transport does.
    listChanges.mockImplementationOnce(
      (_req, options: { timeoutMs: number }) =>
        new Promise((_resolve, reject) =>
          setTimeout(
            () => reject(new ConnectError("late", Code.DeadlineExceeded)),
            options.timeoutMs,
          ),
        ),
    );
    withThread(id(390), {});
    await openChannel(CHANNEL);
    markThreadOnServer(id(390), { muted: true });
    listMessages.mockClear();
    reconnected();
    await vi.advanceTimersByTimeAsync(1000);
    reconnected();
    await vi.advanceTimersByTimeAsync(REQUEST_TIMEOUT_MS - 1001);
    expect(listMessages, "held back by the catch-up").not.toHaveBeenCalled();
    // Failed at its limit and, a second on, asked again.
    await vi.advanceTimersByTimeAsync(1001);
    expect(listChanges).toHaveBeenCalledTimes(2);
    expect(listMessages).toHaveBeenCalled();
    expect(logOf().rows.get(id(390))?.thread?.muted).toBe(true);
  });

  it("catches every log up once, sharing concurrent calls", async () => {
    await openChannel(CHANNEL);
    await openChannel("other");
    postOnServer(next(0), {}, false);
    reconnected();
    const again = catchUp(CHANNEL);
    await Promise.all([again, catchUp(CHANNEL)]);
    await settle();
    expect(listChanges).toHaveBeenCalledTimes(2);
    expect(listChanges.mock.calls.map(([req]) => req.channelId).sort()).toEqual(
      [CHANNEL, "other"],
    );
    expect(ids()).toContain(next(0));
    expect(logOf().needsCatchUp).toBe(false);
  });
});

describe("paging", () => {
  it("prepends the older page, one request at a time", async () => {
    await openChannel(CHANNEL);
    server.holding = true;
    const first = loadOlder(VIEW);
    const second = loadOlder(VIEW);
    expect(listMessages).toHaveBeenCalledTimes(2);
    await answer();
    expect(await first).toBe(HISTORY_PAGE);
    expect(await second).toBe(0);
    expect(ids()).toHaveLength(2 * HISTORY_PAGE);
    expect(ids()[0]).toBe(id(TOTAL - 2 * HISTORY_PAGE));
  });

  it("drops a page that answers after a jump replaced the range", async () => {
    await openChannel(CHANNEL);
    server.holding = true;
    const paging = loadOlder(VIEW);
    const jumping = jumpTo(VIEW, id(100));
    // The jump answers first; the page was for the range it replaced.
    await answer("newest");
    await answer();
    expect(await paging).toBe(0);
    expect((await jumping).found).toBe(true);
    expect(ids()).toContain(id(100));
    expect(ids()).not.toContain(id(TOTAL - HISTORY_PAGE - 1));
    expect(logOf().channel.hasNewer).toBe(true);
  });

  it("pages forward after a jump until the view is live again", async () => {
    await openChannel(CHANNEL);
    await jumpTo(VIEW, id(100));
    postOnServer(next(0));
    expect(logOf().channel.pendingNewer).toBe(1);
    let brought = await loadNewer(VIEW);
    while (brought > 0) brought = await loadNewer(VIEW);
    expect(logOf().channel).toMatchObject({ hasNewer: false, pendingNewer: 0 });
    expect(ids()).toContain(next(0));
  });

  it("asks for nothing beyond a live view", async () => {
    await openChannel(CHANNEL);
    expect(await loadNewer(VIEW)).toBe(0);
    expect(listMessages).toHaveBeenCalledTimes(1);
  });
});

describe("jumps", () => {
  it("lands on a held row without a request", async () => {
    await openChannel(CHANNEL);
    expect(await jumpTo(VIEW, id(380))).toEqual({ found: true });
    expect(listMessages).toHaveBeenCalledTimes(1);
    expect(statusOf()?.landOn).toEqual({ id: id(380) });
  });

  it("loads a page around a row it doesn't hold", async () => {
    await openChannel(CHANNEL);
    expect(await jumpTo(VIEW, id(100))).toEqual({
      found: true,
      threadRootId: undefined,
    });
    expect(listMessages).toHaveBeenLastCalledWith(
      expect.objectContaining({ aroundId: id(100) }),
    );
    expect(ids()).toContain(id(100));
    expect(statusOf()?.landOn).toEqual({ id: id(100) });
  });

  it("names the thread when the server centred on a reply's root", async () => {
    await openChannel(CHANNEL);
    listMessages.mockResolvedValueOnce({
      ...(await listMessages.getMockImplementation()?.({
        aroundId: id(100),
      } as never)),
      threadRootId: id(100),
    });
    const result = await jumpTo(VIEW, "reply-in-thread");
    expect(result).toEqual({ found: true, threadRootId: id(100) });
    expect(statusOf()?.landOn).toEqual({ id: id(100) });
  });

  it("opens a thread's newest page when the landing on a reply since gone fails", async () => {
    await openChannel(CHANNEL);
    replyOnServer(id(390), next(0));
    const view = { channelId: CHANNEL, rootId: id(390) };
    listMessages.mockRejectedValueOnce(new ConnectError("gone", Code.NotFound));
    expect(await jumpTo(view, "deleted-reply")).toEqual({ found: false });
    expect(logOf().threads[id(390)]).toBeUndefined();
    await jumpToLatest(view);
    expect(threadItems(logOf(), id(390)).map((row) => row.id)).toEqual([
      id(390),
      next(0),
    ]);
    expect(logOf().threads[id(390)]).toMatchObject({
      hasNewer: false,
      generation: 1,
    });
    expect(statusOf(`${CHANNEL}/${id(390)}`)?.landOn).toBe("bottom");
  });

  it("brings a view back to the newest page", async () => {
    await openChannel(CHANNEL);
    await jumpTo(VIEW, id(100));
    await jumpToLatest(VIEW);
    expect(logOf().channel.hasNewer).toBe(false);
    expect(ids()[ids().length - 1]).toBe(id(TOTAL - 1));
    expect(statusOf()?.landOn).toBe("bottom");
    await jumpToLatest(VIEW);
    expect(listMessages).toHaveBeenCalledTimes(3);
  });
});

describe("the reader's own rows", () => {
  it("holds a send's answer like an event's row, without moving the seq", async () => {
    await openChannel(CHANNEL);
    const sent = postOnServer(next(0), {}, false);
    holdRow(CHANNEL, sent);
    expect(ids()).toContain(next(0));
    expect(logOf().seq).toBe(TOTAL);
    // The event for it says nothing new; the position moves with it.
    applyEvent(event({ case: "messageCreated", value: sent }));
    expect(ids().filter((rowId) => rowId === next(0))).toHaveLength(1);
    expect(logOf().seq).toBe(TOTAL + 1);
  });

  it("holds an edit's answer, keeping the reader's half of the summary", async () => {
    await openChannel(CHANNEL);
    replyOnServer(id(390), next(0));
    patchThread(CHANNEL, id(390), { participating: true, unreadCount: 1 });
    const held = logOf().rows.get(id(390));
    if (!held?.thread) throw new Error("no summary");
    editOnServer(id(390), "reworded", false);
    const answer = server.rows.find((row) => row.id === id(390));
    if (!answer) throw new Error("no row");
    holdRow(CHANNEL, {
      ...answer,
      thread: { ...answer.thread, participating: false, unreadCount: 0 },
    } as typeof answer);
    const after = logOf().rows.get(id(390));
    expect(after?.content).toBe("reworded");
    expect(after?.thread).toMatchObject({
      participating: true,
      unreadCount: 1,
    });
  });

  it("holds a root for a thread opened before its channel's page", async () => {
    await openThread(CHANNEL, id(390));
    expect(threadItems(logOf(), id(390)).map((row) => row.id)).toEqual([]);
    const root = server.rows.find((row) => row.id === id(390));
    if (!root) throw new Error("no row");
    holdRow(CHANNEL, root);
    expect(threadItems(logOf(), id(390)).map((row) => row.id)).toEqual([
      id(390),
    ]);
  });

  it("does nothing for a channel that isn't held", () => {
    holdRow(CHANNEL, postOnServer(next(0), {}, false));
    expect(logOf()).toBeUndefined();
  });

  it("patches a held row at its seq, and the next event replaces it", async () => {
    await openChannel(CHANNEL);
    const before = logOf().rows.get(id(390));
    patchRow(CHANNEL, id(390), (row) => ({ ...row, pinned: true }));
    const patched = logOf().rows.get(id(390));
    expect(patched?.pinned).toBe(true);
    expect(patched?.seq).toBe(before?.seq);
    expect(patched).not.toBe(before);
    // The server's word, at a higher seq, wins over the patch.
    editOnServer(id(390), "reworded");
    expect(logOf().rows.get(id(390))).toMatchObject({
      pinned: false,
      content: "reworded",
    });
  });

  it("leaves a row it doesn't hold, and one the change leaves alone", async () => {
    await openChannel(CHANNEL);
    const rows = logOf().rows;
    patchRow(CHANNEL, "unknown", (row) => ({ ...row, pinned: true }));
    patchRow(CHANNEL, id(390), (row) => row);
    expect(logOf().rows).toBe(rows);
  });

  it("hides the reader's own delete until its tombstone comes", async () => {
    await openChannel(CHANNEL);
    patchRow(CHANNEL, id(390), (row) => ({ ...row, deleted: true }));
    expect(ids()).not.toContain(id(390));
    deleteOnServer(id(390));
    expect(ids()).not.toContain(id(390));
    expect(logOf().rows.get(id(390))?.content).toBe("");
  });
});

describe("isLive", () => {
  it("is so for a view at the newest row, or not yet held", async () => {
    expect(isLive(VIEW)).toBe(true);
    await openChannel(CHANNEL);
    expect(isLive(VIEW)).toBe(true);
    await jumpTo(VIEW, id(100));
    expect(isLive(VIEW)).toBe(false);
    await jumpToLatest(VIEW);
    expect(isLive(VIEW)).toBe(true);
  });
});

describe("the thread overlay", () => {
  it("patches the reader's half of a held root without a seq", async () => {
    await openChannel(CHANNEL);
    replyOnServer(id(390), next(0));
    expect(logOf().rows.get(id(390))?.thread).toMatchObject({
      replyCount: 1,
      participating: false,
    });
    const before = logOf().rows.get(id(390));
    patchThread(CHANNEL, id(390), { participating: true, unreadCount: 0 });
    const after = logOf().rows.get(id(390));
    expect(after?.thread).toMatchObject({ replyCount: 1, participating: true });
    expect(after?.seq).toBe(before?.seq);
  });
});

describe("the floor", () => {
  it("drops swept rows on a page, keeping a pinned root and its thread", async () => {
    await openChannel(CHANNEL);
    await jumpTo(VIEW, id(100));
    pinOnServer(id(90));
    postOnServer(next(0), { threadRootId: id(90), inChannel: true });
    expect(ids()).toContain(id(90));
    sweepOnServer(id(120));
    await loadOlder(VIEW);
    expect(ids()).not.toContain(id(100));
    expect(ids()).toContain(id(90));
    expect(logOf().rows.has(next(0))).toBe(true);
  });

  // Below the floor and not swept yet: the server still lists them, and
  // the log drops them.
  describe("over the first messages of a conversation never opened", () => {
    const reader = { markerId: "", myUserId: "me", dm: true };

    it("opens it at the first message kept, past a whole page", async () => {
      server.floor = id(120);
      await openChannel(CHANNEL, reader);
      // The floor is an id no message has; here one does, and is passed.
      expect(ids()[0]).toBe(id(121));
      expect(ids()).toHaveLength(HISTORY_PAGE);
      expect(logOf().channel).toMatchObject({
        hasOlder: false,
        hasNewer: true,
      });
    });

    it("opens it at the first message kept, partway through a page", async () => {
      server.floor = `${id(19)}x`;
      await openChannel(CHANNEL, reader);
      expect(ids()[0]).toBe(id(20));
      expect(firstNewMessageId(channelItems(logOf()), "", "me")).toBe(id(20));
      expect(ids()).toHaveLength(HISTORY_PAGE);
    });

    it("opens it empty, with nothing left to load, when none is kept", async () => {
      server.floor = next(0);
      await openChannel(CHANNEL, reader);
      expect(ids()).toEqual([]);
      expect(logOf().channel).toMatchObject({
        hasOlder: false,
        hasNewer: false,
      });
    });
  });
});

describe("closing a thread", () => {
  const threadKey = (rootId: string) => `${CHANNEL}/${rootId}`;

  it("drops the thread's view and its replies, keeping the channel's rows", async () => {
    await openChannel(CHANNEL);
    postOnServer("r1", { threadRootId: id(390), inChannel: false });
    await openThread(CHANNEL, id(390));
    expect(logOf().rows.has("r1")).toBe(true);
    closeThread(CHANNEL, id(390));
    expect(logOf().threads).toEqual({});
    expect(logOf().rows.has("r1")).toBe(false);
    expect(ids()).toContain(id(390));
    expect(ids()).toHaveLength(HISTORY_PAGE);
    expect(statusOf(threadKey(id(390)))).toBeUndefined();
  });

  it("drops a root held for the panel alone", async () => {
    await openChannel(CHANNEL);
    postOnServer("r1", { threadRootId: id(10), inChannel: false });
    holdRow(CHANNEL, server.rows[10]);
    await openThread(CHANNEL, id(10));
    expect(logOf().rows.has(id(10))).toBe(true);
    closeThread(CHANNEL, id(10));
    expect(logOf().rows.has(id(10))).toBe(false);
    expect(logOf().rows.has("r1")).toBe(false);
    expect(ids()).toHaveLength(HISTORY_PAGE);
  });

  it("lets a page out for the thread answer to nobody, and opens it afresh", async () => {
    await openChannel(CHANNEL);
    postOnServer("r1", { threadRootId: id(390), inChannel: false });
    server.holding = true;
    const opening = openThread(CHANNEL, id(390));
    expect(statusOf(threadKey(id(390)))?.loading).toBe(true);
    closeThread(CHANNEL, id(390));
    expect(statusOf(threadKey(id(390)))).toBeUndefined();
    await answer();
    await opening;
    expect(logOf().threads).toEqual({});
    expect(statusOf(threadKey(id(390)))).toBeUndefined();
    server.holding = false;
    await openThread(CHANNEL, id(390));
    expect(threadItems(logOf(), id(390)).map((row) => row.id)).toEqual([
      id(390),
      "r1",
    ]);
    expect(statusOf(threadKey(id(390)))?.loading).toBe(false);
  });
});

describe("forget", () => {
  it("drops the log and ignores later events", async () => {
    await openChannel(CHANNEL);
    forget(CHANNEL);
    expect(logOf()).toBeUndefined();
    applyEvent(
      event({
        case: "messageCreated",
        value: postOnServer(next(0), {}, false),
      }),
    );
    expect(logOf()).toBeUndefined();
  });

  it("lets a page out answer to nobody, and pages again once reopened", async () => {
    await openChannel(CHANNEL);
    server.holding = true;
    const paging = loadOlder(VIEW);
    forget(CHANNEL);
    server.holding = false;
    await openChannel(CHANNEL);
    await answer();
    expect(await paging).toBe(0);
    expect(ids()).toHaveLength(HISTORY_PAGE);
    expect(statusOf()?.loading).toBe(false);
    expect(await loadOlder(VIEW)).toBe(HISTORY_PAGE);
    expect(ids()).toHaveLength(2 * HISTORY_PAGE);
  });

  it("lets a catch-up out answer to nobody, and catches up afresh", async () => {
    await openChannel(CHANNEL);
    postOnServer(next(0), {}, false);
    server.holding = true;
    reconnected();
    forget(CHANNEL);
    server.holding = false;
    await openChannel(CHANNEL);
    server.holding = true;
    postOnServer(next(1), {}, false);
    reconnected();
    // The stale answer (the changes before the reopen) lands first.
    await answer();
    expect(logOf().needsCatchUp).toBe(true);
    expect(ids()).not.toContain(next(1));
    await answer();
    expect(ids()).toContain(next(1));
    expect(logOf().needsCatchUp).toBe(false);
    expect(listChanges).toHaveBeenCalledTimes(2);
  });

  it("does not count a forgotten page's end against a page out now", async () => {
    await openChannel(CHANNEL);
    server.holding = true;
    const stale = loadOlder(VIEW);
    forget(CHANNEL);
    const reopening = openChannel(CHANNEL);
    expect(statusOf()?.loading).toBe(true);
    await answer();
    await stale;
    expect(statusOf()?.loading).toBe(true);
    await answer();
    await reopening;
    expect(statusOf()?.loading).toBe(false);
  });

  it("keeps a channel never opened out of the store", async () => {
    expect(await loadOlder({ channelId: "unopened" })).toBe(0);
    await jumpToLatest({ channelId: "unopened" });
    expect(useChannelLogStore.getState().logs.unopened).toBeUndefined();
    expect(listMessages).not.toHaveBeenCalled();
  });
});
