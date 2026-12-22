import { QueryClient, QueryObserver } from "@tanstack/react-query";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Channel } from "../gen/stoop/chat/v1/channel_pb";
import type { DirectMessage } from "../gen/stoop/chat/v1/chat_pb";
import { directMessagesQuery } from "./dms";
import { channelsQuery } from "./queries";
import { HOLD_MS } from "./readLedger";
import { leftPlace, readOut, shownRead } from "./shownRead";

// The server's lists, as the corrections ask for them.
const { listChannels, listDirectMessages, listSpaces } = vi.hoisted(() => ({
  listChannels: vi.fn(),
  listDirectMessages: vi.fn(),
  listSpaces: vi.fn(),
}));
vi.mock("./clients", () => ({
  chatClient: { listChannels, listDirectMessages, listSpaces },
  authClient: {},
  voiceClient: {},
}));

const channel = (
  id: string,
  lastReadMessageId: string,
  unreadCount: number,
): Channel =>
  ({
    id,
    spaceId: "s1",
    lastMessageId: "m5",
    lastReadMessageId,
    unreadCount,
  }) as Channel;

const settled = () => vi.advanceTimersByTimeAsync(0);

// A list on screen: only a watched query is fetched again.
async function watched(
  queryClient: QueryClient,
  options: Parameters<QueryClient["fetchQuery"]>[0],
) {
  await queryClient.fetchQuery(options);
  new QueryObserver(queryClient, options).subscribe(() => {});
}

describe("setting a place right from the server", () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  // The arrival m5 shown read moved the marker onto it; the read never
  // went. The server's answer takes it back, unread.
  it("takes a space channel's marker back as the server has it", async () => {
    const queryClient = new QueryClient();
    listChannels.mockResolvedValue({ channels: [channel("c1", "m5", 0)] });
    await watched(queryClient, channelsQuery("s1"));
    shownRead(queryClient, { spaceId: "s1", channelId: "c1" }, "m5");
    listChannels.mockResolvedValue({ channels: [channel("c1", "m4", 1)] });
    leftPlace({ spaceId: "s1", channelId: "c1" });
    await settled();
    const [after] =
      queryClient.getQueryData<Channel[]>(["channels", "s1"]) ?? [];
    expect(after?.lastReadMessageId).toBe("m4");
    expect(after?.unreadCount).toBe(1);
  });

  it("waits for a read out before asking", async () => {
    const queryClient = new QueryClient();
    listChannels.mockResolvedValue({ channels: [channel("c2", "m5", 0)] });
    await watched(queryClient, channelsQuery("s1"));
    const asked = listChannels.mock.calls.length;
    const place = { spaceId: "s1", channelId: "c2" };
    shownRead(queryClient, place, "m5");
    let fail = () => {};
    const read = readOut(
      place,
      "m4",
      new Promise<void>((_resolve, reject) => {
        fail = () => reject(new Error("offline"));
      }),
    ).catch(() => {});
    await vi.advanceTimersByTimeAsync(HOLD_MS);
    expect(listChannels.mock.calls.length, "nothing while out").toBe(asked);
    fail();
    await read;
    await settled();
    expect(listChannels.mock.calls.length).toBe(asked + 1);
  });

  // Muted, a channel is never bold and counts nothing: nothing shown
  // there needs the server's word, so nothing is asked.
  it("asks nothing for a muted channel's timeline", async () => {
    const queryClient = new QueryClient();
    const muted = { ...channel("c3", "m5", 0), muted: true };
    listChannels.mockResolvedValue({ channels: [muted] });
    await watched(queryClient, channelsQuery("s1"));
    const asked = listChannels.mock.calls.length;
    shownRead(queryClient, { spaceId: "s1", channelId: "c3" }, "m5");
    await vi.advanceTimersByTimeAsync(HOLD_MS);
    expect(listChannels.mock.calls.length, "the timeline").toBe(asked);
    // A thread there still has its line, and the channel's lists are
    // what its correction asks for.
    shownRead(
      queryClient,
      { spaceId: "s1", channelId: "c3", rootId: "m1" },
      "m6",
    );
    await vi.advanceTimersByTimeAsync(HOLD_MS);
    expect(listChannels.mock.calls.length, "a thread").toBe(asked + 1);
  });

  // A conversation's count is held while the arrival is expected, and the
  // server's answer is taken once the place is given up on.
  it("lets a conversation's held count go to the server's", async () => {
    const queryClient = new QueryClient();
    const dm = (unreadCount: number) =>
      ({
        channel: { id: "d1", spaceId: "", unreadCount },
        participants: [],
      }) as unknown as DirectMessage;
    listDirectMessages.mockResolvedValue({ directMessages: [dm(0)] });
    await watched(queryClient, directMessagesQuery(queryClient));
    shownRead(queryClient, { spaceId: "", channelId: "d1" }, "m5");
    listDirectMessages.mockResolvedValue({ directMessages: [dm(1)] });
    const count = async () =>
      (
        await queryClient.fetchQuery({
          ...directMessagesQuery(queryClient),
          staleTime: 0,
        })
      )[0]?.channel?.unreadCount;
    expect(await count(), "held").toBe(0);
    await vi.advanceTimersByTimeAsync(HOLD_MS);
    expect(
      queryClient.getQueryData<DirectMessage[]>(["dms"])?.[0]?.channel
        ?.unreadCount,
      "the server's, unread",
    ).toBe(1);
  });
});
