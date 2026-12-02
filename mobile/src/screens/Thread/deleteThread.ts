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
  if (!rootId || message.id !== rootId || message.threadRootId) return false;
  return !!space && canDeleteAnyMessage(space);
}
