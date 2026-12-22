import { ActivityKind, ActivitySection, ActivityTab } from "@stoop/gen/stoop/chat/v1/activity_pb";
import { describe, expect, it } from "vitest";
import { clears, readOfPlace } from "./clear";
import type { NotificationData } from "./content";

const inChannel: NotificationData = {
  serverId: "a",
  itemId: "one",
  kind: ActivityKind.MENTION,
  spaceId: "space",
  channelId: "general",
  threadRootId: "",
  messageId: "m1",
};
const inThread = { ...inChannel, itemId: "two", threadRootId: "root" };

describe("what a read clears", () => {
  it("is the channel's own notifications for a channel, not its threads'", () => {
    const read = { serverId: "a", channelId: "general", upToMessageId: "m5" };
    expect(clears(read, inChannel)).toBe(true);
    expect(clears(read, inThread)).toBe(false);
    expect(clears(read, { ...inChannel, channelId: "other" })).toBe(false);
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
    const read = { serverId: "a", channelId: "d1", upToMessageId: "m5" };
    expect(clears(read, dm)).toBe(true);
    expect(clears(read, { ...dm, kind: ActivityKind.THREAD_REPLY, threadRootId: "root" })).toBe(false);
  });

  it("is the thread's notifications for a thread", () => {
    const read = { serverId: "a", threadRootId: "root", upToMessageId: "m5" };
    expect(clears(read, inThread)).toBe(true);
    expect(clears(read, inChannel)).toBe(false);
    expect(clears(read, { ...inThread, threadRootId: "another" })).toBe(false);
  });

  it("is the items marked read", () => {
    expect(clears({ serverId: "a", itemIds: ["two", "three"] }, inThread)).toBe(true);
    expect(clears({ serverId: "a", itemIds: ["two", "three"] }, inChannel)).toBe(false);
    expect(clears({ serverId: "a", itemIds: [] }, inChannel)).toBe(false);
  });

  it("is one Activity tab's, or one section of For you's", () => {
    const forYou = { serverId: "a", activityTab: ActivityTab.FOR_YOU, upToItemId: "zz" };
    const threads = { serverId: "a", activityTab: ActivityTab.THREADS, upToItemId: "zz" };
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
    expect(clears(threads, { ...dm, threadRootId: "root" })).toBe(false);
  });

  // A conversation's thread, as the server sorts its items.
  describe("in a conversation", () => {
    const dm = { ...inChannel, kind: ActivityKind.DM, spaceId: "", channelId: "d1" };
    const threadOnly = { ...dm, itemId: "t1", kind: ActivityKind.THREAD_REPLY, threadRootId: "root", messageId: "m2" };
    // The same data as a reply also sent to the conversation: only the
    // ThreadRead the server sends for it tells them apart.
    const alsoSent = { ...threadOnly, itemId: "t2", messageId: "m3" };
    const conversationRead = { serverId: "a", channelId: "d1", upToMessageId: "m5" };

    it("leaves a thread-only reply's notification when the conversation is read", () => {
      expect(clears(conversationRead, threadOnly)).toBe(false);
      expect(clears(conversationRead, { ...threadOnly, kind: ActivityKind.MENTION })).toBe(false);
      expect(clears(conversationRead, { ...dm, messageId: "m4" })).toBe(true);
    });

    it("clears an also-sent reply's by the ThreadRead the conversation's read brings", () => {
      // The server moved the thread's marker across m3, shown in the
      // timeline, and stopped there.
      const threadRead = { serverId: "a", threadRootId: "root", upToMessageId: "m3" };
      expect(clears(threadRead, alsoSent)).toBe(true);
      expect(clears(threadRead, { ...alsoSent, messageId: "m6" })).toBe(false);
    });

    it("counts a dm item on a reply in a thread as the timeline's, on For you", () => {
      const dmOnReply = { ...dm, threadRootId: "root", messageId: "m3" };
      const forYou = { serverId: "a", activityTab: ActivityTab.FOR_YOU, upToItemId: "zz" };
      const dms = { ...forYou, section: ActivitySection.DIRECT_MESSAGES };
      const threads = { serverId: "a", activityTab: ActivityTab.THREADS, upToItemId: "zz" };
      expect(clears(conversationRead, dmOnReply)).toBe(true);
      expect(clears(forYou, dmOnReply)).toBe(true);
      expect(clears(dms, dmOnReply)).toBe(true);
      expect(clears(threads, dmOnReply)).toBe(false);
    });

    it("puts its threads' other items on Threads, not For you", () => {
      const forYou = { serverId: "a", activityTab: ActivityTab.FOR_YOU, upToItemId: "zz" };
      const dms = { ...forYou, section: ActivitySection.DIRECT_MESSAGES };
      const threads = { serverId: "a", activityTab: ActivityTab.THREADS, upToItemId: "zz" };
      for (const kind of [ActivityKind.THREAD_REPLY, ActivityKind.MENTION, ActivityKind.REPLY]) {
        expect(clears(threads, { ...threadOnly, kind })).toBe(true);
        expect(clears(forYou, { ...threadOnly, kind })).toBe(false);
        expect(clears(dms, { ...threadOnly, kind })).toBe(false);
      }
      expect(clears(threads, dm)).toBe(false);
      expect(clears(dms, { ...dm, kind: ActivityKind.MENTION })).toBe(true);
    });

    // A group member outside the thread: the dm item's notification is the
    // conversation's entry, standing for its newest message.
    it("clears its thread's notifications on the thread's read, not the conversation's dm entry", () => {
      const read = { serverId: "a", threadRootId: "root", upToMessageId: "m5" };
      expect(clears(read, threadOnly)).toBe(true);
      expect(clears(read, { ...dm, threadRootId: "root", messageId: "m3" })).toBe(false);
      expect(clears(read, dm)).toBe(false);
    });

    // The known limit: the server read this mention as the conversation's
    // marker passed it, but stopped the thread's marker before an unread
    // reply kept in the thread, so no ThreadRead reaches it.
    it("leaves an also-sent reply's mention past an unread thread-only reply until the thread is read", () => {
      const mention = { ...alsoSent, kind: ActivityKind.MENTION };
      expect(clears(conversationRead, mention)).toBe(false);
      const threadRead = { serverId: "a", threadRootId: "root", upToMessageId: "m1" };
      expect(clears(threadRead, mention)).toBe(false);
      expect(clears({ serverId: "a", threadRootId: "root", upToMessageId: "m5" }, mention)).toBe(true);
    });
  });

  it("is everything for all", () => {
    expect(clears({ serverId: "a", all: true }, inChannel)).toBe(true);
    expect(clears({ serverId: "a", all: true }, inThread)).toBe(true);
  });

  it("is never another server's", () => {
    expect(clears({ serverId: "b", all: true }, inChannel)).toBe(false);
    expect(clears({ serverId: "b", channelId: "general", upToMessageId: "m5" }, inChannel)).toBe(false);
    expect(clears({ serverId: "b", threadRootId: "root", upToMessageId: "m5" }, inThread)).toBe(false);
    expect(clears({ serverId: "b", itemIds: ["one"] }, inChannel)).toBe(false);
  });
});

