import { reportOffersBlock, reportSentBlocked, reportSentBlockFailed } from "@stoop/core/reports";
import type { MessageAuthor } from "@stoop/gen/stoop/chat/v1/message_pb";

// What the report sheet decides around its "Also block" checkbox
// (ReportSheet, AlsoBlockRow).

// Whether the sheet has the checkbox at all (core/reports
// reportOffersBlock: a known account that still exists and is not
// blocked already). A block list not loaded yet counts as nobody
// blocked, so the box shows.
export function alsoBlockShown(
  person: Pick<MessageAuthor, "id" | "deleted"> | undefined,
  blocked: ReadonlySet<string> | undefined,
): boolean {
  return reportOffersBlock(person, blocked ? Array.from(blocked, (id) => ({ id })) : undefined);
}

// What the screen says once the report is in: "Report sent", and after
// it what became of the block the box asked for, if it did.
export function reportSentNotice(name: string, block: "none" | "blocked" | "failed"): string {
  if (block === "blocked") return `Report sent. ${reportSentBlocked(name)}`;
  if (block === "failed") return `Report sent. ${reportSentBlockFailed(name)}`;
  return "Report sent";
}

// What Send report reads: "Sending…" while either request is out,
// "Send report and block" with the box ticked.
export function sendLabel(ticked: boolean, sending: boolean): string {
  if (sending) return "Sending…";
  return ticked ? "Send report and block" : "Send report";
}
