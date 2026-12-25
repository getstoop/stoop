import { ActivityKind } from "@stoop/gen/stoop/chat/v1/activity_pb";
import { describe, expect, it } from "vitest";
import { staysQuiet } from "./quiet";

const mention = { serverId: "a", channelId: "general", messageId: "5", threadRootId: "" };
const reply = { ...mention, threadRootId: "root" };
const seen = () => true;
const outOfView = () => false;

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
    expect(staysQuiet({ ...reply, held: true }, { serverId: "a", channelId: "random", reveals: seen })).toBe(true);
    expect(staysQuiet({ ...mention, held: false }, null)).toBe(false);
  });

  it("is quiet while the phone's switch for its server is off", () => {
    expect(staysQuiet({ ...mention, serverOff: true }, null)).toBe(true);
    expect(staysQuiet({ ...reply, serverOff: true }, { serverId: "a", channelId: "random", reveals: seen })).toBe(true);
    expect(staysQuiet({ ...mention, serverOff: false }, null)).toBe(false);
  });

  it("is quiet for what the channel or the direct message on screen reveals, by one rule for both", () => {
    const screen = { serverId: "a", channelId: "general" };
    for (const kind of [ActivityKind.DM, ActivityKind.MENTION, ActivityKind.REPLY]) {
      expect(staysQuiet({ ...mention, kind }, { ...screen, reveals: seen })).toBe(true);
      expect(staysQuiet({ ...mention, kind }, { ...screen, reveals: outOfView })).toBe(false);
    }
    expect(staysQuiet({ ...mention, muted: true }, { ...screen, reveals: outOfView })).toBe(true);
    expect(staysQuiet({ ...mention, held: true }, { ...screen, reveals: outOfView })).toBe(true);
  });

  it("asks the screen about the message that arrived", () => {
    const seenToFive = { serverId: "a", channelId: "general", reveals: (messageId: string) => messageId <= "5" };
    expect(staysQuiet(mention, seenToFive)).toBe(true);
    expect(staysQuiet({ ...mention, messageId: "6" }, seenToFive)).toBe(false);
  });

  it("rings for another channel, and for the same channel ID on another server", () => {
    expect(staysQuiet(mention, { serverId: "a", channelId: "random", reveals: seen })).toBe(false);
    expect(staysQuiet(mention, { serverId: "b", channelId: "general", reveals: seen })).toBe(false);
  });

  it("rings for a channel's arrival while a thread in it is the screen", () => {
    const thread = { serverId: "a", channelId: "general", threadRootId: "root", reveals: seen };
    expect(staysQuiet(mention, thread)).toBe(false);
  });

  it("is quiet for a thread's reply only while that thread is the screen", () => {
    const thread = { serverId: "a", channelId: "general", threadRootId: "root" };
    expect(staysQuiet(reply, { ...thread, reveals: seen })).toBe(true);
    expect(staysQuiet(reply, { ...thread, threadRootId: "other", reveals: seen })).toBe(false);
    expect(staysQuiet(reply, { ...thread, serverId: "b", reveals: seen })).toBe(false);
  });

  it("rings for a reply that lands out of view in the thread on screen, the same in a space and a direct message", () => {
    const thread = { serverId: "a", channelId: "general", threadRootId: "root", reveals: outOfView };
    for (const kind of [ActivityKind.THREAD_REPLY, ActivityKind.MENTION, ActivityKind.REPLY, ActivityKind.DM]) {
      expect(staysQuiet({ ...reply, kind }, thread)).toBe(false);
    }
    expect(staysQuiet({ ...reply, muted: true }, thread)).toBe(true);
    expect(staysQuiet({ ...reply, held: true }, thread)).toBe(true);
  });

  it("asks the thread's screen about the reply that arrived", () => {
    const thread = {
      serverId: "a",
      channelId: "general",
      threadRootId: "root",
      reveals: (messageId: string) => messageId <= "5",
    };
    expect(staysQuiet(reply, thread)).toBe(true);
    expect(staysQuiet({ ...reply, messageId: "6" }, thread)).toBe(false);
  });

  it("rings for a thread's reply while only its channel is the screen", () => {
    expect(staysQuiet(reply, { serverId: "a", channelId: "general", reveals: seen })).toBe(false);
  });
});

describe("staysQuiet for a reply also sent to its channel or direct message, by one rule for both", () => {
  const alsoSent = { ...reply, inChannel: true };
  const channel = { serverId: "a", channelId: "general" };
  const thread = { ...channel, threadRootId: "root" };
  const kinds = [ActivityKind.DM, ActivityKind.THREAD_REPLY, ActivityKind.MENTION, ActivityKind.REPLY];

  it("is quiet where the channel or the thread reveals it, whatever its kind", () => {
    for (const kind of kinds) {
      expect(staysQuiet({ ...alsoSent, kind }, { ...channel, reveals: seen })).toBe(true);
      expect(staysQuiet({ ...alsoSent, kind }, { ...thread, reveals: seen })).toBe(true);
    }
  });

  it("rings out of view on either, and anywhere else", () => {
    for (const kind of kinds) {
      expect(staysQuiet({ ...alsoSent, kind }, { ...channel, reveals: outOfView })).toBe(false);
      expect(staysQuiet({ ...alsoSent, kind }, { ...thread, reveals: outOfView })).toBe(false);
      expect(staysQuiet({ ...alsoSent, kind }, { ...thread, threadRootId: "other", reveals: seen })).toBe(false);
      expect(staysQuiet({ ...alsoSent, kind }, { ...channel, channelId: "random", reveals: seen })).toBe(false);
      expect(staysQuiet({ ...alsoSent, kind }, null)).toBe(false);
    }
  });

  it("rings over the channel for a reply kept in its thread", () => {
    expect(staysQuiet({ ...alsoSent, inChannel: false }, { ...channel, reveals: seen })).toBe(false);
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
