import { useLocalSearchParams } from "expo-router";
import Members from "../../../../../../../screens/Members";
import { useCurrentServer } from "../../../../../../../servers";

export default function MembersRoute() {
  const { spaceId, channelId } = useLocalSearchParams<{ spaceId: string; channelId: string }>();
  return <Members server={useCurrentServer()} spaceId={spaceId} channelId={channelId} />;
}
