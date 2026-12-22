import { QueryClient } from "@tanstack/react-query";
import { describe, expect, it, vi } from "vitest";
import { emptyView } from "../core/channelLog";
import type { Channel } from "../gen/stoop/chat/v1/channel_pb";
import type { DirectMessage } from "../gen/stoop/chat/v1/chat_pb";
import type { Space } from "../gen/stoop/chat/v1/space_pb";
import {
  channelReadTarget,
  isAlerting,
  noteReadOnArrival,
  passesMarker,
  patchChannel,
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

// A loaded window that ends at a message, short of the channel's newest.
const endingAt = (newestId: string) => ({
  ...emptyView,
  oldestId: "01",
  newestId,
  generation: 1,
});

describe("passesMarker", () => {
  it("is so only for a window whose newest message is after the marker", () => {
    expect(passesMarker(endingAt("04"), "05")).toBe(false);
    expect(passesMarker(endingAt("05"), "05")).toBe(false);
    expect(passesMarker(endingAt("06"), "05")).toBe(true);
  });

  it("is so for any message when the channel was never opened", () => {
    expect(passesMarker(endingAt("01"), "")).toBe(true);
  });

  it("is not so before the first page, or in an empty channel", () => {
    expect(passesMarker(undefined, "")).toBe(false);
    expect(passesMarker(emptyView, "")).toBe(false);
  });
});

describe("channelReadTarget", () => {
  const unread = channel("general", "09", "05");

  it("is the channel's newest message, not the window's", () => {
    expect(channelReadTarget(unread, endingAt("06"))).toBe("09");
  });

  it("is nothing while the window is at or before the marker", () => {
    expect(channelReadTarget(unread, endingAt("05"))).toBe("");
    expect(channelReadTarget(unread, undefined)).toBe("");
  });

  it("is nothing for a read channel", () => {
    const read = channel("general", "09", "09");
    expect(channelReadTarget(read, endingAt("09"))).toBe("");
  });

  it("is the message shown read as it arrived, still to be sent", () => {
    noteReadOnArrival("random", "09");
    const read = channel("random", "09", "09");
    expect(channelReadTarget(read, endingAt("09"))).toBe("09");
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