describe("what a place on screen reads", () => {
  it("is the thread on a thread's screen, the channel on a channel's, up to what it drew", () => {
    expect(readOfPlace({ serverId: "a", channelId: "general", threadRootId: "root", drawnTo: "r4" })).toEqual({
      serverId: "a",
      threadRootId: "root",
      upToMessageId: "r4",
    });
    const channel = { serverId: "a", channelId: "general", upToMessageId: "m3" };
    expect(readOfPlace({ serverId: "a", channelId: "general", drawnTo: "m3" })).toEqual(channel);
    expect(readOfPlace({ serverId: "a", channelId: "general", threadRootId: undefined, drawnTo: "m3" })).toEqual(channel);
  });

  // Opened before the catch-up: reply 6 is not drawn yet, reply 4 is.
  it("keeps a thread's notification for a reply not yet drawn, and clears it once drawn", () => {
    const place = { serverId: "a", channelId: "general", threadRootId: "root" };
    const undrawn = { ...inThread, messageId: "r6" };
    expect(clears(readOfPlace({ ...place, drawnTo: "" }), undrawn)).toBe(false);
    expect(clears(readOfPlace({ ...place, drawnTo: "r4" }), undrawn)).toBe(false);
    expect(clears(readOfPlace({ ...place, drawnTo: "r4" }), { ...inThread, messageId: "r4" })).toBe(true);
    expect(clears(readOfPlace({ ...place, drawnTo: "r6" }), undrawn)).toBe(true);
    expect(clears(readOfPlace({ ...place, drawnTo: "r6" }), { ...inChannel, messageId: "m1" })).toBe(false);
  });

  // Scrolled up, the newer rows unloaded: the newest shown is m3.
  it("keeps a channel's notification past the range shown", () => {
    const read = readOfPlace({ serverId: "a", channelId: "general", drawnTo: "m3" });
    expect(clears(read, { ...inChannel, messageId: "m2" })).toBe(true);
    expect(clears(read, { ...inChannel, messageId: "m9" })).toBe(false);
    expect(clears(read, { ...inThread, messageId: "m2" })).toBe(false);
  });
});

