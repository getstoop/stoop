import { create, type MessageInitShape, toBinary } from "@bufbuild/protobuf";
import { QueryClient, QueryObserver } from "@tanstack/react-query";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Channel } from "../gen/stoop/chat/v1/channel_pb";
import type { DirectMessage } from "../gen/stoop/chat/v1/chat_pb";
import { ServerEventSchema } from "../gen/stoop/realtime/v1/realtime_pb";
import { useConnectionStore } from "../stores/connection";
import { openChannel } from "./channelLog";
import {
  CHANNEL,
  id,
  logOf,
  postOnServer,
  resetServer,
  server,
} from "./channelLogTestServer";
import { linkedMessageKey } from "./queries";
import { startRealtime } from "./ws";

// The RPC clients and the page's origin are not there in node; these
// tests never reach them beyond the channel log's pages.
const { listMessages, listChanges } = vi.hoisted(() => ({
  listMessages: vi.fn(),
  listChanges: vi.fn(),
}));
vi.mock("./clients", () => ({
  chatClient: { listMessages, listChanges },
  authClient: {},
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
  static last: FakeSocket | undefined;
  binaryType = "";
  readyState = 0;
  onopen: (() => void) | null = null;
  onmessage: ((event: { data: ArrayBuffer }) => void) | null = null;
  onclose: (() => void) | null = null;
  constructor() {
    FakeSocket.last = this;
  }
  close() {}
  send() {}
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
  // Ada's conversation, its preview showing message 03.
  const loaded = () => {
    const queryClient = new QueryClient();
    queryClient.setQueryData(
      ["dms"],
      [
        {
          channel: { id: "d1", lastMessageId: "03", unreadCount: 0 },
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

  afterEach(() => useConnectionStore.setState({ activeChannelId: null }));

  it("refetches the DM list for the row's preview", () => {
    const queryClient = loaded();
    arrives(queryClient);
    expect(asked(queryClient)).toBe(true);
  });

  it("waits for the read when it is read as it lands", () => {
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

// A message shown read as it lands is ahead of the server until the read
// is told. The read may be told by ChannelRead alone (this tab's own
// call failed after the server took it, or another tab read it), which
// changes nothing here; a list fetched in between still answers unread.
describe("a read told for a message shown read as it landed", () => {
  afterEach(() => useConnectionStore.setState({ activeChannelId: null }));

  it("asks again for a channel list that is out", async () => {
    vi.stubGlobal("document", {
      visibilityState: "visible",
      hasFocus: () => true,
    });
    useConnectionStore.setState({ activeChannelId: "porch" });
    const queryClient = new QueryClient();
    const queryFn = vi.fn(() => new Promise<Channel[]>(() => {}));
    queryClient.setQueryData(
      ["channels", "s1"],
      [{ id: "porch", lastMessageId: "03", lastReadMessageId: "03" }],
    );
    new QueryObserver(queryClient, {
      queryKey: ["channels", "s1"],
      queryFn,
      staleTime: Number.POSITIVE_INFINITY,
    }).subscribe(() => {});
    const settle = async () => {
      for (let turn = 0; turn < 10; turn++) await Promise.resolve();
    };

    receive(queryClient, {
      case: "messageCreated",
      value: {
        id: "05",
        channelId: "porch",
        spaceId: "s1",
        author: { id: "ada" },
      },
    });
    void queryClient.refetchQueries({ queryKey: ["channels", "s1"] });
    await settle();
    expect(queryFn, "read as it landed: nothing asked").toHaveBeenCalledTimes(
      1,
    );

    receive(queryClient, {
      case: "channelRead",
      value: { spaceId: "s1", channelId: "porch", lastReadMessageId: "05" },
    });
    await settle();
    expect(queryFn).toHaveBeenCalledTimes(2);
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
