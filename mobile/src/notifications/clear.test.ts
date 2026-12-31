import { create, type MessageInitShape } from "@bufbuild/protobuf";
import { ActivityKind, ActivitySection, ActivityTab } from "@stoop/gen/stoop/chat/v1/activity_pb";
import { ServerEventSchema } from "@stoop/gen/stoop/realtime/v1/realtime_pb";
import { describe, expect, it } from "vitest";
import { clears, type Read, readOfEvent } from "./clear";
import type { NotificationData } from "./content";

const inChannel: NotificationData = {
  serverId: "a",
  itemId: "one",
  kind: ActivityKind.MENTION,
  spaceId: "space",
  channelId: "general",
  threadRootId: "",
  messageId: "m1",
  inChannel: true,
};
const inThread = { ...inChannel, itemId: "two", threadRootId: "root", inChannel: false };
// A thread's reply also sent to its direct message.
const alsoSent = { ...inThread, kind: ActivityKind.DM, spaceId: "", channelId: "d1", inChannel: true };

describe("what a read clears", () => {
  it("is the channel's own notifications for a channel, not its threads'", () => {
    const read = { serverId: "a", channelId: "general", upTo: "m1" };
    expect(clears(read, inChannel)).toBe(true);
    expect(clears(read, inThread)).toBe(false);
    expect(clears(read, { ...inChannel, channelId: "other" })).toBe(false);
  });

  it("is a channel's up to the marker, not what came after it", () => {
    const read = { serverId: "a", channelId: "general", upTo: "m2" };
    expect(clears(read, { ...inChannel, messageId: "m1" })).toBe(true);
    expect(clears(read, { ...inChannel, messageId: "m2" })).toBe(true);
    expect(clears(read, { ...inChannel, messageId: "m3" })).toBe(false);
  });

  it("is nothing of a channel with no marker", () => {
    expect(clears({ serverId: "a", channelId: "general", upTo: "" }, inChannel)).toBe(false);
  });

  it("is everything in a space the reader has left, in any channel or thread", () => {
    const read = { serverId: "a", goneSpaceId: "space" };
    expect(clears(read, inChannel)).toBe(true);
    expect(clears(read, { ...inThread, channelId: "other" })).toBe(true);
    expect(clears(read, { ...inChannel, spaceId: "elsewhere" })).toBe(false);
    expect(clears(read, alsoSent)).toBe(false);
    expect(clears({ ...read, serverId: "b" }, inChannel)).toBe(false);
  });

  it("is everything in a channel that has gone, its thread replies too", () => {
    const read = { serverId: "a", goneChannelId: "general" };
    expect(clears(read, inChannel)).toBe(true);
    expect(clears(read, inThread)).toBe(true);
    expect(clears(read, { ...inChannel, channelId: "other" })).toBe(false);
    expect(clears(read, { ...inThread, channelId: "other" })).toBe(false);
    expect(clears({ ...read, serverId: "b" }, inChannel)).toBe(false);
    expect(clears({ ...read, serverId: "b" }, inThread)).toBe(false);
  });

  it("leaves a direct message's thread notification when its conversation is read", () => {
    const dm = { ...inChannel, kind: ActivityKind.DM, spaceId: "", channelId: "d1" };
    const read = { serverId: "a", channelId: "d1", upTo: "m1" };
    expect(clears(read, dm)).toBe(true);
    expect(clears(read, { ...dm, kind: ActivityKind.THREAD_REPLY, threadRootId: "root", inChannel: false })).toBe(false);
  });

  it("is the thread's notifications for a thread", () => {
    const read = { serverId: "a", threadRootId: "root", upTo: "m1" };
    expect(clears(read, inThread)).toBe(true);
    expect(clears(read, inChannel)).toBe(false);
    expect(clears(read, { ...inThread, threadRootId: "another" })).toBe(false);
  });

  it("is a thread's up to its marker, a mention there and one in a direct message too", () => {
    const read = { serverId: "a", threadRootId: "root", upTo: "m2" };
    for (const spaceId of ["space", ""]) {
      const reply = { ...inThread, spaceId, kind: ActivityKind.THREAD_REPLY };
      expect(clears(read, { ...reply, messageId: "m2" })).toBe(true);
      expect(clears(read, { ...reply, messageId: "m3" })).toBe(false);
      expect(clears(read, { ...reply, kind: ActivityKind.MENTION, messageId: "m3" })).toBe(false);
    }
    expect(clears({ ...read, upTo: "" }, inThread)).toBe(false);
  });

  it("is the items marked read", () => {
    expect(clears({ serverId: "a", itemIds: ["two", "three"] }, inThread)).toBe(true);
    expect(clears({ serverId: "a", itemIds: ["two", "three"] }, inChannel)).toBe(false);
    expect(clears({ serverId: "a", itemIds: [] }, inChannel)).toBe(false);
  });

  it("is one Activity tab's, or one section of For you's", () => {
    const forYou = { serverId: "a", activityTab: ActivityTab.FOR_YOU };
    const threads = { serverId: "a", activityTab: ActivityTab.THREADS };
    const dms = { ...forYou, section: ActivitySection.DIRECT_MESSAGES };
    const mentions = { ...forYou, section: ActivitySection.MENTIONS };
    const dm = { ...inChannel, kind: ActivityKind.DM, spaceId: "" };
    const report = { ...inChannel, kind: ActivityKind.REPORT };
    expect(clears(forYou, inChannel)).toBe(true);
    expect(clears(forYou, { ...inChannel, kind: ActivityKind.REPLY })).toBe(true);
    expect(clears(forYou, dm)).toBe(true);
    expect(clears(forYou, inThread)).toBe(false);
    expect(clears(forYou, report)).toBe(false);
    expect(clears(dms, dm)).toBe(true);
    expect(clears(dms, inChannel)).toBe(false);
    expect(clears(mentions, inChannel)).toBe(true);
    expect(clears(mentions, dm)).toBe(false);
    expect(clears(threads, inThread)).toBe(true);
    expect(clears(threads, { ...inThread, kind: ActivityKind.THREAD_REPLY })).toBe(true);
    expect(clears(threads, inChannel)).toBe(false);
    const inDmThread = { ...dm, threadRootId: "root", inChannel: false };
    expect(clears(threads, inDmThread)).toBe(true);
    expect(clears(forYou, inDmThread)).toBe(false);
    expect(clears(dms, inDmThread)).toBe(false);
  });

  it("is a conversation read whole, not its threads' replies", () => {
    const dm = { ...inChannel, kind: ActivityKind.DM, spaceId: "", channelId: "d1" };
    const read = { serverId: "a", conversationId: "d1" };
    expect(clears(read, dm)).toBe(true);
    expect(clears(read, { ...dm, kind: ActivityKind.THREAD_REPLY, threadRootId: "root", inChannel: false })).toBe(false);
    expect(clears(read, { ...dm, channelId: "d2" })).toBe(false);
  });

  it("is a reply also sent to a direct message by the conversation's read or the thread's, up to its marker", () => {
    for (const kind of [ActivityKind.DM, ActivityKind.THREAD_REPLY, ActivityKind.MENTION, ActivityKind.REPLY]) {
      const data = { ...alsoSent, kind };
      expect(clears({ serverId: "a", channelId: "d1", upTo: "m1" }, data)).toBe(true);
      expect(clears({ serverId: "a", channelId: "d1", upTo: "m0" }, data)).toBe(false);
      expect(clears({ serverId: "a", conversationId: "d1" }, data)).toBe(true);
      expect(clears({ serverId: "a", conversationId: "d2" }, data)).toBe(false);
      expect(clears({ serverId: "a", threadRootId: "root", upTo: "m1" }, data)).toBe(true);
      expect(clears({ serverId: "a", threadRootId: "root", upTo: "m0" }, data)).toBe(false);
    }
  });

  it("is a reply also sent to a direct message on For you, never on Threads", () => {
    const forYou = { serverId: "a", activityTab: ActivityTab.FOR_YOU };
    for (const kind of [ActivityKind.DM, ActivityKind.THREAD_REPLY, ActivityKind.MENTION]) {
      const data = { ...alsoSent, kind };
      expect(clears(forYou, data)).toBe(true);
      expect(clears({ ...forYou, section: ActivitySection.DIRECT_MESSAGES }, data)).toBe(true);
      expect(clears({ ...forYou, section: ActivitySection.MENTIONS }, data)).toBe(false);
      expect(clears({ serverId: "a", activityTab: ActivityTab.THREADS }, data)).toBe(false);
    }
  });

  it("is a reply also sent to a space's channel by the channel's read or the thread's, up to its marker", () => {
    for (const kind of [ActivityKind.THREAD_REPLY, ActivityKind.MENTION, ActivityKind.REPLY]) {
      const data = { ...inThread, kind, inChannel: true };
      expect(clears({ serverId: "a", channelId: "general", upTo: "m1" }, data)).toBe(true);
      expect(clears({ serverId: "a", channelId: "general", upTo: "m0" }, data)).toBe(false);
      expect(clears({ serverId: "a", channelId: "random", upTo: "m1" }, data)).toBe(false);
      expect(clears({ serverId: "a", threadRootId: "root", upTo: "m1" }, data)).toBe(true);
      expect(clears({ serverId: "a", threadRootId: "root", upTo: "m0" }, data)).toBe(false);
      // Kept in its thread, it is the thread's alone.
      expect(clears({ serverId: "a", channelId: "general", upTo: "m1" }, { ...data, inChannel: false })).toBe(false);
    }
  });

  it("is a reply also sent to a space's channel on Threads, never on For you", () => {
    const data = { ...inThread, kind: ActivityKind.THREAD_REPLY, inChannel: true };
    expect(clears({ serverId: "a", activityTab: ActivityTab.THREADS }, data)).toBe(true);
    expect(clears({ serverId: "a", activityTab: ActivityTab.FOR_YOU }, data)).toBe(false);
  });

  it("is a deleted message's own, in a channel, a conversation or a thread", () => {
    const read = { serverId: "a", deletedMessageId: "m1", repliesStay: false };
    const dm = { ...inChannel, kind: ActivityKind.DM, spaceId: "", channelId: "d1" };
    for (const data of [inChannel, dm, inThread, alsoSent]) {
      expect(clears(read, data)).toBe(true);
      // Another message's in the same place, older or newer.
      expect(clears(read, { ...data, messageId: "m0" })).toBe(false);
      expect(clears(read, { ...data, messageId: "m2" })).toBe(false);
      expect(clears({ ...read, serverId: "b" }, data)).toBe(false);
    }
  });

  it("is everything for all", () => {
    expect(clears({ serverId: "a", all: true }, inChannel)).toBe(true);
    expect(clears({ serverId: "a", all: true }, inThread)).toBe(true);
  });

  it("is never another server's", () => {
    expect(clears({ serverId: "b", all: true }, inChannel)).toBe(false);
    expect(clears({ serverId: "b", channelId: "general", upTo: "m1" }, inChannel)).toBe(false);
    expect(clears({ serverId: "b", threadRootId: "root", upTo: "m1" }, inThread)).toBe(false);
    expect(clears({ serverId: "b", itemIds: ["one"] }, inChannel)).toBe(false);
  });
});

