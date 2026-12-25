import {
  create,
  fromBinary,
  type MessageInitShape,
  toBinary,
} from "@bufbuild/protobuf";
import { QueryClient, QueryObserver } from "@tanstack/react-query";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ActivityKind } from "../gen/stoop/chat/v1/activity_pb";
import type { Channel } from "../gen/stoop/chat/v1/channel_pb";
import type { DirectMessage } from "../gen/stoop/chat/v1/chat_pb";
import { type Space, SpaceRole } from "../gen/stoop/chat/v1/space_pb";
import {
  ClientEventSchema,
  ServerEventSchema,
} from "../gen/stoop/realtime/v1/realtime_pb";
import { useConnectionStore } from "../stores/connection";
import { useSidePanelStore } from "../stores/sidePanel";
import { useVoiceStore } from "../stores/voice";
import { jumpTo, openChannel, openThread } from "./channelLog";
import { REQUEST_TIMEOUT_MS } from "./channelLogCatchUp";
import {
  CHANNEL,
  id,
  logOf,
  postOnServer,
  resetServer,
  server,
} from "./channelLogTestServer";
import { directMessagesQuery } from "./dms";
import {
  BOT_ACCESS_KEY,
  botsQuery,
  channelsQuery,
  linkedMessageKey,
} from "./queries";
import { markChannelRead } from "./unreads";
import { sendClientEvent, startRealtime } from "./ws";

// The RPC clients and the page's origin are not there in node; these
// tests never reach them beyond the channel log's pages.
const {
  listMessages,
  listChanges,
  listChannels,
  listDirectMessages,
  getMe,
  markRead,
} = vi.hoisted(() => ({
  listMessages: vi.fn(),
  listChannels: vi.fn(),
  listDirectMessages: vi.fn(),
  listChanges: vi.fn(),
  getMe: vi.fn(),
  markRead: vi.fn(),
}));
vi.mock("./clients", () => ({
  chatClient: {
    listMessages,
    listChanges,
    listChannels,
    listDirectMessages,
    markChannelRead: markRead,
  },
  authClient: { getMe },
  voiceClient: {},
}));
vi.mock("./origin", () => ({
  serverOrigin: () => "http://test",
  socketUrl: (path: string) => `ws://test${path}`,
}));
// Nor is the page's window, which the active report listens on
// (activeReport.test.ts covers it).
const active = vi.hoisted(() => ({ opened: vi.fn(), stop: vi.fn() }));
vi.mock("./activeReport", () => ({ startActiveReport: () => active }));
const zoneReport = vi.hoisted(() => ({ opened: vi.fn(), stop: vi.fn() }));
vi.mock("./timeZoneReport", () => ({
  startTimeZoneReport: () => zoneReport,
}));

class FakeSocket {
  static OPEN = 1;
  static last: FakeSocket | undefined;
  // Every socket made since the list was last emptied.
  static all: FakeSocket[] = [];
  binaryType = "";
  readyState = 0;
  closed = false;
  sent: Uint8Array[] = [];
  onopen: (() => void) | null = null;
  onmessage: ((event: { data: ArrayBuffer }) => void) | null = null;
  onclose: ((event: { code: number }) => void) | null = null;
  constructor() {
    FakeSocket.last = this;
    FakeSocket.all.push(this);
  }
  close() {
    this.closed = true;
  }
  send(data: Uint8Array) {
    this.sent.push(data);
  }
}

// A frame off the socket, as the gateway sends it.
function receive(
  queryClient: QueryClient,
  payload: MessageInitShape<typeof ServerEventSchema>["payload"],
) {
  vi.stubGlobal("WebSocket", FakeSocket);
  const stop = startRealtime(queryClient);
  const frame = toBinary(
    ServerEventSchema,
    create(ServerEventSchema, { payload }),
  );
  FakeSocket.last?.onmessage?.({ data: frame.slice().buffer });
  stop();
}

beforeEach(async () => {
  resetServer(listMessages, listChanges);
  await openChannel(CHANNEL);
});
afterEach(() => vi.unstubAllGlobals());

describe("events about a message", () => {
  it("reach the channel log by seq", () => {
    const queryClient = new QueryClient();
    const held = logOf().rows.get(id(390));
    if (!held) throw new Error("no row");
    server.seq += 1;
    receive(queryClient, {
      case: "messageUpdated",
      value: { ...held, content: "reworded", seq: BigInt(server.seq) },
    });
    expect(logOf().rows.get(id(390))?.content).toBe("reworded");
    expect(logOf().seq).toBe(server.seq);
  });

  it("ask again for the one-message copy fetched on its own", () => {
    const queryClient = new QueryClient();
    queryClient.setQueryData(linkedMessageKey(CHANNEL, id(390)), []);
    queryClient.setQueryData(linkedMessageKey(CHANNEL, id(391)), []);
    server.seq += 1;
    receive(queryClient, {
      case: "reactionsChanged",
      value: {
        channelId: CHANNEL,
        messageId: id(390),
        reactions: [],
        seq: BigInt(server.seq),
      },
    });
    const state = (messageId: string) =>
      queryClient.getQueryState(linkedMessageKey(CHANNEL, messageId));
    expect(state(id(390))?.isInvalidated).toBe(true);
    expect(state(id(391))?.isInvalidated).toBe(false);
  });

  it("leave the copy alone when the update is a vote on a poll", () => {
    const queryClient = new QueryClient();
    const poll = postOnServer(id(401), {
      event: {
        kind: {
          case: "poll",
          value: { question: "Friday?", options: [{ id: 1, text: "Yes" }] },
        },
      },
    });
    queryClient.setQueryData(linkedMessageKey(CHANNEL, poll.id), []);
    server.seq += 1;
    receive(queryClient, {
      case: "messageUpdated",
      value: { ...poll, seq: BigInt(server.seq) },
    });
    expect(
      queryClient.getQueryState(linkedMessageKey(CHANNEL, poll.id))
        ?.isInvalidated,
    ).toBe(false);
    // The update itself reached the log.
    expect(logOf().rows.get(poll.id)?.seq).toBe(BigInt(server.seq));
  });

  it("ask again for a message's copy on its update", () => {
    const queryClient = new QueryClient();
    const held = logOf().rows.get(id(390));
    if (!held) throw new Error("no row");
    queryClient.setQueryData(linkedMessageKey(CHANNEL, id(390)), []);
    server.seq += 1;
    receive(queryClient, {
      case: "messageUpdated",
      value: { ...held, content: "reworded", seq: BigInt(server.seq) },
    });
    expect(
      queryClient.getQueryState(linkedMessageKey(CHANNEL, id(390)))
        ?.isInvalidated,
    ).toBe(true);
  });

  it("drop a deleted channel's log", () => {
    const queryClient = new QueryClient();
    receive(queryClient, {
      case: "channelDeleted",
      value: { channelId: CHANNEL, spaceId: "s1" },
    });
    expect(logOf()).toBeUndefined();
  });
});