// A read that stops short clears nothing past where it stopped: what
// came after is still unread on the server.
describe("what a bounded read clears", () => {
  const reply = (messageId: string, itemId = `i-${messageId}`) => ({ ...inThread, messageId, itemId });

  it("leaves a thread's notification newer than the reply named", () => {
    const read = { serverId: "a", threadRootId: "root", upToMessageId: "r09" };
    expect(clears(read, reply("r08"))).toBe(true);
    expect(clears(read, reply("r09"))).toBe(true);
    expect(clears(read, reply("r10"))).toBe(false);
    expect(clears(read, { ...reply("r08"), threadRootId: "another" })).toBe(false);
  });

  it("leaves a channel's notification newer than the marker", () => {
    const read = { serverId: "a", channelId: "general", upToMessageId: "m3" };
    expect(clears(read, { ...inChannel, messageId: "m3" })).toBe(true);
    expect(clears(read, { ...inChannel, messageId: "m4" })).toBe(false);
    expect(clears(read, { ...inChannel, channelId: "other", messageId: "m2" })).toBe(false);
  });

  it("leaves a conversation's notification newer than the message named", () => {
    const dm = { ...inChannel, kind: ActivityKind.DM, spaceId: "", channelId: "d1" };
    const read = { serverId: "a", channelId: "d1", upToMessageId: "m3" };
    expect(clears(read, { ...dm, messageId: "m2" })).toBe(true);
    expect(clears(read, { ...dm, messageId: "m4" })).toBe(false);
    expect(clears(read, { ...dm, channelId: "d2", messageId: "m2" })).toBe(false);
  });

  it("leaves a tab's or section's notification whose item is newer than the cutoff", () => {
    const read = { serverId: "a", activityTab: ActivityTab.THREADS, upToItemId: "i05" };
    expect(clears(read, reply("r1", "i05"))).toBe(true);
    expect(clears(read, reply("r2", "i06"))).toBe(false);
    expect(clears(read, { ...inChannel, itemId: "i01" })).toBe(false);
    const dms = { serverId: "a", activityTab: ActivityTab.FOR_YOU, section: ActivitySection.DIRECT_MESSAGES, upToItemId: "i05" };
    const dm = { ...inChannel, kind: ActivityKind.DM, spaceId: "", channelId: "d1" };
    expect(clears(dms, { ...dm, itemId: "i04" })).toBe(true);
    expect(clears(dms, { ...dm, itemId: "i07" })).toBe(false);
    expect(clears(dms, { ...inChannel, itemId: "i04" })).toBe(false);
  });

  // The Threads card showed reply 9; reply 10 came, a mention with its
  // notification; Read is swiped before the refetch lands.
  it("keeps the notification of a reply that came after the swiped card", () => {
    const swiped = { serverId: "a", threadRootId: "root", upToMessageId: "r09" };
    const mention = { ...reply("r10"), kind: ActivityKind.MENTION };
    expect(clears(swiped, reply("r09"))).toBe(true);
    expect(clears(swiped, mention)).toBe(false);
  });

  // One phone reads up to the older reply it drew; the ThreadRead the
  // other phone hears carries that marker.
  it("keeps the notification of a newer mention when a ThreadRead's marker is short of it", () => {
    const event = { serverId: "a", threadRootId: "root", upToMessageId: "r05" };
    expect(clears(event, reply("r04"))).toBe(true);
    expect(clears(event, { ...reply("r07"), kind: ActivityKind.MENTION })).toBe(false);
  });
});
