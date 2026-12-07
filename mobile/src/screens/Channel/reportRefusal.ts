import { Code, ConnectError } from "@connectrpc/connect";
import { userReportRefusal } from "@stoop/core/userReports";
import { errorText, unreached } from "../../api/errors";

// What a refused report says (ReportSheet), in web's words for the
// hourly limit and for a message gone meanwhile (deleted, or a private
// channel the reader has left); anything else is "Couldn't send the
// report." with the server's words as a sentence, or "Try again." when
// it gave none or never answered.
export function reportRefusal(err: unknown): string {
  if (err instanceof ConnectError) {
    if (err.code === Code.ResourceExhausted) return "You've sent too many reports in the last hour. Try again later.";
    if (err.code === Code.NotFound) return "This message is no longer available, so it can't be reported.";
  }
  return refusalSentence(err);
}

// The same for a report of a person (ProfileReportSheet), in the words
// web uses (core/userReports).
export function userReportFailure(err: unknown): string {
  const plain = userReportRefusal(err instanceof ConnectError ? err.code : undefined);
  return plain ?? refusalSentence(err);
}

function refusalSentence(err: unknown): string {
  const said = unreached(err) ? "" : errorText(err).trim();
  if (!said) return "Couldn't send the report. Try again.";
  const sentence = said[0].toUpperCase() + said.slice(1);
  return `Couldn't send the report. ${sentence}${/[.!?]$/.test(sentence) ? "" : "."}`;
}
