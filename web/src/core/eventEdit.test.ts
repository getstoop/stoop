import { create, type MessageInitShape } from "@bufbuild/protobuf";
import { timestampDate, timestampFromDate } from "@bufbuild/protobuf/wkt";
import { describe, expect, it } from "vitest";
import {
  EventPlaceSchema,
  type ScheduledEvent,
  ScheduledEventSchema,
} from "../gen/stoop/chat/v1/message_pb";
import { localInputValue } from "./dates";
import {
  checkEventEdit,
  eventFormOf,
  eventUpdate,
  sameEvent,
  startLocked,
} from "./eventEdit";
import { eventProblemText, withEnd, withEventField } from "./eventForm";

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

  it("says when taking the end away leaves the event over", () => {
    const withAnEnd = eventFormOf(
      event({ endsAt: timestampFromDate(minutes(START, 240)) }),
    );
    const late = minutes(START, 90);
    const endless = withEnd(withAnEnd, false);
    expect(checkEventEdit(endless, withAnEnd, late).problems.end).toBe(
      "overWithoutEnd",
    );
    expect(eventProblemText("end", "overWithoutEnd")).toBe(
      "Without an end time this event would already be over. Add a later end.",
    );
    // Within the hour, taking the end away is fine.
    expect(checkEventEdit(endless, withAnEnd, minutes(START, 30)).ok).toBe(
      true,
    );
  });

  it("lets an event whose room was deleted keep no place", () => {
    const roomless = event();
    roomless.place = undefined;
    const placeless = eventFormOf(roomless);
    expect(checkEventEdit(placeless, placeless, BEFORE).ok).toBe(true);
    // A new event with no room is still refused.
    const fresh = eventFormOf(event());
    expect(
      checkEventEdit(withEventField(fresh, "placeKind", "voice"), fresh, BEFORE)
        .problems.room,
    ).toBe("empty");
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

  it("keeps no place for an event whose room was deleted", () => {
    const roomless = event();
    roomless.place = undefined;
    const kept = eventFormOf(roomless);
    expect(sameEvent(kept, kept)).toBe(true);
    const typo = withEventField(kept, "title", "Movie nite");
    expect(sameEvent(typo, kept)).toBe(false);
    const update = eventUpdate(typo, "card1");
    expect(update.place).toBeUndefined();
    expect("place" in update).toBe(false);
    // A room picked is sent.
    const picked = eventUpdate(
      withEventField(kept, "voiceChannelId", "room1"),
      "card1",
    );
    expect(picked.place?.kind).toEqual({
      case: "voiceChannelId",
      value: "room1",
    });
  });

  it("sends a time left as it was as the event's own instant", () => {
    // Half a minute past: the picker's text cannot say it, so only the
    // event's own instant carries it.
    const odd = event({
      startsAt: timestampFromDate(new Date(START.getTime() + 30_000)),
      endsAt: timestampFromDate(new Date(END.getTime() + 30_000)),
    });
    const kept = eventFormOf(odd);
    const update = eventUpdate(
      withEventField(kept, "title", "Film night"),
      "card1",
      odd,
    );
    expect(update.startsAt).toBe(odd.startsAt);
    expect(update.endsAt).toBe(odd.endsAt);
    // A time that was changed is read from the form.
    const moved = eventUpdate(
      withEventField(kept, "start", localInputValue(minutes(START, -60))),
      "card1",
      odd,
    );
    expect(moved.startsAt && timestampDate(moved.startsAt)).toEqual(
      minutes(START, -60),
    );
    expect(moved.endsAt).toBe(odd.endsAt);
  });

  it("sends the whole event for the card", () => {
    const update = eventUpdate(kept, "card1");
    expect(update.messageId).toBe("card1");
    expect("channelId" in update).toBe(false);
    expect(update.title).toBe("Movie night");
    expect(update.startsAt && timestampDate(update.startsAt)).toEqual(START);
    expect(update.endsAt).toBeUndefined();
    expect(update.place?.kind).toEqual({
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
