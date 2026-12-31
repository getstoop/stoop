import { create } from "@bufbuild/protobuf";
import { timestampFromDate } from "@bufbuild/protobuf/wkt";
import { Code, ConnectError } from "@connectrpc/connect";
import { type ChannelHeader, NO_ROOMS } from "@stoop/core/channelHeader";
import { channelItems, LOG_CAP, threadItems } from "@stoop/core/channelLog";
import { CHANNEL, event, id, ids, message, page, rows } from "@stoop/core/channelLog/testing";
import { NO_CHANNELS } from "@stoop/core/mentions";
import { ChannelKind, ChannelSchema } from "@stoop/gen/stoop/chat/v1/channel_pb";
import { ListChangesResponseSchema } from "@stoop/gen/stoop/chat/v1/chat_pb";
import type { Message } from "@stoop/gen/stoop/chat/v1/message_pb";
import { SpaceSchema } from "@stoop/gen/stoop/chat/v1/space_pb";
import { CredentialRevokedSchema, ReadySchema, type ServerEvent, ServerEventSchema } from "@stoop/gen/stoop/realtime/v1/realtime_pb";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  loadAround,
  loadChanges,
  loadChannel,
  loadHeader,
  loadNewer,
  loadOlder,
  loadOpeningReplies,
  loadPage,
  loadReplies,
  loadRoot,
  markThreadRead,
  sendMessage,
} from "../../api/messages";
import type { Paging } from "../../api/openingPage";
import { closePoll, createPoll, createTimePoll, setPollVote } from "../../api/polls";
import type { SavedServer } from "../../servers";
import { channelEngine, holdEngine } from "./channelEngine";

const app = vi.hoisted(() => ({ currentState: "active" }));
vi.mock("react-native", () => ({ AppState: app }));
vi.mock("../../api/files", () => ({ uploadAttachment: vi.fn(), cancelUpload: vi.fn() }));
vi.mock("../../api/servers", () => ({ sessionToken: async () => "t1" }));
vi.mock("../../api/polls", () => ({
  createPoll: vi.fn(),
  createTimePoll: vi.fn(),
  setPollVote: vi.fn(),
  closePoll: vi.fn(),
}));
vi.mock("../../api/messages", () => ({
  ChannelGone: class extends Error {},
  PAGE: 50,
  loadAround: vi.fn(),
  loadChanges: vi.fn(),
  loadChannel: vi.fn(),
  loadHeader: vi.fn(),
  loadNewer: vi.fn(),
  loadOlder: vi.fn(),
  loadOpeningReplies: vi.fn(),
  loadPage: vi.fn(),
  loadReplies: vi.fn(),
  loadRoot: vi.fn(),
  markThreadRead: vi.fn(),
  sendMessage: vi.fn(),
  setThreadMuted: vi.fn(),
}));

const SERVER = { id: "server", origin: "https://stoop.example" } as SavedServer;
const ROOT = "root";
const COOLDOWN_MS = 10_000;

const header: ChannelHeader = {
  space: create(SpaceSchema, { id: "s1", name: "The Porch" }),
  channel: create(ChannelSchema, { id: CHANNEL, name: "general" }),
  memberCount: 2,
  members: [],
  groups: [],
  myUserId: "me",
  channels: NO_CHANNELS,
  rooms: NO_ROOMS,
};

const flush = () => vi.advanceTimersByTimeAsync(0);
const asked = (load: unknown) => vi.mocked(load as () => unknown).mock.calls.length;

const releases: (() => void)[] = [];

// An engine holding an open channel of ten rows with older pages to go, every
// page after the first failing, and the rows it shows; let go after the test
// if the test hasn't.
async function openEngine(rootId?: string, opening?: Partial<Awaited<ReturnType<typeof loadChannel>>>, focusId?: string) {
  vi.mocked(loadChannel).mockResolvedValue({
    header,
    page: page(rows(10, 20), { hasOlder: true, channelSeq: 20 }),
    found: false,
    ...opening,
  });
  vi.mocked(loadOlder).mockRejectedValue(new Error("offline"));
  vi.mocked(loadNewer).mockRejectedValue(new Error("offline"));
  const { engine, release } = holdEngine(
    channelEngine(SERVER, "s1", CHANNEL, () => () => {}),
    rootId,
    focusId,
  );
  releases.push(release);
  await vi.waitFor(() => expect(engine.current().header).not.toBeNull());
  await flush();
  return { engine, release, shown: ids(channelItems(engine.current().log)) };
}

beforeEach(() => {
  app.currentState = "active";
  vi.useFakeTimers();
  vi.clearAllMocks();
});

afterEach(() => {
  for (const release of releases.splice(0)) release();
  vi.useRealTimers();
});

const refuse = (message: string, code: Code) => vi.mocked(sendMessage).mockRejectedValue(new ConnectError(message, code));

describe("the socket saying the session has ended", () => {
  it("ends the session as a refused request does", async () => {
    vi.mocked(loadChannel).mockResolvedValue({
      header,
      page: page(rows(10, 20), { hasOlder: true, channelSeq: 20 }),
      found: false,
    });
    let say: (event: ServerEvent) => void = () => {};
    const { engine, release } = holdEngine(
      channelEngine(SERVER, "s1", CHANNEL, (_serverId, listener) => {
        say = listener;
        return () => {};
      }),
    );
    await vi.waitFor(() => expect(engine.current().header).not.toBeNull());
    say(create(ServerEventSchema, { payload: { case: "credentialRevoked", value: create(CredentialRevokedSchema) } }));
    expect(engine.current().outcome).toBe("ended");
    release();
  });
});

// The app in the background with a call holding the socket open.
describe("the socket back while the app is in the background", () => {
  it("catches up there, since coming back brings no Ready", async () => {
    vi.mocked(loadChannel).mockResolvedValue({
      header,
      page: page(rows(10, 20), { hasOlder: true, channelSeq: 20 }),
      found: false,
    });
    vi.mocked(loadHeader).mockResolvedValue(header);
    vi.mocked(loadPage).mockResolvedValue(page(rows(10, 21), { hasOlder: true, channelSeq: 21 }));
    vi.mocked(loadChanges).mockResolvedValue(
      create(ListChangesResponseSchema, { messages: rows(20, 21), channelSeq: 21n }),
    );
    let say: (event: ServerEvent) => void = () => {};
    const { engine, release } = holdEngine(
      channelEngine(SERVER, "s1", CHANNEL, (_serverId, listener) => {
        say = listener;
        return () => {};
      }),
    );
    releases.push(release);
    await vi.waitFor(() => expect(engine.current().header).not.toBeNull());
    app.currentState = "background";
    say(create(ServerEventSchema, { payload: { case: "ready", value: create(ReadySchema) } }));
    await flush();
    expect(asked(loadChanges)).toBe(1);
    expect(engine.current().log.needsCatchUp).toBe(false);
    expect(ids(channelItems(engine.current().log))).toContain(id(20));
  });
});

