import type { ThreadSummary } from "../../gen/stoop/chat/v1/message_pb";
import type { ChannelLog } from "./types";

// The reader's own half of a root's thread summary: not a row fact, so it
// carries no seq. The server fills it per request; the app patches it
// here from its own read and mute events, on the held copy at the held
// seq. A threadChanged event keeps it through withViewerHalf (rows.ts).
export type ThreadOverlay = Partial<
  Pick<
    ThreadSummary,
    "participating" | "muted" | "unreadCount" | "atYou" | "lastReadMessageId"
  >
>;

// Nothing when the root isn't held, has no summary, or already reads so.
// The read marker only moves forward, as the server's does, so a read
// that lands late never takes it back.
export function withThreadOverlay(
  log: ChannelLog,
  rootId: string,
  patch: ThreadOverlay,
): ChannelLog {
  const held = log.rows.get(rootId);
  if (!held?.thread) return log;
  const thread = { ...held.thread, ...patch };
  if (thread.lastReadMessageId < held.thread.lastReadMessageId)
    thread.lastReadMessageId = held.thread.lastReadMessageId;
  if (
    thread.participating === held.thread.participating &&
    thread.muted === held.thread.muted &&
    thread.unreadCount === held.thread.unreadCount &&
    thread.atYou === held.thread.atYou &&
    thread.lastReadMessageId === held.thread.lastReadMessageId
  )
    return log;
  const rows = new Map(log.rows);
  rows.set(rootId, { ...held, thread });
  return { ...log, rows };
}
