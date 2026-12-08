import { create, type MessageInitShape } from "@bufbuild/protobuf";
import { timestampFromDate } from "@bufbuild/protobuf/wkt";
import { Code, ConnectError } from "@connectrpc/connect";
import { slotLabel } from "@stoop/core/dates";
import {
  type Message,
  MessageAuthorSchema,
  MessageSchema,
  type ScheduledEvent,
  ScheduledEventSchema,
  SystemEventSchema,
} from "@stoop/gen/stoop/chat/v1/message_pb";
import { type ServerEvent, ServerEventSchema } from "@stoop/gen/stoop/realtime/v1/realtime_pb";
import { describe, expect, it } from "vitest";
import {
  eventGroupOf,
  eventGroups,
  eventListItems,
  eventRowTime,
  eventsFailure,
  eventsStaleAfter,
  eventTile,
  goingCount,
} from "./eventListRules";

// Tuesday 8 December 2026, 6:45 PM in UTC, the reader's zone here.
const NOW = new Date("2026-12-08T18:45:00Z");
const reader = { locale: "en-US", timeZone: "UTC" };
const hours = (count: number) => new Date(NOW.getTime() + count * 60 * 60_000);
const at = (date: Date) => timestampFromDate(date);

const makeEvent = (start: Date, extra: MessageInitShape<typeof ScheduledEventSchema> = {}): ScheduledEvent =>
  create(ScheduledEventSchema, { title: "Movie night", startsAt: at(start), ...extra });

const cardOf = (id: string, event: ScheduledEvent): Message =>
  create(MessageSchema, {
    id,
    spaceId: "s1",
    channelId: "c1",
    content: event.title,
    event: create(SystemEventSchema, { kind: { case: "scheduledEvent", value: event } }),
  });

const person = (id: string) => create(MessageAuthorSchema, { id, username: id });

const payload = (value: ServerEvent["payload"]) => create(ServerEventSchema, { payload: value }).payload;

describe("eventsFailure", () => {
  it("reads the server's code", () => {
    expect(eventsFailure(new ConnectError("no", Code.Unauthenticated))).toBe("ended");
    expect(eventsFailure(new ConnectError("no", Code.NotFound))).toBe("gone");
    expect(eventsFailure(new ConnectError("no", Code.PermissionDenied))).toBe("gone");
  });

  it("reads a server without events as one that needs an update", () => {
    expect(eventsFailure(new ConnectError("no", Code.Unimplemented))).toBe("outdated");
  });

  it("reads anything else as the server out of reach", () => {
    expect(eventsFailure(new ConnectError("no", Code.Unavailable))).toBe("failed");
    expect(eventsFailure(new Error("network"))).toBe("failed");
  });
});

describe("eventGroupOf", () => {
  it("puts an event inside its window in Happening now", () => {
    expect(eventGroupOf(makeEvent(hours(-0.25)), NOW)).toBe("now");
  });

  it("counts an hour from the start when there is no end", () => {
    expect(eventGroupOf(makeEvent(hours(-0.99)), NOW)).toBe("now");
    expect(eventGroupOf(makeEvent(hours(-1)), NOW)).toBeNull();
  });

  it("keeps an event live to its own end", () => {
    expect(eventGroupOf(makeEvent(hours(-2), { endsAt: at(hours(1)) }), NOW)).toBe("now");
  });

  it("puts what starts within seven days in This week, and the rest in Later", () => {
    expect(eventGroupOf(makeEvent(hours(1)), NOW)).toBe("week");
    expect(eventGroupOf(makeEvent(hours(7 * 24 - 1)), NOW)).toBe("week");
    expect(eventGroupOf(makeEvent(hours(7 * 24)), NOW)).toBe("later");
  });

  it("lists nothing ended or cancelled", () => {
    expect(eventGroupOf(makeEvent(hours(-3), { endsAt: at(hours(-1)) }), NOW)).toBeNull();
    expect(eventGroupOf(makeEvent(hours(2), { cancelledAt: at(hours(-1)) }), NOW)).toBeNull();
  });
});

describe("eventGroups", () => {
  const live = cardOf("live", makeEvent(hours(-0.5)));
  const friday = cardOf("fri", makeEvent(hours(72)));
  const saturday = cardOf("sat", makeEvent(hours(88)));
  const later = cardOf("later", makeEvent(hours(24 * 9)));
  const ended = cardOf("ended", makeEvent(hours(-2)));

  it("groups the cards in the server's order, leaving out what has ended", () => {
    const groups = eventGroups([ended, live, friday, saturday, later], NOW);
    expect(groups.map((group) => [group.key, group.cards.map((card) => card.id)])).toEqual([
      ["now", ["live"]],
      ["week", ["fri", "sat"]],
      ["later", ["later"]],
    ]);
  });

  it("leaves out empty groups, and has none for no cards", () => {
    expect(eventGroups([later], NOW).map((group) => group.key)).toEqual(["later"]);
    expect(eventGroups([], NOW)).toEqual([]);
  });

  it("moves an event as the clock turns", () => {
    expect(eventGroups([friday], hours(72)).map((group) => group.key)).toEqual(["now"]);
    expect(eventGroups([friday], hours(74))).toEqual([]);
  });

  it("ignores a row that is not a card", () => {
    expect(eventGroups([create(MessageSchema, { id: "plain" })], NOW)).toEqual([]);
  });

  it("lays the groups out as headings and rows", () => {
    const items = eventListItems(eventGroups([live, friday], NOW));
    expect(items.map((item) => (item.kind === "heading" ? item.key : item.card.id))).toEqual([
      "now",
      "live",
      "week",
      "fri",
    ]);
  });
});

