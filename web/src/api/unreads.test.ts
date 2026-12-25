import { QueryClient } from "@tanstack/react-query";
import { describe, expect, it, vi } from "vitest";
import { emptyView } from "../core/channelLog";
import type { Channel } from "../gen/stoop/chat/v1/channel_pb";
import type { DirectMessage } from "../gen/stoop/chat/v1/chat_pb";
import type { Space } from "../gen/stoop/chat/v1/space_pb";
import {
  failedReadOnArrival,
  noteReadOnArrival,
  shownMarker,
  toldReadOnArrival,
} from "./readOnArrival";
import {
  channelReadTarget,
  isAlerting,
  patchChannel,
  type Reached,
  reachedAfter,
  recomputeSpaceUnread,
  setSpaceUnread,
} from "./unreads";

// This module reaches ./dms → ./clients, which builds its transport from
// location.origin at import time; the node environment has no location.
vi.hoisted(() => {
  (globalThis as { location?: unknown }).location = new URL(
    "http://localhost/",
  );
});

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

// The channel on screen as its window and its list's scroll change: each
// step is what the page renders with, the last answer going into the next.
const reading = () => {
  let reached: Reached | null = null;
  return (
    newestId: string,
    at: {
      atBottom?: boolean;
      hasNewer?: boolean;
      generation?: number;
      channelId?: string;
      lastMessageId?: string;
    } = {},
  ) => {
    const {
      atBottom = false,
      hasNewer = false,
      generation = 1,
      channelId = "general",
      lastMessageId = "09",
    } = at;
    const view = { ...emptyView, newestId, hasNewer, generation };
    reached = reachedAfter(reached, {
      timelineId: channelId,
      view,
      newestId,
      atBottom,
      lastMessageId,
    });
    return reached;
  };
};

describe("reachedAfter", () => {
  it("is what the first page brought, wherever the list landed", () => {
    expect(reading()("09").id).toBe("09");
  });

  it("stays while messages arrive out of view, until the bottom", () => {
    const step = reading();
    step("05");
    expect(step("06").id).toBe("05");
    expect(step("08").id).toBe("05");
    expect(step("08", { atBottom: true }).id).toBe("08");
  });

  it("follows what arrives at the bottom", () => {
    const step = reading();
    step("05", { atBottom: true });
    expect(step("06", { atBottom: true }).id).toBe("06");
  });

  it("moves with a page loaded forward, the last one included", () => {
    const step = reading();
    step("05", { hasNewer: true });
    expect(step("07", { hasNewer: true }).id).toBe("07");
    expect(step("09").id).toBe("09");
  });

  it("does not move back when paging older drops the window's end", () => {
    const step = reading();
    step("05");
    step("08");
    expect(step("07", { hasNewer: true }).id).toBe("05");
    expect(step("07", { hasNewer: true }).id).toBe("05");
  });

  it("starts over with a replaced window, and with another channel", () => {
    const step = reading();
    step("05");
    step("08");
    expect(step("08", { generation: 2 }).id).toBe("08");
    expect(step("03", { channelId: "random", generation: 2 }).id).toBe("03");
  });

  it("is the same object when nothing moved", () => {
    const step = reading();
    expect(step("05")).toBe(step("05"));
  });

  it("is nothing before the first page", () => {
    const now = {
      timelineId: "general",
      newestId: "",
      atBottom: true,
      lastMessageId: "",
    };
    expect(reachedAfter(null, { ...now, view: undefined }).id).toBe("");
  });
});

