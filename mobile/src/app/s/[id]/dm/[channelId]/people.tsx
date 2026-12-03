import { useLocalSearchParams } from "expo-router";
import Members from "../../../../../screens/Members";
import { useCurrentServer } from "../../../../../servers";

// Who is in a group conversation: the Members screen with no space.
export default function PeopleRoute() {
  const { channelId } = useLocalSearchParams<{ channelId: string }>();
  return <Members server={useCurrentServer()} spaceId="" channelId={channelId} />;
}
