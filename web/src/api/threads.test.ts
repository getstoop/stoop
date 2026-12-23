import { create, type MessageInitShape } from "@bufbuild/protobuf";
import { QueryClient } from "@tanstack/react-query";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  type Message,
  MessageAuthorSchema,
  type ThreadSummary,
  ThreadSummarySchema,
} from "../gen/stoop/chat/v1/message_pb";
import { ServerEventSchema } from "../gen/stoop/realtime/v1/realtime_pb";
import { forget, holdRow, openChannel, reconnected } from "./channelLog";
import {
  CHANNEL,
  id,
  logOf,
  resetServer,
  server,
} from "./channelLogTestServer";
import {
  applyThreadChanged,
  applyThreadMuted,
  applyThreadRead,
  askAtYou,
  markThreadRead,
  noteMentionInThread,
  recheckAfterChannelRead,
  recheckAfterReconnect,
  recheckAtYou,
} from "./threads";

const { listMessages, listChanges, markRead } = vi.hoisted(() => ({
  listMessages: vi.fn(),
  listChanges: vi.fn(),
  markRead: vi.fn(),
}));
vi.mock("./clients", () => ({
  chatClient: { listMessages, listChanges, markThreadRead: markRead },
}));
vi.mock("./origin", () => ({ serverOrigin: () => "http://test" }));

const ME = "me";
const ROOT = id(390);

type SummaryInit = MessageInitShape<typeof ThreadSummarySchema>;

const summary = (over: SummaryInit = {}): ThreadSummary =>
  create(ThreadSummarySchema, {
    replyCount: 1,
    recentAuthors: [{ id: "bea" }],
    participating: false,
    muted: false,
    unreadCount: 0,
    ...over,
  });

beforeEach(() => resetServer(listMessages, listChanges));

// The channel opened with its root as the server holds it; the root's
// summary and mentions are the test's.
async function setup(over: Partial<Message> = {}) {
  // Each setup is its own server: a test that sets up twice must not see
  // the first run's root, held at a higher seq, win over the second's.
  resetServer(listMessages, listChanges);
  const held = server.rows.find((row) => row.id === ROOT) as Message;
  server.rows = server.rows.map((row) =>
    row.id === ROOT ? { ...held, ...over } : row,
  );
  await openChannel(CHANNEL);
  const queryClient = new QueryClient();
  queryClient.setQueryData(["me"], { user: { id: ME } });
  const read = () => logOf().rows.get(ROOT)?.thread;
  // A ThreadChanged at the channel's next seq, as the server stamps it.
  const change = (next: SummaryInit) => {
    server.seq += 1;
    const thread = summary(next);
    applyThreadChanged(
      queryClient,
      create(ServerEventSchema, {
        payload: {
          case: "threadChanged",
          value: {
            channelId: CHANNEL,
            rootMessageId: ROOT,
            thread,
            seq: BigInt(server.seq),
          },
        },
      }),
      {
        channelId: CHANNEL,
        rootMessageId: ROOT,
        thread,
        seq: BigInt(server.seq),
      } as never,
    );
  };
  return { queryClient, read, change };
}

const me = create(MessageAuthorSchema, { id: ME });

