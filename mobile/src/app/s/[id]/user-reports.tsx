import UserReports from "../../../screens/UserReports";
import { useCurrentServer } from "../../../servers";

// /s/<id>/user-reports: the server's open reports about people, for its
// admins, over the You tab.
export default function UserReportsRoute() {
  return <UserReports server={useCurrentServer()} />;
}
