// The form that creates an event, as both apps hold it
// (docs/architecture/messaging.md → Events): its fields, the rules the
// server applies to them (requestedEvent in
// internal/chat/scheduled_event_create.go), which field each refusal
// lands on, and the request it sends. Times are held as the picker holds
// them, a local reading "2026-12-11T20:00", and sent as instants by this
// device's zone rules; the server judges them by its own clock, so the
// checks here on past and far times use the device's clock as a guide.
// The drawing is each app's own. Every change returns a new form, so it
// sits in React state as is.

import { type Timestamp, timestampFromDate } from "@bufbuild/protobuf/wkt";
import { type Channel, ChannelKind } from "../gen/stoop/chat/v1/channel_pb";
import { localInputValue, parseLocalInput, yearAhead } from "./dates";
import {
  type PollTextProblem,
  pollTextLength,
  pollTextProblem,
  trimPollText,
} from "./pollForm";

export const EVENT_TITLE_MAX = 80;
export const EVENT_DETAILS_MAX = 500;
export const EVENT_ADDRESS_MAX = 120;
export const EVENT_LINK_MAX = 500;
// The longest an event may last, from its start to its end.
export const EVENT_LENGTH_MAX_DAYS = 7;
const LENGTH_MAX_MS = EVENT_LENGTH_MAX_DAYS * 24 * 60 * 60 * 1000;

// Where an event is, picked explicitly: one of a voice room, an
// in-person place written as text, or a web link.
export type EventPlaceKind = "voice" | "address" | "link";

export type EventForm = {
  title: string;
  // "" until a day and a time are picked.
  start: string;
  // Whether the form has an end time; end is "" until one is picked.
  hasEnd: boolean;
  end: string;
  placeKind: EventPlaceKind;
  // Each kind keeps what was typed for it, so switching back finds it.
  voiceChannelId: string;
  address: string;
  link: string;
  details: string;
};

// A form as it opens: the title given (the words typed after /event),
// trimmed and cut to the longest the server takes, and anything else
// given (an edit's values). A new form has no end and starts on a voice
// room.
export function newEventForm(initial: Partial<EventForm> = {}): EventForm {
  return {
    start: "",
    hasEnd: false,
    end: "",
    placeKind: "voice",
    voiceChannelId: "",
    address: "",
    link: "",
    details: "",
    ...initial,
    title: [...trimPollText(initial.title ?? "")]
      .slice(0, EVENT_TITLE_MAX)
      .join(""),
  };
}

export const withEventField = <Key extends keyof EventForm>(
  form: EventForm,
  key: Key,
  value: EventForm[Key],
): EventForm => ({ ...form, [key]: value });

// The form with an end time shown or taken away. Taken away, the end is
// forgotten.
export const withEnd = (form: EventForm, hasEnd: boolean): EventForm => ({
  ...form,
  hasEnd,
  end: hasEnd ? form.end : "",
});

// The fields a problem can be said under. room is the voice room's
// select, place the choice of kind.
export type EventField =
  | "title"
  | "start"
  | "end"
  | "place"
  | "room"
  | "address"
  | "link"
  | "details";

export type EventProblem =
  | PollTextProblem
  | "empty"
  | "invalid"
  | "past"
  | "far"
  | "beforeStart"
  | "tooLong"
  | "notWeb"
  // An edit took the end away from an event that an hour from its start
  // would already be over.
  | "overWithoutEnd";

export type EventFormCheck = {
  // By field; a field with nothing wrong is absent.
  problems: Partial<Record<EventField, EventProblem>>;
  // Whether the form is one the server would take, by this clock.
  ok: boolean;
};

// The minute an instant falls in, as the server rounds it.
const minuteOf = (at: Date): number =>
  Math.floor(at.getTime() / 60_000) * 60_000;