describe("applyThreadChanged", () => {
  it("counts a first reply on my own message", async () => {
    const { read, change } = await setup({ author: me });
    change({ replyCount: 1 });
    expect(read()).toMatchObject({ participating: true, unreadCount: 1 });
  });

  it("counts a first reply where I was named, not where @channel was", async () => {
    const named = await setup({ mentionUserIds: [ME] });
    named.change({ replyCount: 1 });
    expect(named.read()?.unreadCount).toBe(1);
    const everyone = await setup({
      mentionUserIds: [ME],
      mentionsEntireChannel: true,
    });
    everyone.change({ replyCount: 1 });
    expect(everyone.read()).toMatchObject({
      participating: false,
      unreadCount: 0,
    });
  });

  it("adds others' replies, not mine, and keeps my half", async () => {
    const { read, change } = await setup({
      thread: summary({ participating: true, unreadCount: 1 }),
    });
    change({ replyCount: 3 });
    expect(read()).toMatchObject({ participating: true, unreadCount: 3 });
    change({ replyCount: 4, recentAuthors: [me] });
    expect(read()?.unreadCount).toBe(3);
  });

  it("counts me in when a reply names me, not when it says @here", async () => {
    const named = await setup({ thread: summary() });
    noteMentionInThread(named.queryClient, {
      threadRootId: ROOT,
      mentionUserIds: [ME],
      mentionsEntireChannel: false,
      mentionsHere: false,
    } as unknown as Message);
    named.change({ replyCount: 2 });
    expect(named.read()).toMatchObject({ participating: true, unreadCount: 1 });
    const here = await setup({ thread: summary() });
    noteMentionInThread(here.queryClient, {
      threadRootId: ROOT,
      mentionUserIds: [ME],
      mentionsEntireChannel: false,
      mentionsHere: true,
    } as unknown as Message);
    here.change({ replyCount: 2 });
    expect(here.read()?.participating).toBe(false);
  });

  it("joins me to the thread when I reply", async () => {
    const { read, change } = await setup({ thread: summary() });
    change({ replyCount: 2, recentAuthors: [me] });
    expect(read()).toMatchObject({ participating: true, unreadCount: 0 });
  });

  it("counts nothing in a muted thread or one I'm not in", async () => {
    const muted = await setup({
      thread: summary({ participating: true, muted: true }),
    });
    muted.change({ replyCount: 2 });
    expect(muted.read()).toMatchObject({ muted: true, unreadCount: 0 });
    const outside = await setup({ thread: summary() });
    outside.change({ replyCount: 2 });
    expect(outside.read()?.unreadCount).toBe(0);
  });

  it("never counts more than the replies left after a delete", async () => {
    const { read, change } = await setup({
      thread: summary({ replyCount: 3, participating: true, unreadCount: 3 }),
    });
    change({ replyCount: 1 });
    expect(read()?.unreadCount).toBe(1);
  });

  it("counts an event the log already knows only once", async () => {
    const { read, change } = await setup({
      thread: summary({ participating: true, unreadCount: 0 }),
    });
    change({ replyCount: 2 });
    expect(read()?.unreadCount).toBe(1);
    // The same change again, at the seq the log holds: stale.
    server.seq -= 1;
    change({ replyCount: 2 });
    expect(read()?.unreadCount).toBe(1);
  });
});

describe("mute and read", () => {
  it("a mute clears the count, a read clears it too", async () => {
    const { queryClient, read } = await setup({
      thread: summary({ participating: true, unreadCount: 2 }),
    });
    applyThreadRead(CHANNEL, ROOT, "r2");
    expect(read()?.unreadCount).toBe(0);
    applyThreadMuted(queryClient, CHANNEL, ROOT, true);
    expect(read()?.muted).toBe(true);
  });
});

describe("the read marker", () => {
  it("moves with a read, never back, and stays through a mute and a reply", async () => {
    const { queryClient, read, change } = await setup({
      thread: summary({ participating: true, unreadCount: 2 }),
    });
    markRead.mockResolvedValueOnce({ lastReadMessageId: "r2" });
    await markThreadRead(CHANNEL, ROOT);
    expect(read()).toMatchObject({ unreadCount: 0, lastReadMessageId: "r2" });
    applyThreadRead(CHANNEL, ROOT, "r1");
    expect(read()?.lastReadMessageId).toBe("r2");
    applyThreadMuted(queryClient, CHANNEL, ROOT, true);
    change({ replyCount: 2 });
    expect(read()).toMatchObject({ muted: true, lastReadMessageId: "r2" });
  });
});

