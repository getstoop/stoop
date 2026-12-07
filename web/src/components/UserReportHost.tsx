import { useUserReportStore } from "../stores/userReport";
import { UserReportModal } from "./UserReportModal";

// Shows the dialog for reporting a person while one is asked for
// (stores/userReport.ts). Mounted at the root route.
export function UserReportHost() {
  const userId = useUserReportStore((s) => s.userId);
  const close = useUserReportStore((s) => s.close);
  if (!userId) return null;
  return <UserReportModal key={userId} userId={userId} onClose={close} />;
}
