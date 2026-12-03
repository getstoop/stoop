import { useLocalSearchParams } from "expo-router";
import Channel from "../../../../../../../screens/Channel";
import { useCurrentServer } from "../../../../../../../servers";

export default function ChannelRoute() {
  const { spaceId, channelId, focus, focusAt } = useLocalSearchParams<{
    spaceId: string;
    channelId: string;
    focus?: string;
    focusAt?: string;
  }>();
  return (
    <Channel server={useCurrentServer()} spaceId={spaceId} channelId={channelId} focusId={focus} focusAt={focusAt} />
  );
}
