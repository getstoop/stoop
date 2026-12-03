import { useLocalSearchParams } from "expo-router";
import Profile from "../../../../screens/Profile";
import { useCurrentServer } from "../../../../servers";

export default function ProfileRoute() {
  const { userId, dmId, overPeople } = useLocalSearchParams<{ userId: string; dmId?: string; overPeople?: string }>();
  return <Profile server={useCurrentServer()} userId={userId} dmId={dmId} overPeople={overPeople === "1"} />;
}
