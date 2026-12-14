import { create, type MessageInitShape, toBinary } from "@bufbuild/protobuf";
import { QueryClient } from "@tanstack/react-query";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { DirectMessage } from "../gen/stoop/chat/v1/chat_pb";
import { SpaceRole } from "../gen/stoop/chat/v1/space_pb";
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
import { BOT_ACCESS_KEY, botsQuery, linkedMessageKey } from "./queries";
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
  onclose: ((event: { code: number }) => void) | null = null;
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
