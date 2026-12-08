import type { UserReport, UserReportOutcome } from "@stoop/gen/stoop/chat/v1/report_pb";
import { chatClient } from "./clients";

// The server admins' side of reporting a person (screens/UserReports):
// the server's open cases about people, and closing one.

const TIMEOUT_MS = 10000;

// The cases a load holds at most: the server's most. No paging, as the
// space's Reports screen: a full page says older ones are not shown. The
// server keeps no count, so the You tab's count is this list's length.
export const USER_REPORTS_PAGE = 100;

// Newest first, never a case about the reader. PermissionDenied for a
// reader who is not a server admin.
export async function loadOpenUserReports(origin: string, token: string): Promise<UserReport[]> {
  const { reports } = await chatClient(origin, token).listUserReports(
    { closed: false, limit: USER_REPORTS_PAGE },
    { timeoutMs: TIMEOUT_MS },
  );
  return reports;
}

// Closes a case: Deactivate deactivates the account first, and a refusal
// (the owner, the last active admin) leaves the case open.
export async function resolveUserReport(
  origin: string,
  token: string,
  reportId: string,
  outcome: UserReportOutcome,
): Promise<void> {
  await chatClient(origin, token).resolveUserReport({ reportId, outcome }, { timeoutMs: TIMEOUT_MS });
}
