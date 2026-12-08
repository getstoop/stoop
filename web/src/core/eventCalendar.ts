// "Add to calendar" for an event's card, as both apps may build it
// (docs/architecture/messaging.md → Events): the entry a card makes, a
// prefilled new-event link for Google Calendar and for Outlook, and a
// calendar file (iCalendar, RFC 5545) built on the device. Nothing here
// talks to a server; the person picks where the entry goes.

import type { Message } from "../gen/stoop/chat/v1/message_pb";
import { eventWindow, scheduledEventOf } from "./scheduledEvents";

// One calendar entry, whichever way it leaves.
export type CalendarEntry = {
  // Stable for the card: a second file replaces the first in a calendar.
  uid: string;
  // The event's revision: raised by every edit and the cancel, so a later
  // file wins over an earlier one with the same uid.
  sequence: number;
  title: string;
  start: Date;
  // The event's end, or an hour after its start when it has none.
  end: Date;
  // An address, a link, a voice room's link in Stoop, or "".
  location: string;
  description: string;
};

// The voice room an event is in, as the reader sees it: its name and the
// link that opens it in Stoop (the one Copy link gives for a channel).
// Left out when the reader cannot see the room or voice is off.
export type CalendarRoom = { name: string; url: string };

// The entry a card makes, or null for any other row. A voice room is
// placed by its link in Stoop, with its name said at the top of the
// description; a room the reader cannot see is not placed at all.
export function calendarEntryOf(
  message: Message,
  room?: CalendarRoom,
): CalendarEntry | null {
  const event = scheduledEventOf(message);
  const window = event && eventWindow(event);
  if (!event || !window) return null;
  const place = event.place?.kind;
  let location = "";
  const lines: string[] = [];
  switch (place?.case) {
    case "voiceChannelId":
      if (room) {
        location = room.url;
        lines.push(`In the ${room.name} voice room`);
      }
      break;
    case "address":
    case "link":
      location = place.value;
      break;
  }
  if (event.details) lines.push(event.details);
  return {
    uid: `event-${message.id}@stoop`,
    sequence: event.revision,
    title: event.title || message.content,
    start: window.start,
    end: window.end,
    location,
    description: lines.join("\n\n"),
  };
}

// 20261211T200000Z: an instant in UTC, as iCalendar and Google write it.
function basicUtc(at: Date): string {
  return at
    .toISOString()
    .replace(/[-:]/g, "")
    .replace(/\.\d{3}/, "");
}

// 2026-12-11T20:00:00Z, as Outlook reads it.
const isoUtc = (at: Date): string => at.toISOString().replace(/\.\d{3}/, "");

// A query string with %20 for a space: "+" is not read back as a space
// everywhere.
function query(params: [string, string][]): string {
  return params
    .filter(([, value]) => value !== "")
    .map(([key, value]) => `${key}=${encodeURIComponent(value)}`)
    .join("&");
}

// Google Calendar's new-event page, filled in. The format is not a
// documented contract: action=TEMPLATE with text, dates (two UTC
// instants), details and location.
export function googleCalendarLink(entry: CalendarEntry): string {
  return `https://calendar.google.com/calendar/render?${query([
    ["action", "TEMPLATE"],
    ["text", entry.title],
    ["dates", `${basicUtc(entry.start)}/${basicUtc(entry.end)}`],
    ["details", entry.description],
    ["location", entry.location],
  ])}`;
}

// Outlook on the web's new-event page, filled in. Also not a documented
// contract: rru=addevent with subject, startdt and enddt (ISO instants),
// body and location.
export function outlookCalendarLink(entry: CalendarEntry): string {
  return `https://outlook.live.com/calendar/0/action/compose?${query([
    ["rru", "addevent"],
    ["subject", entry.title],
    ["startdt", isoUtc(entry.start)],
    ["enddt", isoUtc(entry.end)],
    ["body", entry.description],
    ["location", entry.location],
  ])}`;
}

// A text value as iCalendar writes it: a backslash, a semicolon and a
// comma escaped, each line break as \n.
export function escapeCalendarText(value: string): string {
  return value
    .replace(/\\/g, "\\\\")
    .replace(/;/g, "\\;")
    .replace(/,/g, "\\,")
    .replace(/\r\n?|\n/g, "\\n");
}

// The longest a line may be, in bytes of UTF-8, before it is folded.
const LINE_OCTETS = 75;
const encoder = new TextEncoder();

// A content line, folded only when it is longer than the format allows:
// the rest goes on following lines that start with a space, never
// splitting a character.
function folded(line: string): string {
  if (encoder.encode(line).length <= LINE_OCTETS) return line;
  const parts: string[] = [];
  let part = "";
  let size = 0;
  // The first line holds 75 bytes; each after it a space and 74.
  let room = LINE_OCTETS;
  for (const character of line) {
    const bytes = encoder.encode(character).length;
    if (size + bytes > room) {
      parts.push(part);
      part = "";
      size = 0;
      room = LINE_OCTETS - 1;
    }
    part += character;
    size += bytes;
  }
  parts.push(part);
  return parts.join("\r\n ");
}

// The calendar file for an entry: one event, in UTC, lines ended CRLF.
// stamp is when the file is made.
export function calendarFile(entry: CalendarEntry, stamp: Date): string {
  const lines = [
    "BEGIN:VCALENDAR",
    "VERSION:2.0",
    "PRODID:-//Stoop//Events//EN",
    "CALSCALE:GREGORIAN",
    "BEGIN:VEVENT",
    `UID:${entry.uid}`,
    `DTSTAMP:${basicUtc(stamp)}`,
    `SEQUENCE:${entry.sequence}`,
    `DTSTART:${basicUtc(entry.start)}`,
    `DTEND:${basicUtc(entry.end)}`,
    `SUMMARY:${escapeCalendarText(entry.title)}`,
  ];
  if (entry.location)
    lines.push(`LOCATION:${escapeCalendarText(entry.location)}`);
  if (entry.description)
    lines.push(`DESCRIPTION:${escapeCalendarText(entry.description)}`);
  lines.push("END:VEVENT", "END:VCALENDAR");
  return `${lines.map(folded).join("\r\n")}\r\n`;
}

// The file's name: the title's letters and digits joined by hyphens, or
// "event" when it has none.
export function calendarFileName(entry: CalendarEntry): string {
  const words = entry.title
    .toLowerCase()
    .normalize("NFKD")
    .replace(/\p{M}/gu, "")
    .replace(/[^\p{L}\p{N}]+/gu, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 60)
    .replace(/-+$/, "");
  return `${words || "event"}.ics`;
}
