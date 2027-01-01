import { isPollRow } from "@stoop/core/polls";
import { isAnswerOnly } from "@stoop/core/scheduledEvents";
import type { LinkedMessage } from "@stoop/core/shareLinks";
import type { Message } from "@stoop/gen/stoop/chat/v1/message_pb";
import type { ServerEvent } from "@stoop/gen/stoop/realtime/v1/realtime_pb";

// Which events from a server's socket make what the linked-message cards
// hold stale. Ready follows a reconnect, after which anything may have
// been missed.

// Whether the message held for a link may have changed: an edit or its
// deletion, or its whole thread's. As on web, a vote on a poll and an
// answer to an event are updates that change nothing a card shows; nor
// does a pin or a reaction.
export function messageStale(
  payload: ServerEvent["payload"],
  { messageId, threadRootId }: LinkedMessage,
  held: Message | null | undefined,
): boolean {
  switch (payload.case) {
    case "ready":
      return true;
    case "messageUpdated": {
      const message = payload.value;
      if (message.id !== messageId) return false;
      return message.deleted || !(isPollRow(message) || isAnswerOnly(held ?? undefined, message));
    }
    case "messageDeleted":
      return payload.value.messageId === messageId || payload.value.messageId === threadRootId;
    default:
      return false;
  }
}

// Whether the channels held for a space may have changed: one of them,
// or whether the reader is in the space.
export function channelsStale(payload: ServerEvent["payload"], spaceId: string): boolean {
  switch (payload.case) {
    case "ready":
      return true;
    case "channelCreated":
    case "channelUpdated":
    case "channelDeleted":
    case "memberRemoved":
    case "spaceDeleted":
      return payload.value.spaceId === spaceId;
    case "spaceJoined":
      return payload.value.space?.id === spaceId;
    default:
      return false;
  }
}