describe("what an event takes out", () => {
  const readEvent = (payload: MessageInitShape<typeof ServerEventSchema>["payload"]) =>
    readOfEvent("a", create(ServerEventSchema, { payload }));

  it("is a thread up to its marker, which leaves a later reply's notification", () => {
    const read = readEvent({
      case: "threadRead",
      value: { channelId: "general", rootMessageId: "root", lastReadMessageId: "m1" },
    });
    expect(read).toEqual({ serverId: "a", threadRootId: "root", upTo: "m1" });
    expect(clears(read as Read, inThread)).toBe(true);
    expect(clears(read as Read, { ...inThread, messageId: "m2" })).toBe(false);
  });

  it("is a deleted message's", () => {
    expect(
      readEvent({
        case: "messageDeleted",
        value: { messageId: "m1", channelId: "general", spaceId: "space", threadRootId: "root" },
      }),
    ).toEqual({ serverId: "a", deletedMessageId: "m1", repliesStay: false });
  });

  it("is a deleted thread root's, kept as a placeholder, and nothing for an edit", () => {
    expect(readEvent({ case: "messageUpdated", value: { id: "m1", deleted: true } })).toEqual({
      serverId: "a",
      deletedMessageId: "m1",
      repliesStay: true,
    });
    expect(readEvent({ case: "messageUpdated", value: { id: "m1", content: "edited" } })).toBeNull();
  });

  it("is not the replies' of a root deleted while its thread lives on", () => {
    const read = readEvent({ case: "messageUpdated", value: { id: "root", deleted: true } }) as Read;
    expect(clears(read, { ...inChannel, messageId: "root" })).toBe(true);
    expect(clears(read, inThread)).toBe(false);
    expect(clears(read, { ...inThread, inChannel: true })).toBe(false);
  });

  it("is the replies' too of a root deleted with its whole thread", () => {
    const read = readEvent({ case: "messageDeleted", value: { messageId: "root", channelId: "general" } }) as Read;
    expect(clears(read, { ...inChannel, messageId: "root" })).toBe(true);
    expect(clears(read, inThread)).toBe(true);
    expect(clears(read, { ...inThread, inChannel: true })).toBe(true);
    expect(clears(read, { ...inThread, threadRootId: "another" })).toBe(false);
    expect(clears(read, { ...inThread, serverId: "b" })).toBe(false);
    expect(clears(read, inChannel)).toBe(false);
  });

  it("is a channel up to its marker, and nothing for another event", () => {
    expect(readEvent({ case: "channelRead", value: { channelId: "general", lastReadMessageId: "m1" } })).toEqual({
      serverId: "a",
      channelId: "general",
      upTo: "m1",
    });
    expect(readEvent({ case: "messageCreated", value: { id: "m1" } })).toBeNull();
  });
});
