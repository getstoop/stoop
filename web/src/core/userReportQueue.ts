import { UserReportStatus } from "../gen/stoop/chat/v1/report_pb";
import { badgeCount } from "./unreads";

// How the server admins' queue of reports about people reads a case
// (Server admin → Reports): the counts it carries, said as sentences.

// The tab's Open chip: the count of open cases as the tab's badge says
// it, none when there are none.
export function openChipLabel(count: number): string {
  return count > 0 ? `Open · ${badgeCount(count)}` : "Open";
}

// "1 removed, 2 dismissed": the parts of a tally that are above zero.
const tally = (parts: [number, string][]): string =>
  parts
    .filter(([count]) => count > 0)
    .map(([count, word]) => `${count} ${word}`)
    .join(", ");

export type EarlierCounts = {
  earlierDeactivatedCount: number;
  earlierDismissedCount: number;
  reportedMessagesRemovedCount: number;
  reportedMessagesDismissedCount: number;
  reportedMessagesOpenCount: number;
};

// The sentences of the "Earlier reports" block, none when the person has
// no history in the last 90 days. "Their", never a guessed pronoun.
export function earlierReportLines(counts: EarlierCounts): string[] {
  const lines: string[] = [];
  const before = counts.earlierDeactivatedCount + counts.earlierDismissedCount;
  if (before > 0) {
    const times = before === 1 ? "once" : `${before} times`;
    const outcomes = tally([
      [counts.earlierDeactivatedCount, "deactivated"],
      [counts.earlierDismissedCount, "dismissed"],
    ]);
    lines.push(`Reported ${times} before in the last 90 days: ${outcomes}.`);
  }
  const messages =
    counts.reportedMessagesRemovedCount +
    counts.reportedMessagesDismissedCount +
    counts.reportedMessagesOpenCount;
  if (messages > 0) {
    const verb = messages === 1 ? "was" : "were";
    const outcomes = tally([
      [counts.reportedMessagesRemovedCount, "removed"],
      [counts.reportedMessagesDismissedCount, "dismissed"],
      [counts.reportedMessagesOpenCount, "still open"],
    ]);
    lines.push(
      `${messages} of their messages ${verb} reported in the last 90 days: ${outcomes}.`,
    );
  }
  return lines;
}

// The line in a closed case's opened row, and whether the account can
// still be reactivated from there: only a deactivation through the
// report, with the account still deactivated and not deleted since (a
// deleted account never comes back).
export function reactivationOffer(
  status: UserReportStatus,
  stillDeactivated: boolean,
  deleted: boolean,
  name: string,
): { text: string; canReactivate: boolean } | null {
  if (status !== UserReportStatus.DEACTIVATED) return null;
  if (deleted)
    return { text: "This account was deleted.", canReactivate: false };
  return stillDeactivated
    ? {
        text: `${name} can't log in. Reactivating lets them back in; the report stays closed.`,
        canReactivate: true,
      }
    : { text: "Reactivated since.", canReactivate: false };
}
