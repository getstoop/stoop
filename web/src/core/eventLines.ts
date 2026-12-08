import { type Timestamp, timestampDate } from "@bufbuild/protobuf/wkt";
import type {
  EventChanged,
  EventPlace,
  Message,
  MessageAuthor,
} from "../gen/stoop/chat/v1/message_pb";
import {
  EVENT_DEFAULT_LENGTH_MS,
  eventState,
  linkShown,
} from "./scheduledEvents";
import { eventTime, referenceLive } from "./systemMessages";

// An event's lines in the timeline (docs/architecture/messaging.md →
// Events), as both apps draw them: at a delivered reminder's size, a
// calendar in the avatar column, a head line ("Event starting", "Event
// changed by Ana", "Event cancelled by Ana"), and the event under it at a
// message's size, its title first, then where it is or what it is now,
// then View event back to the card while there is one. The start line
// offers Join while the event is happening in a voice room the reader
// can join (startLineLive). Everywhere a row is shown in brief (a pin, a
// search result, a preview) keeps the one-line wording of
// core/systemMessages.

export type EventLineKind = "started" | "changed" | "cancelled";

// A piece of the line under the head: words in full ink, words in muted
// ink that join the others ("in", "is now"), words in bold (the title,
// a room), and a link shown as the card shows it.
export type EventLinePart =
  | { kind: "text"; text: string }
  | { kind: "muted"; text: string }
  | { kind: "strong"; text: string }
  | { kind: "link"; url: string; label: string };

export type EventLine = {
  kind: EventLineKind;
  // "Event starting", "Event changed", "Event cancelled".
  head: string;
  // Who changed or cancelled it, named after "by" on the head line: the
  // line's author. Undefined on a start line.
  by?: MessageAuthor | null;
  body: EventLinePart[];
  // The card, for View event, while it is there.
  cardId?: string;
};

// Whether a row is one of an event's lines.
export const isEventLine = (message: Message): boolean => {
  const kind = message.event?.kind.case;
  return kind === "eventStarted" || kind === "eventChanged";
};

// A voice room's name as the reader sees it, or undefined when they
// cannot see it or voice is off here: each app passes its own lookup,
// the one its card uses.
export type RoomName = (channelId: string) => string | undefined;

// The line a row is, or null for any other row. roomName names a voice
// room; now is the clock a new time is worded by.
export function eventLine(
  message: Message,
  roomName: RoomName,
  now: Date = new Date(),
): EventLine | null {
  const kind = message.event?.kind;
  const cardId =
    message.reference && referenceLive(message)
      ? message.reference.messageId
      : undefined;
  if (kind?.case === "eventStarted") {
    return {
      kind: "started",
      head: "Event starting",
      body: [
        title(kind.value.title),
        ...placeWords(kind.value.place, roomName, ""),
      ],
      cardId,
    };
  }
  if (kind?.case === "eventChanged") {
    const change = kind.value;
    const by = message.author ?? null;
    if (change.cancelled)
      return {
        kind: "cancelled",
        head: "Event cancelled",
        by,
        body: [title(change.title)],
        cardId,
      };
    return {
      kind: "changed",
      head: "Event changed",
      by,
      body: [title(change.title), ...changeWords(change, roomName, now)],
      cardId,
    };
  }
  return null;
}

// The line's words as one string, names as given: for a screen reader.
export function eventLineText(line: EventLine): string {
  const by = line.by
    ? ` by ${line.by.displayName || line.by.username || "Someone"}`
    : line.by === null
      ? " by someone"
      : "";
  const body = line.body
    .map((part) => (part.kind === "link" ? part.label : part.text))
    .join("");
  return `${line.head}${by}: ${body}`;
}

function title(text: string): EventLinePart {
  return { kind: "strong", text: text || "An event" };
}

// Where it is: " in Lounge" for a room the reader can see, " at 12 Porch
// Lane", " at example.com/watch"; nothing for a room they cannot see or
// no place. lead goes before the "in" or "at" (", " in a list).
function placeWords(
  place: EventPlace | undefined,
  roomName: RoomName,
  lead: string,
): EventLinePart[] {
  const kind = place?.kind;
  switch (kind?.case) {
    case "voiceChannelId": {
      const name = roomName(kind.value);
      return name ? [muted(`${lead} in `), { kind: "strong", text: name }] : [];
    }
    case "address":
      return [muted(`${lead} at `), { kind: "text", text: kind.value }];
    case "link":
      return [
        muted(`${lead} at `),
        { kind: "link", url: kind.value, label: linkShown(kind.value) },
      ];
    default:
      return [];
  }
}