describe("a message in the channel being looked at", () => {
  // General, its marker at message 300 and the newest at 399.
  const lands = (marker: string) => {
    vi.stubGlobal("document", {
      visibilityState: "visible",
      hasFocus: () => true,
    });
    useConnectionStore.setState({ activeChannelId: CHANNEL });
    const queryClient = new QueryClient();
    queryClient.setQueryData(
      ["channels", "s1"],
      [
        {
          id: CHANNEL,
          lastMessageId: id(399),
          lastReadMessageId: marker,
          unreadCount: 0,
        } as Channel,
      ],
    );
    receive(queryClient, {
      case: "messageCreated",
      value: {
        ...postOnServer(id(400), {}, false),
        spaceId: "s1",
      },
    });
    return queryClient.getQueryData<Channel[]>(["channels", "s1"])?.[0];
  };

  afterEach(() =>
    useConnectionStore.setState({ activeChannelId: null, atBottom: true }),
  );

  it("is read as it lands at the bottom of a window that holds the newest", () => {
    expect(lands(id(399))).toMatchObject({
      lastMessageId: id(400),
      lastReadMessageId: id(400),
      unreadCount: 0,
    });
  });

  it("is unread when the window is older than the marker", async () => {
    await jumpTo({ channelId: CHANNEL }, id(100));
    expect(lands(id(399))).toMatchObject({
      lastMessageId: id(400),
      lastReadMessageId: id(399),
      unreadCount: 1,
    });
  });

  it("is unread while the reader is scrolled up", () => {
    useConnectionStore.setState({ atBottom: false });
    expect(lands(id(399))).toMatchObject({
      lastMessageId: id(400),
      lastReadMessageId: id(399),
      unreadCount: 1,
    });
  });

  it("is unread beyond a window short of the newest, past the marker or not", async () => {
    await jumpTo({ channelId: CHANNEL }, id(300));
    expect(lands(id(300))).toMatchObject({ lastReadMessageId: id(300) });
  });
});

describe("a message in a conversation", () => {
  // Ada's conversation, its preview showing message 03.
  const loaded = () => {
    const queryClient = new QueryClient();
    queryClient.setQueryData(
      ["dms"],
      [
        {
          channel: {
            id: "d1",
            lastMessageId: "03",
            lastReadMessageId: "03",
            unreadCount: 0,
          },
          participants: [],
          lastMessage: { messageId: "03" },
        } as unknown as DirectMessage,
      ],
    );
    return queryClient;
  };
  const arrives = (queryClient: QueryClient) =>
    receive(queryClient, {
      case: "messageCreated",
      value: {
        id: "05",
        channelId: "d1",
        spaceId: "",
        author: { id: "ada" },
        seq: 1n,
      },
    });
  const asked = (queryClient: QueryClient) =>
    queryClient.getQueryState(["dms"])?.isInvalidated;

  afterEach(() => useConnectionStore.setState({ activeChannelId: null }));

  it("refetches the DM list for the row's preview", () => {
    const queryClient = loaded();
    arrives(queryClient);
    expect(asked(queryClient)).toBe(true);
  });

  it("waits for the read when it is read as it lands", async () => {
    server.rows = [];
    server.seq = 0;
    await openChannel("d1");
    vi.stubGlobal("document", {
      visibilityState: "visible",
      hasFocus: () => true,
    });
    useConnectionStore.setState({ activeChannelId: "d1" });
    const queryClient = loaded();
    arrives(queryClient);
    // The list could answer from before the read.
    expect(asked(queryClient)).toBe(false);
    receive(queryClient, {
      case: "channelRead",
      value: { spaceId: "", channelId: "d1", lastReadMessageId: "05" },
    });
    expect(asked(queryClient)).toBe(true);
  });

  it("leaves the list alone on a read with the preview current", () => {
    const queryClient = loaded();
    receive(queryClient, {
      case: "channelRead",
      value: { spaceId: "", channelId: "d1", lastReadMessageId: "03" },
    });
    expect(asked(queryClient)).toBe(false);
  });
});