// Every field judged at once at now, as the server would. Only the
// chosen place kind is judged.
export function checkEventForm(form: EventForm, now: Date): EventFormCheck {
  const problems: Partial<Record<EventField, EventProblem>> = {};
  const title = titleProblem(form.title);
  if (title) problems.title = title;
  const start = parseLocalInput(form.start);
  if (form.start === "") problems.start = "empty";
  else if (!start) problems.start = "invalid";
  else if (minuteOf(start) <= now.getTime()) problems.start = "past";
  else if (minuteOf(start) > yearAhead(now).getTime()) problems.start = "far";
  if (form.hasEnd) {
    const end = parseLocalInput(form.end);
    if (form.end === "") problems.end = "empty";
    else if (!end) problems.end = "invalid";
    else if (start && minuteOf(end) <= minuteOf(start))
      problems.end = "beforeStart";
    else if (start && minuteOf(end) - minuteOf(start) > LENGTH_MAX_MS)
      problems.end = "tooLong";
  }
  const place = placeProblem(form);
  if (place) problems[place.field] = place.problem;
  if (detailsLength(form.details) > EVENT_DETAILS_MAX)
    problems.details = "long";
  return { problems, ok: Object.keys(problems).length === 0 };
}

function titleProblem(title: string): EventProblem | null {
  if (trimPollText(title) === "") return "empty";
  return pollTextProblem(title, EVENT_TITLE_MAX);
}

function placeProblem(
  form: EventForm,
): { field: EventField; problem: EventProblem } | null {
  switch (form.placeKind) {
    case "voice":
      return form.voiceChannelId === ""
        ? { field: "room", problem: "empty" }
        : null;
    case "address": {
      if (trimPollText(form.address) === "")
        return { field: "address", problem: "empty" };
      const problem = pollTextProblem(form.address, EVENT_ADDRESS_MAX);
      return problem ? { field: "address", problem } : null;
    }
    case "link": {
      const problem = linkProblem(form.link);
      return problem ? { field: "link", problem } : null;
    }
  }
}

