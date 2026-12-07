import { useQuery } from "@tanstack/react-query";
import { chatClient } from "./clients";

// The cases a page holds: the server's most. There is no paging: open
// cases are few, and closed ones are kept for 90 days.
export const USER_REPORTS_PAGE = 100;

// Both lists of reports about people; UserReportsChanged asks for them
// again (api/ws.ts).
export const USER_REPORTS_KEY = ["user-reports"] as const;

export const userReportsQuery = (closed: boolean) => ({
  queryKey: [...USER_REPORTS_KEY, closed ? "closed" : "open"],
  queryFn: async () =>
    (await chatClient.listUserReports({ closed, limit: USER_REPORTS_PAGE }))
      .reports,
});

// The open cases: one query for the rail's dot, the tab's count and the
// queue itself, since the server has no count of its own. Only for a
// server admin; the closed list is read by its own view.
export function useOpenUserReports(enabled: boolean) {
  return useQuery({ ...userReportsQuery(false), enabled });
}
