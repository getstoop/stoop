import { create } from "@bufbuild/protobuf";
import type { ChannelHeader } from "@stoop/core/channelHeader";
import { NO_ROOMS } from "@stoop/core/channelHeader";
import { NO_CHANNELS } from "@stoop/core/mentions";
import { ChannelSchema } from "@stoop/gen/stoop/chat/v1/channel_pb";
import { DirectMessageSchema } from "@stoop/gen/stoop/chat/v1/chat_pb";
import { MessageAuthorSchema } from "@stoop/gen/stoop/chat/v1/message_pb";
import { MemberUpdatedSchema, ServerEventSchema } from "@stoop/gen/stoop/realtime/v1/realtime_pb";
import { describe, expect, it } from "vitest";
import { changesConversationPeople } from "./conversationPeople";

const updated = (userId: string, spaceId: string) =>
  create(ServerEventSchema, { payload: { case: "memberUpdated", value: create(MemberUpdatedSchema, { userId, spaceId }) } });

const conversation = (...ids: string[]): ChannelHeader => ({
  space: undefined,
  dm: create(DirectMessageSchema, {
    participants: ids.map((id) => create(MessageAuthorSchema, { id, username: id })),
  }),
  channel: create(ChannelSchema, { id: "dm" }),
  memberCount: ids.length,
  myUserId: "me",
  channels: NO_CHANNELS,
  rooms: NO_ROOMS,
  members: [],
  groups: [],
});

describe("changesConversationPeople", () => {
  it("reloads for one of the conversation's people, told through a space they share", () => {
    expect(changesConversationPeople(updated("alan", "space-1"), "", conversation("me", "alan"))).toBe(true);
  });

  it("reloads for one of its people told with no space (no space shared)", () => {
    expect(changesConversationPeople(updated("alan", ""), "", conversation("me", "alan"))).toBe(true);
  });

  it("reloads for anyone in a group conversation", () => {
    expect(changesConversationPeople(updated("bea", "space-1"), "", conversation("me", "alan", "bea"))).toBe(true);
  });

  it("leaves it alone for someone else's change in a space", () => {
    expect(changesConversationPeople(updated("carl", "space-1"), "", conversation("me", "alan"))).toBe(false);
  });

  it("is no business of a space's channel", () => {
    expect(changesConversationPeople(updated("alan", "space-1"), "space-1", conversation("me", "alan"))).toBe(false);
  });

  it("asks again before the header, when the people are not known yet", () => {
    expect(changesConversationPeople(updated("alan", "space-1"), "", null)).toBe(true);
  });

  it("ignores other events", () => {
    const read = create(ServerEventSchema, { payload: { case: "ready", value: {} } });
    expect(changesConversationPeople(read, "", conversation("me", "alan"))).toBe(false);
  });
});
