import { create } from "@bufbuild/protobuf";
import { type Timestamp, timestampFromDate } from "@bufbuild/protobuf/wkt";
import { NO_ROOMS, voiceRooms } from "@stoop/core/channelHeader";
import { ChannelKind, ChannelSchema } from "@stoop/gen/stoop/chat/v1/channel_pb";
import { type EventPlace, ScheduledEventSchema } from "@stoop/gen/stoop/chat/v1/message_pb";
import { describe, expect, it } from "vitest";
import { calendarEntry, mapsSearchUrl, shownPlace } from "./eventPlace";

const START = new Date("2026-12-11T20:00:00Z");
const lounge = create(ChannelSchema, { id: "v1", name: "Lounge", kind: ChannelKind.VOICE });
const rooms = voiceRooms([lounge]);

const makeEvent = (kind: EventPlace["kind"] | undefined, extra: { details?: string; endsAt?: Timestamp } = {}) =>
  create(ScheduledEventSchema, {
    title: "Movie night",
    startsAt: timestampFromDate(START),
    place: kind ? { kind } : undefined,
    ...extra,
  });

describe("shownPlace", () => {
  it("names a room the reader can see, while voice is on", () => {
    const event = makeEvent({ case: "voiceChannelId", value: "v1" });
    expect(shownPlace(event, rooms, true)).toEqual({ kind: "room", room: lounge });
  });

  it("calls any other room private, and every room while voice is off", () => {
    expect(shownPlace(makeEvent({ case: "voiceChannelId", value: "v9" }), rooms, true)).toEqual({ kind: "private" });
    expect(shownPlace(makeEvent({ case: "voiceChannelId", value: "v1" }), rooms, false)).toEqual({ kind: "private" });
    expect(shownPlace(makeEvent({ case: "voiceChannelId", value: "v1" }), NO_ROOMS, true)).toEqual({
      kind: "private",
    });
  });

  it("gives an address as typed and a link without its scheme", () => {
    expect(shownPlace(makeEvent({ case: "address", value: "Corner of Maple and 3rd" }), rooms, true)).toEqual({
      kind: "address",
      text: "Corner of Maple and 3rd",
    });
    expect(shownPlace(makeEvent({ case: "link", value: "https://meet.example.org/maple" }), rooms, true)).toEqual({
      kind: "link",
      url: "https://meet.example.org/maple",
      label: "meet.example.org/maple",
    });
  });

  it("is none once the place was cleared", () => {
    expect(shownPlace(makeEvent(undefined), rooms, true)).toEqual({ kind: "none" });
  });
});

describe("mapsSearchUrl", () => {
  it("searches the phone's maps app for the text", () => {
    expect(mapsSearchUrl("Corner of Maple & 3rd", "ios")).toBe("https://maps.apple.com/?q=Corner%20of%20Maple%20%26%203rd");
    expect(mapsSearchUrl("Corner of Maple & 3rd", "android")).toBe("geo:0,0?q=Corner%20of%20Maple%20%26%203rd");
  });
});

describe("calendarEntry", () => {
  const roomLink = (room: { id: string }) => `https://stoop.example.org/s/s1/c/${room.id}`;

  it("lasts an hour when there is no end, and gives a room's link with its name above the details", () => {
    const event = makeEvent({ case: "voiceChannelId", value: "v1" }, { details: "Bring snacks." });
    expect(calendarEntry(event, shownPlace(event, rooms, true), roomLink)).toEqual({
      title: "Movie night",
      startDate: START,
      endDate: new Date("2026-12-11T21:00:00Z"),
      location: "https://stoop.example.org/s/s1/c/v1",
      notes: "In the Lounge voice room\n\nBring snacks.",
    });
  });

  it("names the room alone when there are no details", () => {
    const event = makeEvent({ case: "voiceChannelId", value: "v1" });
    expect(calendarEntry(event, shownPlace(event, rooms, true), roomLink)?.notes).toBe("In the Lounge voice room");
  });

  it("keeps the end, gives a link whole, and leaves out what is not there", () => {
    const event = makeEvent(
      { case: "link", value: "https://meet.example.org/maple" },
      { endsAt: timestampFromDate(new Date("2026-12-11T22:30:00Z")) },
    );
    expect(calendarEntry(event, shownPlace(event, rooms, true), roomLink)).toEqual({
      title: "Movie night",
      startDate: START,
      endDate: new Date("2026-12-11T22:30:00Z"),
      location: "https://meet.example.org/maple",
    });
  });

  it("gives an address as typed", () => {
    const event = makeEvent({ case: "address", value: "Corner of Maple and 3rd" }, { details: "Gloves provided." });
    const entry = calendarEntry(event, shownPlace(event, rooms, true), roomLink);
    expect(entry?.location).toBe("Corner of Maple and 3rd");
    expect(entry?.notes).toBe("Gloves provided.");
  });

  it("gives no place and no room line for a room the reader can't see, or with voice off", () => {
    const hidden = makeEvent({ case: "voiceChannelId", value: "v9" }, { details: "Bring snacks." });
    const off = makeEvent({ case: "voiceChannelId", value: "v1" }, { details: "Bring snacks." });
    for (const entry of [
      calendarEntry(hidden, shownPlace(hidden, rooms, true), roomLink),
      calendarEntry(off, shownPlace(off, rooms, false), roomLink),
    ]) {
      expect(entry?.location).toBeUndefined();
      expect(entry?.notes).toBe("Bring snacks.");
    }
  });
});
