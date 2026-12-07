import { useRouterState } from "@tanstack/react-router";
import { useEffect, useRef } from "react";
import { useUserReportStore } from "../stores/userReport";
import { UserReportModal } from "./UserReportModal";

// Shows the dialog for reporting a person while one is asked for
// (stores/userReport.ts). Mounted at the root route. A move to another
// page (browser back, a session ending and the redirect to sign in)
// closes it, so it never stands over a page it was not opened on.
export function UserReportHost() {
  const userId = useUserReportStore((s) => s.userId);
  const close = useUserReportStore((s) => s.close);
  const pathname = useRouterState({ select: (s) => s.location.pathname });
  const was = useRef(pathname);
  useEffect(() => {
    if (was.current !== pathname) {
      was.current = pathname;
      close();
    }
  }, [pathname, close]);
  if (!userId) return null;
  return <UserReportModal key={userId} userId={userId} onClose={close} />;
}
