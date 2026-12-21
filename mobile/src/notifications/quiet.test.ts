import { ActivityKind } from "@stoop/gen/stoop/chat/v1/activity_pb";
import { describe, expect, it } from "vitest";
import type { FocusedPlace } from "./focus";
import { staysQuiet } from "./quiet";

const mention = { serverId: "a", channelId: "general", threadRootId: "" };
const reply = { serverId: "a", channelId: "general", threadRootId: "root" };

describe("staysQuiet", () => {
  it("rings with nothing on screen", () => {
    expect(staysQuiet(mention, null)).toBe(false);
    expect(staysQuiet(reply, null)).toBe(false);
  });

  it("is quiet for what is muted, wherever the person is", () => {
    expect(staysQuiet({ ...mention, muted: true }, null)).toBe(true);
  });

  it("is quiet while do not disturb holds it, wherever the person is", () => {
    expect(staysQuiet({ ...mention, held: true }, null)).toBe(true);
    expect(staysQuiet({ ...reply, held: true }, { serverId: "a", channelId: "random" })).toBe(true);
    expect(staysQuiet({ ...mention, held: false }, null)).toBe(false);
  });

  it("is quiet while the phone's switch for its server is off", () => {
    expect(staysQuiet({ ...mention, serverOff: true }, null)).toBe(true);
    expect(staysQuiet({ ...reply, serverOff: true }, { serverId: "a", channelId: "random" })).toBe(true);
    expect(staysQuiet({ ...mention, serverOff: false }, null)).toBe(false);
  });

  it("is quiet for a channel's arrival while that channel is the screen", () => {
    expect(staysQuiet(mention, { serverId: "a", channelId: "general" })).toBe(true);
  });

  // At its newest end the screen draws the arrival as it lands, newer
  // than anything it had drawn when the item came.
  it("is quiet for an arrival newer than what the place had drawn", () => {
    const channel: FocusedPlace = { serverId: "a", channelId: "general", drawnTo: "m0" };
    const thread: FocusedPlace = { serverId: "a", channelId: "general", threadRootId: "root", drawnTo: "" };
    expect(staysQuiet(mention, channel)).toBe(true);
    expect(staysQuiet(reply, thread)).toBe(true);
  });

  it("rings for another channel, and for the same channel ID on another server", () => {
    expect(staysQuiet(mention, { serverId: "a", channelId: "random" })).toBe(false);
    expect(staysQuiet(mention, { serverId: "b", channelId: "general" })).toBe(false);
  });

  it("rings for a channel's arrival while a thread in it is the screen", () => {
    expect(staysQuiet(mention, { serverId: "a", channelId: "general", threadRootId: "root" })).toBe(false);
  });

  it("is quiet for a thread's reply only while that thread is the screen", () => {
    expect(staysQuiet(reply, { serverId: "a", channelId: "general", threadRootId: "root" })).toBe(true);
    expect(staysQuiet(reply, { serverId: "a", channelId: "general", threadRootId: "other" })).toBe(false);
    expect(staysQuiet(reply, { serverId: "b", channelId: "general", threadRootId: "root" })).toBe(false);
  });

  it("rings for a thread's reply while only its channel is the screen", () => {
    expect(staysQuiet(reply, { serverId: "a", channelId: "general" })).toBe(false);
  });

  // A dm item about a reply is about one also sent to the conversation.
  it("is quiet for a conversation's dm item on a reply on the conversation or the thread", () => {
    const dm = { serverId: "a", channelId: "d1", threadRootId: "root", kind: ActivityKind.DM };
    expect(staysQuiet(dm, { serverId: "a", channelId: "d1" })).toBe(true);
    expect(staysQuiet(dm, { serverId: "a", channelId: "d1", threadRootId: "root" })).toBe(true);
    expect(staysQuiet(dm, { serverId: "a", channelId: "d1", threadRootId: "other" })).toBe(false);
    expect(staysQuiet({ ...dm, kind: ActivityKind.THREAD_REPLY }, { serverId: "a", channelId: "d1" })).toBe(false);
  });
});

describe("staysQuiet by kind", () => {
  const alerts = { mentions: true, directMessages: true, threads: false };

  it("is quiet for a kind whose switch is off, wherever the person is", () => {
    expect(staysQuiet({ ...reply, kind: ActivityKind.THREAD_REPLY, alerts }, null)).toBe(true);
    expect(staysQuiet({ ...mention, kind: ActivityKind.MENTION, alerts: { ...alerts, mentions: false } }, null)).toBe(
      true,
    );
    expect(staysQuiet({ ...mention, kind: ActivityKind.REPLY, alerts: { ...alerts, mentions: false } }, null)).toBe(
      true,
    );
    expect(staysQuiet({ ...mention, kind: ActivityKind.DM, alerts: { ...alerts, directMessages: false } }, null)).toBe(
      true,
    );
  });

  it("rings for a kind whose switch is on, and for one that fits no switch", () => {
    expect(staysQuiet({ ...mention, kind: ActivityKind.MENTION, alerts }, null)).toBe(false);
    expect(staysQuiet({ ...mention, kind: ActivityKind.UNSPECIFIED, alerts }, null)).toBe(false);
  });

  it("holds nothing back without a kind or the switches", () => {
    expect(staysQuiet({ ...reply, alerts }, null)).toBe(false);
    expect(staysQuiet({ ...reply, kind: ActivityKind.THREAD_REPLY }, null)).toBe(false);
  });
});
