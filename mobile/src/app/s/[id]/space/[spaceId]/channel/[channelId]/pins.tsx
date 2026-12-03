import { useLocalSearchParams } from "expo-router";
import Pins from "../../../../../../../screens/Pins";
import { useCurrentServer } from "../../../../../../../servers";

export default function PinsRoute() {
  const { spaceId, channelId } = useLocalSearchParams<{ spaceId: string; channelId: string }>();
  return <Pins server={useCurrentServer()} spaceId={spaceId} channelId={channelId} />;
}
