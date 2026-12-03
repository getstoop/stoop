import { QueryClient, QueryObserver } from "@tanstack/react-query";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { Channel } from "../gen/stoop/chat/v1/channel_pb";
import type { DirectMessage } from "../gen/stoop/chat/v1/chat_pb";
import type { Space } from "../gen/stoop/chat/v1/space_pb";
import {
  isAlerting,
  markChannelRead,
  noteReadOnArrival,
  patchChannel,
  recomputeSpaceUnread,
  setSpaceUnread,
  wasReadOnArrival,
} from "./unreads";

// This module reaches ./dms → ./clients, which builds its transport from
// location.origin at import time; the node environment has no location.
vi.hoisted(() => {
  (globalThis as { location?: unknown }).location = new URL(
    "http://localhost/",
  );
});

// The server's answer to MarkChannelRead; the tests say when it lands.
const { markRead } = vi.hoisted(() => ({ markRead: vi.fn() }));
vi.mock("./clients", () => ({ chatClient: { markChannelRead: markRead } }));

beforeEach(() => markRead.mockReset().mockResolvedValue({}));

// A mounted list whose fetches answer by hand, in the order they were
// asked.
function mounted<Row>(qc: QueryClient, queryKey: string[]) {
  const answers: ((rows: Row[]) => void)[] = [];
  const queryFn = vi.fn(
    () => new Promise<Row[]>((resolve) => answers.push(resolve)),
  );
  const observer = new QueryObserver(qc, { queryKey, queryFn });
  observer.subscribe(() => {});
  const settle = async () => {
    for (let turn = 0; turn < 10; turn++) await Promise.resolve();
  };
  // Lands the fetch asked `index`th, then lets the cache take it.
  const answer = async (index: number, rows: Row[]) => {
    answers[index]?.(rows);
    await settle();
  };
  // What a page mounting the list does: asks for it again.
  const fetchAgain = async () => {
    void qc.refetchQueries({ queryKey, exact: true });
    await settle();
  };
  return { queryFn, answer, fetchAgain, settle };
}

const channel = (
  id: string,
  lastMessageId = "",
  lastReadMessageId = "",
  muted = false,
): Channel =>
  ({ id, lastMessageId, lastReadMessageId, muted, unreadCount: 0 }) as Channel;

const dm = (c: Channel): DirectMessage =>
  ({ channel: c, participants: [] }) as unknown as DirectMessage;

const space = (id: string, muted = false, hasUnread = false): Space =>
  ({ id, muted, hasUnread }) as Space;

describe("isAlerting", () => {
  const unread = channel("general", "02", "01");

  it("alerts on an unread channel with nothing muted", () => {
    const qc = new QueryClient();
    qc.setQueryData(["channels", "s1"], [unread]);
    qc.setQueryData(["spaces"], [space("s1")]);
    expect(isAlerting(qc, "s1", unread)).toBe(true);
  });

  it("stays quiet when the channel is muted", () => {
    const qc = new QueryClient();
    qc.setQueryData(["channels", "s1"], [channel("general", "02", "01", true)]);
    qc.setQueryData(["spaces"], [space("s1")]);
    expect(isAlerting(qc, "s1", unread)).toBe(false);
  });

  it("stays quiet when the whole space is muted", () => {
    const qc = new QueryClient();
    qc.setQueryData(["channels", "s1"], [unread]);
    qc.setQueryData(["spaces"], [space("s1", true)]);
    expect(isAlerting(qc, "s1", unread)).toBe(false);
  });

  it("does not alert on a read channel", () => {
    const qc = new QueryClient();
    const read = channel("general", "02", "02");
    qc.setQueryData(["channels", "s1"], [read]);
    qc.setQueryData(["spaces"], [space("s1")]);
    expect(isAlerting(qc, "s1", read)).toBe(false);
  });

  // A cold cache cannot prove a mute, and a badge you did get beats one
  // you did not.
  it("alerts while the mute rows are still unloaded", () => {
    expect(isAlerting(new QueryClient(), "s1", unread)).toBe(true);
  });
});