describe("opening on a page short of the newest", () => {
  it("lands on the New line, with no newer page until it has and is asked for one", async () => {
    const unread = create(ChannelSchema, { id: CHANNEL, lastReadMessageId: id(14), unreadCount: 200 });
    const { engine } = await openEngine(undefined, {
      header: { ...header, channel: unread },
      page: page(rows(10, 20), { hasOlder: true, hasNewer: true, channelSeq: 20 }),
    });
    expect(engine.current().landOn).toEqual({ newLine: true });
    await engine.newer();
    engine.landed();
    expect(asked(loadNewer)).toBe(0);
    await engine.newer();
    expect(asked(loadNewer)).toBe(1);
  });

  it("lands on the New line over the first message of a direct message never opened", async () => {
    const { engine, shown } = await openEngine(undefined, {
      header: { ...header, channel: create(ChannelSchema, { id: CHANNEL, unreadCount: 120 }) },
      page: page(rows(0, 50), { hasOlder: false, hasNewer: true, channelSeq: 120 }),
    });
    expect(engine.current()).toMatchObject({ landOn: { newLine: true }, newAfter: "" });
    expect(shown[0]).toBe(id(0));
    await engine.older();
    expect(asked(loadOlder)).toBe(0);
  });
});

describe("a channel whose header loads and whose messages don't", () => {
  const openKind = async (kind: ChannelKind) => {
    const channel = create(ChannelSchema, { id: CHANNEL, name: "porch", kind });
    let failPage = () => {};
    vi.mocked(loadChannel).mockImplementation(async (...args) => {
      args[5]?.({ ...header, channel });
      return new Promise((_, reject) => {
        failPage = () => reject(new ConnectError("too slow", Code.DeadlineExceeded));
      });
    });
    const { engine, release } = holdEngine(channelEngine(SERVER, "s1", CHANNEL, () => () => {}));
    releases.push(release);
    const heard = vi.fn();
    engine.subscribe(heard);
    await flush();
    return { engine, heard, failPage };
  };

  it("is known for a voice room before the messages, and after they fail", async () => {
    const { engine, heard, failPage } = await openKind(ChannelKind.VOICE);
    expect(engine.isVoice()).toBe(true);
    expect(heard).toHaveBeenCalledTimes(1);
    expect(engine.current().header).toBeNull();
    failPage();
    await flush();
    expect(engine.isVoice()).toBe(true);
    expect(engine.current().outcome).toBe("failed");
  });

  it("changes nothing for a text channel, which fails to open as before", async () => {
    const { engine, heard, failPage } = await openKind(ChannelKind.TEXT);
    expect(engine.isVoice()).toBe(false);
    expect(heard).not.toHaveBeenCalled();
    failPage();
    await flush();
    expect(engine.current()).toMatchObject({ outcome: "failed", header: null });
  });
});

describe("a refused send", () => {
  it.each([
    ["in the channel", {}],
    ["with a quote", { replyToMessageId: "quoted" }],
    ["in a thread", { threadRootId: "root", alsoSendToChannel: true }],
  ])("leaves the screen as it is when permission is denied, %s", async (_where, to) => {
    const { engine, release, shown } = await openEngine();
    refuse("you can't message this person", Code.PermissionDenied);
    await expect(engine.send("hello", to)).rejects.toThrow("you can't message this person");
    expect(engine.current().outcome).toBeNull();
    expect(ids(channelItems(engine.current().log))).toEqual(shown);
    release();
  });

  it("ends the session when the sign-in has ended", async () => {
    const { engine, release } = await openEngine();
    refuse("expired", Code.Unauthenticated);
    await expect(engine.send("hello")).rejects.toThrow("expired");
    expect(engine.current().outcome).toBe("ended");
    release();
  });

  it("calls the channel gone when it isn't found, with no root or quote named", async () => {
    const { engine, release } = await openEngine();
    refuse("channel not found", Code.NotFound);
    await expect(engine.send("hello")).rejects.toThrow("channel not found");
    expect(engine.current().outcome).toBe("gone");
    release();
  });
});

describe("a failed older page", () => {
  it("sends nothing however often the list asks until the cooldown passes", async () => {
    const { engine } = await openEngine();
    await engine.older();
    expect(asked(loadOlder)).toBe(1);
    expect(engine.current().olderFailedAt).toBe(Date.now());
    expect(engine.current().loadingOlder).toBe(false);

    // The list asks again as the spinner goes and the retry row comes.
    await engine.older();
    await vi.advanceTimersByTimeAsync(COOLDOWN_MS - 1);
    await engine.older();
    expect(asked(loadOlder)).toBe(1);

    await vi.advanceTimersByTimeAsync(1);
    await engine.older();
    expect(asked(loadOlder)).toBe(2);
    // That failure starts another wait.
    await engine.older();
    expect(asked(loadOlder)).toBe(2);
  });

  it("sends nothing by itself when the cooldown passes", async () => {
    const { engine } = await openEngine();
    await engine.older();
    await vi.advanceTimersByTimeAsync(COOLDOWN_MS * 5);
    expect(asked(loadOlder)).toBe(1);
    expect(engine.current().olderFailedAt).not.toBeNull();
  });

  it("is asked for again at once by the reader's tap, which clears the failure on success", async () => {
    const { engine } = await openEngine();
    await engine.older();
    vi.mocked(loadOlder).mockResolvedValue(page(rows(0, 10), { hasOlder: false, channelSeq: 20 }));
    const retry = engine.retryOlder();
    expect(engine.current().olderFailedAt).toBeNull();
    expect(engine.current().loadingOlder).toBe(true);
    await retry;
    expect(asked(loadOlder)).toBe(2);
    expect(engine.current().olderFailedAt).toBeNull();
    expect(engine.current().log.channel.hasOlder).toBe(false);
  });

  it("holds nothing back after a success", async () => {
    const { engine } = await openEngine();
    vi.mocked(loadOlder).mockResolvedValue(page(rows(5, 10), { hasOlder: true, channelSeq: 20 }));
    await engine.older();
    await engine.older();
    expect(asked(loadOlder)).toBe(2);
  });
});

