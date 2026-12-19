import DeleteAccount from "../../../screens/DeleteAccount";
import { useCurrentServer } from "../../../servers";

// /s/<id>/delete-account: deleting your account on this server, over the
// You tab.
export default function DeleteAccountRoute() {
  return <DeleteAccount server={useCurrentServer()} />;
}
