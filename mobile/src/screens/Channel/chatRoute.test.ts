import { ChannelKind } from "@stoop/gen/stoop/chat/v1/channel_pb";
import { describe, expect, it } from "vitest";
import { chatRoute } from "./chatRoute";
import { channelRoute, roomRoute } from "./routes";

const at = { id: "a", spaceId: "space", channelId: "c1" };
const room = "/s/[id]/space/[spaceId]/voice/[channelId]";
const channel = "/s/[id]/space/[spaceId]/channel/[channelId]";

describe("chatRoute", () => {
  it("is a voice room's own screen at the message", () => {
    expect(chatRoute("a", "space", "c1", ChannelKind.VOICE, "m1", "ask")).toEqual({
      pathname: room,
      params: { ...at, focus: "m1" },
    });
  });

  it("is the room's Chat side with no message", () => {
    expect(chatRoute("a", "space", "c1", ChannelKind.VOICE)).toEqual({
      pathname: room,
      params: { ...at, side: "chat" },
    });
  });

  it("is the channel screen for a text channel", () => {
    expect(chatRoute("a", "space", "c1", ChannelKind.TEXT, "m1", "ask")).toEqual({
      pathname: channel,
      params: { ...at, focus: "m1", focusAt: "ask" },
    });
    expect(chatRoute("a", "space", "c1", ChannelKind.TEXT)).toEqual({ pathname: channel, params: at });
  });

  it("is the channel's route, which finds the kind out, while that isn't known", () => {
    expect(chatRoute("a", "space", "c1", undefined, "m1")).toEqual({
      pathname: channel,
      params: { ...at, focus: "m1" },
    });
  });

  it("asks that route for the chat of what may be a room, with no message", () => {
    expect(chatRoute("a", "space", "c1", undefined)).toEqual({ pathname: channel, params: { ...at, side: "chat" } });
  });

  it("is a conversation's, which has no space", () => {
    expect(chatRoute("a", "", "c1", undefined)).toEqual({
      pathname: "/s/[id]/dm/[channelId]",
      params: { id: "a", channelId: "c1" },
    });
    expect(chatRoute("a", "", "c1", undefined, "m1")).toEqual({
      pathname: "/s/[id]/dm/[channelId]",
      params: { id: "a", channelId: "c1", focus: "m1" },
    });
  });
});

describe("channelRoute", () => {
  it("names no side, so a shared link to a room opens it on Call", () => {
    expect(channelRoute("a", "space", "c1")).toEqual({ pathname: channel, params: at });
  });
});

describe("roomRoute", () => {
  it("names no side for the room itself, which opens on Call", () => {
    expect(roomRoute("a", "space", "c1")).toEqual({ pathname: room, params: at });
  });
});
