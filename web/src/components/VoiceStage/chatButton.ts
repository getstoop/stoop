import { badgeCount } from "../../core/unreads";

// The room's unread mark on the stage's chat button, by the row's own
// rule (VoiceChannel): the server's count of unread mentions and replies
// (mutes applied) whenever there is one, a thread's included, else a dot
// while the room is unread and not muted. The mark and the button's name
// both come from here, so they cannot disagree.
export type ChatMarkKind = { count: string } | "dot" | null;

export function chatMarkOf(
  alertCount: number,
  alerting: boolean,
): ChatMarkKind {
  if (alertCount > 0) return { count: badgeCount(alertCount) };
  return alerting ? "dot" : null;
}

// The chat button's name and tooltip: what pressing it does, and while
// the chat is hidden, what is waiting in it.
export function chatButtonLabel(hidden: boolean, mark: ChatMarkKind): string {
  if (!hidden) return "Hide chat";
  if (mark === "dot") return "Show chat, unread messages";
  if (mark)
    return `Show chat, ${mark.count} unread ${mark.count === "1" ? "mention" : "mentions"}`;
  return "Show chat";
}
