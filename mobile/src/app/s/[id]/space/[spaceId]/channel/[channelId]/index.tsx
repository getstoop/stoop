import { useLocalSearchParams } from "expo-router";
import ChannelOrRoom from "../../../../../../../screens/Channel/ChannelOrRoom";
import { useCurrentServer } from "../../../../../../../servers";

export default function ChannelRoute() {
  const { spaceId, channelId, focus, focusAt } = useLocalSearchParams<{
    spaceId: string;
    channelId: string;
    focus?: string;
    focusAt?: string;
  }>();
  return (
    <ChannelOrRoom
      server={useCurrentServer()}
      spaceId={spaceId}
      channelId={channelId}
      focusId={focus}
      focusAt={focusAt}
    />
  );
}
