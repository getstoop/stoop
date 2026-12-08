import { create, type MessageInitShape } from "@bufbuild/protobuf";
import { timestampFromDate } from "@bufbuild/protobuf/wkt";
import { describe, expect, it } from "vitest";
import {
  type Message,
  MessageSchema,
  type ScheduledEvent,
  ScheduledEventSchema,
} from "../gen/stoop/chat/v1/message_pb";
import {
  eventGroupOf,
  eventGroups,
  eventRowTime,
  eventsComingUp,
  eventTile,
  liveGoingCards,
} from "./eventList";

const NOW = new Date("2026-12-08T23:00:00Z");
const hours = (count: number) =>
  new Date(NOW.getTime() + count * 60 * 60 * 1000);
const reader = { locale: "en-US", timeZone: "America/New_York" };

const event = (
  starts: Date,
  more: MessageInitShape<typeof ScheduledEventSchema> = {},
): ScheduledEvent =>
  create(ScheduledEventSchema, {
    title: "Movie night",
    startsAt: timestampFromDate(starts),
    ...more,
  });

const card = (id: string, value: ScheduledEvent): Message =>
  create(MessageSchema, {
    id,
    content: value.title,
    event: { kind: { case: "scheduledEvent", value } },
  });

describe("eventGroupOf", () => {
  it("puts a live event in Happening now, to its end or the hour", () => {
    expect(eventGroupOf(event(hours(-0.5)), NOW)).toBe("now");
    expect(eventGroupOf(event(hours(-1)), NOW)).toBe(null);
    const long = event(hours(-2), { endsAt: timestampFromDate(hours(1)) });
    expect(eventGroupOf(long, NOW)).toBe("now");
  });

  it("splits what is to come at seven days", () => {
    expect(eventGroupOf(event(hours(1)), NOW)).toBe("week");
    expect(eventGroupOf(event(hours(7 * 24 - 1)), NOW)).toBe("week");
    expect(eventGroupOf(event(hours(7 * 24)), NOW)).toBe("later");
  });

  it("leaves out a cancelled event", () => {
    const cancelled = event(hours(5), { cancelledAt: timestampFromDate(NOW) });
    expect(eventGroupOf(cancelled, NOW)).toBe(null);
  });
});

describe("eventGroups", () => {
  it("keeps the order given in each group and drops the empty ones", () => {
    const cards = [
      card("live", event(hours(-0.25))),
      card("soon", event(hours(2))),
      card("ended", event(hours(-3))),
      card("friday", event(hours(72))),
      card("next month", event(hours(24 * 30))),
      create(MessageSchema, { id: "plain", content: "hi" }),
    ];
    expect(
      eventGroups(cards, NOW).map((group) => [
        group.key,
        group.cards.map((row) => row.id),
      ]),
    ).toEqual([
      ["now", ["live"]],
      ["week", ["soon", "friday"]],
      ["later", ["next month"]],
    ]);
    expect(eventsComingUp(cards, NOW)).toBe(4);
    expect(eventGroups([card("ended", event(hours(-3)))], NOW)).toEqual([]);
  });

  it("moves an event along as the clock turns", () => {
    const cards = [card("soon", event(hours(1)))];
    expect(eventGroups(cards, NOW)[0]?.key).toBe("week");
    expect(eventGroups(cards, hours(1.5))[0]?.key).toBe("now");
    expect(eventsComingUp(cards, hours(2))).toBe(0);
  });
});

describe("eventTile", () => {
  it("is the start's weekday and day in the reader's zone", () => {
    // 23:00 UTC on Tuesday the 8th is 6 PM the same day in New York and
    // 8 AM on Wednesday the 9th in Tokyo.
    expect(eventTile(event(NOW), reader)).toEqual({
      weekday: "Tue",
      day: "8",
    });
    expect(
      eventTile(event(NOW), { locale: "en-US", timeZone: "Asia/Tokyo" }),
    ).toEqual({ weekday: "Wed", day: "9" });
  });
});

describe("eventRowTime", () => {
  it("says only the times this week", () => {
    expect(eventRowTime(event(hours(2)), NOW, reader)).toBe("8:00 PM");
    const evening = event(hours(2), { endsAt: timestampFromDate(hours(4.5)) });
    expect(eventRowTime(evening, NOW, reader)).toBe("8:00 PM – 10:30 PM");
  });

  it("gives an end on another day its day", () => {
    const overnight = event(hours(2), { endsAt: timestampFromDate(hours(8)) });
    expect(eventRowTime(overnight, NOW, reader)).toBe(
      "8:00 PM – Wed, Dec 9, 2:00 AM",
    );
  });

  it("says when a live one started and ends", () => {
    expect(eventRowTime(event(hours(-0.5)), NOW, reader)).toBe(
      "Started 5:30 PM · ends 6:30 PM",
    );
  });

  it("says a later one's day, which the tile alone does not", () => {
    expect(eventRowTime(event(hours(24 * 9)), NOW, reader)).toBe(
      "Thu, Dec 17, 6:00 PM",
    );
  });
});

describe("liveGoingCards", () => {
  const ME = "me";
  const going = { going: [{ id: ME, username: ME }] };
  const ids = (cards: Message[]) => cards.map((row) => row.id);

  it("takes a live event the reader is going to", () => {
    expect(
      ids(liveGoingCards([card("live", event(hours(-0.5), going))], ME, NOW)),
    ).toEqual(["live"]);
  });

  it("leaves out a live event the reader is not going to", () => {
    const cannot = { notGoing: [{ id: ME, username: ME }] };
    const cards = [
      card("no answer", event(hours(-0.5))),
      card("can't go", event(hours(-0.5), cannot)),
    ];
    expect(liveGoingCards(cards, ME, NOW)).toEqual([]);
  });

  it("leaves out one still to come, one ended and one cancelled", () => {
    const cards = [
      card("upcoming", event(hours(1), going)),
      card(
        "ended",
        event(hours(-3), { ...going, endsAt: timestampFromDate(hours(-1)) }),
      ),
      card(
        "cancelled",
        event(hours(-0.5), { ...going, cancelledAt: timestampFromDate(NOW) }),
      ),
    ];
    expect(liveGoingCards(cards, ME, NOW)).toEqual([]);
  });

  it("counts an event with no end as live for its hour", () => {
    const cards = [card("hour", event(hours(-0.75), going))];
    expect(ids(liveGoingCards(cards, ME, NOW))).toEqual(["hour"]);
    expect(liveGoingCards(cards, ME, hours(0.25))).toEqual([]);
  });

  it("keeps the order given", () => {
    const cards = [
      card("first", event(hours(-0.5), going)),
      card("second", event(hours(-0.25), going)),
    ];
    expect(ids(liveGoingCards(cards, ME, NOW))).toEqual(["first", "second"]);
  });
});