describe("channelReadTarget", () => {
  const unread = channel("general", "09", "05");

  it("is the channel's newest message, not the window's", () => {
    const page = reading()("06", { hasNewer: true });
    expect(channelReadTarget(unread, page)).toBe("09");
  });

  describe("in a channel never opened", () => {
    const neverOpened = channel("general", "09");

    it("is its newest message once the window holds that", () => {
      expect(channelReadTarget(neverOpened, reading()("09"))).toBe("09");
    });

    it("is nothing while the window stops short, paged forward or not", () => {
      const step = reading();
      const linked = step("03", { hasNewer: true, atBottom: true });
      expect(channelReadTarget(neverOpened, linked)).toBe("");
      const paged = step("06", { hasNewer: true });
      expect(channelReadTarget(neverOpened, paged)).toBe("");
      expect(channelReadTarget(neverOpened, step("09"))).toBe("09");
    });

    it("is the newest when the last page brings nothing but quiet rows", () => {
      const step = reading();
      step("09", { hasNewer: true });
      expect(channelReadTarget(neverOpened, step("09"))).toBe("09");
    });

    it("is the newest in a window put in the old one's place", () => {
      const step = reading();
      step("03", { hasNewer: true });
      const latest = step("09", { generation: 2 });
      expect(channelReadTarget(neverOpened, latest)).toBe("09");
    });

    it("stops at the page for what arrives out of view of a live window", () => {
      const step = reading();
      step("09");
      const arrived = channel("general", "10");
      expect(channelReadTarget(arrived, step("10"))).toBe("09");
    });

    it("is nothing with no messages, or only quiet ones", () => {
      const nothing = reading()("", { atBottom: true, lastMessageId: "" });
      expect(channelReadTarget(channel("general"), nothing)).toBe("");
    });

    it("goes by the marker once another device makes one", () => {
      const old = reading()("03", { hasNewer: true });
      expect(channelReadTarget(channel("general", "09", "09"), old)).toBe("");
      expect(channelReadTarget(channel("general", "10", "09"), old)).toBe("");
    });
  });

  it("is nothing while the window is at or before the marker", () => {
    expect(channelReadTarget(unread, reading()("05"))).toBe("");
    expect(channelReadTarget(unread, reading()(""))).toBe("");
  });

  it("is nothing for messages that arrived out of view", () => {
    const step = reading();
    step("05");
    expect(channelReadTarget(unread, step("09"))).toBe("");
    expect(channelReadTarget(unread, step("09", { atBottom: true }))).toBe(
      "09",
    );
  });

  it("stops at the page when messages arrived out of view before the read", () => {
    const step = reading();
    step("07");
    expect(channelReadTarget(unread, step("09"))).toBe("07");
  });

  it("stops short of one that arrived beyond the window, until a page", () => {
    const step = reading();
    const beyond = channel("general", "10", "05");
    step("06", { hasNewer: true, lastMessageId: "09" });
    const still = step("06", { hasNewer: true, lastMessageId: "10" });
    expect(channelReadTarget(beyond, still)).toBe("09");
    const paged = step("07", { hasNewer: true, lastMessageId: "10" });
    expect(channelReadTarget(beyond, paged)).toBe("10");
  });

  it("is nothing for a read channel", () => {
    const read = channel("general", "09", "09");
    expect(channelReadTarget(read, reading()("09"))).toBe("");
  });

  it("is the message shown read as it arrived, still to be sent", () => {
    noteReadOnArrival("random", "09");
    const read = channel("random", "09", "09");
    expect(channelReadTarget(read, reading()("09"))).toBe("09");
  });

  it("is still that message once a newer one arrives out of view", () => {
    noteReadOnArrival("random", "09");
    const step = reading();
    step("09");
    const newer = channel("random", "10", "09");
    expect(channelReadTarget(newer, step("10"))).toBe("09");
    toldReadOnArrival("random", "09");
    expect(channelReadTarget(newer, step("10"))).toBe("");
  });

  it("is that message after a failure, until the server's marker is at it", () => {
    noteReadOnArrival("random", "09");
    failedReadOnArrival("random", "09");
    const read = channel("random", "09", "09");
    expect(channelReadTarget(read, reading()("09"))).toBe("09");
    expect(shownMarker("random", "08")).toBe("08");
    expect(channelReadTarget(read, reading()("09"))).toBe("09");
    expect(shownMarker("random", "09")).toBe("09");
    expect(channelReadTarget(read, reading()("09"))).toBe("");
  });

  it("stays told when sending it, or a later one, fails", () => {
    noteReadOnArrival("random", "09");
    toldReadOnArrival("random", "09");
    failedReadOnArrival("random", "09");
    failedReadOnArrival("random", "10");
    const read = channel("random", "09", "09");
    expect(channelReadTarget(read, reading()("09"))).toBe("");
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
    expect(invalidate).toHaveBeenCalledWith({ queryKey: ["spaces"] });
    expect(qc.getQueryData<Space[]>(["spaces"])?.[0].hasUnread).toBe(true);
  });

  it("does nothing for the direct message pseudo-space", () => {
    const qc = new QueryClient();
    const invalidate = vi.spyOn(qc, "invalidateQueries").mockResolvedValue();
    recomputeSpaceUnread(qc, "");
    expect(invalidate).not.toHaveBeenCalled();
  });
});
