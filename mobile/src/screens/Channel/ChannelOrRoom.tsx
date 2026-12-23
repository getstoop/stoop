import { useIsFocused } from "expo-router";
import { type ComponentProps, useEffect, useSyncExternalStore } from "react";
import { View } from "react-native";
import { useOpenPlace } from "../../hooks/useOpenPlace";
import { useTheme } from "../../theme";
import Channel from "./index";
import { roomRoute } from "./routes";
import { useChannelLog } from "./useChannelLog";

// What a space channel's route shows: the channel screen, or, once the
// channel is known to be a voice room, the room's own screen in this
// one's place. It is for a caller that couldn't tell the two apart
// (mobile/README.md → Voice).
export default function ChannelOrRoom({
  toChat,
  ...props
}: Omit<ComponentProps<typeof Channel>, "under"> & { toChat: boolean }) {
  const { server, spaceId, channelId, focusId } = props;
  const theme = useTheme();
  const focused = useIsFocused();
  const openPlace = useOpenPlace();
  const { engine } = useChannelLog(server, spaceId, channelId);
  const room = useSyncExternalStore(engine.subscribe, engine.isVoice);
  useEffect(() => {
    if (room && focused) openPlace(roomRoute(server.id, spaceId, channelId, { focus: focusId, chat: toChat }), "replace");
  }, [room, focused, openPlace, server.id, spaceId, channelId, focusId, toChat]);
  if (room) return <View style={{ flex: 1, backgroundColor: theme.surface }} />;
  return <Channel {...props} />;
}
