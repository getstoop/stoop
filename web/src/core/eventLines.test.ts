import { create, type MessageInitShape } from "@bufbuild/protobuf";
import { timestampFromDate } from "@bufbuild/protobuf/wkt";
import { describe, expect, it } from "vitest";
import {
  type EventChangedSchema,
  type EventStartedSchema,
  type Message,
  MessageAuthorSchema,
  MessageSchema,
  ReplyRefSchema,
  type ScheduledEventSchema,
  SystemEventSchema,
} from "../gen/stoop/chat/v1/message_pb";
import { slotPhrase } from "./dates";
import {
  eventLine,
  eventLineText,
  eventNews,
  isEventLine,
  startLineLive,
} from "./eventLines";

const maya = create(MessageAuthorSchema, {
  id: "maya",
  username: "maya",
  displayName: "Maya Okafor",
});
// The card, still there: its author is sent with the reference.
const reference = { messageId: "card", author: maya, preview: "Event: x" };
const rooms: Record<string, string> = { lounge: "Lounge" };
const roomName = (id: string) => rooms[id];

const started = (
  value: MessageInitShape<typeof EventStartedSchema>,
  extra: MessageInitShape<typeof MessageSchema> = {},
): Message => {
  const made = create(MessageSchema, { id: "s1", ...extra });
  made.reference ??= create(ReplyRefSchema, reference);
  made.author ??= maya;
  made.event = create(SystemEventSchema, {
    kind: { case: "eventStarted", value: { title: "Movie night", ...value } },
  });
  return made;
};

const changed = (
  value: MessageInitShape<typeof EventChangedSchema>,
  id = "c1",
): Message => {
  const made = create(MessageSchema, { id, reference, author: maya });
  made.event = create(SystemEventSchema, {
    kind: { case: "eventChanged", value: { title: "Movie night", ...value } },
  });
  return made;
};

const card = (value: MessageInitShape<typeof ScheduledEventSchema>) => {
  const made = create(MessageSchema, { id: "card", author: maya });
  made.event = create(SystemEventSchema, {
    kind: { case: "scheduledEvent", value: { title: "Movie night", ...value } },
  });
  return made;
};

const now = new Date(2026, 11, 12, 20, 30);
const at = (hour: number, minute = 0) =>
  timestampFromDate(new Date(2026, 11, 12, hour, minute));
const said = (message: Message) => {
  const line = eventLine(message, roomName, now);
  return line && eventLineText(line);
};

describe("eventLine", () => {
  it("heads a start line Event starting and says where it is", () => {
    const room = started({
      place: { kind: { case: "voiceChannelId", value: "lounge" } },
    });
    expect(eventLine(room, roomName, now)).toEqual({
      kind: "started",
      head: "Event starting",
      body: [
        { kind: "strong", text: "Movie night" },
        { kind: "muted", text: " in " },
        { kind: "strong", text: "Lounge" },
      ],
      cardId: "card",
    });
    // A room the reader cannot see, or with voice off, is not named.
    expect(
      said(
        started({
          place: { kind: { case: "voiceChannelId", value: "secret" } },
        }),
      ),
    ).toBe("Event starting: Movie night");
    expect(
      said(
        started({
          place: { kind: { case: "address", value: "12 Porch Lane" } },
        }),
      ),
    ).toBe("Event starting: Movie night at 12 Porch Lane");
    const link = eventLine(
      started({
        place: { kind: { case: "link", value: "https://example.com/watch" } },
      }),
      roomName,
      now,
    );
    expect(link?.body.at(-1)).toEqual({
      kind: "link",
      url: "https://example.com/watch",
      label: "example.com/watch",
    });
    expect(said(started({ title: "" }))).toBe("Event starting: An event");
  });

  it("says who changed an event and what it is now", () => {
    const saturday = new Date(2026, 11, 12, 20, 0);
    const clock = new Intl.DateTimeFormat([], {
      hour: "numeric",
      minute: "2-digit",
    }).format(new Date(2026, 11, 12, 22, 0));
    const time = `${slotPhrase(saturday, now)} to ${clock}`;
    const retimed = { timeChanged: true, startsAt: at(20), endsAt: at(22) };
    expect(said(changed(retimed))).toBe(
      `Event changed by Maya Okafor: Movie night is now ${time}`,
    );
    expect(
      said(
        changed({
          ...retimed,
          placeChanged: true,
          place: { kind: { case: "voiceChannelId", value: "lounge" } },
        }),
      ),
    ).toBe(
      `Event changed by Maya Okafor: Movie night is now ${time}, in Lounge`,
    );
    expect(
      said(
        changed({
          ...retimed,
          placeChanged: true,
          place: { kind: { case: "voiceChannelId", value: "secret" } },
        }),
      ),
    ).toBe(
      `Event changed by Maya Okafor: Movie night is now ${time}, and has a new place`,
    );
    expect(
      said(
        changed({
          placeChanged: true,
          place: { kind: { case: "address", value: "12 Porch Lane" } },
        }),
      ),
    ).toBe("Event changed by Maya Okafor: Movie night is now at 12 Porch Lane");
    expect(said(changed({ placeChanged: true }))).toBe(
      "Event changed by Maya Okafor: Movie night has a new place",
    );
  });

  it("says who cancelled an event, with just its title", () => {
    const line = eventLine(changed({ cancelled: true }), roomName, now);
    expect(line?.kind).toBe("cancelled");
    expect(line?.by).toEqual(maya);
    expect(line && eventLineText(line)).toBe(
      "Event cancelled by Maya Okafor: Movie night",
    );
  });

  it("leads back to the card only while it is there", () => {
    const gone = started({}, { reference: { messageId: "card" } });
    expect(eventLine(gone, roomName, now)?.cardId).toBeUndefined();
  });

  it("is only an event's start and change lines", () => {
    expect(isEventLine(started({}))).toBe(true);
    expect(isEventLine(changed({}))).toBe(true);
    expect(isEventLine(card({}))).toBe(false);
    expect(eventLine(card({}), roomName, now)).toBeNull();
  });
});

