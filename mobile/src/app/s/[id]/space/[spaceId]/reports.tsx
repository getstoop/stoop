import { useLocalSearchParams } from "expo-router";
import Reports from "../../../../../screens/Reports";
import { useCurrentServer } from "../../../../../servers";

export default function ReportsRoute() {
  const { spaceId } = useLocalSearchParams<{ spaceId: string }>();
  return <Reports server={useCurrentServer()} spaceId={spaceId} />;
}
