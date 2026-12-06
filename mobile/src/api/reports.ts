import type { ReportReason } from "@stoop/gen/stoop/chat/v1/report_pb";
import { chatClient } from "./clients";

// Reporting a message to its space's moderators (the message menu's
// Report message). The answer is the same whether or not someone
// reported it first: a later report joins the open case.

const TIMEOUT_MS = 10000;

export async function reportMessage(
  origin: string,
  token: string,
  messageId: string,
  reason: ReportReason,
  note: string,
): Promise<void> {
  await chatClient(origin, token).reportMessage({ messageId, reason, note }, { timeoutMs: TIMEOUT_MS });
}
