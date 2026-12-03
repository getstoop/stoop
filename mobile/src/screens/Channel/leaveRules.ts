import { type Channel, ChannelKind } from "@stoop/gen/stoop/chat/v1/channel_pb";
import {
  ChannelDeletedSchema,
  type ServerEvent,
  ServerEventSchema,
} from "@stoop/gen/stoop/realtime/v1/realtime_pb";
import { create } from "@bufbuild/protobuf";

// The rules of leaving a channel from its title menu (ChannelTitleMenu,
// useLeaveChannel).

// What a leave out to the server is held under, across every screen of
// the channel.
export function leaveKey(serverId: string, channelId: string): string {
  return `${serverId}:${channelId}`;
}

// Where Leave channel is offered: a private text channel of a space.
// Web offers it in any private channel, a voice room included; here a
// voice room's chat has no title menu yet. The server has no leaving a
// public channel; a direct message is closed, not left.
export function offersLeave(channel: Pick<Channel, "private" | "kind">, inSpace: boolean): boolean {
  return inSpace && channel.private && channel.kind === ChannelKind.TEXT;
}

// What the reader is asked first, in web's words.
export const LEAVE_ACTION = "Leave channel";
export function leaveConfirm(channelName: string): { title: string; body: string } {
  return {
    title: `Leave ${channelName}?`,
    body: "You won't see this channel or anything in it. Coming back takes someone who manages channels adding you.",
  };
}

// What a refusal is headed, over the server's reason.
export const LEAVE_REFUSED = "Couldn't leave the channel";

// What the screen does with the server's answer, which may land late:
// act on it (go back, or say the refusal) while it is the screen on top
// and still shows the channel asked about; wait while another screen is
// over it; drop it once the screen has gone or shows another channel.
export function afterLeaveAnswer(screen: {
  mounted: boolean;
  sameChannel: boolean;
  focused: boolean;
}): "act" | "wait" | "drop" {
  if (!screen.mounted || !screen.sameChannel) return "drop";
  return screen.focused ? "act" : "wait";
}

// The event the server sends the reader's devices when they leave a
// channel (internal/chat removeFromChannel), told to this device too,
// which can't know whether the server's has come.
export function channelLeftEvent(spaceId: string, channelId: string): ServerEvent {
  return create(ServerEventSchema, {
    payload: { case: "channelDeleted", value: create(ChannelDeletedSchema, { spaceId, channelId }) },
  });
}
