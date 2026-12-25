import { ActivityKind } from "@stoop/gen/stoop/chat/v1/activity_pb";
import { describe, expect, it } from "vitest";
import { staysQuiet } from "./quiet";

const mention = { serverId: "a", spaceId: "s", channelId: "general", messageId: "5", threadRootId: "" };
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

  it("is quiet for a channel's mention or reply its screen reveals, and rings for one out of view", () => {
    const channel = { serverId: "a", channelId: "general" };
    for (const kind of [ActivityKind.MENTION, ActivityKind.REPLY]) {
      expect(staysQuiet({ ...mention, kind }, { ...channel, reveals: seen })).toBe(true);
      expect(staysQuiet({ ...mention, kind }, { ...channel, reveals: outOfView })).toBe(false);
    }
    expect(staysQuiet({ ...mention, muted: true }, { ...channel, reveals: outOfView })).toBe(true);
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

  it("rings for a reply that lands out of view in the thread on screen, in a space or a direct message", () => {
    const thread = { serverId: "a", channelId: "general", threadRootId: "root", reveals: outOfView };
    for (const kind of [ActivityKind.THREAD_REPLY, ActivityKind.MENTION, ActivityKind.REPLY, ActivityKind.DM]) {
      expect(staysQuiet({ ...reply, kind }, thread)).toBe(false);
      expect(staysQuiet({ ...reply, spaceId: "", kind }, thread)).toBe(false);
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

describe("staysQuiet in a direct message on screen", () => {
  const dm = { ...mention, spaceId: "", channelId: "dm" };
  const kinds = [ActivityKind.DM, ActivityKind.MENTION, ActivityKind.REPLY];
  const screen = (reveals: (messageId: string) => boolean) => ({ serverId: "a", channelId: "dm", reveals });

  it("is quiet for a message the screen reveals, whatever its kind", () => {
    for (const kind of kinds) expect(staysQuiet({ ...dm, kind }, screen(() => true))).toBe(true);
  });

  it("rings for one that lands out of view, whatever its kind", () => {
    for (const kind of kinds) expect(staysQuiet({ ...dm, kind }, screen(() => false))).toBe(false);
  });

  it("asks the screen about the message that arrived", () => {
    const seenToFive = screen((messageId) => messageId <= "5");
    expect(staysQuiet(dm, seenToFive)).toBe(true);
    expect(staysQuiet({ ...dm, messageId: "6" }, seenToFive)).toBe(false);
  });

  it("is quiet out of view for what is muted or held", () => {
    expect(staysQuiet({ ...dm, muted: true }, screen(() => false))).toBe(true);
    expect(staysQuiet({ ...dm, held: true }, screen(() => false))).toBe(true);
  });

  it("rings for a thread's reply there", () => {
    const inThread = { ...dm, threadRootId: "root" };
    expect(staysQuiet(inThread, screen(() => true))).toBe(false);
  });
});

describe("staysQuiet for a reply also sent to its direct message", () => {
  const alsoSent = { ...reply, spaceId: "", channelId: "dm", inChannel: true };
  const conversation = { serverId: "a", channelId: "dm" };
  const thread = { ...conversation, threadRootId: "root" };
  const kinds = [ActivityKind.DM, ActivityKind.THREAD_REPLY, ActivityKind.MENTION, ActivityKind.REPLY];

  it("is quiet where the conversation or the thread reveals it, whatever its kind", () => {
    for (const kind of kinds) {
      expect(staysQuiet({ ...alsoSent, kind }, { ...conversation, reveals: seen })).toBe(true);
      expect(staysQuiet({ ...alsoSent, kind }, { ...thread, reveals: seen })).toBe(true);
    }
  });

  it("rings out of view on either, and anywhere else", () => {
    for (const kind of kinds) {
      expect(staysQuiet({ ...alsoSent, kind }, { ...conversation, reveals: outOfView })).toBe(false);
      expect(staysQuiet({ ...alsoSent, kind }, { ...thread, reveals: outOfView })).toBe(false);
      expect(staysQuiet({ ...alsoSent, kind }, { ...thread, threadRootId: "other", reveals: seen })).toBe(false);
      expect(staysQuiet({ ...alsoSent, kind }, { ...conversation, channelId: "other", reveals: seen })).toBe(false);
      expect(staysQuiet({ ...alsoSent, kind }, null)).toBe(false);
    }
  });
});

describe("staysQuiet for a reply also sent to its space's channel", () => {
  const alsoSent = { ...reply, inChannel: true };
  const channel = { serverId: "a", channelId: "general" };
  const thread = { ...channel, threadRootId: "root" };
  const kinds = [ActivityKind.THREAD_REPLY, ActivityKind.MENTION, ActivityKind.REPLY];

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