describe("the desktop banner for a message", () => {
  // The message and then its activity item, as the server sends them, in
  // General, all of it read: a conversation, or a space's channel.
  const banners = (
    kind: ActivityKind,
    {
      spaceId = "",
      attention = true,
      threadRootId = "",
      inChannel = !threadRootId,
      onScreen = CHANNEL,
    }: {
      spaceId?: string;
      attention?: boolean;
      threadRootId?: string;
      inChannel?: boolean;
      onScreen?: string | null;
    } = {},
  ) => {
    const shown = vi.fn();
    vi.stubGlobal("document", {
      visibilityState: "visible",
      hasFocus: () => attention,
    });
    const FakeNotification = class {
      static permission = "granted";
      constructor(title: string) {
        shown(title);
      }
    };
    vi.stubGlobal("window", {
      isSecureContext: true,
      Notification: FakeNotification,
    });
    vi.stubGlobal("Notification", FakeNotification);
    useConnectionStore.setState({ activeChannelId: onScreen });
    const queryClient = new QueryClient();
    const channel = {
      id: CHANNEL,
      lastMessageId: id(399),
      lastReadMessageId: id(399),
      unreadCount: 0,
    } as Channel;
    queryClient.setQueryData(["channels", "s1"], [channel]);
    queryClient.setQueryData(
      ["dms"],
      [{ channel, participants: [] } as unknown as DirectMessage],
    );
    receive(queryClient, {
      case: "messageCreated",
      value: {
        ...postOnServer(id(400), { threadRootId, inChannel }, false),
        spaceId,
      },
    });
    receive(queryClient, {
      case: "activityItemCreated",
      value: {
        item: {
          id: "a1",
          kind,
          spaceId,
          channelId: CHANNEL,
          messageId: id(400),
          threadRootId,
          inChannel,
        },
      },
    });
    return shown.mock.calls.length;
  };
  const { DM, MENTION, REPLY, THREAD_REPLY } = ActivityKind;
  const kinds = [DM, MENTION, REPLY];
  const spaceKinds = [MENTION, REPLY];

  afterEach(() => {
    useConnectionStore.setState({
      activeChannelId: null,
      atBottom: true,
      threadAtBottom: true,
    });
    useSidePanelStore.setState({ open: null });
  });

  it.each(kinds)("is held in a DM at the bottom (kind %i)", (kind) => {
    expect(banners(kind)).toBe(0);
  });

  it.each(kinds)("fires in a DM scrolled up (kind %i)", (kind) => {
    useConnectionStore.setState({ atBottom: false });
    expect(banners(kind)).toBe(1);
  });

  it.each(kinds)(
    "fires in a DM showing an older page (kind %i)",
    async (kind) => {
      await jumpTo({ channelId: CHANNEL }, id(100));
      expect(banners(kind)).toBe(1);
    },
  );

  it.each(kinds)("fires in a DM without attention (kind %i)", (kind) => {
    expect(banners(kind, { attention: false })).toBe(1);
  });

  const threadKinds = [...kinds, THREAD_REPLY];

  it.each(threadKinds)(
    "fires for a reply in a DM's thread that is closed (kind %i)",
    (kind) => {
      expect(banners(kind, { threadRootId: id(390) })).toBe(1);
    },
  );

  it.each([
    ["a DM", ""],
    ["a space", "s1"],
  ])(
    "goes by the open thread's bottom for a reply in %s",
    async (_, spaceId) => {
      const threadRootId = id(390);
      await openThread(CHANNEL, threadRootId);
      useSidePanelStore.setState({
        open: { kind: "thread", params: { rootId: threadRootId } },
      });
      const at = { spaceId, threadRootId };
      for (const kind of threadKinds) {
        useConnectionStore.setState({ threadAtBottom: true });
        expect(banners(kind, at), `kind ${kind} read as it lands`).toBe(0);
        useConnectionStore.setState({ threadAtBottom: false });
        expect(banners(kind, at), `kind ${kind} out of view`).toBe(1);
      }
    },
  );

  describe("for a reply also sent to the DM", () => {
    const threadRootId = id(390);
    const alsoSent = { threadRootId, inChannel: true };

    it.each(threadKinds)("is held at the DM's bottom (kind %i)", (kind) => {
      expect(banners(kind, alsoSent)).toBe(0);
    });

    it.each(threadKinds)("fires out of view in both (kind %i)", (kind) => {
      useConnectionStore.setState({ atBottom: false });
      expect(banners(kind, alsoSent)).toBe(1);
      useConnectionStore.setState({ atBottom: true });
      expect(banners(kind, { ...alsoSent, attention: false })).toBe(1);
    });

    it("is held in the open thread, the DM scrolled up", async () => {
      await openThread(CHANNEL, threadRootId);
      useSidePanelStore.setState({
        open: { kind: "thread", params: { rootId: threadRootId } },
      });
      useConnectionStore.setState({ atBottom: false });
      for (const kind of threadKinds) {
        expect(banners(kind, alsoSent), `kind ${kind}`).toBe(0);
      }
    });
  });

  describe("for a thread's reply also sent to a space's channel", () => {
    const threadRootId = id(390);
    const alsoSent = { spaceId: "s1", threadRootId, inChannel: true };
    const kindsInSpace = [MENTION, REPLY, THREAD_REPLY];

    it.each(kindsInSpace)(
      "is held at the channel's bottom (kind %i)",
      (kind) => {
        expect(banners(kind, alsoSent)).toBe(0);
      },
    );

    it.each(kindsInSpace)("fires out of view in both (kind %i)", (kind) => {
      useConnectionStore.setState({ atBottom: false });
      expect(banners(kind, alsoSent)).toBe(1);
      useConnectionStore.setState({ atBottom: true });
      expect(banners(kind, { ...alsoSent, attention: false })).toBe(1);
    });

    it("is held in the open thread, the channel scrolled up", async () => {
      await openThread(CHANNEL, threadRootId);
      useSidePanelStore.setState({
        open: { kind: "thread", params: { rootId: threadRootId } },
      });
      useConnectionStore.setState({ atBottom: false });
      for (const kind of kindsInSpace) {
        expect(banners(kind, alsoSent), `kind ${kind}`).toBe(0);
      }
    });

    it.each(kindsInSpace)(
      "fires at the channel's bottom for one kept in the thread (kind %i)",
      (kind) => {
        expect(banners(kind, { ...alsoSent, inChannel: false })).toBe(1);
      },
    );
  });

  describe.each(spaceKinds)("in a space's channel (kind %i)", (kind) => {
    const inSpace = { spaceId: "s1" };

    it("is held at the bottom", () => {
      expect(banners(kind, inSpace)).toBe(0);
    });

    it("fires scrolled up", () => {
      useConnectionStore.setState({ atBottom: false });
      expect(banners(kind, inSpace)).toBe(1);
    });

    it("fires showing an older page", async () => {
      await jumpTo({ channelId: CHANNEL }, id(100));
      expect(banners(kind, inSpace)).toBe(1);
    });

    it("fires without attention", () => {
      expect(banners(kind, { ...inSpace, attention: false })).toBe(1);
    });

    it.each([
      ["another channel", "c-other"],
      ["no channel", null],
    ])("fires with %s on screen", (_, onScreen) => {
      expect(banners(kind, { ...inSpace, onScreen })).toBe(1);
    });
  });
});