describe("a failed newer page", () => {
  it("waits on its own, without holding back the older edge", async () => {
    const { engine } = await openEngine();
    vi.mocked(loadAround).mockResolvedValue(page(rows(30, 40), { hasOlder: true, hasNewer: true }));
    await engine.jumpTo(id(35));
    engine.landed();
    await engine.newer();
    expect(asked(loadNewer)).toBe(1);
    expect(engine.current().newerFailedAt).toBe(Date.now());

    await engine.newer();
    expect(asked(loadNewer)).toBe(1);
    await engine.older();
    expect(asked(loadOlder)).toBe(1);

    await vi.advanceTimersByTimeAsync(COOLDOWN_MS);
    await engine.newer();
    expect(asked(loadNewer)).toBe(2);

    await engine.retryNewer();
    expect(asked(loadNewer)).toBe(3);
  });
});

describe("a thread with replies new to the reader", () => {
  const replyRows = (from: number, to: number) =>
    rows(from, to, 21).map((row) => ({ ...row, threadRootId: ROOT, inChannel: false }));
  const newest = page(replyRows(80, 90), { hasOlder: true, channelSeq: 40 });
  const around = page(replyRows(30, 40), { hasOlder: true, hasNewer: true });

  async function open(unreadCount: number, focusId?: string) {
    vi.mocked(loadReplies).mockResolvedValue(newest);
    vi.mocked(loadOpeningReplies).mockResolvedValue(around);
    vi.mocked(loadRoot).mockResolvedValue(
      message(ROOT, { seq: 5n, thread: { replyCount: 60, participating: true, unreadCount, lastReadMessageId: id(34) } }),
    );
    const { engine } = await openEngine(ROOT, undefined, focusId);
    return engine;
  }
  const range = (engine: ReturnType<typeof channelEngine>) => {
    const { oldestId, newestId, hasNewer } = engine.current().log.threads[ROOT];
    return { oldestId, newestId, hasNewer };
  };

  it("opens on the page chosen by the marker, kept for the New line", async () => {
    const engine = await open(55);
    expect(range(engine)).toEqual({ oldestId: id(30), newestId: id(39), hasNewer: true });
    expect(engine.current().threads[ROOT].newAfter).toBe(id(34));
    // The newest reply, though the page opened on stops short of it.
    expect(engine.current().threads[ROOT].lastAtOpening).toBe(id(89));
    vi.mocked(markThreadRead).mockResolvedValue(id(89));
    await engine.readThread(ROOT, "");
    expect(vi.mocked(markThreadRead).mock.lastCall?.slice(2)).toEqual([ROOT, ""]);
    expect(engine.current().threads[ROOT].newAfter).toBe(id(34));
    expect(engine.current().log.rows.get(ROOT)?.thread).toMatchObject({ unreadCount: 0, lastReadMessageId: id(89) });
  });

  it("goes by the server's root, not one held from an event with the reader's half empty", async () => {
    vi.mocked(loadReplies).mockResolvedValue(newest);
    vi.mocked(loadOpeningReplies).mockResolvedValue(around);
    const thread = { replyCount: 60, participating: true, unreadCount: 55, lastReadMessageId: id(34) };
    vi.mocked(loadRoot).mockResolvedValue(message(ROOT, { seq: 5n, thread }));
    const { engine } = await openEngine(undefined, {
      page: page([message(ROOT, { seq: 5n, thread: { replyCount: 60 } }), ...rows(10, 20)], { channelSeq: 20 }),
    });
    releases.push(holdEngine(engine, ROOT).release);
    await flush();
    expect(engine.current().threads[ROOT].newAfter).toBe(id(34));
    expect(engine.current().log.rows.get(ROOT)?.thread?.lastReadMessageId).toBe(id(34));
    expect(range(engine).newestId).toBe(id(39));
  });

  it("keeps a mute made while its root was out, and takes the server's count otherwise", async () => {
    vi.mocked(loadReplies).mockResolvedValue(newest);
    vi.mocked(loadOpeningReplies).mockResolvedValue(around);
    const root = (unreadCount: number) =>
      message(ROOT, { seq: 5n, thread: { replyCount: 60, participating: true, unreadCount, lastReadMessageId: id(34) } });
    for (const muted of [true, false]) {
      const { engine, release } = await openEngine(undefined, {
        page: page([root(4), ...rows(10, 20)], { channelSeq: 20 }),
      });
      let answer: (root: Message) => void = () => {};
      vi.mocked(loadRoot).mockReturnValue(new Promise((resolve) => (answer = resolve)));
      releases.push(holdEngine(engine, ROOT).release);
      await flush();
      if (muted) await engine.muteThread(ROOT, true);
      answer(root(2));
      await flush();
      expect(engine.current().threads[ROOT].newAfter).toBe(id(34));
      expect(engine.current().log.rows.get(ROOT)?.thread).toMatchObject({ muted, unreadCount: muted ? 0 : 2 });
      release();
      for (const letGo of releases.splice(0)) letGo();
    }
  });

  it("has no New line with nothing unread", async () => {
    expect((await open(0)).current().threads[ROOT].newAfter).toBeNull();
  });

  it("opens above the first reply when never read by someone not in it, and at the newest when muted", async () => {
    vi.mocked(loadReplies).mockResolvedValue(newest);
    const first = page(replyRows(20, 30), { hasNewer: true });
    vi.mocked(loadOpeningReplies).mockResolvedValue(first);
    for (const muted of [false, true]) {
      vi.mocked(loadRoot).mockResolvedValue(message(ROOT, { seq: 5n, thread: { replyCount: 70, muted } }));
      const { engine } = await openEngine(ROOT);
      expect(engine.current().threads[ROOT].newAfter).toBe(muted ? null : ROOT);
      expect(range(engine).oldestId).toBe(muted ? id(80) : id(20));
      for (const release of releases.splice(0)) release();
    }
  });

  it("opens on the newest page when that holds the reply it is opened on", async () => {
    expect(range(await open(55, id(85)))).toEqual({ oldestId: id(80), newestId: id(89), hasNewer: false });
    expect(loadOpeningReplies).not.toHaveBeenCalled();
    expect(asked(loadReplies)).toBe(1);
  });

  it("opens on the page around the reply it is opened on when the newest page lacks it", async () => {
    const aroundFocus = page(replyRows(55, 65), { hasOlder: true, hasNewer: true });
    for (const unreadCount of [55, 0]) {
      vi.mocked(loadReplies).mockClear();
      vi.mocked(loadReplies).mockImplementation(async (...args) => (args[4]?.aroundId ? aroundFocus : newest));
      vi.mocked(loadOpeningReplies).mockResolvedValue(around);
      vi.mocked(loadRoot).mockResolvedValue(
        message(ROOT, { seq: 5n, thread: { replyCount: 60, participating: true, unreadCount, lastReadMessageId: id(34) } }),
      );
      const { engine } = await openEngine(ROOT, undefined, id(60));
      expect(vi.mocked(loadReplies).mock.lastCall?.[4]).toEqual({ aroundId: id(60) });
      expect(range(engine)).toEqual({ oldestId: id(55), newestId: id(64), hasNewer: true });
      expect(loadOpeningReplies).not.toHaveBeenCalled();
      // The New line and what counts as new go by the marker and the newest page all the same.
      expect(engine.current().threads[ROOT].newAfter).toBe(unreadCount ? id(34) : null);
      expect(engine.current().threads[ROOT].lastAtOpening).toBe(id(89));
      for (const release of releases.splice(0)) release();
    }
  });

  it("opens as usual when the reply it is opened on is gone, and fails when the page around it does", async () => {
    vi.mocked(loadReplies).mockImplementation(async (...args) => {
      if (args[4]?.aroundId) throw new ConnectError("no such message", Code.NotFound);
      return newest;
    });
    vi.mocked(loadOpeningReplies).mockResolvedValue(around);
    const root = message(ROOT, { seq: 5n, thread: { replyCount: 60, participating: true, unreadCount: 55, lastReadMessageId: id(34) } });
    vi.mocked(loadRoot).mockResolvedValue(root);
    const gone = (await openEngine(ROOT, undefined, id(3))).engine;
    expect(range(gone).newestId).toBe(id(39));
    for (const release of releases.splice(0)) release();

    vi.mocked(loadReplies).mockImplementation(async (...args) => {
      if (args[4]?.aroundId) throw new Error("offline");
      return newest;
    });
    const failed = (await openEngine(ROOT, undefined, id(3))).engine;
    expect(failed.current().log.threads[ROOT]?.generation ?? 0).toBe(0);
    expect(failed.current().threads[ROOT].outcome).toBe("failed");
  });

  it("asks for no page around its own root", async () => {
    await open(0, ROOT);
    expect(asked(loadReplies)).toBe(1);
  });

  it("loads the page after its newest reply, and waits after one that failed", async () => {
    const engine = await open(55);
    vi.mocked(loadReplies).mockRejectedValue(new Error("offline"));
    await engine.newerReplies(ROOT);
    expect(vi.mocked(loadReplies).mock.lastCall?.[4]).toEqual({ afterId: id(39) });
    expect(engine.current().threads[ROOT].newerFailedAt).toBe(Date.now());
    const before = asked(loadReplies);
    await engine.newerReplies(ROOT);
    expect(asked(loadReplies)).toBe(before);
    vi.mocked(loadReplies).mockResolvedValue(page(replyRows(40, 50), { hasNewer: false }));
    await engine.retryNewerReplies(ROOT);
    expect(range(engine)).toEqual({ oldestId: id(30), newestId: id(49), hasNewer: false });
  });

  it("goes to the newest page for the reader's own reply, once short of it", async () => {
    const engine = await open(55);
    await engine.latestReplies(ROOT);
    expect(range(engine)).toEqual({ oldestId: id(80), newestId: id(89), hasNewer: false });
    const before = asked(loadReplies);
    await engine.latestReplies(ROOT);
    expect(asked(loadReplies)).toBe(before);
  });
});