describe("patchChannel", () => {
  it("patches only the named channel in a space", () => {
    const qc = new QueryClient();
    qc.setQueryData(
      ["channels", "s1"],
      [channel("general", "02", "01"), channel("random", "05", "04")],
    );
    patchChannel(qc, "s1", "general", { lastReadMessageId: "02" });
    const channels = qc.getQueryData<Channel[]>(["channels", "s1"]);
    expect(channels?.map((c) => c.lastReadMessageId)).toEqual(["02", "04"]);
  });

  it("passes the current channel to a function patch", () => {
    const qc = new QueryClient();
    qc.setQueryData(["channels", "s1"], [channel("general", "07", "01")]);
    patchChannel(qc, "s1", "general", (c) => ({
      lastReadMessageId: c.lastMessageId,
    }));
    expect(
      qc.getQueryData<Channel[]>(["channels", "s1"])?.[0].lastReadMessageId,
    ).toBe("07");
  });

  it("leaves an unloaded channel list alone", () => {
    const qc = new QueryClient();
    patchChannel(qc, "s1", "general", { unreadCount: 3 });
    expect(qc.getQueryData(["channels", "s1"])).toBeUndefined();
  });

  it("routes a channel with no space to the direct message list", () => {
    const qc = new QueryClient();
    qc.setQueryData(
      ["dms"],
      [dm(channel("ada", "02", "01")), dm(channel("bea", "09", "09"))],
    );
    patchChannel(qc, "", "ada", { lastReadMessageId: "02" });
    const dms = qc.getQueryData<DirectMessage[]>(["dms"]);
    expect(dms?.map((d) => d.channel?.id)).toEqual(["bea", "ada"]); // resorted
    expect(dms?.find((d) => d.channel?.id === "ada")?.channel).toMatchObject({
      lastReadMessageId: "02",
    });
  });
});

describe("setSpaceUnread", () => {
  it("flips the flag on the named space only", () => {
    const qc = new QueryClient();
    qc.setQueryData(["spaces"], [space("s1"), space("s2")]);
    setSpaceUnread(qc, "s1", true);
    expect(
      qc.getQueryData<Space[]>(["spaces"])?.map((s) => s.hasUnread),
    ).toEqual([true, false]);
  });

  it("ignores the direct message pseudo-space", () => {
    const qc = new QueryClient();
    qc.setQueryData(["spaces"], [space("s1", false, true)]);
    setSpaceUnread(qc, "", false);
    expect(qc.getQueryData<Space[]>(["spaces"])?.[0].hasUnread).toBe(true);
  });
});

describe("recomputeSpaceUnread", () => {
  it("keeps the space unread while another channel still is", () => {
    const qc = new QueryClient();
    qc.setQueryData(
      ["channels", "s1"],
      [channel("general", "02", "02"), channel("random", "05", "04")],
    );
    qc.setQueryData(["spaces"], [space("s1", false, true)]);
    recomputeSpaceUnread(qc, "s1");
    expect(qc.getQueryData<Space[]>(["spaces"])?.[0].hasUnread).toBe(true);
  });

  it("clears the space once every channel is read", () => {
    const qc = new QueryClient();
    qc.setQueryData(
      ["channels", "s1"],
      [channel("general", "02", "02"), channel("random", "05", "05")],
    );
    qc.setQueryData(["spaces"], [space("s1", false, true)]);
    recomputeSpaceUnread(qc, "s1");
    expect(qc.getQueryData<Space[]>(["spaces"])?.[0].hasUnread).toBe(false);
  });

  it("does not count a muted channel", () => {
    const qc = new QueryClient();
    qc.setQueryData(
      ["channels", "s1"],
      [channel("general", "02", "02"), channel("random", "05", "04", true)],
    );
    qc.setQueryData(["spaces"], [space("s1", false, true)]);
    recomputeSpaceUnread(qc, "s1");
    expect(qc.getQueryData<Space[]>(["spaces"])?.[0].hasUnread).toBe(false);
  });

  it("refetches the spaces list when the channels are not loaded", () => {
    const qc = new QueryClient();
    const invalidate = vi.spyOn(qc, "invalidateQueries").mockResolvedValue();
    qc.setQueryData(["spaces"], [space("s1", false, true)]);
    recomputeSpaceUnread(qc, "s1");
    expect(invalidate).toHaveBeenCalledWith({
      queryKey: ["spaces"],
      exact: true,
    });
    expect(qc.getQueryData<Space[]>(["spaces"])?.[0].hasUnread).toBe(true);
  });

  it("does nothing for the direct message pseudo-space", () => {
    const qc = new QueryClient();
    const invalidate = vi.spyOn(qc, "invalidateQueries").mockResolvedValue();
    recomputeSpaceUnread(qc, "");
    expect(invalidate).not.toHaveBeenCalled();
  });
});

