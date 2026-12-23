import { ChannelKind } from "@stoop/gen/stoop/chat/v1/channel_pb";
import { channelRoute, roomRoute } from "./routes";

// The route to a channel's chat, at a message or with none, by the
// channel's kind; `kind` is left out by a caller that doesn't know it.
// What opens a voice room, and on which side: mobile/README.md → Voice.
export function chatRoute(
  serverId: string,
  spaceId: string,
  channelId: string,
  kind: ChannelKind | undefined,
  focus?: string,
  focusAt?: string,
) {
  if (kind === ChannelKind.VOICE) return roomRoute(serverId, spaceId, channelId, { focus, chat: true });
  const route = channelRoute(serverId, spaceId, channelId, focus, focusAt);
  // A message says Chat by itself, and a conversation is never a room.
  if (kind !== undefined || !spaceId || focus) return route;
  return { ...route, params: { ...route.params, side: "chat" } };
}
