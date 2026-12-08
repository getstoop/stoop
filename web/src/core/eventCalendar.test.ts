import { create, type MessageInitShape } from "@bufbuild/protobuf";
import { timestampFromDate } from "@bufbuild/protobuf/wkt";
import { describe, expect, it } from "vitest";
import {
  MessageSchema,
  ScheduledEventSchema,
} from "../gen/stoop/chat/v1/message_pb";
import {
  type CalendarEntry,
  calendarEntryOf,
  calendarFile,
  calendarFileName,
  escapeCalendarText,
  googleCalendarLink,
  outlookCalendarLink,
} from "./eventCalendar";

const START = new Date("2026-12-11T20:00:00Z");
const END = new Date("2026-12-11T22:30:00Z");
const STAMP = new Date("2026-12-08T15:04:05.678Z");
const ROOM = {
  name: "Lounge",
  url: "https://stoop.example.org/s/space1/c/room1",
};

const card = (
  more: MessageInitShape<typeof ScheduledEventSchema> = {},
  id = "card1",
) =>
  create(MessageSchema, {
    id,
    content: "Movie night",
    event: {
      kind: {
        case: "scheduledEvent",
        value: create(ScheduledEventSchema, {
          title: "Movie night",
          startsAt: timestampFromDate(START),
          ...more,
        }),
      },
    },
  });

const entry = (more: Partial<CalendarEntry> = {}): CalendarEntry => ({
  uid: "event-card1@stoop",
  sequence: 0,
  title: "Movie night",
  start: START,
  end: END,
  location: "",
  description: "",
  ...more,
});

describe("calendarEntryOf", () => {
  it("is an hour long with no end, and keeps the card's id and revision", () => {
    const made = calendarEntryOf(card({ revision: 3 }));
    expect(made).toEqual({
      uid: "event-card1@stoop",
      sequence: 3,
      title: "Movie night",
      start: START,
      end: new Date("2026-12-11T21:00:00Z"),
      location: "",
      description: "",
    });
  });

  it("takes the end when there is one", () => {
    expect(
      calendarEntryOf(card({ endsAt: timestampFromDate(END) }))?.end,
    ).toEqual(END);
  });

  it("places a voice room by its link, its name atop the details", () => {
    const made = calendarEntryOf(
      card({
        details: "Bring snacks.",
        place: { kind: { case: "voiceChannelId", value: "room1" } },
      }),
      ROOM,
    );
    expect(made?.location).toBe(ROOM.url);
    expect(made?.description).toBe("In the Lounge voice room\n\nBring snacks.");
  });

  it("leaves a room the reader cannot see unplaced and unnamed", () => {
    const made = calendarEntryOf(
      card({
        details: "Bring snacks.",
        place: { kind: { case: "voiceChannelId", value: "room1" } },
      }),
    );
    expect(made?.location).toBe("");
    expect(made?.description).toBe("Bring snacks.");
  });

  it("places an address or a link as it is", () => {
    expect(
      calendarEntryOf(
        card({ place: { kind: { case: "address", value: "Maple and 3rd" } } }),
      )?.location,
    ).toBe("Maple and 3rd");
    expect(
      calendarEntryOf(
        card({
          place: { kind: { case: "link", value: "https://meet.example.org" } },
        }),
      )?.location,
    ).toBe("https://meet.example.org");
  });

  it("is nothing for another row", () => {
    expect(calendarEntryOf(create(MessageSchema, { content: "hi" }))).toBe(
      null,
    );
  });
});

describe("the links", () => {
  const full = entry({
    title: "Movie night & snacks",
    location: "Maple and 3rd",
    description: "Line one\nLine two",
  });

  it("fills in Google Calendar's new event", () => {
    expect(googleCalendarLink(full)).toBe(
      "https://calendar.google.com/calendar/render?action=TEMPLATE" +
        "&text=Movie%20night%20%26%20snacks" +
        "&dates=20261211T200000Z%2F20261211T223000Z" +
        "&details=Line%20one%0ALine%20two" +
        "&location=Maple%20and%203rd",
    );
  });

  it("fills in Outlook's new event", () => {
    expect(outlookCalendarLink(full)).toBe(
      "https://outlook.live.com/calendar/0/action/compose?rru=addevent" +
        "&subject=Movie%20night%20%26%20snacks" +
        "&startdt=2026-12-11T20%3A00%3A00Z&enddt=2026-12-11T22%3A30%3A00Z" +
        "&body=Line%20one%0ALine%20two" +
        "&location=Maple%20and%203rd",
    );
  });

  it("leaves out what is empty", () => {
    expect(googleCalendarLink(entry())).not.toContain("details=");
    expect(googleCalendarLink(entry())).not.toContain("location=");
    expect(outlookCalendarLink(entry())).not.toContain("body=");
  });
});

describe("calendarFile", () => {
  it("is one event in UTC, lines ended CRLF", () => {
    const text = calendarFile(
      entry({
        sequence: 2,
        location: "https://stoop.example.org/s/space1/c/room1",
        description: "In the Lounge voice room\n\nBring snacks.",
      }),
      STAMP,
    );
    expect(text).toBe(
      [
        "BEGIN:VCALENDAR",
        "VERSION:2.0",
        "PRODID:-//Stoop//Events//EN",
        "CALSCALE:GREGORIAN",
        "BEGIN:VEVENT",
        "UID:event-card1@stoop",
        "DTSTAMP:20261208T150405Z",
        "SEQUENCE:2",
        "DTSTART:20261211T200000Z",
        "DTEND:20261211T223000Z",
        "SUMMARY:Movie night",
        "LOCATION:https://stoop.example.org/s/space1/c/room1",
        "DESCRIPTION:In the Lounge voice room\\n\\nBring snacks.",
        "END:VEVENT",
        "END:VCALENDAR",
        "",
      ].join("\r\n"),
    );
  });

  it("leaves out an empty place and details", () => {
    const text = calendarFile(entry(), STAMP);
    expect(text).not.toContain("LOCATION");
    expect(text).not.toContain("DESCRIPTION");
  });

  it("escapes text as the format says", () => {
    expect(escapeCalendarText("a\\b;c,d\ne\r\nf")).toBe(
      "a\\\\b\\;c\\,d\\ne\\nf",
    );
  });

  it("folds only a line longer than 75 bytes, never inside a character", () => {
    const short = calendarFile(entry({ title: "x".repeat(67) }), STAMP);
    expect(short).toContain(`SUMMARY:${"x".repeat(67)}\r\n`);
    const long = calendarFile(entry({ title: "é".repeat(100) }), STAMP);
    const lines = long.split("\r\n");
    const at = lines.findIndex((line) => line.startsWith("SUMMARY:"));
    const summary = [lines[at]];
    for (let next = at + 1; lines[next].startsWith(" "); next++)
      summary.push(lines[next]);
    expect(summary.length).toBeGreaterThan(1);
    const encoder = new TextEncoder();
    for (const line of summary)
      expect(encoder.encode(line).length).toBeLessThanOrEqual(75);
    expect(
      summary.map((line, index) => (index ? line.slice(1) : line)).join(""),
    ).toBe(`SUMMARY:${"é".repeat(100)}`);
  });
});

describe("calendarFileName", () => {
  it("is the title's words joined", () => {
    expect(calendarFileName(entry({ title: "Movie night: Café!" }))).toBe(
      "movie-night-cafe.ics",
    );
    expect(calendarFileName(entry({ title: "!!!" }))).toBe("event.ics");
  });
});
