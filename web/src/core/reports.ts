import type { MessageAuthor } from "../gen/stoop/chat/v1/message_pb";
import {
  type MessageReport,
  MessageReportStatus,
  ReportReason,
} from "../gen/stoop/chat/v1/report_pb";
import { plainText } from "./markdown";

// Reporting a message to the space's moderators: what the report form
// offers and says, and how the moderators' queue reads a case, on web and
// on the phone.

// The longest note the server keeps (internal/chat/reports.go), in
// characters as it counts them: code points, so an emoji is one.
export const REPORT_NOTE_MAX = 500;

// A note's length as the server counts it.
export const reportNoteLength = (note: string): number =>
  Array.from(note).length;

// A note as typed, cut at the limit without splitting a character.
export function capReportNote(note: string): string {
  const characters = Array.from(note);
  return characters.length > REPORT_NOTE_MAX
    ? characters.slice(0, REPORT_NOTE_MAX).join("")
    : note;
}

// The reasons a report may give, in the order the form lists them.
export const REPORT_REASONS: { reason: ReportReason; label: string }[] = [
  { reason: ReportReason.HARASSMENT, label: "Harassment or bullying" },
  { reason: ReportReason.SPAM, label: "Spam" },
  { reason: ReportReason.EXPLICIT, label: "Explicit or violent content" },
  { reason: ReportReason.ILLEGAL, label: "Illegal or dangerous" },
  { reason: ReportReason.OTHER, label: "Something else" },
];

// Who sees a report and who doesn't, said before it is sent, in a public
// channel and a private one alike.
export function reportAudience(spaceName: string, authorName: string): string {
  return `The admins of ${spaceName} will see this message and that you reported it. ${authorName} is not told.`;
}

// What a sent report says, in place of the form.
export function reportSentAudience(
  spaceName: string,
  authorName: string,
): string {
  return `The admins of ${spaceName} will look at it. ${authorName} is not told.`;
}

// Whether the report form shows the "Also block" box for the message's
// author: only for a known account that still exists and is not blocked
// already. A list
// of blocks not yet loaded counts as none: blocking twice changes nothing.
export function reportOffersBlock(
  author: Pick<MessageAuthor, "id" | "deleted"> | undefined,
  blocked: readonly { id: string }[] | undefined,
): boolean {
  if (!author?.id || author.deleted) return false;
  return !blocked?.some((user) => user.id === author.id);
}

// The checkbox in the report form, and the lines the confirmation adds
// when it was ticked.
export const alsoBlockLabel = (name: string): string => `Also block ${name}`;

export const reportSentBlocked = (name: string): string =>
  `${name} is blocked.`;

export const reportSentBlockFailed = (name: string): string =>
  `Couldn't block ${name}.`;

// What a screen reader hears of the unticked box, in place of the
// explanation that shows once it is ticked.
export const ALSO_BLOCK_HINT =
  "Hides their messages and direct messages from you.";

// The form's send button: it says when sending also blocks.
export const sendReportLabel = (alsoBlock: boolean): string =>
  alsoBlock ? "Send report and block" : "Send report";

// The old "Report sent" step's block offer: its question and button.
// Unused once web and mobile drop the two-button step (the checkbox
// replaced it); kept only until mobile stops importing them.
export const blockOfferTitle = (authorName: string): string =>
  `Block ${authorName} too?`;

// What a block does, the same on every client, then where that client
// undoes one: web from a profile, mobile from Blocked people. The
// checkbox's helper line.
const BLOCK_OFFER_EFFECT =
  "Their messages in channels are hidden from you, there are no direct messages either way, and no alerts from them.";

export const BLOCK_OFFER_BODY = `${BLOCK_OFFER_EFFECT} You can undo this from your profile.`;

export const BLOCK_OFFER_BODY_MOBILE = `${BLOCK_OFFER_EFFECT} You can undo this under Blocked people on the You tab.`;

// Unused, like blockOfferTitle: kept only until mobile stops importing it.
export const blockOfferAction = (authorName: string): string =>
  `Block ${authorName}`;

// A reason as the form lists it.
export function reasonLabel(reason: ReportReason): string {
  return REPORT_REASONS.find((item) => item.reason === reason)?.label ?? "";
}

// Whether nothing of the message is kept: the retention sweep deleted it
// and blanked the copy.
export const reportCopyGone = (report: MessageReport): boolean =>
  report.snapshotText === "" && report.snapshotFiles.length === 0;

// An open case whose message still exists that the reader has no way
// into: a private channel they are not in. The server sends the copy
// and withholds the message's id. A server admin who never joined the
// space would read as outside a public channel too, but has no queue.
export const reportOutsideChannel = (report: MessageReport): boolean =>
  report.status === MessageReportStatus.OPEN &&
  report.messageId === "" &&
  !reportCopyGone(report);

// One line for a case: the copy's words, else its first file's name.
export function reportPreview(report: MessageReport): string {
  const text = plainText(report.snapshotText);
  if (text) return text;
  const first = report.snapshotFiles[0];
  return first ? `📎 ${first}` : "";
}
