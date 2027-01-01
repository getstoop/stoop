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
  SpaceJoinedSchema,
} from "@stoop/gen/stoop/realtime/v1/realtime_pb";
import { describe, expect, it } from "vitest";
import { channelsStale, messageStale } from "./stale";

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

describe("messageStale", () => {
  it("counts a reconnect", () => {
    expect(messageStale(ready, target, undefined)).toBe(true);
  });

  it("counts an edit or a deletion of the message, and of no other", () => {
    expect(messageStale(updated({ content: "new words" }), target, null)).toBe(true);
    expect(messageStale(updated({ id: "m2" }), target, null)).toBe(false);
    expect(messageStale(deleted("m1"), target, null)).toBe(true);
    expect(messageStale(deleted("m2"), target, null)).toBe(false);
  });

  it("counts the deletion of the whole thread a reply is in", () => {
    expect(messageStale(deleted("root"), target, null)).toBe(true);
  });

  it("leaves out a vote, but not the poll's deletion", () => {
    const event = create(SystemEventSchema, { kind: { case: "poll", value: create(PollSchema) } });
    expect(messageStale(updated({ event }), target, null)).toBe(false);
    expect(messageStale(updated({ event, deleted: true }), target, null)).toBe(true);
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

  it("counts joining or leaving the space", () => {
    const joined = create(SpaceJoinedSchema, { space: create(SpaceSchema, { id: "s1" }) });
    expect(channelsStale({ case: "spaceJoined", value: joined }, "s1")).toBe(true);
    const removed = create(MemberRemovedSchema, { spaceId: "s1", userId: "june" });
    expect(channelsStale({ case: "memberRemoved", value: removed }, "s1")).toBe(true);
  });
});
