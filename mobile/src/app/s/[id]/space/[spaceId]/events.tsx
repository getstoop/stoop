import { useLocalSearchParams } from "expo-router";
import Events from "../../../../../screens/Events";
import { useCurrentServer } from "../../../../../servers";

export default function EventsRoute() {
  const { spaceId } = useLocalSearchParams<{ spaceId: string }>();
  return <Events server={useCurrentServer()} spaceId={spaceId} />;
}
