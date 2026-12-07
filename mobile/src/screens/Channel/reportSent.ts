import { reportOffersBlock } from "@stoop/core/reports";
import type { MessageAuthor } from "@stoop/gen/stoop/chat/v1/message_pb";
import { errorText } from "../../api/errors";

// What the report sheet does once its report is in, and with the answer
// to the block it then offers (ReportSheet, ReportSentStep).

// A report the server has taken: the sheet becomes its "Report sent"
// step, offering a block of the message's author, only while it is
// still up and there is someone to block (core/reports
// reportOffersBlock: a known account that still exists and is not
// blocked already; a block list not loaded yet counts as none).
// Otherwise the sheet goes, if it has not already, and the screen says
// "Report sent".
export function afterReportSent({
  sheetUp,
  author,
  blocked,
}: {
  // The sheet is mounted and not on its way out.
  sheetUp: boolean;
  author: Pick<MessageAuthor, "id" | "deleted"> | undefined;
  blocked: readonly { id: string }[] | undefined;
}): "offer" | "notice" {
  return sheetUp && reportOffersBlock(author, blocked) ? "offer" : "notice";
}

// A refused block: said in the step, over its buttons, in the server's
// words (or the runtime's, for one that never answered) while the sheet
// is up; once it has gone, the screen's to say, by name.
export function blockRefusal({
  sheetUp,
  authorName,
  err,
}: {
  sheetUp: boolean;
  authorName: string;
  err: unknown;
}): { where: "step" | "screen"; text: string } {
  const title = `Couldn't block ${authorName}`;
  if (!sheetUp) return { where: "screen", text: title };
  return { where: "step", text: errorText(err).trim() || title };
}
