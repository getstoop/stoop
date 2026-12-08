import { Code, ConnectError } from "@connectrpc/connect";
import { type Reader, slotLabel } from "@stoop/core/dates";
import { eventState, eventWindow, isScheduledEventRow, scheduledEventOf } from "@stoop/core/scheduledEvents";
import type { Message, ScheduledEvent } from "@stoop/gen/stoop/chat/v1/message_pb";
import type { ServerEvent } from "@stoop/gen/stoop/realtime/v1/realtime_pb";
import type { SpaceEvents } from "../../api/events";

// The Events screen's rules (./index.tsx, ./useEvents.ts), pure so they
// can be tested: what a load answered, the groups the cards fall into by
// the reader's clock, what a row says, and which socket events make the
// list stale.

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

export type EventGroupKey = "now" | "week" | "later";

export const EVENT_GROUP_TITLES: Record<EventGroupKey, string> = {
  now: "Happening now",
  week: "This week",
  later: "Later",
};

// How far ahead "This week" reaches: the next seven days from now, so
// the line does not move with a locale's first day of the week.
const WEEK_MS = 7 * 24 * 60 * 60 * 1000;

// The group an event is in at `now`, or null once it has ended or been
// cancelled: the server lists what was live or to come when asked, and
// the clock takes an event off the list as the screen stays open.
export function eventGroupOf(event: ScheduledEvent, now: Date): EventGroupKey | null {
  const state = eventState(event, now);
  if (state === "live") return "now";
  if (state !== "upcoming") return null;
  const window = eventWindow(event);
  if (!window) return null;
  return window.start.getTime() - now.getTime() < WEEK_MS ? "week" : "later";
}

export type EventGroup = { key: EventGroupKey; cards: Message[] };

// The cards in their groups, each kept in the order given (the server's,
// earliest start first), empty groups left out.
export function eventGroups(cards: readonly Message[], now: Date): EventGroup[] {
  const groups: Record<EventGroupKey, Message[]> = { now: [], week: [], later: [] };
  for (const card of cards) {
    const event = scheduledEventOf(card);
    const key = event && eventGroupOf(event, now);
    if (key) groups[key].push(card);
  }
  return (["now", "week", "later"] as const)
    .filter((key) => groups[key].length > 0)
    .map((key) => ({ key, cards: groups[key] }));
}

// The list as a FlatList draws it: each group's heading, then its rows.
export type EventListItem = { kind: "heading"; key: EventGroupKey } | { kind: "row"; card: Message };

export function eventListItems(groups: readonly EventGroup[]): EventListItem[] {
  return groups.flatMap((group): EventListItem[] => [
    { kind: "heading", key: group.key },
    ...group.cards.map((card) => ({ kind: "row" as const, card })),
  ]);
}

// The date tile at the start of a row: the start's weekday and day of the
// month in the reader's zone ("Fri", "11").
export function eventTile(event: ScheduledEvent, reader: Reader = {}): { weekday: string; day: string } | null {
  const window = eventWindow(event);
  if (!window) return null;
  const part = (options: Intl.DateTimeFormatOptions) =>
    window.start.toLocaleDateString(reader.locale ?? [], { ...options, timeZone: reader.timeZone });
  return { weekday: part({ weekday: "short" }), day: part({ day: "numeric" }) };
}

// The calendar day an instant falls on in the reader's zone.
const dayIn = (at: Date, reader: Reader): string =>
  new Intl.DateTimeFormat("en-US", {
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    timeZone: reader.timeZone,
  }).format(at);

// The time on a row, in the reader's zone. The tile gives the day, so a
// live row says when it started ("Started 6:30 PM") and a row this week
// only its times ("8:00 PM – 10:30 PM"); a later one says its day too
// ("Thu, Dec 17, 7:00 PM"), since the tile has no month. An end on
// another day always carries its day.
export function eventRowTime(event: ScheduledEvent, now: Date, reader: Reader = {}): string {
  const window = eventWindow(event);
  if (!window) return "";
  const clock = (at: Date) =>
    at.toLocaleTimeString(reader.locale ?? [], { hour: "numeric", minute: "2-digit", timeZone: reader.timeZone });
  const group = eventGroupOf(event, now);
  if (group === "now") return `Started ${clock(window.start)}`;
  const from = group === "later" ? slotLabel(window.start, now, reader) : clock(window.start);
  if (!event.endsAt) return from;
  const to = dayIn(window.end, reader) === dayIn(window.start, reader) ? clock(window.end) : slotLabel(window.end, now, reader);
  return `${from} – ${to}`;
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
      return payload.value.spaceId === spaceId && isScheduledEventRow(payload.value);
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