// What a change line says the event is now: "is now Sat Dec 12 at 8:00
// PM to 10:00 PM", "is now at 12 Porch Lane", or both, "is now Sat Dec
// 12 at 8:00 PM, in Lounge". A new place the reader cannot be told (a
// room they cannot see, or none) is said to be new.
function changeWords(
  change: EventChanged,
  roomName: RoomName,
  now: Date,
): EventLinePart[] {
  const time =
    change.timeChanged && change.startsAt
      ? eventTime(
          timestampDate(change.startsAt),
          change.endsAt ? timestampDate(change.endsAt) : null,
          now,
        )
      : null;
  if (!change.placeChanged)
    return time ? [muted(" is now "), { kind: "text", text: time }] : [];
  if (!time) {
    const where = placeWords(change.place, roomName, "");
    return where.length > 0
      ? [muted(" is now"), ...where]
      : [muted(" has a new place")];
  }
  const where = placeWords(change.place, roomName, ",");
  return [
    muted(" is now "),
    { kind: "text", text: time },
    ...(where.length > 0 ? where : [muted(", and has a new place")]),
  ];
}

const muted = (text: string): EventLinePart => ({ kind: "muted", text });

// What the reader holds about each event, by its card's id, for
// startLineLive: the card when the list holds it, and the change lines
// about it, oldest first. rows are oldest first.
export type EventNews = { card?: Message; changes: Message[] };

export function eventNews(
  rows: readonly Message[],
): ReadonlyMap<string, EventNews> {
  const news = new Map<string, EventNews>();
  const of = (cardId: string) => {
    let held = news.get(cardId);
    if (!held) {
      held = { changes: [] };
      news.set(cardId, held);
    }
    return held;
  };
  for (const row of rows) {
    const kind = row.event?.kind.case;
    if (kind === "scheduledEvent") of(row.id).card = row;
    else if (kind === "eventChanged" && row.reference?.messageId)
      of(row.reference.messageId).changes.push(row);
  }
  return news;
}

// Whether the event a start line is about is happening at now, in the
// place the line names, so its Join still takes the reader where it is.
// The card decides when the reader holds it (news, from eventNews).
// Otherwise the line's own times, an hour when it has no end, as the
// change lines posted after it (ids are in time order) leave them,
// oldest first: a cancel or a new place ends it, and the last new time
// is the window. A change from before the start is already in the
// line. A line from before the times were recorded, or whose card is
// gone, is not happening.
export function startLineLive(
  line: Message,
  news: EventNews | undefined,
  now: Date,
): boolean {
  const kind = line.event?.kind;
  if (kind?.case !== "eventStarted" || !referenceLive(line)) return false;
  const started = kind.value;
  const card = news?.card?.event?.kind;
  if (card?.case === "scheduledEvent")
    return (
      samePlace(card.value.place, started.place) &&
      eventState(card.value, now) === "live"
    );
  let startsAt = started.startsAt;
  let endsAt = started.endsAt;
  for (const row of news?.changes ?? []) {
    const later = row.event?.kind;
    if (row.id <= line.id || later?.case !== "eventChanged") continue;
    const change = later.value;
    if (change.cancelled || change.placeChanged) return false;
    if (change.timeChanged && change.startsAt) {
      startsAt = change.startsAt;
      endsAt = change.endsAt;
    }
  }
  return !!startsAt && within(startsAt, endsAt, now);
}

function within(
  startsAt: Timestamp,
  endsAt: Timestamp | undefined,
  now: Date,
): boolean {
  const start = timestampDate(startsAt).getTime();
  const end = endsAt
    ? timestampDate(endsAt).getTime()
    : start + EVENT_DEFAULT_LENGTH_MS;
  return now.getTime() >= start && now.getTime() < end;
}

function samePlace(
  one: EventPlace | undefined,
  other: EventPlace | undefined,
): boolean {
  return (
    one?.kind.case === other?.kind.case && one?.kind.value === other?.kind.value
  );
}

// The voice room a start line's Join goes to: its room's id, or
// undefined for any other place.
export function startLineRoomId(line: Message): string | undefined {
  const kind = line.event?.kind;
  if (kind?.case !== "eventStarted") return undefined;
  const place = kind.value.place?.kind;
  return place?.case === "voiceChannelId" ? place.value : undefined;
}