// A list asked for before the read was told to the server answers with
// the state from before it. Landing after the patch, it would put the
// dot or the bold name back with nothing left to ask again.
describe("markChannelRead with a list in flight", () => {
  const hasUnread = (qc: QueryClient) =>
    qc.getQueryData<Space[]>(["spaces"])?.[0].hasUnread;
  const lastRead = (qc: QueryClient) =>
    qc.getQueryData<Channel[]>(["channels", "s1"])?.[0].lastReadMessageId;

  it("asks for the spaces list again, so an older answer cannot bring the dot back", async () => {
    const qc = new QueryClient();
    qc.setQueryData(["channels", "s1"], [channel("random", "05", "04")]);
    const spaces = mounted<Space>(qc, ["spaces"]);
    await spaces.answer(0, [space("s1", false, true)]);
    // Opening the channel mounts a page that fetches the list, and the
    // server builds that answer before it hears of the read.
    await spaces.fetchAgain();
    expect(spaces.queryFn).toHaveBeenCalledTimes(2);

    await markChannelRead(qc, "s1", "random", "05");
    await spaces.settle();
    expect(hasUnread(qc)).toBe(false);
    expect(
      spaces.queryFn,
      "the list is asked again, after the read",
    ).toHaveBeenCalledTimes(3);

    await spaces.answer(1, [space("s1", false, true)]);
    expect(hasUnread(qc), "the older answer is dropped").toBe(false);
    await spaces.answer(2, [space("s1", false, false)]);
    expect(hasUnread(qc)).toBe(false);
    expect(spaces.queryFn).toHaveBeenCalledTimes(3);
  });

  it("asks for the channel list again, so an older answer cannot move the marker back", async () => {
    const qc = new QueryClient();
    qc.setQueryData(["spaces"], [space("s1", false, true)]);
    const channels = mounted<Channel>(qc, ["channels", "s1"]);
    await channels.answer(0, [channel("random", "05", "04")]);
    await channels.fetchAgain();
    expect(channels.queryFn).toHaveBeenCalledTimes(2);

    await markChannelRead(qc, "s1", "random", "05");
    await channels.settle();
    expect(lastRead(qc)).toBe("05");
    expect(
      channels.queryFn,
      "the list is asked again, after the read",
    ).toHaveBeenCalledTimes(3);

    await channels.answer(1, [channel("random", "05", "04")]);
    expect(lastRead(qc), "the older answer is dropped").toBe("05");
    await channels.answer(2, [channel("random", "05", "05")]);
    expect(lastRead(qc)).toBe("05");
    expect(hasUnread(qc)).toBe(false);
  });

  it("asks for the direct message list again the same way", async () => {
    const qc = new QueryClient();
    const dms = mounted<DirectMessage>(qc, ["dms"]);
    await dms.answer(0, [dm(channel("ada", "05", "04"))]);
    await dms.fetchAgain();

    await markChannelRead(qc, "", "ada", "05");
    await dms.settle();
    expect(dms.queryFn).toHaveBeenCalledTimes(3);

    await dms.answer(1, [dm(channel("ada", "05", "04"))]);
    await dms.answer(2, [dm(channel("ada", "05", "05"))]);
    expect(
      qc.getQueryData<DirectMessage[]>(["dms"])?.[0].channel?.lastReadMessageId,
    ).toBe("05");
  });

  // The other way round: a message lands elsewhere and dots the space
  // while a list from before it is on its way.
  it("asks for the spaces list again when a dot is set under a fetch", async () => {
    const qc = new QueryClient();
    const spaces = mounted<Space>(qc, ["spaces"]);
    await spaces.answer(0, [space("s1")]);
    await spaces.fetchAgain();

    setSpaceUnread(qc, "s1", true);
    await spaces.settle();
    expect(spaces.queryFn).toHaveBeenCalledTimes(3);

    await spaces.answer(1, [space("s1")]);
    expect(hasUnread(qc), "the older answer is dropped").toBe(true);
    await spaces.answer(2, [space("s1", false, true)]);
    expect(hasUnread(qc)).toBe(true);
  });

  it("fetches nothing when no list is in flight", async () => {
    const qc = new QueryClient();
    const spaces = mounted<Space>(qc, ["spaces"]);
    const channels = mounted<Channel>(qc, ["channels", "s1"]);
    const dms = mounted<DirectMessage>(qc, ["dms"]);
    await spaces.answer(0, [space("s1", false, true)]);
    await channels.answer(0, [channel("random", "05", "04")]);
    await dms.answer(0, [dm(channel("ada", "05", "04"))]);

    await markChannelRead(qc, "s1", "random", "05");
    await markChannelRead(qc, "", "ada", "05");
    await spaces.settle();

    expect(hasUnread(qc)).toBe(false);
    expect(lastRead(qc)).toBe("05");
    expect(spaces.queryFn).toHaveBeenCalledTimes(1);
    expect(channels.queryFn).toHaveBeenCalledTimes(1);
    expect(dms.queryFn).toHaveBeenCalledTimes(1);
  });

  // The server tells a read twice, by the answer and by ChannelRead; the
  // second says nothing new and must not cost another request.
  it("asks once for a read told twice", async () => {
    const qc = new QueryClient();
    qc.setQueryData(["channels", "s1"], [channel("random", "05", "04")]);
    const spaces = mounted<Space>(qc, ["spaces"]);
    await spaces.answer(0, [space("s1", false, true)]);
    await spaces.fetchAgain();

    await markChannelRead(qc, "s1", "random", "05");
    // What api/ws.ts does for the ChannelRead of the same read.
    patchChannel(qc, "s1", "random", {
      lastReadMessageId: "05",
      unreadCount: 0,
    });
    recomputeSpaceUnread(qc, "s1");
    await spaces.settle();
    expect(spaces.queryFn).toHaveBeenCalledTimes(3);

    await spaces.answer(2, [space("s1", false, false)]);
    expect(spaces.queryFn, "nothing more is owed").toHaveBeenCalledTimes(3);
  });

  // Shown read as it landed, the message is unread on the server until
  // the read is told: a list asked for in between answers unread, and
  // the read's answer, which changes nothing here, still has to ask.
  it("asks after a read whose message was shown read on landing", async () => {
    const qc = new QueryClient();
    const spaces = mounted<Space>(qc, ["spaces"]);
    const channels = mounted<Channel>(qc, ["channels", "s1"]);
    await spaces.answer(0, [space("s1")]);
    await channels.answer(0, [channel("random", "05", "05")]);
    patchChannel(
      qc,
      "s1",
      "random",
      { lastMessageId: "06", lastReadMessageId: "06" },
      "never",
    );
    noteReadOnArrival("random", "06");
    await spaces.fetchAgain();
    await channels.fetchAgain();

    await markChannelRead(qc, "s1", "random", "06");
    await spaces.settle();
    expect(spaces.queryFn).toHaveBeenCalledTimes(3);
    expect(channels.queryFn).toHaveBeenCalledTimes(3);

    await spaces.answer(1, [space("s1", false, true)]);
    await channels.answer(1, [channel("random", "06", "05")]);
    expect(hasUnread(qc), "the older answers are dropped").toBe(false);
    expect(lastRead(qc)).toBe("06");
  });

  // A read sent for an earlier message answers after a later one was
  // shown read on landing: the server still has the later one unread,
  // so asking now would fetch exactly that.
  it("asks for nothing when the read stops short of the message shown read", async () => {
    const qc = new QueryClient();
    const channels = mounted<Channel>(qc, ["channels", "s1"]);
    await channels.answer(0, [channel("porch", "05", "05")]);
    patchChannel(
      qc,
      "s1",
      "porch",
      { lastMessageId: "06", lastReadMessageId: "06" },
      "never",
    );
    noteReadOnArrival("porch", "06");
    await channels.fetchAgain();

    await markChannelRead(qc, "s1", "porch", "05");
    await channels.settle();

    expect(channels.queryFn).toHaveBeenCalledTimes(2);
  });

  // A message read as it lands is patched read before the server knows
  // (api/ws.ts). Asked then, the list would answer unread.
  it("asks for nothing on a patch that is ahead of the server", async () => {
    const qc = new QueryClient();
    const channels = mounted<Channel>(qc, ["channels", "s1"]);
    const dms = mounted<DirectMessage>(qc, ["dms"]);
    await channels.answer(0, [channel("random", "05", "05")]);
    await dms.answer(0, [dm(channel("ada", "05", "05"))]);
    await channels.fetchAgain();
    await dms.fetchAgain();
    const arrival = { lastMessageId: "06", lastReadMessageId: "06" };

    patchChannel(qc, "s1", "random", arrival, "never");
    patchChannel(qc, "", "ada", arrival, "never");
    await channels.settle();

    expect(channels.queryFn).toHaveBeenCalledTimes(2);
    expect(dms.queryFn).toHaveBeenCalledTimes(2);
    expect(lastRead(qc)).toBe("06");
  });
});

