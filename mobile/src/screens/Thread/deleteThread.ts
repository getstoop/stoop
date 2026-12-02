import { type ChannelLog, isShown } from "@stoop/core/channelLog";
import { canDeleteAnyMessage } from "@stoop/core/permissions";
import type { Message } from "@stoop/gen/stoop/chat/v1/message_pb";
import type { Space } from "@stoop/gen/stoop/chat/v1/space_pb";

// Whether a message's menu offers Delete thread, which takes the first
// message and every reply with it: on the thread's own screen, on its
// first message alone, to whoever may moderate messages in the channel's
// space, as web's thread panel decides it. A direct message has no space,
// so no moderators.
export function mayDeleteThread({
  message,
  rootId,
  space,
}: {
  message: Message;
  // The thread the screen shows; the channel's list shows none.
  rootId: string | undefined;
  // The channel's space; none for a direct message.
  space: Space | undefined;
}): boolean {
  if (!rootId || message.id !== rootId) return false;
  return !!space && canDeleteAnyMessage(space);
}

// Whether the log still has a thread to show for the root: not held yet,
// live, or a placeholder over replies.
export function rootStands(log: ChannelLog, rootId: string): boolean {
  const held = log.rows.get(rootId);
  return !held || isShown(held);
}

// The log the thread's screen draws from. While its own Delete thread is
// out, and as it closes after it, the screen stays on the thread as it
// last stood (`standing`) once the root has gone from the live log, by
// its own patch or by the root's event landing before the answer, rather
// than saying the thread isn't available on its way out. At any other
// time it is the live log, so a thread someone else deletes shows as
// gone.
export function logWhileDeleting({
  live,
  standing,
  rootId,
  deleting,
}: {
  live: ChannelLog;
  // The last log this screen drew in which the root stood, if any.
  standing: ChannelLog | undefined;
  rootId: string;
  // This screen's own Delete thread is out, or it is closing after it.
  deleting: boolean;
}): ChannelLog {
  if (!deleting || !standing || rootStands(live, rootId)) return live;
  return standing;
}
