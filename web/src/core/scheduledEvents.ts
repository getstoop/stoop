import { timestampDate } from "@bufbuild/protobuf/wkt";
import {
  EventResponse,
  type Message,
  type MessageAuthor,
  type ScheduledEvent,
} from "../gen/stoop/chat/v1/message_pb";
import { type Reader, slotLabel } from "./dates";

// An event as both apps read it (docs/architecture/messaging.md →
// Events): the card carries the title, times, place and who answered,
// and everything else (whether it is happening now, the reader's own
// answer, the line about who is going) is worked out here. The drawing is
// each app's own. Named "scheduled" so nothing here is mistaken for the
// browser's Event.

// An event with no end is treated as this long.
export const EVENT_DEFAULT_LENGTH_MS = 60 * 60 * 1000;

// The event a row is, or undefined for any other row. The card is a
// system message on the wire but is drawn as a card under its author, so
// the lists ask this first, as they do pollOf.
export function scheduledEventOf(message: Message): ScheduledEvent | undefined {
  const kind = message.event?.kind;
  return kind?.case === "scheduledEvent" ? kind.value : undefined;
}

export const isEventCard = (message: Message): boolean =>
  !!scheduledEventOf(message);

// Whether an update to a card only changed its answers: a card before and
// after at the same revision, which an edit and a cancel each raise.
// False when no earlier card is known, so the caller treats it as a
// change.
export function isAnswerOnly(
  before: Message | undefined,
  after: Message,
): boolean {
  const was = before && scheduledEventOf(before);
  const now = scheduledEventOf(after);
  return !!was && !!now && !after.deleted && was.revision === now.revision;
}

// When the event is live: from its start to its end, or to an hour after
// the start when it has none. Null for a card with no start, which the
// server never sends.
export function eventWindow(
  event: ScheduledEvent,
): { start: Date; end: Date } | null {
  if (!event.startsAt) return null;
  const start = timestampDate(event.startsAt);
  const end = event.endsAt
    ? timestampDate(event.endsAt)
    : new Date(start.getTime() + EVENT_DEFAULT_LENGTH_MS);
  return { start, end };
}

// Where an event stands at now. A cancel wins over the clock.
export type EventState = "upcoming" | "live" | "ended" | "cancelled";

export function eventState(event: ScheduledEvent, now: Date): EventState {
  if (event.cancelledAt) return "cancelled";
  const window = eventWindow(event);
  if (!window) return "ended";
  const at = now.getTime();
  if (at < window.start.getTime()) return "upcoming";
  if (at < window.end.getTime()) return "live";
  return "ended";
}

// Whether answers are still taken: the server refuses one once the event
// is over or cancelled.
export const takesAnswers = (state: EventState): boolean =>
  state === "upcoming" || state === "live";

// The card's badge.
export function eventBadge(state: EventState): string {
  switch (state) {
    case "upcoming":
      return "Event";
    case "live":
      return "Happening now";
    case "ended":
      return "Ended";
    case "cancelled":
      return "Cancelled";
  }
}

// The reader's own answer, from the two lists.
export function myEventResponse(
  event: ScheduledEvent,
  myUserId: string | undefined,
): EventResponse {
  if (!myUserId) return EventResponse.UNSPECIFIED;
  if (event.going.some((person) => person.id === myUserId))
    return EventResponse.GOING;
  if (event.notGoing.some((person) => person.id === myUserId))
    return EventResponse.NOT_GOING;
  return EventResponse.UNSPECIFIED;
}

// The answer to send when the reader presses Going or Can't go: that
// answer, or none when it is already theirs (a second press clears it).
export const nextEventResponse = (
  current: EventResponse,
  pressed: EventResponse,
): EventResponse => (current === pressed ? EventResponse.UNSPECIFIED : pressed);

// When the event is, in the reader's zone: "Fri, Dec 11, 8:00 PM", then
// " – 10:30 PM" for an end on the same day or the end's own day and time
// for one on another.
export function eventTimeLabel(
  event: ScheduledEvent,
  now: Date = new Date(),
  reader: Reader = {},
): string {
  if (!event.startsAt) return "";
  const start = timestampDate(event.startsAt);
  const from = slotLabel(start, now, reader);
  if (!event.endsAt) return from;
  const end = timestampDate(event.endsAt);
  const until =
    dayIn(start, reader) === dayIn(end, reader)
      ? end.toLocaleTimeString(reader.locale ?? [], {
          hour: "numeric",
          minute: "2-digit",
          timeZone: reader.timeZone,
        })
      : slotLabel(end, now, reader);
  return `${from} – ${until}`;
}