describe("an open thread going to a reply", () => {
  const replyRows = (from: number, to: number) =>
    rows(from, to, 21).map((row) => ({ ...row, threadRootId: ROOT, inChannel: false }));
  const view = (engine: ReturnType<typeof channelEngine>) => engine.current().log.threads[ROOT];

  // Open on its newest replies, the reader's marker before them.
  async function open() {
    vi.mocked(loadReplies).mockResolvedValue(page(replyRows(80, 90), { hasOlder: true, channelSeq: 40 }));
    vi.mocked(loadOpeningReplies).mockImplementation(async (...args) => args[4]);
    vi.mocked(loadRoot).mockResolvedValue(
      message(ROOT, { seq: 5n, thread: { replyCount: 60, participating: true, unreadCount: 3, lastReadMessageId: id(86) } }),
    );
    return (await openEngine(ROOT)).engine;
  }

  it("puts the page around it in the range's place, the New line kept", async () => {
    const engine = await open();
    const { generation } = view(engine);
    vi.mocked(loadReplies).mockResolvedValue(page(replyRows(30, 40), { hasOlder: true, hasNewer: true }));
    expect(await engine.repliesAround(ROOT, id(35), () => true)).toBe("found");
    expect(vi.mocked(loadReplies).mock.lastCall?.[4]).toEqual({ aroundId: id(35) });
    expect(view(engine)).toMatchObject({ oldestId: id(30), newestId: id(39), hasNewer: true, generation: generation + 1 });
    expect(engine.current().threads[ROOT].newAfter).toBe(id(86));
  });

  it("says one that is gone is missing, and one not reached failed, the range as it was", async () => {
    const engine = await open();
    const before = view(engine);
    vi.mocked(loadReplies).mockRejectedValue(new ConnectError("message not found", Code.NotFound));
    expect(await engine.repliesAround(ROOT, id(35), () => true)).toBe("missing");
    vi.mocked(loadReplies).mockRejectedValue(new Error("offline"));
    expect(await engine.repliesAround(ROOT, id(35), () => true)).toBe("failed");
    expect(view(engine)).toBe(before);
    expect(engine.current().threads[ROOT].outcome).toBeNull();
    vi.mocked(loadReplies).mockRejectedValue(new ConnectError("ended", Code.Unauthenticated));
    await engine.repliesAround(ROOT, id(35), () => true);
    expect(engine.current().outcome).toBe("ended");
  });

  // Two asks, each with its answer to give when the test says.
  async function askTwice(engine: ReturnType<typeof channelEngine>, first: () => boolean) {
    const answers: ((res: ReturnType<typeof page>) => void)[] = [];
    vi.mocked(loadReplies).mockImplementation(() => new Promise((resolve) => answers.push(resolve)));
    const asks = [engine.repliesAround(ROOT, id(35), first), engine.repliesAround(ROOT, id(55), () => true)];
    await flush();
    return {
      asks,
      answerFirst: () => answers[0](page(replyRows(30, 40), { hasOlder: true, hasNewer: true })),
      answerSecond: () => answers[1](page(replyRows(50, 60), { hasOlder: true, hasNewer: true })),
    };
  }

  it("goes to the latest of two asked for, whichever answers first", async () => {
    for (const inOrder of [true, false]) {
      const engine = await open();
      const { asks, answerFirst, answerSecond } = await askTwice(engine, () => false);
      if (inOrder) answerFirst();
      else answerSecond();
      await flush();
      if (inOrder) answerSecond();
      else answerFirst();
      expect(await Promise.all(asks)).toEqual(["superseded", "found"]);
      expect(view(engine)).toMatchObject({ oldestId: id(50), newestId: id(59) });
      for (const release of releases.splice(0)) release();
    }
  });

  it("leaves the range alone for one no longer wanted", async () => {
    const engine = await open();
    const before = view(engine);
    let wanted = true;
    let answer: (res: ReturnType<typeof page>) => void = () => {};
    vi.mocked(loadReplies).mockReturnValueOnce(new Promise((resolve) => (answer = resolve)));
    const asked = engine.repliesAround(ROOT, id(35), () => wanted);
    await flush();
    wanted = false;
    answer(page(replyRows(30, 40), { hasOlder: true, hasNewer: true }));
    expect(await asked).toBe("superseded");
    expect(view(engine)).toBe(before);
  });

  it("takes the place of a range replaced while it was out, still wanted", async () => {
    const engine = await open();
    vi.mocked(loadReplies).mockResolvedValue(page(replyRows(50, 60), { hasOlder: true, hasNewer: true }));
    await engine.repliesAround(ROOT, id(55), () => true);
    let answer: (res: ReturnType<typeof page>) => void = () => {};
    vi.mocked(loadReplies).mockReturnValueOnce(new Promise((resolve) => (answer = resolve)));
    const asked = engine.repliesAround(ROOT, id(35), () => true);
    await flush();
    vi.mocked(loadReplies).mockResolvedValue(page(replyRows(80, 90), { hasOlder: true }));
    await engine.latestReplies(ROOT);
    expect(view(engine).newestId).toBe(id(89));
    answer(page(replyRows(30, 40), { hasOlder: true, hasNewer: true }));
    expect(await asked).toBe("found");
    expect(view(engine)).toMatchObject({ oldestId: id(30), newestId: id(39) });
  });
});

