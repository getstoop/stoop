import { create } from "@bufbuild/protobuf";
import { ChannelSchema } from "@stoop/gen/stoop/chat/v1/channel_pb";
import {
  MessageSchema,
  PollSchema,
  ScheduledEventSchema,
  SystemEventSchema,
} from "@stoop/gen/stoop/chat/v1/message_pb";
import { SpaceSchema } from "@stoop/gen/stoop/chat/v1/space_pb";
import {
  ChannelDeletedSchema,
  MemberRemovedSchema,
  MessageDeletedSchema,
  MessagePinnedSchema,
  ReadySchema,
  type ServerEvent,
  SpaceDeletedSchema,
  SpaceJoinedSchema,
  SpaceUpdatedSchema,
} from "@stoop/gen/stoop/realtime/v1/realtime_pb";
import { describe, expect, it } from "vitest";
import { channelsGone, channelsStale, messageGone, messageStale } from "./stale";

const target = { spaceId: "s1", channelId: "c1", messageId: "m1", threadRootId: "root" };
const ready: ServerEvent["payload"] = { case: "ready", value: create(ReadySchema) };
const updated = (fields: Parameters<typeof create<typeof MessageSchema>>[1]): ServerEvent["payload"] => ({
  case: "messageUpdated",
  value: create(MessageSchema, { id: "m1", ...fields }),
});
const deleted = (messageId: string): ServerEvent["payload"] => ({
  case: "messageDeleted",
  value: create(MessageDeletedSchema, { messageId }),
});

describe("messageGone", () => {
  it("counts the message's deletion, and no other's", () => {
    expect(messageGone(deleted("m1"), target, null)).toBe(true);
    expect(messageGone(updated({ deleted: true }), target, null)).toBe(true);
    expect(messageGone(deleted("m2"), target, null)).toBe(false);
    expect(messageGone(updated({ content: "new words" }), target, null)).toBe(false);
  });

  it("counts the thread of a reply whose link names no thread, by the message held", () => {
    const link = { ...target, threadRootId: "" };
    const held = create(MessageSchema, { id: "m1", threadRootId: "root" });
    expect(messageGone(deleted("root"), link, held)).toBe(true);
    expect(messageGone(deleted("other"), link, held)).toBe(false);
  });

  it("counts its whole thread's and its channel's", () => {
    expect(messageGone(deleted("root"), target, null)).toBe(true);
    const gone = (channelId: string): ServerEvent["payload"] => ({
      case: "channelDeleted",
      value: create(ChannelDeletedSchema, { channelId }),
    });
    expect(messageGone(gone("c1"), target, null)).toBe(true);
    expect(messageGone(gone("c2"), target, null)).toBe(false);
  });
});

describe("messageStale", () => {
  it("counts a reconnect", () => {
    expect(messageStale(ready, target, undefined)).toBe(true);
  });

  it("counts an edit of the message, and of no other", () => {
    expect(messageStale(updated({ content: "new words" }), target, null)).toBe(true);
    expect(messageStale(updated({ id: "m2" }), target, null)).toBe(false);
  });

  it("counts joining its space, where edits and deletions went unheard", () => {
    const joined = (id: string): ServerEvent["payload"] => ({
      case: "spaceJoined",
      value: create(SpaceJoinedSchema, { space: create(SpaceSchema, { id }) }),
    });
    expect(messageStale(joined("s1"), target, null)).toBe(true);
    expect(messageStale(joined("s2"), target, null)).toBe(false);
  });

  it("leaves out a vote", () => {
    const event = create(SystemEventSchema, { kind: { case: "poll", value: create(PollSchema) } });
    expect(messageStale(updated({ event }), target, null)).toBe(false);
  });

  it("leaves out an answer to an event, but not a change of it", () => {
    const card = (revision: number) => ({
      event: create(SystemEventSchema, {
        kind: { case: "scheduledEvent", value: create(ScheduledEventSchema, { revision }) },
      }),
    });
    const held = create(MessageSchema, { id: "m1", ...card(1) });
    expect(messageStale(updated(card(1)), target, held)).toBe(false);
    expect(messageStale(updated(card(2)), target, held)).toBe(true);
  });

  it("leaves out a pin, which the card doesn't show", () => {
    const value = create(MessagePinnedSchema, { messageId: "m1", pinned: true });
    expect(messageStale({ case: "messagePinned", value }, target, null)).toBe(false);
  });
});

describe("channelsGone", () => {
  const removed = (spaceId: string, userId: string): ServerEvent["payload"] => ({
    case: "memberRemoved",
    value: create(MemberRemovedSchema, { spaceId, userId }),
  });

  it("counts the reader leaving the space, and nobody else", () => {
    expect(channelsGone(removed("s1", "me"), "s1", "me")).toBe(true);
    expect(channelsGone(removed("s1", "june"), "s1", "me")).toBe(false);
    expect(channelsGone(removed("s2", "me"), "s1", "me")).toBe(false);
  });

  it("counts the space's deletion", () => {
    const value = create(SpaceDeletedSchema, { spaceId: "s1" });
    expect(channelsGone({ case: "spaceDeleted", value }, "s1", "me")).toBe(true);
    expect(channelsGone({ case: "spaceDeleted", value }, "s2", "me")).toBe(false);
  });
});

describe("channelsStale", () => {
  it("counts a reconnect", () => {
    expect(channelsStale(ready, "s1")).toBe(true);
  });

  it("counts a change to one of the space's channels, and of no other's", () => {
    const value = create(ChannelSchema, { spaceId: "s1" });
    expect(channelsStale({ case: "channelUpdated", value }, "s1")).toBe(true);
    expect(channelsStale({ case: "channelCreated", value }, "s1")).toBe(true);
    expect(channelsStale({ case: "channelUpdated", value }, "s2")).toBe(false);
    const gone = create(ChannelDeletedSchema, { spaceId: "s1" });
    expect(channelsStale({ case: "channelDeleted", value: gone }, "s1")).toBe(true);
  });

  it("counts the space's settings, its voice switch among them", () => {
    const value = create(SpaceUpdatedSchema, { space: create(SpaceSchema, { id: "s1" }) });
    expect(channelsStale({ case: "spaceUpdated", value }, "s1")).toBe(true);
    expect(channelsStale({ case: "spaceUpdated", value }, "s2")).toBe(false);
  });

  it("counts joining the space", () => {
    const joined = create(SpaceJoinedSchema, { space: create(SpaceSchema, { id: "s1" }) });
    expect(channelsStale({ case: "spaceJoined", value: joined }, "s1")).toBe(true);
  });
});