// What the server says of a link: too long, or not a web address (no
// http:// or https:// before a host, or a space, a control character or
// an invisible format character such as a direction override).
export function linkProblem(value: string): EventProblem | null {
  const link = trimPollText(value);
  if (link === "") return "empty";
  if ([...link].length > EVENT_LINK_MAX) return "long";
  // biome-ignore lint/suspicious/noControlCharactersInRegex: finding them is the point
  if (/[\s\u0000-\u001f\u007f-\u009f\p{Cf}]/u.test(link)) return "notWeb";
  const found = /^https?:\/\/([^/?#]*)/.exec(link);
  if (!found) return "notWeb";
  // The host: after any user part, before any port.
  const host = found[1].slice(found[1].lastIndexOf("@") + 1);
  const name = host.startsWith("[") ? host : host.replace(/:\d*$/, "");
  return name === "" ? "notWeb" : null;
}

// The details as the server counts them: line endings made "\n", then
// trimmed, in code points.
const detailsText = (value: string): string =>
  trimPollText(value.replace(/\r\n?/g, "\n"));
const detailsLength = (value: string): number => [...detailsText(value)].length;

// The words under a field for its problem.
export function eventProblemText(
  field: EventField,
  problem: EventProblem,
): string {
  switch (problem) {
    case "empty":
      return EMPTY[field];
    case "long":
      return LONG[field];
    case "control":
      return "Line breaks, tabs and other control characters can't be used.";
    case "direction":
      return "Text direction controls can't be used.";
    case "invisible":
      return "Type at least one letter, number or symbol.";
    case "invalid":
      return "Pick a date and a time.";
    case "past":
      return "That time has passed. Pick a later one.";
    case "far":
      return "An event can start at most a year from now.";
    case "beforeStart":
      return "The end must be after the start.";
    case "tooLong":
      return `An event can last at most ${EVENT_LENGTH_MAX_DAYS} days.`;
    case "notWeb":
      return "Enter a web address starting with http:// or https://.";
    case "overWithoutEnd":
      return "Without an end time this event would already be over. Add a later end.";
  }
}

const EMPTY: Record<EventField, string> = {
  title: "Give the event a title.",
  start: "Pick when it starts.",
  end: "Pick when it ends, or remove the end time.",
  place: "Pick where it is.",
  room: "Pick a voice room.",
  address: "Say where it is.",
  link: "Enter a web address.",
  details: "",
};

const LONG: Record<EventField, string> = {
  title: `A title can be up to ${EVENT_TITLE_MAX} characters.`,
  start: "",
  end: "",
  place: "",
  room: "",
  address: `A place can be up to ${EVENT_ADDRESS_MAX} characters.`,
  link: `A link can be up to ${EVENT_LINK_MAX} characters.`,
  details: `Details can be up to ${EVENT_DETAILS_MAX} characters.`,
};

// "11/80": a text field's length as the server counts it, out of its
// limit.
export const eventCount = (value: string, limit: number): string =>
  `${pollTextLength(value)}/${limit}`;

// The field a server's refusal names, as fieldError() spells it
// (api/errors.ts), on this form; null for one it does not name.
export function eventFieldOf(serverField: string): EventField | null {
  return SERVER_FIELDS[serverField] ?? null;
}

const SERVER_FIELDS: Record<string, EventField> = {
  title: "title",
  details: "details",
  startsAt: "start",
  endsAt: "end",
  place: "place",
  "place.voiceChannelId": "room",
  "place.address": "address",
  "place.link": "link",
};

// The voice rooms an event in channel may use, from the space's channels
// the reader can see, as the server rules (eventRoom in
// internal/chat/scheduled_event_create.go): public rooms only for an
// event in a public channel, since everyone who sees it is offered the
// room; any of them for one in a private channel.
export function eventRooms(
  channels: readonly Channel[],
  channel: Channel | undefined,
): Channel[] {
  if (!channel) return [];
  return channels.filter(
    (room) =>
      room.kind === ChannelKind.VOICE && (channel.private || !room.private),
  );
}

// The days a start picker offers: today to a year ahead. An end picker
// offers the start's day to seven days on (today on, before a start).
export function startBounds(now: Date): { min: string; max: string } {
  return { min: localInputValue(now), max: localInputValue(yearAhead(now)) };
}

export function endBounds(
  form: EventForm,
  now: Date,
): { min: string; max: string } {
  const start = parseLocalInput(form.start) ?? now;
  return {
    min: localInputValue(start),
    max: localInputValue(new Date(start.getTime() + LENGTH_MAX_MS)),
  };
}

// What CreateEvent is sent: the text trimmed, each time as an instant by
// this device's zone rules, and the one place chosen. Only for a form
// checkEventForm passed.
export type EventPlaceRequest = {
  kind:
    | { case: "voiceChannelId"; value: string }
    | { case: "address"; value: string }
    | { case: "link"; value: string };
};

export type EventRequest = {
  channelId: string;
  title: string;
  details: string;
  startsAt?: Timestamp;
  endsAt?: Timestamp;
  place: EventPlaceRequest;
};

export function eventRequest(form: EventForm, channelId: string): EventRequest {
  const start = parseLocalInput(form.start);
  const end = form.hasEnd ? parseLocalInput(form.end) : null;
  return {
    channelId,
    title: trimPollText(form.title),
    details: detailsText(form.details),
    startsAt: start ? timestampFromDate(start) : undefined,
    endsAt: end ? timestampFromDate(end) : undefined,
    place: { kind: placeKind(form) },
  };
}

function placeKind(form: EventForm): EventPlaceRequest["kind"] {
  switch (form.placeKind) {
    case "voice":
      return { case: "voiceChannelId", value: form.voiceChannelId };
    case "address":
      return { case: "address", value: trimPollText(form.address) };
    case "link":
      return { case: "link", value: trimPollText(form.link) };
  }
}