describe("a thread read elsewhere, up to a reply short of its newest", () => {
  const line = (unreadCount: number, marker: number, seq = 5n) =>
    message(ROOT, { seq, thread: { replyCount: 9, participating: true, unreadCount, lastReadMessageId: id(marker) } });

  // The channel's log with the thread's line, and no thread open.
  async function openLine() {
    vi.mocked(loadChannel).mockResolvedValue({
      header,
      page: page([...rows(10, 20), line(5, 30)], { channelSeq: 20 }),
      found: false,
    });
    let say: (event: ServerEvent) => void = () => {};
    const { engine, release } = holdEngine(
      channelEngine(SERVER, "s1", CHANNEL, (_serverId, listener) => {
        say = listener;
        return () => {};
      }),
    );
    releases.push(release);
    await flush();
    const read = (marker: number) =>
      say(
        event({
          case: "threadRead",
          value: { channelId: CHANNEL, rootMessageId: ROOT, lastReadMessageId: id(marker) },
        }),
      );
    const deleted = (replyCount: number, seq: bigint) =>
      say(
        event({
          case: "threadChanged",
          value: { channelId: CHANNEL, rootMessageId: ROOT, seq, thread: { replyCount, recentAuthors: [{ id: "them" }] } },
        }),
      );
    const thread = () => engine.current().log.rows.get(ROOT)?.thread;
    return { engine, read, deleted, thread };
  }

  it("has the server count what is left", async () => {
    const { read, thread } = await openLine();
    vi.mocked(loadAround).mockResolvedValue(page([line(2, 33)]));
    read(33);
    expect(thread()).toMatchObject({ unreadCount: 5, lastReadMessageId: id(33) });
    await flush();
    expect(vi.mocked(loadAround).mock.lastCall?.slice(2)).toEqual([CHANNEL, ROOT]);
    expect(thread()).toMatchObject({ unreadCount: 2, lastReadMessageId: id(33) });
  });

  it("asks again when the line moved while the answer was out", async () => {
    const { read, thread } = await openLine();
    vi.mocked(loadAround).mockResolvedValueOnce(page([line(2, 33)])).mockResolvedValue(page([line(0, 35)]));
    read(33);
    read(35);
    await flush();
    expect(asked(loadAround)).toBe(2);
    expect(thread()).toMatchObject({ unreadCount: 0, lastReadMessageId: id(35) });
  });

  it("has the server count again once a reply is deleted", async () => {
    const { deleted, thread } = await openLine();
    vi.mocked(loadAround).mockResolvedValue(page([line(4, 30, 21n)]));
    deleted(8, 21n);
    expect(thread()?.unreadCount).toBe(5);
    await flush();
    expect(asked(loadAround)).toBe(1);
    expect(thread()?.unreadCount).toBe(4);
  });

  it("asks nothing with nothing counted, and keeps the count when it can't be asked", async () => {
    const { read, thread } = await openLine();
    vi.mocked(loadAround).mockRejectedValueOnce(new Error("offline")).mockResolvedValue(page([line(0, 35)]));
    read(33);
    await flush();
    expect(thread()?.unreadCount).toBe(5);
    read(35);
    await flush();
    expect(thread()?.unreadCount).toBe(0);
    const before = asked(loadAround);
    read(36);
    await flush();
    expect(asked(loadAround)).toBe(before);
  });

  it("asks for its own read whose thread closed before the answer", async () => {
    const { engine, thread } = await openLine();
    vi.mocked(markThreadRead).mockResolvedValue(id(38));
    vi.mocked(loadAround).mockResolvedValue(page([line(0, 38)]));
    await engine.readThread(ROOT, id(38));
    await flush();
    expect(thread()).toMatchObject({ unreadCount: 0, lastReadMessageId: id(38) });
  });
});

