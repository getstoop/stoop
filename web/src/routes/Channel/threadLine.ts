import type { ThreadSummary } from "../../gen/stoop/chat/v1/message_pb";

// What a thread's line says of its new replies. Red (alert) when they
// are at the reader. The "@" (at) means a reply names or answers them,
// which only a space can tell: in a conversation every unread reply is
// at the reader because it is a conversation, so the line is red with no
// "@" and its label does not say it mentions them
// (docs/architecture/messaging.md → Threads).
export interface ThreadLine {
  unread: number;
  alert: boolean;
  at: boolean;
  label: string;
}

export function threadLine(
  thread: Pick<ThreadSummary, "replyCount" | "unreadCount" | "atYou" | "muted">,
  conversation: boolean,
): ThreadLine {
  const count = thread.replyCount;
  const unread = thread.unreadCount;
  const alert = unread > 0 && thread.atYou;
  const at = alert && !conversation;
  const label = `${count} ${count === 1 ? "reply" : "replies"}${unread > 0 ? `, ${unread} new` : ""}${at ? ", mentions you" : ""}${thread.muted ? ", muted" : ""}, open the thread`;
  return { unread, alert, at, label };
}
