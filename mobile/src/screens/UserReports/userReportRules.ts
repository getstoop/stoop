import type { UserReport, UserReportSubject } from "@stoop/gen/stoop/chat/v1/report_pb";
import type { ServerEvent } from "@stoop/gen/stoop/realtime/v1/realtime_pb";

// The server admins' Reports screen's rules and wording (./index.tsx,
// ./useUserReports.ts, the You tab's Reports row), pure so they can be
// tested.

export type UserReportsLoad =
  | { state: "loading" }
  | { state: "ready"; token: string; reports: UserReport[] }
  // Only the server saying the session is over counts as signed out.
  | { state: "ended" }
  // The reader is not a server admin (any more).
  | { state: "gone" }
  // Never loaded; a later load that fails keeps what was shown.
  | { state: "failed" };

// The title pill's second line: the server and how many cases are open,
// or the server alone with none.
export function userReportsSubtitle(serverName: string, open: number): string {
  return open > 0 ? `${serverName} · ${open} open` : serverName;
}

// Whether an event may have changed the open cases: one opened, gained a
// report or closed (UserReportsChanged), or Ready after a reconnect,
// when anything may have been missed.
export function userReportsStaleAfter(payload: ServerEvent["payload"]): boolean {
  return payload.case === "ready" || payload.case === "userReportsChanged";
}

// Where a failed action is said once the list has loaded again: on its
// card while the case is still listed (a refusal: the owner, the last
// active admin; or the reload failed and the card stays), or in the
// screen's notice when the reload took the card away (another admin
// closed the case meanwhile), so the admin still learns it failed.
export function failureShownOn(reportId: string, after: UserReportsLoad): "card" | "notice" {
  return after.state === "ready" && !after.reports.some((report) => report.id === reportId) ? "notice" : "card";
}

// What a card offers besides Dismiss: Deactivate, unless the person owns
// the server (refused by the server) or is deactivated already.
export function canDeactivate(subject: UserReportSubject | undefined): boolean {
  return !!subject && !subject.owner && !subject.deactivated;
}

// The badge beside the person's name for their part on the server.
export function subjectRole(subject: UserReportSubject | undefined): string {
  if (subject?.owner) return "owner";
  if (subject?.admin) return "admin";
  return "";
}

const times = (n: number) => (n === 1 ? "once" : n === 2 ? "twice" : `${n} times`);

// The parts of a breakdown that are above zero: "1 deactivated, 2 dismissed".
function parts(counts: [number, string][]): string {
  return counts
    .filter(([n]) => n > 0)
    .map(([n, word]) => `${n} ${word}`)
    .join(", ");
}

// What the server says of the person's past in the last 90 days, as one
// muted line: earlier closed cases about them, and their messages
// reported. Empty when there is none. Always "their": the app guesses no
// pronoun.
export function earlierReportsLine(report: UserReport): string {
  const earlier = report.earlierDeactivatedCount + report.earlierDismissedCount;
  const messages =
    report.reportedMessagesRemovedCount + report.reportedMessagesDismissedCount + report.reportedMessagesOpenCount;
  const sentences: string[] = [];
  if (earlier > 0) {
    const breakdown = parts([
      [report.earlierDeactivatedCount, "deactivated"],
      [report.earlierDismissedCount, "dismissed"],
    ]);
    sentences.push(`Reported ${times(earlier)} before in the last 90 days: ${breakdown}.`);
  }
  if (messages > 0) {
    const breakdown = parts([
      [report.reportedMessagesRemovedCount, "removed"],
      [report.reportedMessagesDismissedCount, "dismissed"],
      [report.reportedMessagesOpenCount, "open"],
    ]);
    const were = messages === 1 ? "was" : "were";
    sentences.push(`${messages} of their messages ${were} reported in the last 90 days: ${breakdown}.`);
  }
  return sentences.join(" ");
}

// The person as a card names them.
export const subjectName = (subject: UserReportSubject | undefined): string =>
  subject?.displayName || subject?.username || "Someone";

// Deactivate's question, asked with the system's alert.
export const deactivateTitle = (username: string): string => `Deactivate @${username}?`;
export const DEACTIVATE_BODY =
  "They'll be signed out everywhere and can't log in until reactivated. Their messages stay, and the report closes.";

// The notice once the server has deactivated them.
export const deactivatedNotice = (username: string): string => `@${username} is deactivated. The report is closed.`;
