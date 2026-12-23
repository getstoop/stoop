import { useLocalSearchParams } from "expo-router";
import ChannelOrRoom from "../../../../../../../screens/Channel/ChannelOrRoom";
import { useCurrentServer } from "../../../../../../../servers";

// ?side=chat is for a channel that may be a voice room: its chat, with
// no message (screens/Channel/chatRoute).
export default function ChannelRoute() {
  const { spaceId, channelId, focus, focusAt, side } = useLocalSearchParams<{
    spaceId: string;
    channelId: string;
    focus?: string;
    focusAt?: string;
    side?: string;
  }>();
  return (
    <ChannelOrRoom
      server={useCurrentServer()}
      spaceId={spaceId}
      channelId={channelId}
      focusId={focus}
      focusAt={focusAt}
      toChat={side === "chat"}
    />
  );
}