// A first load holds nothing to patch, and it may have read the server
// before the event: the patcher asks again once it lands, or the list
// stays as it was built (a message that never goes bold).
describe("a patch while a list's first load is out", () => {
  it("asks for the channel list again once it lands", async () => {
    const qc = new QueryClient();
    const channels = mounted<Channel>(qc, ["channels", "s1"]);
    await channels.settle();

    patchChannel(qc, "s1", "random", { lastMessageId: "06" });
    await channels.settle();
    expect(channels.queryFn).toHaveBeenCalledTimes(1);

    await channels.answer(0, [channel("random", "05", "05")]);
    expect(channels.queryFn).toHaveBeenCalledTimes(2);
    await channels.answer(1, [channel("random", "06", "05")]);
    expect(
      qc.getQueryData<Channel[]>(["channels", "s1"])?.[0].lastMessageId,
    ).toBe("06");
  });

  it("asks for the spaces list again once it lands", async () => {
    const qc = new QueryClient();
    const spaces = mounted<Space>(qc, ["spaces"]);
    await spaces.settle();

    setSpaceUnread(qc, "s1", true);
    await spaces.settle();
    expect(spaces.queryFn).toHaveBeenCalledTimes(1);

    await spaces.answer(0, [space("s1")]);
    expect(spaces.queryFn).toHaveBeenCalledTimes(2);
    await spaces.answer(1, [space("s1", false, true)]);
    expect(qc.getQueryData<Space[]>(["spaces"])?.[0].hasUnread).toBe(true);
  });

  it("asks for the direct message list again once it lands", async () => {
    const qc = new QueryClient();
    const dms = mounted<DirectMessage>(qc, ["dms"]);
    await dms.settle();

    patchChannel(qc, "", "ada", { lastMessageId: "06" });
    await dms.settle();
    expect(dms.queryFn).toHaveBeenCalledTimes(1);

    await dms.answer(0, [dm(channel("ada", "05", "05"))]);
    expect(dms.queryFn).toHaveBeenCalledTimes(2);
    await dms.answer(1, [dm(channel("ada", "06", "05"))]);
    expect(
      qc.getQueryData<DirectMessage[]>(["dms"])?.[0].channel?.lastMessageId,
    ).toBe("06");
  });

  it("asks when the list held has no such row", async () => {
    const qc = new QueryClient();
    const channels = mounted<Channel>(qc, ["channels", "s1"]);
    await channels.answer(0, [channel("general", "05", "05")]);
    await channels.fetchAgain();

    patchChannel(qc, "s1", "random", { lastMessageId: "06" });
    await channels.settle();

    expect(channels.queryFn).toHaveBeenCalledTimes(3);
  });
});

