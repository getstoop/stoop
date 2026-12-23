import { ChannelKind } from "@stoop/gen/stoop/chat/v1/channel_pb";
import { useIsFocused } from "expo-router";
import { type ComponentProps, useEffect } from "react";
import { View } from "react-native";
import { useOpenPlace } from "../../hooks/useOpenPlace";
import { useTheme } from "../../theme";
import Channel from "./index";
import { roomRoute } from "./routes";
import { useChannelLog } from "./useChannelLog";

// What a space channel's route shows: the channel screen, unless the
// channel turns out to be a voice room, whose chat is only ever shown
// inside the room's own screen. A notification and a shared link name a
// channel by its ID alone, so its kind is known only once its header
// has loaded, which the channel screen is waiting for too: until then
// it stands here as it opens, and then the room takes its place, on
// Chat at the message asked for, or on Call with none. No message of a
// room's chat is drawn here, or read.
export default function ChannelOrRoom(props: Omit<ComponentProps<typeof Channel>, "under">) {
  const { server, spaceId, channelId, focusId } = props;
  const theme = useTheme();
  const focused = useIsFocused();
  const openPlace = useOpenPlace();
  const { state } = useChannelLog(server, spaceId, channelId);
  const room = state.header?.channel.kind === ChannelKind.VOICE;
  useEffect(() => {
    if (room && focused) openPlace(roomRoute(server.id, spaceId, channelId, { focus: focusId }), "replace");
  }, [room, focused, openPlace, server.id, spaceId, channelId, focusId]);
  if (room) return <View style={{ flex: 1, backgroundColor: theme.surface }} />;
  return <Channel {...props} />;
}
