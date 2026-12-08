import { create, type MessageInitShape } from "@bufbuild/protobuf";
import { timestampFromDate } from "@bufbuild/protobuf/wkt";
import { describe, expect, it } from "vitest";
import {
  EventResponse,
  type MessageAuthor,
  MessageAuthorSchema,
  MessageSchema,
  type ScheduledEvent,
  ScheduledEventSchema,
} from "../gen/stoop/chat/v1/message_pb";
import {
  answererName,
  eventBadge,
  eventCardPreview,
  eventPermissions,
  eventState,
  eventTimeLabel,
  eventWindow,
  goingFaces,
  goingLine,
  isAnswerOnly,
  isEventCard,
  linkShown,
  myEventResponse,
  nextEventResponse,
  scheduledEventOf,
  takesAnswers,
} from "./scheduledEvents";

const START = new Date("2026-12-11T20:00:00Z");
const minutes = (count: number) =>
  new Date(START.getTime() + count * 60 * 1000);
const person = (id: string, displayName: string): MessageAuthor =>
  create(MessageAuthorSchema, { id, displayName, username: id });
const ANA = person("ana", "Ana");
const DEV = person("dev", "Dev");
const PRIYA = person("priya", "Priya");
const JO = person("jo", "Jo");
const SAM = person("sam", "Sam");

const event = (
  more: MessageInitShape<typeof ScheduledEventSchema> = {},
): ScheduledEvent =>
  create(ScheduledEventSchema, {
    title: "Movie night",
    startsAt: timestampFromDate(START),
    ...more,
  });

const card = (value: ScheduledEvent, content = "Movie night") =>
  create(MessageSchema, {
    id: "m1",
    content,
    event: { kind: { case: "scheduledEvent", value } },
  });

describe("scheduledEventOf", () => {
  it("finds the card, and nothing on another row", () => {
    expect(scheduledEventOf(card(event()))?.title).toBe("Movie night");
    expect(isEventCard(card(event()))).toBe(true);
    expect(isEventCard(create(MessageSchema, { content: "hi" }))).toBe(false);
  });
});

describe("isAnswerOnly", () => {
  it("is an update at the same revision", () => {
    const before = card(event({ revision: 1 }));
    const answered = card(event({ revision: 1, going: [ANA] }));
    expect(isAnswerOnly(before, answered)).toBe(true);
  });

  it("is not an edit or a cancel, which raise the revision", () => {
    expect(
      isAnswerOnly(card(event({ revision: 0 })), card(event({ revision: 1 }))),
    ).toBe(false);
  });

  it("is not known without an earlier card, nor for a delete", () => {
    expect(isAnswerOnly(undefined, card(event()))).toBe(false);
    const gone = card(event());
    gone.deleted = true;
    expect(isAnswerOnly(card(event()), gone)).toBe(false);
    expect(
      isAnswerOnly(create(MessageSchema, { content: "hi" }), card(event())),
    ).toBe(false);
  });
});

describe("eventWindow and eventState", () => {
  it("lasts an hour with no end", () => {
    expect(eventWindow(event())).toEqual({ start: START, end: minutes(60) });
    expect(eventState(event(), minutes(-1))).toBe("upcoming");
    expect(eventState(event(), START)).toBe("live");
    expect(eventState(event(), minutes(59))).toBe("live");
    expect(eventState(event(), minutes(60))).toBe("ended");
  });

  it("lasts to its end when it has one", () => {
    const long = event({ endsAt: timestampFromDate(minutes(150)) });
    expect(eventState(long, minutes(149))).toBe("live");
    expect(eventState(long, minutes(150))).toBe("ended");
  });

  it("is cancelled whatever the clock says", () => {
    const off = event({ cancelledAt: timestampFromDate(minutes(-60)) });
    expect(eventState(off, minutes(-30))).toBe("cancelled");
    expect(eventState(off, minutes(30))).toBe("cancelled");
  });

  it("takes answers until it is over or cancelled", () => {
    expect(takesAnswers("upcoming")).toBe(true);
    expect(takesAnswers("live")).toBe(true);
    expect(takesAnswers("ended")).toBe(false);
    expect(takesAnswers("cancelled")).toBe(false);
  });

  it("badges each state", () => {
    expect(eventBadge("upcoming")).toBe("Event");
    expect(eventBadge("live")).toBe("Happening now");
    expect(eventBadge("ended")).toBe("Ended");
    expect(eventBadge("cancelled")).toBe("Cancelled");
  });
});

describe("the reader's answer", () => {
  const answered = event({ going: [ANA], notGoing: [DEV] });

  it("is read from the two lists", () => {
    expect(myEventResponse(answered, "ana")).toBe(EventResponse.GOING);
    expect(myEventResponse(answered, "dev")).toBe(EventResponse.NOT_GOING);
    expect(myEventResponse(answered, "jo")).toBe(EventResponse.UNSPECIFIED);
    expect(myEventResponse(answered, undefined)).toBe(
      EventResponse.UNSPECIFIED,
    );
  });

  it("is cleared by a second press of the same answer", () => {
    const { GOING, NOT_GOING, UNSPECIFIED } = EventResponse;
    expect(nextEventResponse(UNSPECIFIED, GOING)).toBe(GOING);
    expect(nextEventResponse(GOING, GOING)).toBe(UNSPECIFIED);
    expect(nextEventResponse(GOING, NOT_GOING)).toBe(NOT_GOING);
    expect(nextEventResponse(NOT_GOING, NOT_GOING)).toBe(UNSPECIFIED);
  });
});

