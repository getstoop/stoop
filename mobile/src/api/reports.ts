import type { Channel } from "@stoop/gen/stoop/chat/v1/channel_pb";
import type { MessageReport, MessageReportOutcome, ReportReason } from "@stoop/gen/stoop/chat/v1/report_pb";
import type { Space } from "@stoop/gen/stoop/chat/v1/space_pb";
import { chatClient } from "./clients";

// Reporting a message to its space's moderators (the message menu's
// Report message), a person to the server's admins (the profile's
// Report), and the moderators' side of it (screens/Reports).

const TIMEOUT_MS = 10000;

// The cases a load holds at most: the server's most. There is no paging,
// as on web: open cases are few, and a full page says older ones are not
// shown.
export const REPORTS_PAGE = 100;

// The answer is the same whether or not someone reported it first: a
// later report joins the open case.
export async function reportMessage(
  origin: string,
  token: string,
  messageId: string,
  reason: ReportReason,
  note: string,
): Promise<void> {
  await chatClient(origin, token).reportMessage({ messageId, reason, note }, { timeoutMs: TIMEOUT_MS });
}

// A person reported to the server's admins, from their profile. A repeat
// succeeds as the first did.
export async function reportUser(
  origin: string,
  token: string,
  userId: string,
  reason: ReportReason,
  note: string,
): Promise<void> {
  await chatClient(origin, token).reportUser({ userId, reason, note }, { timeoutMs: TIMEOUT_MS });
}

export type OpenReports = {
  // The space, for its name and the open count (Space.openReportCount).
  space: Space;
  // The reader's channels in it, for which of the cases' channels are
  // private: one they are not in is not among them.
  channels: Channel[];
  // Newest first, never a case about the reader's own message.
  reports: MessageReport[];
};

// A space's open cases, with the space and its channels, asked together
// so the count and the list agree.
export async function loadOpenReports(origin: string, token: string, spaceId: string): Promise<OpenReports> {
  const chat = chatClient(origin, token);
  const options = { timeoutMs: TIMEOUT_MS };
  const [{ space }, { channels }, { reports }] = await Promise.all([
    chat.getSpace({ spaceId }, options),
    chat.listChannels({ spaceId }, options),
    chat.listMessageReports({ spaceId, closed: false, limit: REPORTS_PAGE }, options),
  ]);
  if (!space) throw new Error("The server answered with no space.");
  return { space, channels, reports };
}

// Closes a case: Remove deletes the message too. A case already closed
// succeeds and changes nothing.
export async function resolveReport(
  origin: string,
  token: string,
  reportId: string,
  outcome: MessageReportOutcome,
): Promise<void> {
  await chatClient(origin, token).resolveMessageReport({ reportId, outcome }, { timeoutMs: TIMEOUT_MS });
}
