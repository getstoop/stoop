import {
  EventResponse,
  type Message,
  type ScheduledEvent,
} from "../gen/stoop/chat/v1/message_pb";
import { type Reader, slotLabel } from "./dates";
import {
  eventState,
  eventWindow,
  myEventResponse,
  scheduledEventOf,
} from "./scheduledEvents";

// A space's Events page as both apps read it (docs/architecture/web.md →
// Events): the cards ListEvents returns, earliest first, put into three
// groups by the reader's clock. The server lists what is live or still to
// come when asked; the clock moves an event into Happening now and off
// the list as the page stays open.

export type EventGroupKey = "now" | "week" | "later";

export const EVENT_GROUP_TITLES: Record<EventGroupKey, string> = {
  now: "Happening now",
  week: "This week",
  later: "Later",
};

// How far ahead "This week" reaches: the next seven days from now, so
// the line does not move with a locale's first day of the week.
const WEEK_MS = 7 * 24 * 60 * 60 * 1000;

// The group an event is in at now, or null once it has ended or is
// cancelled (the list no longer shows it).
export function eventGroupOf(
  event: ScheduledEvent,
  now: Date,
): EventGroupKey | null {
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
export function eventGroups(cards: Message[], now: Date): EventGroup[] {
  const groups: Record<EventGroupKey, Message[]> = {
    now: [],
    week: [],
    later: [],
  };
  for (const card of cards) {
    const event = scheduledEventOf(card);
    const key = event && eventGroupOf(event, now);
    if (key) groups[key].push(card);
  }
  return (["now", "week", "later"] as const)
    .filter((key) => groups[key].length > 0)
    .map((key) => ({ key, cards: groups[key] }));
}

// How many of the cards are still on the list at now: the number the
// sidebar's Events button gives.
export const eventsComingUp = (cards: Message[], now: Date): number =>
  eventGroups(cards, now).reduce((sum, group) => sum + group.cards.length, 0);

// The cards whose event is happening now and that me is Going to, in the
// order given: what the Events button badges. Not cancelled, since a
// cancelled event is never live; with no end, live for its hour.
export function liveGoingCards(
  cards: Message[],
  me: string,
  now: Date,
): Message[] {
  return cards.filter((card) => {
    const event = scheduledEventOf(card);
    return (
      !!event &&
      eventState(event, now) === "live" &&
      myEventResponse(event, me) === EventResponse.GOING
    );
  });
}

// The date tile at the start of a row: the start's weekday and day of
// the month in the reader's zone ("Fri", "11").
export function eventTile(
  event: ScheduledEvent,
  reader: Reader = {},
): { weekday: string; day: string } | null {
  const window = eventWindow(event);
  if (!window) return null;
  const part = (options: Intl.DateTimeFormatOptions) =>
    window.start.toLocaleDateString(reader.locale ?? [], {
      ...options,
      timeZone: reader.timeZone,
    });
  return { weekday: part({ weekday: "short" }), day: part({ day: "numeric" }) };
}

// The time on a row, in the reader's zone. The tile gives the day, so a
// row this week says only the times ("8:00 PM – 10:30 PM"); a live one
// says when it started and when it ends ("Started 6:30 PM · ends 7:30
// PM", the hour's default end when it has none); a later one says its
// day too, since the tile has no month ("Thu, Dec 17, 7:00 PM"). An end
// on another day always carries its day.
export function eventRowTime(
  event: ScheduledEvent,
  now: Date,
  reader: Reader = {},
): string {
  const window = eventWindow(event);
  if (!window) return "";
  const group = eventGroupOf(event, now);
  const clock = (at: Date) =>
    at.toLocaleTimeString(reader.locale ?? [], {
      hour: "numeric",
      minute: "2-digit",
      timeZone: reader.timeZone,
    });
  const endWords = (end: Date) =>
    dayIn(end, reader) === dayIn(window.start, reader)
      ? clock(end)
      : slotLabel(end, now, reader);
  if (group === "now")
    return `Started ${clock(window.start)} · ends ${endWords(window.end)}`;
  const from =
    group === "later"
      ? slotLabel(window.start, now, reader)
      : clock(window.start);
  return event.endsAt ? `${from} – ${endWords(window.end)}` : from;
}

// The calendar day an instant falls on in the reader's zone.
const dayIn = (at: Date, reader: Reader): string =>
  new Intl.DateTimeFormat("en-US", {
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    timeZone: reader.timeZone,
  }).format(at);