describe("a thread paged older past the cap", () => {
  const replyRows = (from: number, to: number) =>
    rows(from, to, from + 1).map((row) => ({ ...row, threadRootId: ROOT, inChannel: false }));
  const FIRST = 30;
  const END = FIRST + LOG_CAP;
  const newest = page(replyRows(FIRST, END), { hasOlder: true, channelSeq: END });

  // Full to the cap, then the last older page: the newest end goes.
  async function openPast() {
    vi.mocked(loadReplies).mockResolvedValue(newest);
    vi.mocked(loadOpeningReplies).mockResolvedValue(newest);
    vi.mocked(loadRoot).mockResolvedValue(message(ROOT, { seq: 5n, thread: { replyCount: END } }));
    let say: (event: ServerEvent) => void = () => {};
    vi.mocked(loadChannel).mockResolvedValue({
      header,
      page: page([], { hasOlder: false, channelSeq: END }),
      found: false,
    });
    const { engine, release } = holdEngine(
      channelEngine(SERVER, "s1", CHANNEL, (_serverId, listener) => {
        say = listener;
        return () => {};
      }),
      ROOT,
    );
    releases.push(release);
    await flush();
    vi.mocked(loadReplies).mockResolvedValue(page(replyRows(0, FIRST), { hasOlder: false }));
    await engine.olderReplies(ROOT);
    const reply = (index: number) => {
      const [value] = replyRows(index, index + 1);
      say(create(ServerEventSchema, { payload: { case: "messageCreated", value } }));
    };
    return { engine, reply };
  }
  const view = (engine: ReturnType<typeof channelEngine>) => engine.current().log.threads[ROOT];
  const replies = (engine: ReturnType<typeof channelEngine>) =>
    ids(threadItems(engine.current().log, ROOT)).filter((held) => held !== ROOT);

  it("reaches the first reply, and stops short of the newest", async () => {
    const { engine } = await openPast();
    expect(vi.mocked(loadReplies).mock.lastCall?.[4]).toEqual({ beforeId: id(FIRST) });
    expect(view(engine)).toMatchObject({
      oldestId: id(0),
      newestId: id(LOG_CAP - 1),
      hasOlder: false,
      hasNewer: true,
    });
    expect(replies(engine)).toHaveLength(LOG_CAP);
  });

  it("holds a reply that arrives beyond it, out of the list", async () => {
    const { engine, reply } = await openPast();
    reply(END);
    expect(view(engine)).toMatchObject({ newestId: id(LOG_CAP - 1), hasNewer: true, pendingNewer: 1 });
    expect(engine.current().log.rows.has(id(END))).toBe(true);
    expect(replies(engine).at(-1)).toBe(id(LOG_CAP - 1));
  });

  it("pages back down to the newest reply, the oldest end going", async () => {
    const { engine, reply } = await openPast();
    reply(END);
    vi.mocked(loadReplies).mockResolvedValue(page(replyRows(LOG_CAP, END + 1), { hasNewer: false }));
    await engine.newerReplies(ROOT);
    expect(vi.mocked(loadReplies).mock.lastCall?.[4]).toEqual({ afterId: id(LOG_CAP - 1) });
    expect(view(engine)).toMatchObject({
      oldestId: id(FIRST + 1),
      newestId: id(END),
      hasOlder: true,
      hasNewer: false,
      pendingNewer: 0,
    });
    expect(replies(engine)).toHaveLength(LOG_CAP);
  });

  it("is back at the newest page by the jump, and live again", async () => {
    const { engine, reply } = await openPast();
    vi.mocked(loadReplies).mockResolvedValue(page(replyRows(END - 10, END), { hasOlder: true }));
    await engine.latestReplies(ROOT);
    expect(view(engine)).toMatchObject({ oldestId: id(END - 10), newestId: id(END - 1), hasOlder: true, hasNewer: false });
    reply(END);
    expect(replies(engine).at(-1)).toBe(id(END));
  });
});

describe("a failed page of replies", () => {
  it("waits the same way, and a tap goes at once", async () => {
    vi.mocked(loadReplies).mockImplementation((async (...args: unknown[]) => {
      if ((args[4] as Paging | undefined)?.beforeId) throw new Error("offline");
      return page([message("r5", { seq: 25n, threadRootId: ROOT, inChannel: false })], {
        hasOlder: true,
        channelSeq: 25,
      });
    }) as never);
    vi.mocked(loadRoot).mockResolvedValue(message(ROOT, { seq: 5n }) as never);
    const { engine } = await openEngine(ROOT);
    const beforeId = () => vi.mocked(loadReplies).mock.calls.filter((call) => call[4]?.beforeId).length;

    await engine.olderReplies(ROOT);
    expect(beforeId()).toBe(1);
    expect(engine.current().threads[ROOT].olderFailedAt).toBe(Date.now());
    expect(engine.current().threads[ROOT].loadingOlder).toBe(false);

    await engine.olderReplies(ROOT);
    expect(beforeId()).toBe(1);

    await engine.retryOlderReplies(ROOT);
    expect(beforeId()).toBe(2);

    await vi.advanceTimersByTimeAsync(COOLDOWN_MS);
    await engine.olderReplies(ROOT);
    expect(beforeId()).toBe(3);
  });
});