// The server's word from before it heard of a message read as it landed.
describe("a message read as it landed, then an older answer", () => {
  const general = (newest: string, marker: string, unreadCount = 0) =>
    ({
      id: CHANNEL,
      lastMessageId: newest,
      lastReadMessageId: marker,
      unreadCount,
    }) as Channel;
  const conversation = (channel: Channel) =>
    ({ channel, participants: [] }) as unknown as DirectMessage;
  const landed = {
    lastMessageId: id(400),
    lastReadMessageId: id(400),
    unreadCount: 0,
  };
  const shown = vi.fn();
  const lands = (spaceId: string) => {
    shown.mockClear();
    vi.stubGlobal("document", {
      visibilityState: "visible",
      hasFocus: () => true,
    });
    const FakeNotification = class {
      static permission = "granted";
      constructor(title: string) {
        shown(title);
      }
    };
    vi.stubGlobal("window", {
      isSecureContext: true,
      Notification: FakeNotification,
    });
    vi.stubGlobal("Notification", FakeNotification);
    useConnectionStore.setState({ activeChannelId: CHANNEL });
    const queryClient = new QueryClient();
    const held = general(id(399), id(399));
    queryClient.setQueryData(["channels", "s1"], [held]);
    queryClient.setQueryData(["dms"], [conversation(held)]);
    receive(queryClient, {
      case: "messageCreated",
      value: { ...postOnServer(id(400), {}, false), spaceId },
    });
    return queryClient;
  };
  const alerts = (queryClient: QueryClient, messageId = id(400)) => {
    receive(queryClient, {
      case: "activityItemCreated",
      value: {
        item: {
          id: "a1",
          kind: ActivityKind.DM,
          spaceId: "",
          channelId: CHANNEL,
          messageId,
        },
      },
    });
    return shown.mock.calls.length;
  };
  const heldDM = (queryClient: QueryClient) =>
    queryClient.getQueryData<DirectMessage[]>(["dms"])?.[0].channel;

  // One more, with the reader scrolled up.
  const landsOutOfView = (queryClient: QueryClient) => {
    useConnectionStore.setState({ atBottom: false });
    receive(queryClient, {
      case: "messageCreated",
      value: { ...postOnServer(id(401), {}, false), spaceId: "" },
    });
  };

  afterEach(() =>
    useConnectionStore.setState({ activeChannelId: null, atBottom: true }),
  );

  it.each([
    ["before the message", general(id(399), id(398), 1)],
    ["before the read", general(id(400), id(399), 1)],
  ])("stays read and quiet over a list from %s", async (_from, answer) => {
    const queryClient = lands("");
    listDirectMessages.mockResolvedValue({
      directMessages: [conversation(answer)],
    });
    await queryClient.fetchQuery(directMessagesQuery);
    expect(heldDM(queryClient)).toMatchObject(landed);
    expect(alerts(queryClient)).toBe(0);
  });

  it("stays so once the server is told, until a list says so", async () => {
    const queryClient = lands("");
    markRead.mockResolvedValue({});
    await markChannelRead(queryClient, "", CHANNEL, id(400));
    listDirectMessages.mockResolvedValue({
      directMessages: [conversation(general(id(400), id(399), 1))],
    });
    await queryClient.fetchQuery(directMessagesQuery);
    expect(heldDM(queryClient)).toMatchObject(landed);
    expect(alerts(queryClient)).toBe(0);
  });

  it("stays read and quiet over the read of the message before", () => {
    const queryClient = lands("");
    receive(queryClient, {
      case: "channelRead",
      value: { spaceId: "", channelId: CHANNEL, lastReadMessageId: id(399) },
    });
    expect(heldDM(queryClient)).toMatchObject(landed);
    expect(alerts(queryClient)).toBe(0);
  });

  it("stays read in a space's channel", async () => {
    const queryClient = lands("s1");
    listChannels.mockResolvedValue({
      channels: [general(id(400), id(399), 1)],
    });
    const channels = await queryClient.fetchQuery(channelsQuery("s1"));
    expect(channels[0]).toMatchObject(landed);
  });

  it("stays read over the read of the message before in a space's channel", () => {
    const queryClient = lands("s1");
    receive(queryClient, {
      case: "channelRead",
      value: { spaceId: "s1", channelId: CHANNEL, lastReadMessageId: id(399) },
    });
    expect(
      queryClient.getQueryData<Channel[]>(["channels", "s1"])?.[0],
    ).toMatchObject(landed);
  });

  it("alerts for the next one, landing out of view", async () => {
    const queryClient = lands("");
    landsOutOfView(queryClient);
    listDirectMessages.mockResolvedValue({
      directMessages: [conversation(general(id(401), id(399), 2))],
    });
    await queryClient.fetchQuery(directMessagesQuery);
    expect(heldDM(queryClient)).toMatchObject({
      lastMessageId: id(401),
      lastReadMessageId: id(400),
    });
    expect(alerts(queryClient)).toBe(0);
    expect(alerts(queryClient, id(401))).toBe(1);
  });

  it("goes by the server's word when telling it failed, until it is told", async () => {
    const queryClient = lands("");
    markRead.mockRejectedValueOnce(new Error("offline"));
    await expect(
      markChannelRead(queryClient, "", CHANNEL, id(400)),
    ).rejects.toThrow("offline");
    landsOutOfView(queryClient);
    const unread = general(id(401), id(399), 2);
    listDirectMessages.mockResolvedValue({
      directMessages: [conversation(unread)],
    });
    await queryClient.fetchQuery(directMessagesQuery);
    expect(heldDM(queryClient)).toEqual(unread);

    markRead.mockResolvedValue({});
    await markChannelRead(queryClient, "", CHANNEL, id(400));
    await queryClient.fetchQuery(directMessagesQuery);
    expect(heldDM(queryClient)).toMatchObject({ lastReadMessageId: id(400) });
  });

  it.each([
    ["", ["dms"]],
    ["s1", ["channels", "s1"]],
  ])(
    "asks for the list once when telling it fails (space %j)",
    async (spaceId, queryKey) => {
      const queryClient = lands(spaceId);
      const asked = vi.spyOn(queryClient, "invalidateQueries");
      markRead.mockRejectedValue(new Error("offline"));
      for (let time = 0; time < 3; time++) {
        await expect(
          markChannelRead(queryClient, spaceId, CHANNEL, id(400)),
        ).rejects.toThrow("offline");
      }
      expect(asked.mock.calls).toEqual([[{ queryKey, exact: true }]]);
    },
  );

  it("keeps the hold on one the server has when sending the next fails", async () => {
    const queryClient = lands("");
    markRead.mockResolvedValue({});
    await markChannelRead(queryClient, "", CHANNEL, id(400));
    landsOutOfView(queryClient);
    markRead.mockRejectedValueOnce(new Error("offline"));
    await expect(
      markChannelRead(queryClient, "", CHANNEL, id(401)),
    ).rejects.toThrow("offline");
    listDirectMessages.mockResolvedValue({
      directMessages: [conversation(general(id(401), id(399), 2))],
    });
    await queryClient.fetchQuery(directMessagesQuery);
    expect(heldDM(queryClient)).toMatchObject({ lastReadMessageId: id(400) });
  });

  it("goes by the server's word once off screen", async () => {
    const queryClient = lands("");
    useConnectionStore.setState({ activeChannelId: null });
    const unread = general(id(400), id(399), 1);
    listDirectMessages.mockResolvedValue({
      directMessages: [conversation(unread)],
    });
    await queryClient.fetchQuery(directMessagesQuery);
    expect(heldDM(queryClient)).toEqual(unread);
  });
});

