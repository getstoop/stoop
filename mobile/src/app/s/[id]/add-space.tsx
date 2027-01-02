import { useLocalSearchParams } from "expo-router";
import AddSpace from "../../../screens/AddSpace";
import { useCurrentServer } from "../../../servers";

// /s/<id>/add-space: joining a space with an invite link, or creating
// one, over the Spaces tab; with ?link=<invite link> when the web's
// open-in-app page hands one over for a server the phone has saved
// (links/OpenInviteHere.tsx).
export default function AddSpaceRoute() {
  const { link } = useLocalSearchParams<{ link?: string }>();
  // Keyed by the link, as the Invite route: a second hand-over while
  // the sheet is open sets the param and so starts it afresh.
  return <AddSpace key={link ?? ""} server={useCurrentServer()} initialLink={link ?? ""} />;
}