describe("a page refused for good", () => {
  const refused = (code: Code) => new ConnectError("refused", code);

  it("shows the sign-in ended, with no retry to offer", async () => {
    const { engine } = await openEngine();
    vi.mocked(loadOlder).mockRejectedValue(refused(Code.Unauthenticated));
    await engine.older();
    expect(engine.current().outcome).toBe("ended");
    expect(engine.current().loadingOlder).toBe(false);
  });

  it("shows the channel gone for a NotFound on either edge", async () => {
    const { engine: older, release } = await openEngine();
    vi.mocked(loadOlder).mockRejectedValue(refused(Code.NotFound));
    await older.older();
    expect(older.current().outcome).toBe("gone");
    release();

    const { engine: newer } = await openEngine();
    vi.mocked(loadAround).mockResolvedValue(page(rows(30, 40), { hasOlder: true, hasNewer: true }));
    await newer.jumpTo(id(35));
    newer.landed();
    vi.mocked(loadNewer).mockRejectedValue(refused(Code.NotFound));
    await newer.newer();
    expect(newer.current().outcome).toBe("gone");
    expect(newer.current().loadingNewer).toBe(false);
  });

  it("shows the sign-in ended for the newer edge", async () => {
    const { engine } = await openEngine();
    vi.mocked(loadAround).mockResolvedValue(page(rows(30, 40), { hasOlder: true, hasNewer: true }));
    await engine.jumpTo(id(35));
    engine.landed();
    vi.mocked(loadNewer).mockRejectedValue(refused(Code.Unauthenticated));
    await engine.newer();
    expect(engine.current().outcome).toBe("ended");
  });

  // The draft is kept on the device, so nothing is lost by leaving the
  // screen the way catch-up, the header refresh and jump to latest do.
  it("shows the channel gone for a PermissionDenied on either edge", async () => {
    const { engine: older, release } = await openEngine();
    vi.mocked(loadOlder).mockRejectedValue(refused(Code.PermissionDenied));
    await older.older();
    expect(older.current().outcome).toBe("gone");
    expect(older.current().loadingOlder).toBe(false);
    release();

    const { engine: newer } = await openEngine();
    vi.mocked(loadAround).mockResolvedValue(page(rows(30, 40), { hasOlder: true, hasNewer: true }));
    await newer.jumpTo(id(35));
    newer.landed();
    vi.mocked(loadNewer).mockRejectedValue(refused(Code.PermissionDenied));
    await newer.newer();
    expect(newer.current().outcome).toBe("gone");
    expect(newer.current().loadingNewer).toBe(false);
  });

  it("keeps the retry row for any other failure, on either edge", async () => {
    const { engine } = await openEngine();
    vi.mocked(loadOlder).mockRejectedValue(refused(Code.Unavailable));
    await engine.older();
    expect(engine.current().outcome).toBeNull();
    expect(engine.current().olderFailedAt).toBe(Date.now());

    vi.mocked(loadAround).mockResolvedValue(page(rows(30, 40), { hasOlder: true, hasNewer: true }));
    await engine.jumpTo(id(35));
    engine.landed();
    vi.mocked(loadNewer).mockRejectedValue(refused(Code.Unavailable));
    await engine.newer();
    expect(engine.current().outcome).toBeNull();
    expect(engine.current().newerFailedAt).toBe(Date.now());
  });

  describe("in a thread", () => {
    async function openThread(error: Error) {
      vi.mocked(loadReplies).mockImplementation((async (...args: unknown[]) => {
        if ((args[4] as Paging | undefined)?.beforeId) throw error;
        return page([message("r5", { seq: 25n, threadRootId: ROOT, inChannel: false })], {
          hasOlder: true,
          channelSeq: 25,
        });
      }) as never);
      vi.mocked(loadRoot).mockResolvedValue(message(ROOT, { seq: 5n }) as never);
      const { engine } = await openEngine(ROOT);
      await engine.olderReplies(ROOT);
      return engine.current();
    }

    it("shows the sign-in ended", async () => {
      const state = await openThread(refused(Code.Unauthenticated));
      expect(state.outcome).toBe("ended");
      expect(state.threads[ROOT].loadingOlder).toBe(false);
    });

    it("takes a NotFound as the thread gone, leaving the channel", async () => {
      const state = await openThread(refused(Code.NotFound));
      expect(state.threads[ROOT].outcome).toBe("gone");
      expect(state.threads[ROOT].loadingOlder).toBe(false);
      expect(state.outcome).toBeNull();
    });

    it("takes a PermissionDenied as the thread gone, leaving the channel", async () => {
      const state = await openThread(refused(Code.PermissionDenied));
      expect(state.threads[ROOT].outcome).toBe("gone");
      expect(state.threads[ROOT].loadingOlder).toBe(false);
      expect(state.outcome).toBeNull();
    });

    it("keeps the retry row for any other failure", async () => {
      const state = await openThread(refused(Code.Unavailable));
      expect(state.outcome).toBeNull();
      expect(state.threads[ROOT].outcome).toBeNull();
      expect(state.threads[ROOT].olderFailedAt).toBe(Date.now());
    });
  });
});

describe("a new sign-in to the same server", () => {
  it("is not handed the log still held for the session before", async () => {
    const { engine } = await openEngine();
    const signedInAgain = { ...SERVER, session: (SERVER.session ?? 0) + 1 };
    expect(channelEngine(SERVER, "s1", CHANNEL, () => () => {})).toBe(engine);
    expect(channelEngine(signedInAgain, "s1", CHANNEL, () => () => {})).not.toBe(engine);
  });
});

// A channel of ten rows (seqs 1 to 10) and a poll at seq 11, the channel at
// seq 11, with the socket's events in the test's hand.
const POLL = id(20);
const pollRow = (seq: number, voters: string[] = [], closed = false): Message =>
  message(POLL, {
    seq: BigInt(seq),
    content: "Friday?",
    event: {
      kind: {
        case: "poll",
        value: {
          question: "Friday?",
          options: [
            { id: 1, text: "A", voters: voters.map((voter) => ({ id: voter })) },
            { id: 2, text: "B" },
          ],
          voterCount: voters.length,
          ...(closed ? { closedAt: { seconds: 1n } } : {}),
        },
      },
    },
  });

async function openPollEngine() {
  vi.mocked(loadChannel).mockResolvedValue({
    header,
    page: page([...rows(10, 20), pollRow(11)], { hasOlder: true, channelSeq: 11 }),
    found: false,
  });
  vi.mocked(loadOlder).mockRejectedValue(new Error("offline"));
  let say: (event: ServerEvent) => void = () => {};
  const { engine, release } = holdEngine(
    channelEngine(SERVER, "s1", CHANNEL, (_serverId, listener) => {
      say = listener;
      return () => {};
    }),
  );
  releases.push(release);
  await vi.waitFor(() => expect(engine.current().header).not.toBeNull());
  await flush();
  const held = () => engine.current().log.rows.get(POLL);
  const voters = () => {
    const kind = held()?.event?.kind;
    return kind?.case === "poll" ? kind.value.options[0].voters.map((voter) => voter.id) : [];
  };
  return { engine, release, say: (row: Message) => say(event({ case: "messageUpdated", value: row })), held, voters };
}

