import { botState } from "../core/botAccess";
import type {
  Delivery,
  OutgoingWebhook,
} from "../gen/stoop/integrations/v1/webhook_pb";

// Pure helpers for the Integrations sections (docs/architecture/integrations.md).

// A message that directly mentions the hook's bot (mentionUserId).
export const MENTION_EVENT = "message.mentioned";

// The mention trigger is last: its row in the dialog carries a picker.
export const EVENT_TYPES: { key: string; label: string }[] = [
  { key: "message.created", label: "A message is posted" },
  { key: "message.updated", label: "A message is edited" },
  { key: "message.deleted", label: "A message is deleted" },
  { key: "member.joined", label: "Someone joins" },
  { key: "member.left", label: "Someone leaves or is removed" },
  { key: "channel.created", label: "A channel is created" },
  { key: "channel.deleted", label: "A channel is deleted" },
  { key: MENTION_EVENT, label: "A message mentions" },
];

// An event's label. The mention trigger names its bot by the handle
// given, or as "a bot" when the reader can't know which.
export function eventLabel(key: string, mentionHandle?: string): string {
  const label = EVENT_TYPES.find((e) => e.key === key)?.label ?? key;
  if (key !== MENTION_EVENT) return label;
  return mentionHandle ? `${label} @${mentionHandle}` : `${label} a bot`;
}

// What an outgoing hook sends, as the tables print it. handleOf is the
// username behind a user id, when the reader has it.
export function sendsText(
  hook: Pick<OutgoingWebhook, "eventTypes" | "mentionUserId">,
  handleOf: (userId: string) => string | undefined,
): string {
  return hook.eventTypes
    .map((key) =>
      eventLabel(
        key,
        key === MENTION_EVENT ? handleOf(hook.mentionUserId) : undefined,
      ),
    )
    .join(", ");
}

// Shared with the mobile app (core/botAccess.ts).
export type { BotState } from "../core/botAccess";
export { botState };

// The receiver as a member sees it: scheme and host, never the path.
export function hostOf(url: string): string {
  try {
    const u = new URL(url);
    return `${u.protocol}//${u.host}`;
  } catch {
    return url;
  }
}

export type DeliveryState = "delivered" | "failed" | "pending";

export function deliveryState(d: Delivery): DeliveryState {
  if (!d.finishedAt) return "pending";
  const code = d.statusCode ?? 0;
  return code >= 200 && code < 300 ? "delivered" : "failed";
}

// One line for the log: the outcome and what the receiver said.
export function deliveryText(d: Delivery): string {
  const state = deliveryState(d);
  const attempts = `${d.attempts} attempt${d.attempts === 1 ? "" : "s"}`;
  if (state === "pending") {
    return d.attempts > 0
      ? `Retrying · ${attempts}`
      : `Waiting to send · ${attempts}`;
  }
  const status = d.statusCode ? `HTTP ${d.statusCode}` : d.error || "no answer";
  return state === "delivered"
    ? `Delivered (${status}) · ${attempts}`
    : `Failed (${status}) · ${attempts}`;
}
