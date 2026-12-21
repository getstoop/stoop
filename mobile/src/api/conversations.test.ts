import { create, type MessageInitShape } from "@bufbuild/protobuf";
import { ActivityItemSchema } from "@stoop/gen/stoop/chat/v1/activity_pb";
import { MessageSchema } from "@stoop/gen/stoop/chat/v1/message_pb";
import {
  ActivityItemCreatedSchema,
  ActivityReadSchema,
  ChannelReadSchema,
  ServerEventSchema,
  ThreadMutedSchema,
  ThreadReadSchema,
} from "@stoop/gen/stoop/realtime/v1/realtime_pb";
import { describe, expect, it } from "vitest";
import { touchesConversations } from "./conversations";

const event = (payload: MessageInitShape<typeof ServerEventSchema>["payload"]) =>
  create(ServerEventSchema, { payload });

describe("touchesConversations", () => {
  it("reloads on a message edited in a conversation", () => {
    const payload = { case: "messageUpdated", value: create(MessageSchema, { spaceId: "" }) } as const;
    expect(touchesConversations(event(payload))).toBe(true);
  });

  // Every vote is a poll's whole row as an update; it changes no
  // conversation's newest message or unread count.
  it("leaves a poll's update in a conversation: a vote changes nothing listed", () => {
    const payload = {
      case: "messageUpdated",
      value: create(MessageSchema, {
        spaceId: "",
        event: { kind: { case: "poll", value: { question: "Friday?" } } },
      }),
    } as const;
    expect(touchesConversations(event(payload))).toBe(false);
  });

  it("reloads on a poll or its closing row arriving in a conversation", () => {
    const poll = create(MessageSchema, {
      spaceId: "",
      event: { kind: { case: "poll", value: { question: "Friday?" } } },
    });
    const closed = create(MessageSchema, {
      spaceId: "",
      event: { kind: { case: "pollClosed", value: { question: "Friday?" } } },
    });
    expect(touchesConversations(event({ case: "messageCreated", value: poll }))).toBe(true);
    expect(touchesConversations(event({ case: "messageCreated", value: closed }))).toBe(true);
  });

  // A conversation's count is its unread items, its threads' included.
  it.each([
    ["its timeline read", { case: "channelRead", value: create(ChannelReadSchema, { spaceId: "" }) }],
    ["one of its threads read", { case: "threadRead", value: create(ThreadReadSchema, { spaceId: "" }) }],
    ["one of its threads muted", { case: "threadMuted", value: create(ThreadMutedSchema, { spaceId: "" }) }],
    ["Activity read", { case: "activityRead", value: create(ActivityReadSchema, {}) }],
    [
      "an item about a reply kept in its thread",
      {
        case: "activityItemCreated",
        value: create(ActivityItemCreatedSchema, { item: create(ActivityItemSchema, { spaceId: "", threadRootId: "r" }) }),
      },
    ],
  ] as const)("reloads on %s", (_name, payload) => {
    expect(touchesConversations(event(payload))).toBe(true);
  });

  it.each([
    ["a space's thread read", { case: "threadRead", value: create(ThreadReadSchema, { spaceId: "s1" }) }],
    ["a space's thread muted", { case: "threadMuted", value: create(ThreadMutedSchema, { spaceId: "s1" }) }],
    [
      "an item in a space",
      { case: "activityItemCreated", value: create(ActivityItemCreatedSchema, { item: create(ActivityItemSchema, { spaceId: "s1" }) }) },
    ],
  ] as const)("leaves %s", (_name, payload) => {
    expect(touchesConversations(event(payload))).toBe(false);
  });
});