describe("eventTile", () => {
  it("gives the start's weekday and day in the reader's zone", () => {
    expect(eventTile(makeEvent(hours(72)), reader)).toEqual({ weekday: "Fri", day: "11" });
    expect(eventTile(makeEvent(new Date("2026-12-12T02:00:00Z")), { locale: "en-US", timeZone: "America/New_York" }))
      .toEqual({ weekday: "Fri", day: "11" });
  });
});

describe("eventRowTime", () => {
  it("says when a live event started", () => {
    expect(eventRowTime(makeEvent(new Date("2026-12-08T18:30:00Z")), NOW, reader)).toBe("Started 6:30 PM");
  });

  it("gives only the times this week, the tile having the day", () => {
    const start = new Date("2026-12-11T20:00:00Z");
    expect(eventRowTime(makeEvent(start), NOW, reader)).toBe("8:00 PM");
    expect(eventRowTime(makeEvent(start, { endsAt: at(new Date("2026-12-11T22:30:00Z")) }), NOW, reader)).toBe(
      "8:00 PM – 10:30 PM",
    );
  });

  it("gives an end on another day with its day", () => {
    const start = new Date("2026-12-11T20:00:00Z");
    const end = new Date("2026-12-12T01:00:00Z");
    expect(eventRowTime(makeEvent(start, { endsAt: at(end) }), NOW, reader)).toBe(
      `8:00 PM – ${slotLabel(end, NOW, reader)}`,
    );
  });

  it("gives a later event's day, since the tile has no month", () => {
    const start = new Date("2027-01-17T19:00:00Z");
    expect(eventRowTime(makeEvent(start), NOW, reader)).toBe(slotLabel(start, NOW, reader));
  });
});

describe("goingCount", () => {
  it("counts who is going, and says nothing for nobody", () => {
    expect(goingCount(makeEvent(hours(5), { going: [person("ana"), person("dev")] }))).toBe("2 going");
    expect(goingCount(makeEvent(hours(5)))).toBe("");
  });
});

describe("eventsStaleAfter", () => {
  const held = [cardOf("e1", makeEvent(hours(5)))];
  const plain = create(MessageSchema, { id: "m1", spaceId: "s1", channelId: "c1", content: "hi" });

  it("asks again after Ready", () => {
    expect(eventsStaleAfter(payload({ case: "ready", value: {} as never }), "s1", held)).toBe(true);
  });

  it("asks again for a card posted or changed in the space, and not elsewhere", () => {
    const card = cardOf("e2", makeEvent(hours(30)));
    expect(eventsStaleAfter(payload({ case: "messageCreated", value: card }), "s1", held)).toBe(true);
    expect(eventsStaleAfter(payload({ case: "messageUpdated", value: card }), "s1", held)).toBe(true);
    expect(eventsStaleAfter(payload({ case: "messageCreated", value: card }), "s2", held)).toBe(false);
  });

  it("does not ask again for an ordinary message", () => {
    expect(eventsStaleAfter(payload({ case: "messageCreated", value: plain }), "s1", held)).toBe(false);
    expect(eventsStaleAfter(payload({ case: "messageUpdated", value: plain }), "s1", held)).toBe(false);
  });

  it("asks again when a held card is deleted, or any message while a request is out", () => {
    const deleted = (messageId: string) =>
      payload({ case: "messageDeleted", value: { messageId, channelId: "c1", spaceId: "s1" } as never });
    expect(eventsStaleAfter(deleted("e1"), "s1", held)).toBe(true);
    expect(eventsStaleAfter(deleted("m1"), "s1", held)).toBe(false);
    expect(eventsStaleAfter(deleted("m1"), "s1", held, true)).toBe(true);
  });

  it("asks again when the space or its channels change", () => {
    for (const kind of [
      "channelCreated",
      "channelUpdated",
      "channelDeleted",
      "channelMemberJoined",
      "channelMemberLeft",
      "memberRemoved",
      "spaceDeleted",
    ] as const) {
      expect(eventsStaleAfter(payload({ case: kind, value: { spaceId: "s1" } as never }), "s1", held)).toBe(true);
      expect(eventsStaleAfter(payload({ case: kind, value: { spaceId: "s2" } as never }), "s1", held)).toBe(false);
    }
    expect(eventsStaleAfter(payload({ case: "spaceUpdated", value: { space: { id: "s1" } } as never }), "s1", held)).toBe(
      true,
    );
  });
});
