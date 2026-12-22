import {
  create,
  fromBinary,
  type MessageInitShape,
  toBinary,
} from "@bufbuild/protobuf";
import { QueryClient } from "@tanstack/react-query";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { emptyLog } from "../core/channelLog";
import { ActivityKind } from "../gen/stoop/chat/v1/activity_pb";
import type { DirectMessage } from "../gen/stoop/chat/v1/chat_pb";
import { SpaceRole } from "../gen/stoop/chat/v1/space_pb";
import {
  ClientEventSchema,
  ServerEventSchema,
} from "../gen/stoop/realtime/v1/realtime_pb";
import { useConnectionStore } from "../stores/connection";
import { useSidePanelStore } from "../stores/sidePanel";
import { useVoiceStore } from "../stores/voice";
import { ACTIVITY_REFETCH_MS } from "./activity";
import {
  forget,
  openChannel,
  openThread,
  setAtBottom,
  useChannelLogStore,
} from "./channelLog";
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
import { BOT_ACCESS_KEY, botsQuery, linkedMessageKey } from "./queries";
import { leftPlace, readOut } from "./shownRead";
import { sendClientEvent, startRealtime } from "./ws";

// The RPC clients and the page's origin are not there in node; these
// tests never reach them beyond the channel log's pages.
const { listMessages, listChanges, getMe, listDirectMessages } = vi.hoisted(
  () => ({
    listMessages: vi.fn(),
    listChanges: vi.fn(),
    getMe: vi.fn(),
    listDirectMessages: vi.fn(),
  }),
);
vi.mock("./clients", () => ({
  chatClient: { listMessages, listChanges, listDirectMessages },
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
// The thread line's lookup, to see what asks it (threads.test.ts covers
// the lookup itself).
const { askAtYou } = vi.hoisted(() => ({ askAtYou: vi.fn() }));
vi.mock("./threads", async (importOriginal) => ({
  ...(await importOriginal<typeof import("./threads")>()),
  askAtYou,
}));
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

describe("a message in a conversation", () => {
  // Ada's conversation, its preview showing message 03, two items unread.
  const loaded = () => {
    const queryClient = new QueryClient();
    queryClient.setQueryData(
      ["dms"],
      [
        {
          channel: {
            id: "d1",
            spaceId: "",
            lastMessageId: "03",
            lastReadMessageId: "01",
            unreadCount: 2,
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
      value: { id: "05", channelId: "d1", spaceId: "", author: { id: "ada" } },
    });
  const asked = (queryClient: QueryClient) =>
    queryClient.getQueryState(["dms"])?.isInvalidated;
  const held = (queryClient: QueryClient) =>
    queryClient.getQueryData<DirectMessage[]>(["dms"])?.[0]?.channel;

  beforeEach(() => vi.useFakeTimers());
  afterEach(() => {
    vi.runOnlyPendingTimers();
    vi.useRealTimers();
    useConnectionStore.setState({ activeChannelId: null });
    forget("d1");
  });
  // The conversation open with its list landed: at its bottom or not.
  const shown = (atBottom: boolean) => {
    vi.stubGlobal("document", {
      visibilityState: "visible",
      hasFocus: () => true,
    });
    useConnectionStore.setState({ activeChannelId: "d1" });
    useChannelLogStore.setState((state) => ({
      logs: {
        ...state.logs,
        d1: {
          ...emptyLog("d1"),
          channel: { ...emptyLog("d1").channel, hasNewer: false },
        },
      },
    }));
    setAtBottom({ channelId: "d1" }, atBottom, {});
  };

  it("refetches the DM list for the row's preview", () => {
    const queryClient = loaded();
    arrives(queryClient);
    expect(asked(queryClient)).toBe(true);
  });

  // The count is the reader's items there, which the server counts.
  it("moves no count, only the newest message", () => {
    const queryClient = loaded();
    arrives(queryClient);
    expect(held(queryClient)).toMatchObject({
      lastMessageId: "05",
      lastReadMessageId: "01",
      unreadCount: 2,
    });
  });

  it("waits for the read when it is read as it lands", () => {
    shown(true);
    const queryClient = loaded();
    arrives(queryClient);
    // The list could answer from before the read.
    expect(asked(queryClient)).toBe(false);
    expect(held(queryClient)).toMatchObject({
      lastReadMessageId: "05",
      unreadCount: 2,
    });
    receive(queryClient, {
      case: "channelRead",
      value: { spaceId: "", channelId: "d1", lastReadMessageId: "05" },
    });
    expect(asked(queryClient)).toBe(true);
  });

  // Scrolled up: the message is counted on the pill, not brought into
  // view, so it is not read as it lands and nothing holds the count.
  it("counts it unread while the open conversation is scrolled up", () => {
    shown(false);
    const queryClient = loaded();
    arrives(queryClient);
    expect(held(queryClient)).toMatchObject({ lastReadMessageId: "01" });
    expect(asked(queryClient)).toBe(true);
  });

  // Caught up or not, a read's count is the server's to say.
  it("takes a read's marker and asks for the count at once, zeroing nothing", () => {
    const queryClient = loaded();
    receive(queryClient, {
      case: "channelRead",
      value: { spaceId: "", channelId: "d1", lastReadMessageId: "03" },
    });
    expect(held(queryClient)).toMatchObject({
      lastReadMessageId: "03",
      unreadCount: 2,
    });
    // At once: the reader is looking at the number a read lowers.
    expect(asked(queryClient)).toBe(true);
  });
});

describe("a space channel's read", () => {
  // Five shown read as they landed in a burst; the first read's
  // ChannelRead comes back while the last one's is still out.
  it("never takes the marker back to an earlier read's", () => {
    const queryClient = new QueryClient();
    queryClient.setQueryData(
      ["channels", "s1"],
      [
        {
          id: "c1",
          spaceId: "s1",
          lastMessageId: "05",
          lastReadMessageId: "05",
          unreadCount: 0,
        },
      ],
    );
    const asks = vi.spyOn(queryClient, "invalidateQueries");
    receive(queryClient, {
      case: "channelRead",
      value: { spaceId: "s1", channelId: "c1", lastReadMessageId: "01" },
    });
    expect(
      queryClient.getQueryData<{ lastReadMessageId: string }[]>([
        "channels",
        "s1",
      ])?.[0]?.lastReadMessageId,
    ).toBe("05");
    expect(
      asks.mock.calls.some(
        ([filters]) =>
          filters?.queryKey?.[0] === "channels" && filters.exact === true,
      ),
      "nothing behind it to ask about",
    ).toBe(false);
  });
});

describe("a conversation's count", () => {
  type Payload = MessageInitShape<typeof ServerEventSchema>["payload"];
  const loaded = () => {
    const queryClient = new QueryClient();
    queryClient.setQueryData(["dms"], []);
    queryClient.setQueryData(["channels", "s1"], []);
    const asks = vi.spyOn(queryClient, "invalidateQueries");
    const dmsAsks = () =>
      asks.mock.calls.filter(([filters]) => filters?.queryKey?.[0] === "dms")
        .length;
    return { queryClient, dmsAsks };
  };
  const item = (spaceId: string, over: Record<string, unknown> = {}) => ({
    case: "activityItemCreated" as const,
    value: {
      item: {
        id: "i1",
        kind: ActivityKind.THREAD_REPLY,
        spaceId,
        channelId: spaceId ? "c1" : "d1",
        messageId: "m1",
        ...over,
      },
    },
  });

  beforeEach(() => {
    vi.useFakeTimers();
    askAtYou.mockClear();
  });
  afterEach(() => {
    vi.runOnlyPendingTimers();
    vi.useRealTimers();
  });

  const conversation: [string, Payload][] = [
    ["an item there", item("")],
    ["Activity read", { case: "activityRead", value: {} }],
    [
      "a thread there read",
      {
        case: "threadRead",
        value: { spaceId: "", channelId: "d1", rootMessageId: "r1" },
      },
    ],
    [
      "the conversation read",
      {
        case: "channelRead",
        value: { spaceId: "", channelId: "d1", lastReadMessageId: "m1" },
      },
    ],
    [
      "the conversation muted",
      { case: "channelMuted", value: { spaceId: "", channelId: "d1" } },
    ],
    [
      "a thread there muted",
      {
        case: "threadMuted",
        value: { spaceId: "", channelId: "d1", rootMessageId: "r1" },
      },
    ],
    [
      "a message there deleted",
      {
        case: "messageDeleted",
        value: { spaceId: "", channelId: "d1", messageId: "m1" },
      },
    ],
    [
      "a root there left as a placeholder",
      {
        case: "messageUpdated",
        value: { spaceId: "", channelId: "d1", id: "r1", deleted: true },
      },
    ],
  ];
  for (const [what, payload] of conversation) {
    const read =
      payload?.case === "channelRead" || payload?.case === "threadRead";
    it(`is asked for ${read ? "at once" : "once the events pause"}: ${what}`, () => {
      const { queryClient, dmsAsks } = loaded();
      receive(queryClient, payload);
      if (read) {
        expect(dmsAsks()).toBe(1);
        return;
      }
      receive(queryClient, payload);
      receive(queryClient, payload);
      expect(dmsAsks()).toBe(0);
      vi.advanceTimersByTime(ACTIVITY_REFETCH_MS);
      expect(dmsAsks()).toBe(1);
    });
  }

  const space: [string, Payload][] = [
    ["an item there", item("s1")],
    [
      "a thread there read",
      {
        case: "threadRead",
        value: { spaceId: "s1", channelId: "c1", rootMessageId: "r1" },
      },
    ],
    [
      "the channel read",
      {
        case: "channelRead",
        value: { spaceId: "s1", channelId: "c1", lastReadMessageId: "m1" },
      },
    ],
    [
      "the channel muted",
      { case: "channelMuted", value: { spaceId: "s1", channelId: "c1" } },
    ],
    [
      "a thread there muted",
      {
        case: "threadMuted",
        value: { spaceId: "s1", channelId: "c1", rootMessageId: "r1" },
      },
    ],
    [
      "a message there deleted",
      {
        case: "messageDeleted",
        value: { spaceId: "s1", channelId: "c1", messageId: "m1" },
      },
    ],
  ];
  for (const [what, payload] of space) {
    it(`is not asked for on a space's event: ${what}`, () => {
      const { queryClient, dmsAsks } = loaded();
      receive(queryClient, payload);
      vi.advanceTimersByTime(ACTIVITY_REFETCH_MS * 10);
      expect(dmsAsks()).toBe(0);
    });
  }

  // Read as it lands (api/landsRead.ts), a conversation's count holds
  // until the read does (api/shownRead.ts): an answer meanwhile,
  // whoever asked, may count the arrival unread.
  describe("for a message read as it lands", () => {
    const attention = () =>
      vi.stubGlobal("document", {
        visibilityState: "visible",
        hasFocus: () => true,
      });
    // The list showing the view at its bottom, following its newest row
    // (channelLogStore followsNewest): only then is an arrival read.
    const following = (rootId?: string) =>
      setAtBottom({ channelId: CHANNEL, rootId }, true, {});
    // The conversation held at 2; the server says `count`.
    const holding = (count: number) => {
      const queryClient = new QueryClient();
      queryClient.setQueryData(
        ["dms"],
        [
          {
            channel: { id: CHANNEL, spaceId: "", unreadCount: 2 },
            participants: [],
          } as unknown as DirectMessage,
        ],
      );
      answers(count);
      return queryClient;
    };
    const answers = (count: number) =>
      listDirectMessages.mockResolvedValue({
        directMessages: [
          { channel: { id: CHANNEL, spaceId: "", unreadCount: count } },
        ],
      });
    const fetched = async (queryClient: QueryClient) =>
      (await queryClient.fetchQuery(directMessagesQuery(queryClient)))[0]
        ?.channel?.unreadCount;
    const lands = (
      queryClient: QueryClient,
      messageId: string,
      init: Record<string, unknown> = {},
    ) =>
      receive(queryClient, {
        case: "messageCreated",
        value: {
          ...postOnServer(messageId, init, false),
          spaceId: "",
        },
      });
    afterEach(() => {
      useConnectionStore.setState({ activeChannelId: null });
      useSidePanelStore.setState({ open: null });
    });

    it("keeps the count through the timeline's read, then takes the server's", async () => {
      attention();
      following();
      useConnectionStore.setState({ activeChannelId: CHANNEL });
      const queryClient = holding(3);
      lands(queryClient, id(460));
      expect(await fetched(queryClient)).toBe(2);
      answers(2);
      receive(queryClient, {
        case: "channelRead",
        value: { spaceId: "", channelId: CHANNEL, lastReadMessageId: id(460) },
      });
      answers(4);
      expect(await fetched(queryClient)).toBe(4);
    });

    it("keeps the count through the open thread's read", async () => {
      attention();
      await openThread(CHANNEL, id(390));
      following(id(390));
      useSidePanelStore.setState({
        open: { kind: "thread", params: { rootId: id(390) } },
      });
      const queryClient = holding(3);
      lands(queryClient, id(461), { threadRootId: id(390), inChannel: false });
      expect(await fetched(queryClient)).toBe(2);
      receive(queryClient, {
        case: "threadRead",
        value: {
          spaceId: "",
          channelId: CHANNEL,
          rootMessageId: id(390),
          lastReadMessageId: id(461),
        },
      });
      expect(await fetched(queryClient)).toBe(3);
    });

    it("lets go after a while if no read comes", async () => {
      attention();
      following();
      useConnectionStore.setState({ activeChannelId: CHANNEL });
      const queryClient = holding(3);
      lands(queryClient, id(462));
      expect(await fetched(queryClient)).toBe(2);
      vi.advanceTimersByTime(5_000);
      expect(await fetched(queryClient)).toBe(3);
    });

    // A burst: the ChannelRead of the first read lands while a later
    // arrival waits on its own. The hold answers to the read that covers
    // the newest arrival shown read.
    it("keeps the count through an earlier read's ChannelRead", async () => {
      attention();
      following();
      useConnectionStore.setState({ activeChannelId: CHANNEL });
      const queryClient = holding(3);
      lands(queryClient, id(470));
      lands(queryClient, id(471));
      receive(queryClient, {
        case: "channelRead",
        value: { spaceId: "", channelId: CHANNEL, lastReadMessageId: id(470) },
      });
      expect(await fetched(queryClient)).toBe(2);
      receive(queryClient, {
        case: "channelRead",
        value: { spaceId: "", channelId: CHANNEL, lastReadMessageId: id(471) },
      });
      expect(await fetched(queryClient)).toBe(3);
    });

    it("keeps a thread's count through an earlier reply's ThreadRead", async () => {
      attention();
      useSidePanelStore.setState({
        open: { kind: "thread", params: { rootId: id(390) } },
      });
      await openThread(CHANNEL, id(390));
      following(id(390));
      const queryClient = holding(3);
      const reply = { threadRootId: id(390), inChannel: false };
      lands(queryClient, id(472), reply);
      lands(queryClient, id(473), reply);
      const read = (marker: string) =>
        receive(queryClient, {
          case: "threadRead",
          value: {
            spaceId: "",
            channelId: CHANNEL,
            rootMessageId: id(390),
            lastReadMessageId: marker,
          },
        });
      read(id(472));
      expect(await fetched(queryClient)).toBe(2);
      read(id(473));
      expect(await fetched(queryClient)).toBe(3);
    });

    // The page leaving lets go only of a hold no read sent covers: a tall
    // arrival takes the list off its end before the read goes, and a read
    // out answers for itself.
    it("lets go on leaving only when no read covering it went out", async () => {
      attention();
      following();
      useConnectionStore.setState({ activeChannelId: CHANNEL });
      const queryClient = holding(3);
      const place = { spaceId: "", channelId: CHANNEL };
      lands(queryClient, id(474));
      let answer = () => {};
      const read = readOut(
        place,
        id(474),
        new Promise<void>((resolve) => {
          answer = resolve;
        }),
      );
      leftPlace(place);
      expect(await fetched(queryClient)).toBe(2);
      answer();
      await read;
      lands(queryClient, id(475));
      leftPlace(place);
      expect(await fetched(queryClient)).toBe(3);
    });

    // The timeline's ChannelRead answers for the timeline, not for a
    // thread there that is still waiting on its own read.
    it("keeps a thread's hold through the timeline's ChannelRead", async () => {
      attention();
      useSidePanelStore.setState({
        open: { kind: "thread", params: { rootId: id(390) } },
      });
      await openThread(CHANNEL, id(390));
      following(id(390));
      const queryClient = holding(3);
      lands(queryClient, id(477), { threadRootId: id(390), inChannel: false });
      receive(queryClient, {
        case: "channelRead",
        value: { spaceId: "", channelId: CHANNEL, lastReadMessageId: id(477) },
      });
      expect(await fetched(queryClient)).toBe(2);
      receive(queryClient, {
        case: "threadRead",
        value: {
          spaceId: "",
          channelId: CHANNEL,
          rootMessageId: id(390),
          lastReadMessageId: id(477),
        },
      });
      expect(await fetched(queryClient)).toBe(3);
    });

    // Scrolled up, the arrival is counted on the pill, not read: nothing
    // holds the count.
    it("takes the server's count while the open list is scrolled up", async () => {
      attention();
      setAtBottom({ channelId: CHANNEL }, false, {});
      useConnectionStore.setState({ activeChannelId: CHANNEL });
      const queryClient = holding(3);
      lands(queryClient, id(465));
      expect(await fetched(queryClient)).toBe(3);
    });

    it("takes the server's count for a message not on screen", async () => {
      attention();
      useConnectionStore.setState({ activeChannelId: "elsewhere" });
      const queryClient = holding(3);
      lands(queryClient, id(463));
      expect(await fetched(queryClient)).toBe(3);
    });

    it("takes the server's count without the window's attention", async () => {
      vi.stubGlobal("document", {
        visibilityState: "hidden",
        hasFocus: () => false,
      });
      useConnectionStore.setState({ activeChannelId: CHANNEL });
      const queryClient = holding(3);
      lands(queryClient, id(464));
      expect(await fetched(queryClient)).toBe(3);
    });
  });

  // The reader is looking at the number a read lowers.
  it("is asked for at once on a conversation's read", () => {
    const { queryClient, dmsAsks } = loaded();
    receive(queryClient, item(""));
    receive(queryClient, {
      case: "threadRead",
      value: { spaceId: "", channelId: "d1", rootMessageId: "r1" },
    });
    expect(dmsAsks()).toBe(1);
    receive(queryClient, {
      case: "channelRead",
      value: { spaceId: "", channelId: "d1", lastReadMessageId: "m1" },
    });
    expect(dmsAsks()).toBe(2);
    // The item's wait went with the first: nothing more after it.
    vi.advanceTimersByTime(ACTIVITY_REFETCH_MS * 10);
    expect(dmsAsks()).toBe(2);
  });

  // A person report has no space and no channel: no conversation's.
  it("is not asked for on an item with no channel", () => {
    const { queryClient, dmsAsks } = loaded();
    receive(
      queryClient,
      item("", {
        kind: ActivityKind.USER_REPORT,
        channelId: "",
        messageId: "",
      }),
    );
    vi.advanceTimersByTime(ACTIVITY_REFETCH_MS);
    expect(dmsAsks()).toBe(0);
  });

  // Who is in a conversation's threads is the server's rule, and any
  // unread item there is at the reader: the line asks the server.
  it("has the line ask the server on any item in a conversation's thread", () => {
    const { queryClient } = loaded();
    receive(
      queryClient,
      item("", { kind: ActivityKind.THREAD_REPLY, threadRootId: "r1" }),
    );
    expect(askAtYou).toHaveBeenCalledWith("d1", "r1");
  });

  it("leaves a space's line to its own rule", () => {
    const { queryClient } = loaded();
    receive(
      queryClient,
      item("s1", { kind: ActivityKind.THREAD_REPLY, threadRootId: "r1" }),
    );
    expect(askAtYou).not.toHaveBeenCalled();
    receive(
      queryClient,
      item("s1", { kind: ActivityKind.MENTION, threadRootId: "r1" }),
    );
    expect(askAtYou).toHaveBeenCalledWith("c1", "r1");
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
