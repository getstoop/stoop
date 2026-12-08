import type { VoiceRooms } from "@stoop/core/channelHeader";
import { eventWindow, linkShown } from "@stoop/core/scheduledEvents";
import type { Channel } from "@stoop/gen/stoop/chat/v1/channel_pb";
import type { ScheduledEvent } from "@stoop/gen/stoop/chat/v1/message_pb";

// Where an event's card says it is (docs/architecture/messaging.md →
// Events). A voice room is sent as its ID alone: one the reader can see
// in the space, with voice on, is named and can be joined; any other is
// "A private room" and nothing more, which is also how a room reads
// while voice is off (the server lists no rooms then). An in-person
// place is its text, a link its address shown without the scheme. A
// place cleared when its room was deleted is "none".
export type ShownPlace =
  | { kind: "room"; room: Channel }
  | { kind: "private" }
  | { kind: "address"; text: string }
  | { kind: "link"; url: string; label: string }
  | { kind: "none" };

export function shownPlace(event: ScheduledEvent, rooms: VoiceRooms, voiceOn: boolean): ShownPlace {
  const place = event.place?.kind;
  switch (place?.case) {
    case "voiceChannelId": {
      const room = voiceOn ? rooms.get(place.value) : undefined;
      return room ? { kind: "room", room } : { kind: "private" };
    }
    case "address":
      return { kind: "address", text: place.value };
    case "link":
      return { kind: "link", url: place.value, label: linkShown(place.value) };
    default:
      return { kind: "none" };
  }
}

// The phone's maps app, searching for an in-person place's text: Apple's
// Maps on iOS, whichever app takes a geo: address on Android.
export function mapsSearchUrl(text: string, os: "ios" | "android"): string {
  const query = encodeURIComponent(text);
  return os === "ios" ? `https://maps.apple.com/?q=${query}` : `geo:0,0?q=${query}`;
}

export type CalendarEntry ={ title: string; startDate: Date; endDate: Date; location?: string; notes?: string };

// What the device's new-event screen is filled with: the title, the
// start, the end (an hour after the start when there is none), the place
// as the card names it, and the details. Null for a card with no start.
export function calendarEntry(event: ScheduledEvent, place: ShownPlace): CalendarEntry | null {
  const window = eventWindow(event);
  if (!window) return null;
  const location =
    place.kind === "room"
      ? place.room.name
      : place.kind === "address"
        ? place.text
        : place.kind === "link"
          ? place.url
          : undefined;
  return {
    title: event.title,
    startDate: window.start,
    endDate: window.end,
    ...(location ? { location } : {}),
    ...(event.details ? { notes: event.details } : {}),
  };
}
