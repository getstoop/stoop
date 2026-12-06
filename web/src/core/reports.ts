import { ReportReason } from "../gen/stoop/chat/v1/report_pb";

// Reporting a message to the space's moderators: what the report form
// offers and says, on web and on the phone.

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