// The lists a page holds, with a fetch of each out that the server
// answered before the event. What lands afterwards is given by hand.
describe("an event while its list is being fetched", () => {
  const settle = async () => {
    for (let turn = 0; turn < 20; turn++) await Promise.resolve();
  };
  async function fetching<Row>(
    queryClient: QueryClient,
    queryKey: string[],
    held: Row[],
  ) {
    const answers: ((rows: Row[]) => void)[] = [];
    const queryFn = vi.fn(
      () => new Promise<Row[]>((resolve) => answers.push(resolve)),
    );
    queryClient.setQueryData(queryKey, held);
    new QueryObserver(queryClient, { queryKey, queryFn }).subscribe(() => {});
    await settle();
    expect(queryFn, "the page asks as it mounts").toHaveBeenCalledTimes(1);
    return {
      queryFn,
      first: () => queryClient.getQueryData<Row[]>(queryKey)?.[0],
      answer: async (index: number, rows: Row[]) => {
        answers[index]?.(rows);
        await settle();
      },
    };
  }
  const general = (newest: string, marker: string) =>
    ({
      id: CHANNEL,
      lastMessageId: newest,
      lastReadMessageId: marker,
      unreadCount: newest === marker ? 0 : 1,
    }) as Channel;
  const porch = (hasUnread: boolean) => ({ id: "s1", hasUnread }) as Space;
  const posted = () =>
    ({
      case: "messageCreated",
      value: { ...postOnServer(id(400), {}, false), spaceId: "s1" },
    }) as const;
  const read = (spaceId = "s1") =>
    ({
      case: "channelRead",
      value: { spaceId, channelId: CHANNEL, lastReadMessageId: id(400) },
    }) as const;
  const look = () => {
    vi.stubGlobal("document", {
      visibilityState: "visible",
      hasFocus: () => true,
    });
    useConnectionStore.setState({ activeChannelId: CHANNEL });
  };
  afterEach(() => useConnectionStore.setState({ activeChannelId: null }));

  it("keeps a new message's channel and space unread", async () => {
    const queryClient = new QueryClient();
    const spaces = await fetching(queryClient, ["spaces"], [porch(false)]);
    const channels = await fetching(
      queryClient,
      ["channels", "s1"],
      [general(id(399), id(399))],
    );

    receive(queryClient, posted());
    await settle();
    await channels.answer(0, [general(id(399), id(399))]);
    await spaces.answer(0, [porch(false)]);
    expect(channels.first()).toMatchObject({ lastMessageId: id(400) });
    expect(spaces.first()).toMatchObject({ hasUnread: true });

    await channels.answer(1, [general(id(400), id(399))]);
    await spaces.answer(1, [porch(true)]);
    expect(channels.first()).toMatchObject({ lastMessageId: id(400) });
    expect(spaces.first()).toMatchObject({ hasUnread: true });
    expect(channels.queryFn).toHaveBeenCalledTimes(2);
    expect(spaces.queryFn).toHaveBeenCalledTimes(2);
  });

  it("keeps a channel and its space read, asking once for a read told twice", async () => {
    const queryClient = new QueryClient();
    const spaces = await fetching(queryClient, ["spaces"], [porch(true)]);
    const channels = await fetching(
      queryClient,
      ["channels", "s1"],
      [general(id(400), id(399))],
    );

    receive(queryClient, read());
    markRead.mockResolvedValue({});
    await markChannelRead(queryClient, "s1", CHANNEL, id(400));
    await settle();
    await channels.answer(0, [general(id(400), id(399))]);
    await spaces.answer(0, [porch(true)]);
    expect(channels.first()).toMatchObject({ lastReadMessageId: id(400) });
    expect(spaces.first()).toMatchObject({ hasUnread: false });

    await channels.answer(1, [general(id(400), id(400))]);
    await spaces.answer(1, [porch(false)]);
    expect(channels.queryFn).toHaveBeenCalledTimes(2);
    expect(spaces.queryFn).toHaveBeenCalledTimes(2);
  });

  it("asks at the read, not the landing, for a message read as it lands", async () => {
    look();
    const queryClient = new QueryClient();
    const channels = await fetching(
      queryClient,
      ["channels", "s1"],
      [general(id(399), id(399))],
    );

    receive(queryClient, posted());
    await settle();
    expect(channels.first()).toMatchObject({ lastReadMessageId: id(400) });
    expect(
      channels.queryFn,
      "the server still has it unread",
    ).toHaveBeenCalledTimes(1);

    receive(queryClient, read());
    await settle();
    expect(channels.queryFn).toHaveBeenCalledTimes(2);
    await channels.answer(0, [general(id(400), id(399))]);
    expect(channels.first()).toMatchObject({ lastReadMessageId: id(400) });
  });

  it("keeps a conversation read", async () => {
    const queryClient = new QueryClient();
    const conversation = (marker: string) =>
      ({
        channel: general(id(400), marker),
        participants: [],
        lastMessage: { messageId: id(400) },
      }) as unknown as DirectMessage;
    const dms = await fetching(queryClient, ["dms"], [conversation(id(399))]);

    receive(queryClient, read(""));
    await settle();
    await dms.answer(0, [conversation(id(399))]);

    expect(dms.queryFn).toHaveBeenCalledTimes(2);
    expect(dms.first()?.channel).toMatchObject({ lastReadMessageId: id(400) });
  });

  it("keeps a deleted channel off the list", async () => {
    const queryClient = new QueryClient();
    const channels = await fetching(
      queryClient,
      ["channels", "s1"],
      [general(id(399), id(399))],
    );

    receive(queryClient, {
      case: "channelDeleted",
      value: { spaceId: "s1", channelId: CHANNEL },
    });
    await settle();
    await channels.answer(0, [general(id(399), id(399))]);

    expect(channels.first()).toBeUndefined();
    expect(channels.queryFn).toHaveBeenCalledTimes(2);
  });
});