describe("at you, from the server", () => {
  const inThread = { participating: true, unreadCount: 1 };
  // The server's own copy of the root's at-you, which the client cannot
  // see change (an item written or read).
  const onServer = (atYou: boolean) => {
    server.rows = server.rows.map((row) =>
      row.id === ROOT && row.thread
        ? { ...row, thread: { ...row.thread, atYou } }
        : row,
    );
  };
  const asked = (rootId = ROOT) =>
    listMessages.mock.calls.filter(([req]) => req.aroundId === rootId).length;
  // The asks gathered and sent, and their answers in.
  const settle = () => vi.advanceTimersByTimeAsync(300);
  const release = async () => {
    for (const answer of server.held.splice(0)) answer();
    await settle();
  };
  // Set up with the clock faked from here on: the page is in first.
  const ready = async (over: Partial<Message>) => {
    const held = await setup(over);
    vi.useFakeTimers();
    return held;
  };
  afterEach(() => {
    vi.useRealTimers();
  });

  it("asks when a mention or reply item is written, before the count moves too", async () => {
    const { read, change } = await ready({ thread: summary(inThread) });
    onServer(true);
    askAtYou(CHANNEL, ROOT);
    expect(read()?.atYou, "never set by the client").toBe(false);
    await settle();
    expect(read()).toMatchObject({ unreadCount: 1, atYou: true });
    change({ replyCount: 2 });
    expect(read()).toMatchObject({ unreadCount: 2, atYou: true });
    expect(asked()).toBe(1);
  });

  it("asks nothing for a plain reply or a root not held", async () => {
    const { change } = await ready({ thread: summary(inThread) });
    change({ replyCount: 2 });
    askAtYou(CHANNEL, "not-held");
    await settle();
    expect(asked()).toBe(0);
    expect(asked("not-held")).toBe(0);
  });

  it("asks when a reply goes while the line is red, and turns it off", async () => {
    const { read, change } = await ready({
      thread: summary({ ...inThread, replyCount: 2, atYou: true }),
    });
    onServer(false);
    change({ replyCount: 1 });
    await settle();
    expect(read()).toMatchObject({ unreadCount: 1, atYou: false });
  });

  it("asks on unmuting", async () => {
    const { queryClient, read } = await ready({
      thread: summary({ participating: true, muted: true }),
    });
    onServer(true);
    applyThreadMuted(queryClient, CHANNEL, ROOT, false);
    await settle();
    expect(read()?.atYou).toBe(true);
  });

  it("rechecks red lines once for a burst of reads, and only red ones", async () => {
    const { read } = await ready({
      thread: summary({ ...inThread, atYou: true }),
    });
    onServer(false);
    recheckAtYou();
    recheckAtYou(CHANNEL);
    recheckAtYou();
    await settle();
    expect(read()?.atYou).toBe(false);
    expect(asked()).toBe(1);
    recheckAtYou();
    await settle();
    expect(asked(), "nothing red left to ask about").toBe(1);
  });

  it("asks about a space channel's read only for a root with a reply also sent there", async () => {
    await ready({ thread: summary({ ...inThread, atYou: true }) });
    recheckAfterChannelRead(CHANNEL, "porch");
    await settle();
    expect(asked()).toBe(0);
    recheckAfterChannelRead(CHANNEL, "");
    await settle();
    expect(asked(), "a conversation's read asks").toBe(1);
  });

  it("keeps one request out per root and asks once more after it", async () => {
    await ready({ thread: summary({ ...inThread, atYou: true }) });
    server.holding = true;
    recheckAtYou();
    await settle();
    expect(server.held.length).toBe(1);
    recheckAtYou();
    recheckAtYou();
    await settle();
    expect(asked(), "none stacked while one is out").toBe(1);
    await release();
    expect(asked()).toBe(2);
    await release();
    expect(asked()).toBe(2);
  });

  it("never lets an answer asked before a thread read light the line again", async () => {
    const { read } = await ready({ thread: summary(inThread) });
    onServer(true);
    server.holding = true;
    askAtYou(CHANNEL, ROOT);
    await settle();
    applyThreadRead(CHANNEL, ROOT, "r2");
    await release();
    expect(read()).toMatchObject({ unreadCount: 0, atYou: false });
  });

  it("asks again after a stale off when an item is written meanwhile", async () => {
    const { read } = await ready({
      thread: summary({ ...inThread, atYou: true }),
    });
    onServer(false);
    server.holding = true;
    recheckAtYou();
    await settle();
    onServer(true);
    askAtYou(CHANNEL, ROOT);
    await release();
    await release();
    expect(read()?.atYou).toBe(true);
  });

  it("asks again after a stale on when a read lands meanwhile", async () => {
    const { read } = await ready({ thread: summary(inThread) });
    onServer(true);
    server.holding = true;
    askAtYou(CHANNEL, ROOT);
    await settle();
    onServer(false);
    recheckAtYou();
    await release();
    await release();
    expect(read()?.atYou).toBe(false);
  });

  it("asks again after a stale on when a reply goes meanwhile", async () => {
    const { read, change } = await ready({
      thread: summary({ ...inThread, replyCount: 2 }),
    });
    onServer(true);
    server.holding = true;
    askAtYou(CHANNEL, ROOT);
    await settle();
    onServer(false);
    change({ replyCount: 1 });
    await release();
    await release();
    expect(read()?.atYou).toBe(false);
    expect(asked()).toBe(2);
  });

  it("drops an answer for a log forgotten and opened again meanwhile", async () => {
    const { read } = await ready({ thread: summary(inThread) });
    onServer(true);
    server.holding = true;
    askAtYou(CHANNEL, ROOT);
    await settle();
    const late = server.held.splice(0);
    server.holding = false;
    onServer(false);
    forget(CHANNEL);
    await openChannel(CHANNEL);
    for (const answer of late) answer();
    await settle();
    expect(read()?.atYou).toBe(false);
  });
});

