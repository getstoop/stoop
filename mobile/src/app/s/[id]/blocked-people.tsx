import BlockedPeople from "../../../screens/BlockedPeople";
import { useCurrentServer } from "../../../servers";

// /s/<id>/blocked-people: who you have blocked on this server, over the
// You tab.
export default function BlockedPeopleRoute() {
  return <BlockedPeople server={useCurrentServer()} />;
}