describe("goingLine", () => {
  const name = (author: MessageAuthor) => author.displayName;
  const line = (going: MessageAuthor[], notGoing: MessageAuthor[] = []) =>
    goingLine(event({ going, notGoing }), "ana", name);

  it("names up to three people, the reader first as You", () => {
    expect(line([])).toBe("Nobody is going yet");
    expect(line([ANA])).toBe("You are going");
    expect(line([DEV])).toBe("Dev is going");
    expect(line([DEV, ANA])).toBe("You and Dev are going");
    expect(line([DEV, PRIYA, JO])).toBe("Dev, Priya and Jo are going");
  });

  it("counts the rest past three", () => {
    expect(line([DEV, ANA, PRIYA, JO])).toBe("You and 3 others are going");
    expect(line([DEV, PRIYA, JO, SAM])).toBe("Dev and 3 others are going");
  });

  it("adds how many can't", () => {
    expect(line([DEV, ANA, PRIYA, JO], [SAM])).toBe(
      "You and 3 others are going · 1 can’t",
    );
    expect(line([], [SAM, DEV])).toBe("Nobody is going yet · 2 can’t");
  });
});

describe("eventTimeLabel", () => {
  const reader = { locale: "en-US", timeZone: "America/New_York" };
  const now = new Date("2026-12-08T12:00:00Z");

  it("says the start in the reader's zone", () => {
    expect(eventTimeLabel(event(), now, reader)).toBe("Fri, Dec 11, 3:00 PM");
    expect(
      eventTimeLabel(event(), now, { locale: "en-GB", timeZone: "Asia/Tokyo" }),
    ).toBe("Sat 12 Dec, 5:00");
  });

  it("adds an end's time on the same day, its day too on another", () => {
    const evening = event({ endsAt: timestampFromDate(minutes(150)) });
    expect(eventTimeLabel(evening, now, reader)).toBe(
      "Fri, Dec 11, 3:00 PM – 5:30 PM",
    );
    const overnight = event({ endsAt: timestampFromDate(minutes(600)) });
    expect(eventTimeLabel(overnight, now, reader)).toBe(
      "Fri, Dec 11, 3:00 PM – Sat, Dec 12, 1:00 AM",
    );
  });
});

describe("linkShown", () => {
  it("drops the scheme and a lone trailing slash", () => {
    expect(linkShown("https://meet.example.org/maple-street")).toBe(
      "meet.example.org/maple-street",
    );
    expect(linkShown("http://example.org/")).toBe("example.org");
    expect(linkShown("https://example.org/a/")).toBe("example.org/a/");
  });
});

describe("eventCardPreview", () => {
  it("is Event: and the title, as the server words it", () => {
    expect(eventCardPreview(card(event()))).toBe("Event: Movie night");
    expect(eventCardPreview(create(MessageSchema, { content: "hi" }))).toBe(
      null,
    );
  });
});

describe("goingFaces and answererName", () => {
  it("puts the reader's face first, three at most", () => {
    const faces = goingFaces(event({ going: [ANA, DEV, SAM, PRIYA] }), "sam");
    expect(faces.map((face) => face.id)).toEqual(["sam", "ana", "dev"]);
  });

  it("calls someone by their display name, then their username", () => {
    expect(answererName(ANA)).toBe("Ana");
    expect(
      answererName(create(MessageAuthorSchema, { id: "x", username: "xu" })),
    ).toBe("xu");
  });
});

describe("eventPermissions", () => {
  const may = (
    value: ScheduledEvent,
    myUserId: string,
    now: Date,
    canModerate = false,
  ) =>
    eventPermissions({
      message: create(MessageSchema, {
        id: "m1",
        author: ANA,
        event: { kind: { case: "scheduledEvent", value } },
      }),
      myUserId,
      canModerate,
      canPin: true,
      now,
    });

  it("lets a moderator delete whatever the state", () => {
    expect(may(event(), "jo", minutes(-10), true).delete).toBe(true);
  });

  it("lets the creator delete only once it is over", () => {
    expect(may(event(), "ana", minutes(-10)).delete).toBe(false);
    expect(may(event(), "ana", minutes(10)).delete).toBe(false);
    expect(may(event(), "ana", minutes(61)).delete).toBe(true);
    const cancelled = event({ cancelledAt: timestampFromDate(minutes(-20)) });
    expect(may(cancelled, "ana", minutes(-10)).delete).toBe(true);
  });

  it("lets nobody else delete, and pins where the reader pins", () => {
    expect(may(event(), "jo", minutes(61)).delete).toBe(false);
    expect(may(event(), "jo", minutes(-10)).pin).toBe(true);
  });

  it("lets the creator edit and cancel while it is open", () => {
    for (const now of [minutes(-10), minutes(10)]) {
      expect(may(event(), "ana", now)).toMatchObject({
        edit: true,
        cancel: true,
      });
    }
    expect(may(event(), "ana", minutes(61))).toMatchObject({
      edit: false,
      cancel: false,
    });
    const cancelled = event({ cancelledAt: timestampFromDate(minutes(-20)) });
    expect(may(cancelled, "ana", minutes(-10))).toMatchObject({
      edit: false,
      cancel: false,
    });
  });

  it("lets a moderator cancel while it is open, never edit", () => {
    expect(may(event(), "jo", minutes(-10), true)).toMatchObject({
      edit: false,
      cancel: true,
    });
    expect(may(event(), "jo", minutes(61), true).cancel).toBe(false);
  });

  it("gives anyone else no edit or cancel", () => {
    expect(may(event(), "jo", minutes(-10))).toMatchObject({
      edit: false,
      cancel: false,
    });
  });
});