describe("a vote", () => {
  it("settles from its answer, which is all there is when nothing changed", async () => {
    const { engine, held } = await openPollEngine();
    // The server held this selection already: the poll as it was, no event.
    const unchanged = pollRow(11);
    vi.mocked(setPollVote).mockResolvedValue(unchanged);
    await engine.vote(pollRow(11), []);
    expect(setPollVote).toHaveBeenCalledWith(SERVER.origin, "t1", POLL, []);
    expect(held()?.seq).toBe(11n);
  });

  it("merges a changed poll from the answer when the event has not come", async () => {
    const { engine, held, voters } = await openPollEngine();
    vi.mocked(setPollVote).mockResolvedValue(pollRow(12, ["me"]));
    await engine.vote(pollRow(11), [1]);
    expect(held()?.seq).toBe(12n);
    expect(voters()).toEqual(["me"]);
  });

  it("loses to a newer event that came first", async () => {
    const { engine, say, held, voters } = await openPollEngine();
    let answer: (row: Message) => void = () => {};
    vi.mocked(setPollVote).mockReturnValue(new Promise((resolve) => (answer = resolve)));
    const voting = engine.vote(pollRow(11), [1]);
    // The reader's vote at 12, then someone else's at 13, before the answer.
    say(pollRow(12, ["me"]));
    say(pollRow(13, ["me", "them"]));
    answer(pollRow(12, ["me"]));
    await voting;
    expect(held()?.seq).toBe(13n);
    expect(voters()).toEqual(["me", "them"]);
  });

  it("passes a refusal on, and says nothing once the log has gone", async () => {
    const { engine, release } = await openPollEngine();
    vi.mocked(setPollVote).mockRejectedValue(new ConnectError("the poll is closed", Code.FailedPrecondition));
    await expect(engine.vote(pollRow(11), [1])).rejects.toThrow("the poll is closed");
    let refuse: (err: Error) => void = () => {};
    vi.mocked(setPollVote).mockReturnValue(new Promise((_resolve, reject) => (refuse = reject)));
    const late = engine.vote(pollRow(11), [1]);
    release();
    refuse(new ConnectError("the poll is closed", Code.FailedPrecondition));
    await expect(late).resolves.toBeUndefined();
  });
});

describe("creating a poll", () => {
  it("merges the new poll from the answer", async () => {
    const { engine } = await openPollEngine();
    const made = message(id(30), { seq: 12n, content: "Saturday?" });
    vi.mocked(createPoll).mockResolvedValue(made);
    await engine.createPoll("Saturday?", ["A", "B"], false);
    expect(createPoll).toHaveBeenCalledWith(SERVER.origin, "t1", CHANNEL, "Saturday?", ["A", "B"], false);
    expect(engine.current().log.rows.get(id(30))?.seq).toBe(12n);
  });

  it("sends a time poll's times, never options, and merges the answer", async () => {
    const { engine } = await openPollEngine();
    const made = message(id(31), { seq: 12n, content: "Game night?" });
    vi.mocked(createTimePoll).mockResolvedValue(made);
    const times = [timestampFromDate(new Date("2030-01-04T19:00:00Z")), timestampFromDate(new Date("2030-01-05T19:00:00Z"))];
    await engine.createTimePoll("Game night?", times, true);
    expect(createTimePoll).toHaveBeenCalledWith(SERVER.origin, "t1", CHANNEL, "Game night?", times, true);
    expect(createPoll).not.toHaveBeenCalled();
    expect(engine.current().log.rows.get(id(31))?.seq).toBe(12n);
  });

  it("passes a time poll's refusal on and adds nothing", async () => {
    const { engine } = await openPollEngine();
    const before = engine.current().log;
    vi.mocked(createTimePoll).mockRejectedValue(new ConnectError("that time has passed", Code.InvalidArgument));
    await expect(engine.createTimePoll("Game night?", [], true)).rejects.toThrow("that time has passed");
    expect(engine.current().log.rows).toBe(before.rows);
  });

  it("passes a refusal on and adds nothing", async () => {
    const { engine } = await openPollEngine();
    const before = engine.current().log;
    vi.mocked(createPoll).mockRejectedValue(new ConnectError("only admins can post", Code.PermissionDenied));
    await expect(engine.createPoll("Saturday?", ["A", "B"], false)).rejects.toThrow("only admins can post");
    expect(engine.current().log.rows).toBe(before.rows);
    expect(engine.current().outcome).toBeNull();
  });
});

describe("closing a poll", () => {
  it("merges the closed poll from the answer", async () => {
    const { engine, held } = await openPollEngine();
    vi.mocked(closePoll).mockResolvedValue(pollRow(12, [], true));
    await engine.closePoll(pollRow(11));
    const kind = held()?.event?.kind;
    expect(kind?.case === "poll" && !!kind.value.closedAt).toBe(true);
  });

  it("says nothing of a refusal once the log has gone", async () => {
    const { engine, release } = await openPollEngine();
    let refuse: (err: Error) => void = () => {};
    vi.mocked(closePoll).mockReturnValue(new Promise((_resolve, reject) => (refuse = reject)));
    const late = engine.closePoll(pollRow(11));
    release();
    refuse(new ConnectError("already closed", Code.FailedPrecondition));
    await expect(late).resolves.toBeUndefined();
  });
});

describe("voice turned on or off in the space", () => {
  async function openListening() {
    vi.mocked(loadChannel).mockResolvedValue({
      header,
      page: page(rows(10, 20), { hasOlder: true, channelSeq: 20 }),
      found: false,
    });
    vi.mocked(loadHeader).mockResolvedValue(header);
    let say: (event: ServerEvent) => void = () => {};
    const { engine, release } = holdEngine(
      channelEngine(SERVER, "s1", CHANNEL, (_serverId, listener) => {
        say = listener;
        return () => {};
      }),
    );
    releases.push(release);
    await vi.waitFor(() => expect(engine.current().header).not.toBeNull());
    await flush();
    const spaceUpdated = (voiceEnabled: boolean) =>
      say(
        create(ServerEventSchema, {
          payload: {
            case: "spaceUpdated",
            value: { space: { id: "s1", name: "The Porch", voiceEnabled } },
          },
        }),
      );
    return { spaceUpdated };
  }

  it("asks for the header again, for the rooms an event's card names", async () => {
    const { spaceUpdated } = await openListening();
    spaceUpdated(true);
    await flush();
    expect(asked(loadHeader)).toBe(1);
  });

  it("asks nothing when the space changed something else", async () => {
    const { spaceUpdated } = await openListening();
    spaceUpdated(false);
    await flush();
    expect(asked(loadHeader)).toBe(0);
  });
});