describe("member_updated", () => {
  it("refetches the DM list, whose participants a conversation's rows read", () => {
    const queryClient = new QueryClient();
    queryClient.setQueryData(["dms"], []);
    queryClient.setQueryData(["channels", "s1"], []);
    receive(queryClient, {
      case: "memberUpdated",
      value: { spaceId: "s1", userId: "ada" },
    });
    expect(queryClient.getQueryState(["dms"])?.isInvalidated).toBe(true);
    expect(queryClient.getQueryState(["channels", "s1"])?.isInvalidated).toBe(
      false,
    );
  });

  // Deactivating or reactivating someone takes them off or puts them back
  // on every list of the space's people, and changes its counts.
  it("refetches the space's lists and counts of people", () => {
    const queryClient = new QueryClient();
    const keys = [
      ["members", "s1"],
      ["channel-people", "c1"],
      ["groups", "s1"],
      ["all-channels", "s1"],
      ["spaces", "admin"],
      ["user-profile", "ada"],
    ];
    for (const key of keys) queryClient.setQueryData(key, []);
    queryClient.setQueryData(["groups", "s2"], []);
    queryClient.setQueryData(["spaces"], []);
    receive(queryClient, {
      case: "memberUpdated",
      value: { spaceId: "s1", userId: "ada" },
    });
    for (const key of keys) {
      expect(queryClient.getQueryState(key)?.isInvalidated, String(key)).toBe(
        true,
      );
    }
    expect(queryClient.getQueryState(["groups", "s2"])?.isInvalidated).toBe(
      false,
    );
    expect(queryClient.getQueryState(["spaces"])?.isInvalidated).toBe(false);
  });

  // As a conversation partner who shares no space: no space's lists.
  it("without a space refetches only the person and conversations", () => {
    const queryClient = new QueryClient();
    queryClient.setQueryData(["dms"], []);
    queryClient.setQueryData(["user-profile", "ada"], null);
    queryClient.setQueryData(["channel-people", "c1"], []);
    queryClient.setQueryData(["groups", "s1"], []);
    receive(queryClient, {
      case: "memberUpdated",
      value: { spaceId: "", userId: "ada" },
    });
    expect(queryClient.getQueryState(["dms"])?.isInvalidated).toBe(true);
    expect(
      queryClient.getQueryState(["user-profile", "ada"])?.isInvalidated,
    ).toBe(true);
    expect(
      queryClient.getQueryState(["channel-people", "c1"])?.isInvalidated,
    ).toBe(false);
    expect(queryClient.getQueryState(["groups", "s1"])?.isInvalidated).toBe(
      false,
    );
  });
});

describe("member_removed", () => {
  it("asks for the profile their rows now read the author from", () => {
    const queryClient = new QueryClient();
    queryClient.setQueryData(["user-profile", "bea"], null);
    queryClient.setQueryData(["user-profile", "ada"], null);
    receive(queryClient, {
      case: "memberRemoved",
      value: { spaceId: "s1", userId: "bea" },
    });
    expect(
      queryClient.getQueryState(["user-profile", "bea"])?.isInvalidated,
    ).toBe(true);
    expect(
      queryClient.getQueryState(["user-profile", "ada"])?.isInvalidated,
    ).toBe(false);
  });
});

describe("Ready", () => {
  it("asks every held log for the changes since its seq", async () => {
    const queryClient = new QueryClient();
    // Posted while the socket was down: no event reached the log.
    const held = logOf().seq;
    postOnServer("late", {}, false);
    receive(queryClient, {
      case: "ready",
      value: { userId: "me", presences: [], voiceParticipants: [] },
    });
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(listChanges).toHaveBeenCalledWith(
      expect.objectContaining({ channelId: CHANNEL, sinceSeq: BigInt(held) }),
      { timeoutMs: REQUEST_TIMEOUT_MS },
    );
    expect(logOf().rows.has("late")).toBe(true);
    expect(logOf().seq).toBe(held + 1);
    expect(logOf().needsCatchUp).toBe(false);
  });
});

