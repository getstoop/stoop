import { Code, ConnectError } from "@connectrpc/connect";
import type { EventGroup, EventGroupKey } from "@stoop/core/eventList";
import { isEventCard } from "@stoop/core/scheduledEvents";
import type { Message, ScheduledEvent } from "@stoop/gen/stoop/chat/v1/message_pb";
import type { ServerEvent } from "@stoop/gen/stoop/realtime/v1/realtime_pb";
import type { SpaceEvents } from "../../api/events";

// The Events screen's own rules (./index.tsx, ./useEvents.ts), pure so
// they can be tested: what a load answered, the list as rows, how many
// a row says are going, and which socket events make the list stale.
// The groups, a row's date tile and its time are web's Events page's
// (core/eventList), so both apps list alike.

export type EventsLoad =
  | { state: "loading" }
  | { state: "ready"; token: string; data: SpaceEvents }
  // Only the server saying the session is over counts as signed out.
  | { state: "ended" }
  // The reader is no longer in the space.
  | { state: "gone" }
  // A server saved before the minimum version rose, without ListEvents.
  | { state: "outdated" }
  // Never loaded; a later load that fails keeps what was shown.
  | { state: "failed" };

// What a failed load is: the session over, the space no longer the
// reader's, a server too old for events (Unimplemented), or the server
// out of reach.
export function eventsFailure(err: unknown): "ended" | "gone" | "outdated" | "failed" {
  if (!(err instanceof ConnectError)) return "failed";
  if (err.code === Code.Unauthenticated) return "ended";
  if (err.code === Code.NotFound || err.code === Code.PermissionDenied) return "gone";
  if (err.code === Code.Unimplemented) return "outdated";
  return "failed";
}

// The list as a FlatList draws it: each group's heading, then its rows.
export type EventListItem = { kind: "heading"; key: EventGroupKey } | { kind: "row"; card: Message };

export function eventListItems(groups: readonly EventGroup[]): EventListItem[] {
  return groups.flatMap((group): EventListItem[] => [
    { kind: "heading", key: group.key },
    ...group.cards.map((card) => ({ kind: "row" as const, card })),
  ]);
}

// How many are going, as a row counts them; nothing while nobody is.
export const goingCount = (event: ScheduledEvent): string =>
  event.going.length > 0 ? `${event.going.length} going` : "";

// Whether an event from the server's socket may have changed the list,
// which is then asked for again: a card posted in the space; any card of
// the space updated (an answer, an edit, a cancel); a held card deleted,
// or while a request is out any message of the space deleted, since the
// answer on its way may predate it; the space changed (its name, voice
// turned on or off) or deleted, a channel of it made, changed or deleted,
// the reader added to or taken out of a private one, a member removed;
// and Ready after a reconnect, when anything may have been missed.
export function eventsStaleAfter(
  payload: ServerEvent["payload"],
  spaceId: string,
  cards: readonly Message[],
  pending = false,
): boolean {
  switch (payload.case) {
    case "ready":
      return true;
    case "messageCreated":
    case "messageUpdated":
      return payload.value.spaceId === spaceId && isEventCard(payload.value);
    case "messageDeleted": {
      const { messageId } = payload.value;
      return payload.value.spaceId === spaceId && (pending || cards.some((card) => card.id === messageId));
    }
    case "channelCreated":
    case "channelUpdated":
    case "channelDeleted":
    case "channelMemberJoined":
    case "channelMemberLeft":
    case "memberRemoved":
    case "spaceDeleted":
      return payload.value.spaceId === spaceId;
    case "spaceUpdated":
      return payload.value.space?.id === spaceId;
    default:
      return false;
  }
}
