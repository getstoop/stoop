// Editing an event, as both apps may hold it (docs/architecture/
// messaging.md → Events): the form an event opens in, how an edit is
// judged, what UpdateEvent is sent, and who may edit, cancel or delete a
// card. The server's rules are editedEvent in
// internal/chat/scheduled_event_update.go and eventCardDeletable in
// scheduled_event_cancel.go; these only shape the form and hide
// controls.

import { timestampDate } from "@bufbuild/protobuf/wkt";
import type { Message, ScheduledEvent } from "../gen/stoop/chat/v1/message_pb";
import { localInputValue, parseLocalInput } from "./dates";
import {
  checkEventForm,
  type EventForm,
  type EventFormCheck,
  type EventRequest,
  eventRequest,
  newEventForm,
} from "./eventForm";
import { eventState, scheduledEventOf, takesAnswers } from "./scheduledEvents";

// The form an event opens in for an edit: its values as they stand, the
// times as the picker holds them in this device's zone. An event whose
// voice room was deleted has no place: it opens on Voice room with none
// chosen, and the form chooses one.
export function eventFormOf(event: ScheduledEvent): EventForm {
  const start = event.startsAt ? timestampDate(event.startsAt) : null;
  const end = event.endsAt ? timestampDate(event.endsAt) : null;
  const place = event.place?.kind;
  return newEventForm({
    title: event.title,
    details: event.details,
    start: start ? localInputValue(start) : "",
    hasEnd: !!end,
    end: end ? localInputValue(end) : "",
    placeKind:
      place?.case === "address"
        ? "address"
        : place?.case === "link"
          ? "link"
          : "voice",
    voiceChannelId: place?.case === "voiceChannelId" ? place.value : "",
    address: place?.case === "address" ? place.value : "",
    link: place?.case === "link" ? place.value : "",
  });
}

// An edit judged at now as the server judges it: as a new event, except
// that a start left as it was is not judged again (it may have come),
// and an end that changes must leave the event not yet over.
export function checkEventEdit(
  form: EventForm,
  kept: EventForm,
  now: Date,
): EventFormCheck {
  const { problems } = checkEventForm(form, now);
  const keepsStart = form.start === kept.start;
  if (keepsStart && (problems.start === "past" || problems.start === "far"))
    delete problems.start;
  const changesEnd = form.hasEnd !== kept.hasEnd || form.end !== kept.end;
  if (changesEnd && !problems.end && !problems.start) {
    const start = parseLocalInput(form.start);
    const end = form.hasEnd
      ? parseLocalInput(form.end)
      : start && new Date(start.getTime() + 60 * 60 * 1000);
    if (end && end.getTime() <= now.getTime())
      problems.end = form.hasEnd ? "past" : "overWithoutEnd";
  }
  // An event whose voice room was deleted may go on having no place.
  if (placeless(kept) && placeless(form)) delete problems.room;
  return { problems, ok: Object.keys(problems).length === 0 };
}

// Whether the form names no place: Voice room with no room chosen, which
// only an edit of an event whose room was deleted keeps.
export const placeless = (form: EventForm): boolean =>
  form.placeKind === "voice" && form.voiceChannelId === "";

// Whether the start can no longer change: once it has come.
export const startLocked = (event: ScheduledEvent, now: Date): boolean =>
  eventState(event, now) === "live";

// What UpdateEvent is sent: the whole event as it should read, as
// CreateEvent's request is built, for the card messageId.
// A form with no place sends none, which keeps an event whose room was
// deleted placeless.
export type EventUpdate = Omit<EventRequest, "channelId" | "place"> & {
  messageId: string;
  place?: EventRequest["place"];
};

export function eventUpdate(form: EventForm, messageId: string): EventUpdate {
  const { channelId: _channel, place, ...request } = eventRequest(form, "");
  return placeless(form)
    ? { ...request, messageId }
    : { ...request, messageId, place };
}

// Whether an edit would change nothing the server keeps: the same words
// once trimmed, the same minutes and the same place.
export function sameEvent(form: EventForm, kept: EventForm): boolean {
  const one = eventRequest(form, "");
  const other = eventRequest(kept, "");
  const seconds = (request: EventRequest, key: "startsAt" | "endsAt") =>
    request[key]?.seconds ?? null;
  return (
    one.title === other.title &&
    one.details === other.details &&
    seconds(one, "startsAt") === seconds(other, "startsAt") &&
    seconds(one, "endsAt") === seconds(other, "endsAt") &&
    one.place.kind.case === other.place.kind.case &&
    one.place.kind.value === other.place.kind.value
  );
}

// What the reader may do to a card, as the server allows it. Edit: its
// creator, while it is upcoming or live. Cancel: its creator or whoever
// moderates messages here, while it is upcoming or live. Delete: whoever
// moderates, always; its creator only once it has ended or been
// cancelled (before that they cancel it, which tells the people going).
export function eventPermissions({
  message,
  myUserId,
  canModerate,
  now,
}: {
  message: Message;
  myUserId: string | undefined;
  // messages.moderate in the space.
  canModerate: boolean;
  now: Date;
}): { edit: boolean; cancel: boolean; delete: boolean } {
  const event = scheduledEventOf(message);
  if (!event || message.deleted)
    return { edit: false, cancel: false, delete: false };
  const mine = !!myUserId && message.author?.id === myUserId;
  const open = takesAnswers(eventState(event, now));
  return {
    edit: mine && open,
    cancel: open && (mine || canModerate),
    delete: canModerate || (mine && !open),
  };
}