// The calendar day an instant falls on in the reader's zone.
const dayIn = (at: Date, reader: Reader): string =>
  new Intl.DateTimeFormat("en-US", {
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    timeZone: reader.timeZone,
  }).format(at);

// A link as the card shows it: without its http:// or https://, and
// without a lone slash at the end.
export function linkShown(link: string): string {
  return link.replace(/^https?:\/\//i, "").replace(/^([^/?#]+)\/$/, "$1");
}

// The line under the details: who is going and how many can't. names is
// how each person is called on screen (the reader is "You", first).
// "You and 3 others are going · 1 can’t", "Ana, Dev and Priya are going",
// "Nobody is going yet".
export function goingLine(
  event: ScheduledEvent,
  myUserId: string | undefined,
  nameOf: (person: MessageAuthor) => string,
): string {
  const mine = event.going.some((person) => person.id === myUserId);
  const others = event.going
    .filter((person) => person.id !== myUserId)
    .map(nameOf);
  const names = mine ? ["You", ...others] : others;
  const going = goingWords(names);
  const cannot = event.notGoing.length;
  return cannot > 0 ? `${going} · ${cannot} can’t` : going;
}

function goingWords(names: string[]): string {
  if (names.length === 0) return "Nobody is going yet";
  const plural = names.length > 1 || names[0] === "You";
  const verb = plural ? "are" : "is";
  if (names.length <= 3) return `${listWords(names)} ${verb} going`;
  const rest = names.length - 1;
  return `${names[0]} and ${rest} others are going`;
}

// "A", "A and B", "A, B and C".
function listWords(names: string[]): string {
  if (names.length < 2) return names.join("");
  return `${names.slice(0, -1).join(", ")} and ${names[names.length - 1]}`;
}

// The one-line preview of a card where a message is shown in brief (a
// pin, a search result, a linked message's card), as the server words it
// (previewOf in internal/chat): "Event: " and the title as typed. Null
// for any other row.
export function eventCardPreview(message: Message): string | null {
  const event = scheduledEventOf(message);
  if (!event) return null;
  return `Event: ${message.content || event.title}`;
}

// How someone who answered is called on a card (the mobile app's).
export const answererName = (person: MessageAuthor): string =>
  person.displayName || person.username || "Someone";

// The faces before the going line: the reader first, then the others in
// the order they answered, three at most.
export function goingFaces(
  event: ScheduledEvent,
  myUserId: string | undefined,
): MessageAuthor[] {
  const me = event.going.filter((person) => person.id === myUserId);
  const others = event.going.filter((person) => person.id !== myUserId);
  return [...me, ...others].slice(0, 3);
}

// What the reader may do to a card, as the server allows it; these only
// hide controls. Edit: its creator, while it is upcoming or live. Cancel:
// its creator or whoever moderates messages in the space, while it is
// upcoming or live. Delete: whoever moderates, in any state; its creator
// only once it has ended or been cancelled (before that they cancel it,
// which tells the people going). Pin: whoever pins in that place.
export function eventPermissions({
  message,
  myUserId,
  canModerate,
  canPin,
  now,
}: {
  message: Message;
  myUserId: string | undefined;
  // messages.moderate in the space.
  canModerate: boolean;
  // Whoever pins messages here.
  canPin: boolean;
  now: Date;
}): { edit: boolean; cancel: boolean; delete: boolean; pin: boolean } {
  const event = scheduledEventOf(message);
  if (!event || message.deleted)
    return { edit: false, cancel: false, delete: false, pin: false };
  const mine = !!myUserId && message.author?.id === myUserId;
  const open = takesAnswers(eventState(event, now));
  return {
    edit: mine && open,
    cancel: open && (mine || canModerate),
    delete: canModerate || (mine && !open),
    pin: canPin,
  };
}