// The dot is worked out from the channel list held. While that list is
// still being asked for, it can hold an in-between answer (the re-ask
// out landing from before a later patch, api/stale.ts), and a dot worked
// out then would stay wrong once the list is right: the spaces list is
// idle, so nothing would ask it. The server is asked for the dot.
describe("recomputeSpaceUnread while the channel list is being asked for", () => {
  // #general unread and being read, #random read; then a patch, and a
  // message in #random while the re-ask for the first is out, whose
  // answer is from before the message.
  const inBetween = async (qc: QueryClient) => {
    const channels = mounted<Channel>(qc, ["channels", "s1"]);
    const spaces = mounted<Space>(qc, ["spaces"]);
    await channels.answer(0, [
      channel("general", "04", "03"),
      channel("random", "05", "05"),
    ]);
    await spaces.answer(0, [space("s1", false, true)]);
    await channels.fetchAgain();
    patchChannel(qc, "s1", "general", { alertCount: 1 });
    await channels.settle();
    patchChannel(qc, "s1", "random", { lastMessageId: "06" });
    await channels.settle();
    await channels.answer(2, [
      channel("general", "04", "03"),
      channel("random", "05", "05"),
    ]);
    expect(channels.queryFn, "the owed one is out").toHaveBeenCalledTimes(4);
    return { channels, spaces };
  };

  it("asks the server for a dot cleared from an in-between answer", async () => {
    const qc = new QueryClient();
    const { channels, spaces } = await inBetween(qc);

    await markChannelRead(qc, "s1", "general", "04");
    await spaces.settle();
    expect(spaces.queryFn).toHaveBeenCalledTimes(2);

    await channels.answer(3, [
      channel("general", "04", "04"),
      channel("random", "06", "05"),
    ]);
    await spaces.answer(1, [space("s1", false, true)]);
    expect(
      qc.getQueryData<Space[]>(["spaces"])?.[0].hasUnread,
      "#random is unread, so the dot stays",
    ).toBe(true);
    expect(spaces.queryFn).toHaveBeenCalledTimes(2);
    // The read's own patch came while the owed one was out: one more.
    expect(channels.queryFn).toHaveBeenCalledTimes(5);
  });

  it("asks the server for a dot kept from an in-between answer", async () => {
    const qc = new QueryClient();
    const channels = mounted<Channel>(qc, ["channels", "s1"]);
    const spaces = mounted<Space>(qc, ["spaces"]);
    await channels.answer(0, [
      channel("general", "04", "03"),
      channel("random", "06", "05"),
    ]);
    await spaces.answer(0, [space("s1", false, true)]);
    await channels.fetchAgain();
    patchChannel(qc, "s1", "general", { alertCount: 1 });
    await channels.settle();
    // #random read elsewhere; the re-ask out answers from before that.
    patchChannel(qc, "s1", "random", { lastReadMessageId: "06" });
    await channels.settle();
    await channels.answer(2, [
      channel("general", "04", "03"),
      channel("random", "06", "05"),
    ]);

    await markChannelRead(qc, "s1", "general", "04");
    await spaces.settle();
    expect(spaces.queryFn).toHaveBeenCalledTimes(2);

    await channels.answer(3, [
      channel("general", "04", "04"),
      channel("random", "06", "06"),
    ]);
    await spaces.answer(1, [space("s1", false, false)]);
    expect(qc.getQueryData<Space[]>(["spaces"])?.[0].hasUnread).toBe(false);
  });

  it("asks for nothing more when the channel list is at rest", async () => {
    const qc = new QueryClient();
    const channels = mounted<Channel>(qc, ["channels", "s1"]);
    const spaces = mounted<Space>(qc, ["spaces"]);
    await channels.answer(0, [channel("general", "04", "03")]);
    await spaces.answer(0, [space("s1", false, true)]);

    recomputeSpaceUnread(qc, "s1");
    await spaces.settle();

    expect(spaces.queryFn).toHaveBeenCalledTimes(1);
    expect(channels.queryFn).toHaveBeenCalledTimes(1);
  });
});

describe("wasReadOnArrival", () => {
  it("holds for a read that reaches the message shown read on landing", () => {
    noteReadOnArrival("arrivals", "06");
    expect(wasReadOnArrival("arrivals", "06")).toBe(true);
    expect(wasReadOnArrival("arrivals", "07")).toBe(true);
  });

  it("does not for a read that stops short of it, or with nothing noted", () => {
    noteReadOnArrival("arrivals", "06");
    expect(wasReadOnArrival("arrivals", "05")).toBe(false);
    expect(wasReadOnArrival("elsewhere", "05")).toBe(false);
  });
});
