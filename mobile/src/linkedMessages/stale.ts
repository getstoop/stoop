import { isPollRow } from "@stoop/core/polls";
import { isAnswerOnly } from "@stoop/core/scheduledEvents";
import type { LinkedMessage } from "@stoop/core/shareLinks";
import type { Message } from "@stoop/gen/stoop/chat/v1/message_pb";
import type { ServerEvent } from "@stoop/gen/stoop/realtime/v1/realtime_pb";

// Which events from a server's socket make what the linked-message cards
// hold stale. Ready follows a reconnect, after which anything may have
// been missed.

// Whether the message a link names was deleted, or its whole thread or
// channel was. A root deleted while it has replies arrives as an update;
// a deleted thread says so of its root alone, and a link to a reply also
// sent to the channel doesn't name that, so the message held is asked.
export function messageGone(
  payload: ServerEvent["payload"],
  { channelId, messageId, threadRootId }: LinkedMessage,
  held: Message | null | undefined,
): boolean {
  switch (payload.case) {
    case "messageUpdated":
      return payload.value.deleted && payload.value.id === messageId;
    case "messageDeleted":
      return [messageId, threadRootId, held?.threadRootId].includes(payload.value.messageId);
    case "channelDeleted":
      return payload.value.channelId === channelId;
    default:
      return false;
  }
}

// Whether the message held for a link may have changed. Joining its
// space counts: what happened there before was not heard. As on web, a
// vote on a poll and an answer to an event are updates that change
// nothing a card shows; nor does a pin or a reaction.
export function messageStale(
  payload: ServerEvent["payload"],
  { spaceId, messageId }: LinkedMessage,
  held: Message | null | undefined,
): boolean {
  switch (payload.case) {
    case "ready":
      return true;
    case "messageUpdated": {
      const message = payload.value;
      if (message.id !== messageId || message.deleted) return false;
      return !(isPollRow(message) || isAnswerOnly(held ?? undefined, message));
    }
    case "spaceJoined":
      return payload.value.space?.id === spaceId;
    default:
      return false;
  }
}

// Whether a space's channels are no longer the reader's to see: it was
// deleted, or they left it or were removed.
export function channelsGone(
  payload: ServerEvent["payload"],
  spaceId: string,
  myUserId: string | undefined,
): boolean {
  switch (payload.case) {
    case "spaceDeleted":
      return payload.value.spaceId === spaceId;
    case "memberRemoved":
      return payload.value.spaceId === spaceId && payload.value.userId === myUserId;
    default:
      return false;
  }
}

// Whether the channels held for a space may have changed: one of them,
// the space's settings (its voice rooms are left out while voice is
// off), or the reader joining it.
export function channelsStale(payload: ServerEvent["payload"], spaceId: string): boolean {
  switch (payload.case) {
    case "ready":
      return true;
    case "channelCreated":
    case "channelUpdated":
    case "channelDeleted":
      return payload.value.spaceId === spaceId;
    case "spaceJoined":
    case "spaceUpdated":
      return payload.value.space?.id === spaceId;
    default:
      return false;
  }
}