describe("startLineLive", () => {
  const room = { kind: { case: "voiceChannelId" as const, value: "lounge" } };
  // Ids are in time order: m1 before the start line m5, m7 and m8 after.
  const line = started(
    { place: room, startsAt: at(20), endsAt: at(21) },
    { id: "m5" },
  );
  const news = (...rows: Message[]) => eventNews(rows).get("card");
  const late = new Date(2026, 11, 12, 22, 0);

  it("is happening between the line's own times, an hour with no end", () => {
    expect(startLineLive(line, undefined, now)).toBe(true);
    expect(startLineLive(line, undefined, new Date(2026, 11, 12, 21, 0))).toBe(
      false,
    );
    const open = started({ place: room, startsAt: at(19, 45) });
    expect(startLineLive(open, undefined, now)).toBe(true);
    expect(startLineLive(open, undefined, new Date(2026, 11, 12, 20, 45))).toBe(
      false,
    );
  });

  it("is never happening on a line with no times, or whose card is gone", () => {
    expect(startLineLive(started({ place: room }), undefined, now)).toBe(false);
    const gone = started(
      { place: room, startsAt: at(20) },
      { reference: { messageId: "card" } },
    );
    expect(startLineLive(gone, undefined, now)).toBe(false);
  });

  it("follows the card when the reader holds it", () => {
    const live = card({ place: room, startsAt: at(20), endsAt: at(23) });
    expect(startLineLive(line, news(live), late)).toBe(true);
    const cancelled = card({
      place: room,
      startsAt: at(20),
      endsAt: at(23),
      cancelledAt: at(20, 10),
    });
    expect(startLineLive(line, news(cancelled), now)).toBe(false);
    const moved = card({
      place: { kind: { case: "address", value: "12 Porch Lane" } },
      startsAt: at(20),
      endsAt: at(23),
    });
    expect(startLineLive(line, news(moved), now)).toBe(false);
  });

  it("takes a change from before the start as already in the line", () => {
    // Moved to this room before it started, the card not held.
    const before = changed({ placeChanged: true, place: room }, "m1");
    expect(startLineLive(line, news(before), now)).toBe(true);
  });

  it("follows the change lines after the start, oldest first", () => {
    const cancel = changed({ cancelled: true }, "m7");
    expect(startLineLive(line, news(cancel), now)).toBe(false);
    const moved = changed({ placeChanged: true }, "m7");
    expect(startLineLive(line, news(moved), now)).toBe(false);
    const longer = changed(
      { timeChanged: true, startsAt: at(20), endsAt: at(23) },
      "m8",
    );
    expect(startLineLive(line, news(longer), late)).toBe(true);
    // A move then a new time: the move still ends it.
    expect(startLineLive(line, news(moved, longer), late)).toBe(false);
  });
});

describe("eventNews", () => {
  it("holds the card and every change line, oldest first", () => {
    const first = changed({ timeChanged: true }, "c1");
    const second = changed({ cancelled: true }, "c2");
    const held = card({});
    expect(eventNews([first, held, second]).get("card")).toEqual({
      card: held,
      changes: [first, second],
    });
  });
});