describe("the active report", () => {
  it("is told when the socket opens and stopped with it", () => {
    vi.stubGlobal("WebSocket", FakeSocket);
    active.opened.mockClear();
    active.stop.mockClear();
    const stop = startRealtime(new QueryClient());
    expect(active.opened).not.toHaveBeenCalled();
    FakeSocket.last?.onopen?.();
    expect(active.opened).toHaveBeenCalledTimes(1);
    stop();
    expect(active.stop).toHaveBeenCalledTimes(1);
  });
});

describe("the time zone report", () => {
  it("goes when the socket opens and stops with it", () => {
    vi.stubGlobal("WebSocket", FakeSocket);
    zoneReport.opened.mockClear();
    zoneReport.stop.mockClear();
    const stop = startRealtime(new QueryClient());
    expect(zoneReport.opened).not.toHaveBeenCalled();
    FakeSocket.last?.onopen?.();
    expect(zoneReport.opened).toHaveBeenCalledTimes(1);
    stop();
    expect(zoneReport.stop).toHaveBeenCalledTimes(1);
  });
});

describe("a closed socket", () => {
  // Starts the client and runs each dial's outcome in turn: "open" and then
  // a close with the code, or a close with no open (a refused handshake).
  // Returns how many times GetMe was asked for again.
  const meAsks = (dials: { open: boolean; code: number }[]) => {
    vi.useFakeTimers();
    vi.stubGlobal("WebSocket", FakeSocket);
    const queryClient = new QueryClient();
    const invalidate = vi.spyOn(queryClient, "invalidateQueries");
    const stop = startRealtime(queryClient);
    for (const dial of dials) {
      const socket = FakeSocket.last;
      if (dial.open) socket?.onopen?.();
      socket?.onclose?.({ code: dial.code });
      vi.runOnlyPendingTimers();
    }
    stop();
    vi.useRealTimers();
    const asks = invalidate.mock.calls.filter(
      ([filters]) => filters?.queryKey?.[0] === "me",
    );
    // Each ask restarts a GetMe already on its way, which may predate
    // the hold.
    for (const [, options] of asks) {
      expect(options).toEqual({ cancelRefetch: true });
    }
    return asks.length;
  };

  it("asks who we are again when held at the email step", () => {
    expect(meAsks([{ open: true, code: 4002 }])).toBe(1);
  });

  it("does not on an ordinary drop of an open socket", () => {
    expect(meAsks([{ open: true, code: 1006 }])).toBe(0);
  });

  it("asks once when a dial is refused before it opens", () => {
    expect(meAsks([{ open: false, code: 1006 }])).toBe(1);
  });

  it("asks once per streak of refused dials", () => {
    expect(
      meAsks([
        { open: false, code: 1006 },
        { open: false, code: 1006 },
        { open: false, code: 1006 },
      ]),
    ).toBe(1);
  });

  it("asks again for a new streak after a socket opened", () => {
    expect(
      meAsks([
        { open: false, code: 1006 },
        { open: true, code: 1006 },
        { open: false, code: 1006 },
      ]),
    ).toBe(2);
  });
});

describe("what a bot may do, on its profile", () => {
  // Whether the event asked again for the bot access on profiles.
  const refreshes = (
    payload: MessageInitShape<typeof ServerEventSchema>["payload"],
  ) => {
    const queryClient = new QueryClient();
    const invalidate = vi.spyOn(queryClient, "invalidateQueries");
    receive(queryClient, payload);
    return invalidate.mock.calls.some(
      ([filters]) =>
        filters?.queryKey?.[0] === BOT_ACCESS_KEY[0] &&
        filters?.queryKey?.[1] === BOT_ACCESS_KEY[1],
    );
  };
  const who = { spaceId: "space-1", userId: "user-1" };

  it("is asked again when a role or a membership changes", () => {
    expect(
      refreshes({
        case: "memberRoleChanged",
        value: { ...who, role: SpaceRole.MEMBER },
      }),
    ).toBe(true);
    expect(refreshes({ case: "memberJoined", value: who })).toBe(true);
    expect(refreshes({ case: "memberRemoved", value: who })).toBe(true);
    expect(
      refreshes({
        case: "channelMemberLeft",
        value: { channelId: "channel-1", userId: "user-1" },
      }),
    ).toBe(true);
  });

  it("is asked again when a channel or a space changes", () => {
    expect(
      refreshes({
        case: "channelUpdated",
        value: { id: "channel-1", spaceId: "space-1", name: "renamed" },
      }),
    ).toBe(true);
    expect(
      refreshes({
        case: "channelDeleted",
        value: { spaceId: "space-1", channelId: "channel-1" },
      }),
    ).toBe(true);
    expect(
      refreshes({ case: "spaceDeleted", value: { spaceId: "space-1" } }),
    ).toBe(true);
  });

  it("sits under the bots, so refreshing them refreshes it", () => {
    expect(BOT_ACCESS_KEY[0]).toBe(botsQuery.queryKey[0]);
  });

  it("is not asked for on an unrelated event", () => {
    expect(
      refreshes({ case: "groupsChanged", value: { spaceId: "space-1" } }),
    ).toBe(false);
  });
});

