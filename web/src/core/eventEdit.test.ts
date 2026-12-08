import { create, type MessageInitShape } from "@bufbuild/protobuf";
import { timestampDate, timestampFromDate } from "@bufbuild/protobuf/wkt";
import { describe, expect, it } from "vitest";
import {
  EventPlaceSchema,
  MessageSchema,
  type ScheduledEvent,
  ScheduledEventSchema,
} from "../gen/stoop/chat/v1/message_pb";
import { localInputValue } from "./dates";
import {
  checkEventEdit,
  eventFormOf,
  eventPermissions,
  eventUpdate,
  sameEvent,
  startLocked,
} from "./eventEdit";
import { withEnd, withEventField } from "./eventForm";

// Local times, so the picker's values read the same in any zone the
// tests run in.
const START = new Date(2026, 11, 11, 20, 0);
const END = new Date(2026, 11, 11, 22, 30);
const BEFORE = new Date(2026, 11, 8, 12, 0);
const minutes = (from: Date, count: number) =>
  new Date(from.getTime() + count * 60 * 1000);

const event = (
  more: MessageInitShape<typeof ScheduledEventSchema> = {},
): ScheduledEvent => {
  const made = create(ScheduledEventSchema, {
    title: "Movie night",
    details: "Bring snacks.",
    startsAt: timestampFromDate(START),
    ...more,
  });
  if (!more.place)
    made.place = create(EventPlaceSchema, {
      kind: { case: "address", value: "Maple and 3rd" },
    });
  return made;
};

const card = (value: ScheduledEvent, author = "ana") =>
  create(MessageSchema, {
    id: "card1",
    content: value.title,
    author: { id: author },
    event: { kind: { case: "scheduledEvent", value } },
  });

describe("eventFormOf", () => {
  it("opens with the event's values", () => {
    expect(eventFormOf(event({ endsAt: timestampFromDate(END) }))).toEqual({
      title: "Movie night",
      details: "Bring snacks.",
      start: localInputValue(START),
      hasEnd: true,
      end: localInputValue(END),
      placeKind: "address",
      voiceChannelId: "",
      address: "Maple and 3rd",
      link: "",
    });
  });

  it("opens each kind of place on its own kind", () => {
    const room = eventFormOf(
      event({ place: { kind: { case: "voiceChannelId", value: "room1" } } }),
    );
    expect(room.placeKind).toBe("voice");
    expect(room.voiceChannelId).toBe("room1");
    const link = eventFormOf(
      event({ place: { kind: { case: "link", value: "https://x.org" } } }),
    );
    expect(link.placeKind).toBe("link");
    expect(link.link).toBe("https://x.org");
  });

  it("opens a room that was deleted on Voice room with none chosen", () => {
    const roomless = event();
    roomless.place = undefined;
    const form = eventFormOf(roomless);
    expect(form.placeKind).toBe("voice");
    expect(form.voiceChannelId).toBe("");
    expect(form.hasEnd).toBe(false);
  });
});

describe("checkEventEdit", () => {
  const kept = eventFormOf(event());
  const live = minutes(START, 10);

  it("lets a start that has come stay", () => {
    expect(checkEventEdit(kept, kept, live).ok).toBe(true);
    expect(
      checkEventEdit(withEventField(kept, "title", "Film night"), kept, live)
        .ok,
    ).toBe(true);
  });

  it("refuses a moved start in the past", () => {
    const moved = withEventField(
      kept,
      "start",
      localInputValue(minutes(START, 5)),
    );
    expect(checkEventEdit(moved, kept, live).problems.start).toBe("past");
  });

  it("refuses a changed end that leaves the event over", () => {
    const ended = withEventField(
      withEnd(kept, true),
      "end",
      localInputValue(minutes(START, 5)),
    );
    expect(checkEventEdit(ended, kept, live).problems.end).toBe("past");
    const later = withEventField(
      withEnd(kept, true),
      "end",
      localInputValue(minutes(START, 90)),
    );
    expect(checkEventEdit(later, kept, live).ok).toBe(true);
  });

  it("judges an upcoming event as a new one", () => {
    expect(checkEventEdit(kept, kept, BEFORE).ok).toBe(true);
    expect(
      checkEventEdit(withEventField(kept, "title", " "), kept, BEFORE).problems
        .title,
    ).toBe("empty");
  });
});

describe("sameEvent and eventUpdate", () => {
  const kept = eventFormOf(event());

  it("is the same with only spaces added", () => {
    expect(sameEvent(kept, kept)).toBe(true);
    expect(
      sameEvent(withEventField(kept, "title", " Movie night "), kept),
    ).toBe(true);
    expect(sameEvent(withEventField(kept, "title", "Film night"), kept)).toBe(
      false,
    );
    expect(sameEvent(withEventField(kept, "placeKind", "link"), kept)).toBe(
      false,
    );
  });

  it("sends the whole event for the card", () => {
    const update = eventUpdate(kept, "card1");
    expect(update.messageId).toBe("card1");
    expect("channelId" in update).toBe(false);
    expect(update.title).toBe("Movie night");
    expect(update.startsAt && timestampDate(update.startsAt)).toEqual(START);
    expect(update.endsAt).toBeUndefined();
    expect(update.place.kind).toEqual({
      case: "address",
      value: "Maple and 3rd",
    });
  });
});

describe("startLocked", () => {
  it("locks the start once it has come", () => {
    expect(startLocked(event(), BEFORE)).toBe(false);
    expect(startLocked(event(), minutes(START, 1))).toBe(true);
  });
});

describe("eventPermissions", () => {
  const may = (
    value: ScheduledEvent,
    myUserId: string,
    canModerate: boolean,
    now = BEFORE,
  ) => eventPermissions({ message: card(value), myUserId, canModerate, now });

  it("lets its creator edit and cancel, not delete, while it is open", () => {
    expect(may(event(), "ana", false)).toEqual({
      edit: true,
      cancel: true,
      delete: false,
    });
    expect(may(event(), "ana", false, minutes(START, 10))).toEqual({
      edit: true,
      cancel: true,
      delete: false,
    });
  });

  it("lets its creator delete once it has ended or been cancelled", () => {
    expect(may(event(), "ana", false, minutes(START, 61))).toEqual({
      edit: false,
      cancel: false,
      delete: true,
    });
    const cancelled = event({ cancelledAt: timestampFromDate(BEFORE) });
    expect(may(cancelled, "ana", false)).toEqual({
      edit: false,
      cancel: false,
      delete: true,
    });
  });

  it("lets a moderator cancel while open and delete always, never edit", () => {
    expect(may(event(), "dev", true)).toEqual({
      edit: false,
      cancel: true,
      delete: true,
    });
    expect(may(event(), "dev", true, minutes(START, 61))).toEqual({
      edit: false,
      cancel: false,
      delete: true,
    });
  });

  it("gives anyone else nothing", () => {
    expect(may(event(), "dev", false)).toEqual({
      edit: false,
      cancel: false,
      delete: false,
    });
  });
});
