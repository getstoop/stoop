import { ChannelKind } from "@stoop/gen/stoop/chat/v1/channel_pb";
import { channelRoute, roomRoute } from "./routes";

// Where a space channel's chat opens, for whatever goes to one of its
// messages: a voice room's in the room's own screen, on its Chat side,
// where the call and its controls are; a text channel's in the channel
// screen. A caller that doesn't know the channel's kind (a tapped
// notification, a shared link, a list still loading) leaves it out: the
// channel's route finds it out as it opens, and hands a voice room to
// its screen (ChannelOrRoom). Going to the room itself, for its call,
// is roomRoute alone.
export function chatRoute(
  serverId: string,
  spaceId: string,
  channelId: string,
  kind: ChannelKind | undefined,
  focus?: string,
  focusAt?: string,
) {
  return kind === ChannelKind.VOICE
    ? roomRoute(serverId, spaceId, channelId, { focus, chat: true })
    : channelRoute(serverId, spaceId, channelId, focus, focusAt);
}