describe("a silent socket", () => {
  // The client started on fake timers, whose Date.now() they move too.
  const start = () => {
    vi.useFakeTimers();
    vi.stubGlobal("WebSocket", FakeSocket);
    FakeSocket.all = [];
    const queryClient = new QueryClient();
    const invalidate = vi.spyOn(queryClient, "invalidateQueries");
    const stop = startRealtime(queryClient);
    return { stop, invalidate };
  };
  const open = (socket = FakeSocket.all.at(-1)) => {
    if (!socket) throw new Error("no socket");
    socket.readyState = FakeSocket.OPEN;
    socket.onopen?.();
    return socket;
  };
  const ping = (socket: FakeSocket) => {
    const frame = toBinary(
      ServerEventSchema,
      create(ServerEventSchema, { payload: { case: "ping", value: {} } }),
    );
    socket.onmessage?.({ data: frame.slice().buffer });
  };
  // The voice reports a socket was sent.
  const voiceReports = (socket: FakeSocket) =>
    socket.sent
      .map((data) => fromBinary(ClientEventSchema, data).payload)
      .filter((payload) => payload.case === "voiceState");
  const status = () => useConnectionStore.getState().status;

  afterEach(() => {
    vi.useRealTimers();
    useVoiceStore.setState({ connection: null });
    useConnectionStore.setState({ online: new Set() });
  });

  it("is given up after 25 s and replaced once, at once", () => {
    const { stop } = start();
    const first = open();
    useConnectionStore.getState().setOnline(["ada"]);
    vi.advanceTimersByTime(24_000);
    expect(FakeSocket.all).toHaveLength(1);
    vi.advanceTimersByTime(1_000);
    // Detached first, so its close, whenever it comes, reaches nothing.
    expect(first.closed).toBe(true);
    expect(first.onclose).toBeNull();
    expect(first.onmessage).toBeNull();
    expect(status()).toBe("reconnecting");
    expect(useConnectionStore.getState().online.size).toBe(0);
    // No backoff for a socket that was open. (A timer set for 0 ms
    // inside another runs a fake millisecond later.)
    vi.advanceTimersByTime(1);
    expect(FakeSocket.all).toHaveLength(2);
    open(FakeSocket.all[1]);
    expect(status()).toBe("connected");
    vi.advanceTimersByTime(20_000);
    expect(FakeSocket.all).toHaveLength(2);
    stop();
  });

  it("stays while frames arrive", () => {
    const { stop } = start();
    const socket = open();
    for (let i = 0; i < 12; i++) {
      vi.advanceTimersByTime(10_000);
      ping(socket);
    }
    expect(FakeSocket.all).toHaveLength(1);
    expect(socket.closed).toBe(false);
    expect(status()).toBe("connected");
    stop();
  });

  it("is replaced at the first check after the clock jumps, as after sleep", () => {
    const { stop } = start();
    open();
    vi.advanceTimersByTime(3_000);
    // Asleep for a minute: the clock moved, no timer ran.
    vi.setSystemTime(Date.now() + 60_000);
    expect(FakeSocket.all).toHaveLength(1);
    vi.advanceTimersByTime(2_001);
    expect(FakeSocket.all).toHaveLength(2);
    stop();
  });

  it("does not let its late close open another or break the new one", () => {
    const { stop } = start();
    const first = open();
    vi.advanceTimersByTime(25_001);
    const second = open(FakeSocket.all[1]);
    // The browser fires close at last, to whatever still listens.
    first.onclose?.({ code: 1006 });
    for (let i = 0; i < 6; i++) {
      vi.advanceTimersByTime(10_000);
      ping(second);
    }
    expect(FakeSocket.all).toHaveLength(2);
    expect(status()).toBe("connected");
    // The new socket is still the one events go out on.
    second.sent = [];
    expect(sendClientEvent({ payload: { case: "active", value: {} } })).toBe(
      true,
    );
    expect(second.sent).toHaveLength(1);
    stop();
  });

  it("is followed by a fresh voice report on the new socket", () => {
    const { stop } = start();
    useVoiceStore.setState({
      connection: { spaceId: "s1", channelId: "v1", status: "connected" },
    });
    open();
    vi.advanceTimersByTime(25_001);
    const second = open(FakeSocket.all[1]);
    const reports = voiceReports(second);
    expect(reports).toHaveLength(1);
    expect(reports[0]?.value).toMatchObject({ channelId: "v1" });
    stop();
  });

  it("counts its replacement as a reconnect, which reports voice", () => {
    const { stop } = start();
    const first = open();
    expect(voiceReports(first)).toHaveLength(0);
    vi.advanceTimersByTime(25_001);
    expect(voiceReports(open(FakeSocket.all[1]))).toHaveLength(1);
    stop();
  });

  it("is a dial that never opens, retried after the backoff", () => {
    const { stop, invalidate } = start();
    vi.advanceTimersByTime(25_000);
    expect(FakeSocket.all[0]?.closed).toBe(true);
    expect(FakeSocket.all).toHaveLength(1);
    vi.advanceTimersByTime(1_000);
    expect(FakeSocket.all).toHaveLength(2);
    // The second hangs too, and waits longer.
    vi.advanceTimersByTime(30_000);
    expect(FakeSocket.all).toHaveLength(2);
    vi.advanceTimersByTime(2_000);
    expect(FakeSocket.all).toHaveLength(3);
    // As for any dial refused before it opens: who we are is asked once
    // per streak.
    const meAsks = invalidate.mock.calls.filter(
      ([filters]) => filters?.queryKey?.[0] === "me",
    );
    expect(meAsks).toHaveLength(1);
    stop();
  });

  it("leaves the wait after a revoked close alone", async () => {
    const { stop } = start();
    let answer: () => void = () => {};
    getMe.mockReturnValue(
      new Promise<void>((resolve) => {
        answer = resolve;
      }),
    );
    open().onclose?.({ code: 4001 });
    await vi.advanceTimersByTimeAsync(60_000);
    expect(FakeSocket.all).toHaveLength(1);
    // Still signed in, on a newer session: reconnect now.
    answer();
    await vi.advanceTimersByTimeAsync(0);
    expect(FakeSocket.all).toHaveLength(2);
    getMe.mockReset();
    stop();
  });

  it("leaves nothing running once stopped", () => {
    const { stop } = start();
    vi.advanceTimersByTime(25_000);
    // A redial is waiting out its backoff.
    expect(FakeSocket.all[0]?.closed).toBe(true);
    stop();
    expect(vi.getTimerCount()).toBe(0);
    vi.advanceTimersByTime(60_000);
    expect(FakeSocket.all).toHaveLength(1);
  });
});