describe("the count after a reconnect", () => {
  const OLD = id(100);
  // The server's copy of a root's summary, which moves no seq (a read on
  // another device), or at the channel's next seq when stamped (a reply
  // whose event has not landed yet).
  const onServer = (
    rootId: string,
    over: Partial<
      Pick<ThreadSummary, "replyCount" | "unreadCount" | "lastReadMessageId">
    >,
    stamped = false,
  ) => {
    server.rows = server.rows.map((row) =>
      row.id === rootId
        ? {
            ...row,
            seq: stamped ? BigInt(server.seq + 1) : row.seq,
            thread: { ...(row.thread ?? summary()), ...over },
          }
        : row,
    );
  };
  const asked = (rootId = ROOT) =>
    listMessages.mock.calls.filter(([req]) => req.aroundId === rootId).length;
  const settle = () => vi.advanceTimersByTimeAsync(300);
  const release = async () => {
    for (const answer of server.held.splice(0)) answer();
    await settle();
  };
  afterEach(() => {
    vi.useRealTimers();
  });

  it("corrects a line outside the newest page that shows unread", async () => {
    const { read } = await setup({
      thread: summary({ participating: true }),
    });
    // Held beyond the newest page, as a root the panel opened once.
    const old = server.rows.find((row) => row.id === OLD) as Message;
    holdRow(CHANNEL, {
      ...old,
      thread: summary({ participating: true, unreadCount: 2 }),
    });
    expect(logOf().rows.get(OLD)?.thread?.unreadCount).toBe(2);
    vi.useFakeTimers();
    // Read on another device while the socket was down.
    onServer(OLD, { unreadCount: 0 });
    reconnected();
    recheckAfterReconnect();
    await settle();
    expect(logOf().rows.get(OLD)?.thread?.unreadCount).toBe(0);
    expect(asked(OLD)).toBe(1);
    expect(asked(), "nothing to correct on a line showing none").toBe(0);
    expect(read()?.unreadCount).toBe(0);
  });

  it("takes the marker with the count, and never one behind the held", async () => {
    const { read, change } = await setup({
      thread: summary({
        participating: true,
        unreadCount: 2,
        lastReadMessageId: "r1",
      }),
    });
    vi.useFakeTimers();
    // Read further on another device while the socket was down.
    onServer(ROOT, { unreadCount: 1, lastReadMessageId: "r2" });
    recheckAfterReconnect();
    await settle();
    expect(read()).toMatchObject({ unreadCount: 1, lastReadMessageId: "r2" });
    // An answer that counts other replies than the held root does.
    change({ replyCount: 2 });
    onServer(ROOT, { replyCount: 1, lastReadMessageId: "" });
    askAtYou(CHANNEL, ROOT);
    await settle();
    expect(read()).toMatchObject({ replyCount: 2, lastReadMessageId: "r2" });
  });

  it("never lets an answer asked before a thread read count again", async () => {
    const { read } = await setup({
      thread: summary({ participating: true, unreadCount: 1 }),
    });
    vi.useFakeTimers();
    server.holding = true;
    recheckAfterReconnect();
    await settle();
    expect(server.held.length).toBe(1);
    applyThreadRead(CHANNEL, ROOT, "r2");
    await release();
    expect(read()?.unreadCount).toBe(0);
  });

  it("never lets an answer asked before an unmute here mute the line again", async () => {
    const { queryClient, read } = await setup({
      thread: summary({ participating: true, muted: true }),
    });
    vi.useFakeTimers();
    server.holding = true;
    askAtYou(CHANNEL, ROOT);
    await settle();
    expect(server.held.length).toBe(1);
    applyThreadMuted(queryClient, CHANNEL, ROOT, false);
    // The follow-up ask fails, so only the stale answer could land.
    server.holding = false;
    listMessages.mockRejectedValueOnce(new Error("unavailable"));
    await release();
    await settle();
    expect(asked()).toBe(2);
    expect(read()?.muted).toBe(false);
  });

  it("keeps a reply that lands while the answer is out, and asks again", async () => {
    const { read, change } = await setup({
      thread: summary({ participating: true, unreadCount: 1 }),
    });
    vi.useFakeTimers();
    // Read elsewhere: the answer, fixed as it goes, says none.
    onServer(ROOT, { unreadCount: 0 });
    server.holding = true;
    recheckAfterReconnect();
    await settle();
    // Then a reply, counted here as its event lands.
    onServer(ROOT, { replyCount: 2, unreadCount: 1 });
    change({ replyCount: 2 });
    expect(read()?.unreadCount).toBe(2);
    await release();
    expect(read()?.unreadCount, "an answer from before the reply").toBe(2);
    await release();
    expect(read()?.unreadCount).toBe(1);
    expect(asked()).toBe(2);
  });

  it("counts a reply once when the answer saw it before its event", async () => {
    const { read, change } = await setup({
      thread: summary({ participating: true, unreadCount: 1 }),
    });
    vi.useFakeTimers();
    onServer(ROOT, { replyCount: 2, unreadCount: 2 }, true);
    recheckAfterReconnect();
    await settle();
    expect(read()).toMatchObject({ replyCount: 2, unreadCount: 2 });
    change({ replyCount: 2 });
    expect(read()?.unreadCount).toBe(2);
  });
});
