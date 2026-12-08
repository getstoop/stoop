import { create } from "@bufbuild/protobuf";
import { timestampDate } from "@bufbuild/protobuf/wkt";
import { describe, expect, it } from "vitest";
import { ChannelKind, ChannelSchema } from "../gen/stoop/chat/v1/channel_pb";
import { localInputValue } from "./dates";
import {
  checkEventForm,
  type EventForm,
  endBounds,
  eventCount,
  eventFieldOf,
  eventProblemText,
  eventRequest,
  eventRooms,
  linkProblem,
  newEventForm,
  withEnd,
  withEventField,
} from "./eventForm";

const NOW = new Date(2026, 11, 8, 12, 0, 30);
const at = (days: number, hour: number, minute = 0) =>
  localInputValue(
    new Date(
      NOW.getFullYear(),
      NOW.getMonth(),
      NOW.getDate() + days,
      hour,
      minute,
    ),
  );

// A form the server would take: a title, a start tomorrow, a room.
const good = (more: Partial<EventForm> = {}): EventForm =>
  newEventForm({
    title: "Movie night",
    start: at(1, 20),
    voiceChannelId: "room-1",
    ...more,
  });

const problems = (form: EventForm) => checkEventForm(form, NOW).problems;

describe("newEventForm", () => {
  it("opens with the title given, trimmed and cut to 80", () => {
    expect(newEventForm({ title: "  Movie night  " }).title).toBe(
      "Movie night",
    );
    expect([...newEventForm({ title: "x".repeat(90) }).title]).toHaveLength(80);
  });

  it("opens with no end, on a voice room, everything else empty", () => {
    expect(newEventForm()).toEqual({
      title: "",
      start: "",
      hasEnd: false,
      end: "",
      placeKind: "voice",
      voiceChannelId: "",
      address: "",
      link: "",
      details: "",
    });
  });

  it("takes an edit's values", () => {
    const form = newEventForm({ placeKind: "link", link: "https://a.test" });
    expect(form.placeKind).toBe("link");
    expect(form.link).toBe("https://a.test");
  });
});

describe("checkEventForm", () => {
  it("passes a whole form", () => {
    expect(checkEventForm(good(), NOW)).toEqual({ problems: {}, ok: true });
  });

  it("needs a title of at most 80 characters on one line", () => {
    expect(problems(good({ title: "  " })).title).toBe("empty");
    expect(
      problems(withEventField(good(), "title", "x".repeat(81))).title,
    ).toBe("long");
    expect(problems(withEventField(good(), "title", "a\tb")).title).toBe(
      "control",
    );
  });

  it("needs a start in the future, within a year", () => {
    expect(problems(good({ start: "" })).start).toBe("empty");
    expect(problems(good({ start: "2026-13-40T10:00" })).start).toBe("invalid");
    // The current minute has passed, as the server rounds down.
    expect(problems(good({ start: at(0, 12, 0) })).start).toBe("past");
    expect(problems(good({ start: at(0, 12, 1) })).start).toBeUndefined();
    expect(problems(good({ start: at(366, 12) })).start).toBe("far");
  });

  it("judges an end only once one is added: after the start, within 7 days", () => {
    const form = withEnd(good(), true);
    expect(problems(form).end).toBe("empty");
    expect(problems({ ...form, end: at(1, 20) }).end).toBe("beforeStart");
    expect(problems({ ...form, end: at(1, 19) }).end).toBe("beforeStart");
    expect(problems({ ...form, end: at(1, 22) }).end).toBeUndefined();
    expect(problems({ ...form, end: at(8, 20) }).end).toBeUndefined();
    expect(problems({ ...form, end: at(8, 20, 1) }).end).toBe("tooLong");
    expect(withEnd({ ...form, end: at(1, 22) }, false)).toMatchObject({
      hasEnd: false,
      end: "",
    });
  });

  it("judges only the place kind chosen", () => {
    expect(problems(good({ voiceChannelId: "" })).room).toBe("empty");
    const inPerson = good({ placeKind: "address", voiceChannelId: "" });
    expect(problems(inPerson).address).toBe("empty");
    expect(problems({ ...inPerson, address: "x".repeat(121) }).address).toBe(
      "long",
    );
    expect(problems({ ...inPerson, address: "Corner of Maple" })).toEqual({});
    const online = good({ placeKind: "link", address: "x".repeat(200) });
    expect(problems(online).link).toBe("empty");
    expect(problems({ ...online, link: "meet.example.org" }).link).toBe(
      "notWeb",
    );
    expect(problems({ ...online, link: "https://meet.example.org" })).toEqual(
      {},
    );
  });

  it("holds the details to 500 characters after trimming", () => {
    expect(problems(good({ details: `${"x".repeat(500)}\n\n` }))).toEqual({});
    expect(problems(good({ details: "x".repeat(501) })).details).toBe("long");
  });
});

describe("linkProblem", () => {
  it("takes a web address with a host", () => {
    for (const link of [
      "https://meet.example.org/maple-street",
      "http://example.org",
      "https://user@example.org:8443/a?b#c",
      "  https://example.org  ",
    ]) {
      expect(linkProblem(link), link).toBeNull();
    }
  });

  it("refuses anything else, as the server does", () => {
    for (const link of [
      "meet.example.org",
      "ftp://example.org",
      "HTTPS://example.org",
      "https://",
      "https:///path",
      "https://:80/",
      "https://exa mple.org",
      "https://example.org/‮evil",
      "https://exa​mple.org",
      "javascript:alert(1)",
    ]) {
      expect(linkProblem(link), link).toBe("notWeb");
    }
    expect(linkProblem(`https://a.test/${"x".repeat(500)}`)).toBe("long");
  });
});

describe("eventProblemText", () => {
  it("words each problem for its field", () => {
    expect(eventProblemText("link", "notWeb")).toBe(
      "Enter a web address starting with http:// or https://.",
    );
    expect(eventProblemText("title", "long")).toBe(
      "A title can be up to 80 characters.",
    );
    expect(eventProblemText("end", "tooLong")).toBe(
      "An event can last at most 7 days.",
    );
    expect(eventProblemText("title", "empty")).toBe("Give the event a title.");
  });
});

describe("eventFieldOf", () => {
  it("lands each field the server names on the form's field", () => {
    expect(eventFieldOf("title")).toBe("title");
    expect(eventFieldOf("details")).toBe("details");
    expect(eventFieldOf("startsAt")).toBe("start");
    expect(eventFieldOf("endsAt")).toBe("end");
    expect(eventFieldOf("place")).toBe("place");
    expect(eventFieldOf("place.voiceChannelId")).toBe("room");
    expect(eventFieldOf("place.address")).toBe("address");
    expect(eventFieldOf("place.link")).toBe("link");
    expect(eventFieldOf("channelId")).toBeNull();
  });
});

describe("eventCount", () => {
  it("counts as the server does", () => {
    expect(eventCount(" Movie night ", 80)).toBe("11/80");
  });
});

describe("eventRooms", () => {
  const channel = (id: string, kind: ChannelKind, isPrivate = false) =>
    create(ChannelSchema, { id, kind, private: isPrivate });
  const general = channel("general", ChannelKind.TEXT);
  const club = channel("club", ChannelKind.TEXT, true);
  const lounge = channel("lounge", ChannelKind.VOICE);
  const den = channel("den", ChannelKind.VOICE, true);
  const all = [general, club, lounge, den];
  const ids = (rooms: { id: string }[]) => rooms.map((room) => room.id);

  it("offers public rooms for a public channel", () => {
    expect(ids(eventRooms(all, general))).toEqual(["lounge"]);
  });

  it("offers every room the reader sees for a private channel", () => {
    expect(ids(eventRooms(all, club))).toEqual(["lounge", "den"]);
  });

  it("offers none before the channel is known", () => {
    expect(eventRooms(all, undefined)).toEqual([]);
  });
});

describe("endBounds", () => {
  it("offers the start's day to seven days on", () => {
    expect(endBounds(good(), NOW)).toEqual({ min: at(1, 20), max: at(8, 20) });
  });
});

describe("eventRequest", () => {
  it("sends the text trimmed, instants, and the one place chosen", () => {
    const request = eventRequest(
      good({
        title: " Movie night ",
        details: " Bring snacks\r\n",
        hasEnd: true,
        end: at(1, 22),
        address: "ignored",
      }),
      "channel-1",
    );
    expect(request).toMatchObject({
      channelId: "channel-1",
      title: "Movie night",
      details: "Bring snacks",
      place: { kind: { case: "voiceChannelId", value: "room-1" } },
    });
    expect(request.startsAt && timestampDate(request.startsAt).getTime()).toBe(
      new Date(NOW.getFullYear(), NOW.getMonth(), 9, 20).getTime(),
    );
    expect(request.endsAt && timestampDate(request.endsAt).getHours()).toBe(22);
  });

  it("sends no end without one, and a link or address trimmed", () => {
    const link = eventRequest(
      good({ placeKind: "link", link: " https://a.test ", end: at(1, 22) }),
      "c",
    );
    expect(link.endsAt).toBeUndefined();
    expect(link.place.kind).toEqual({ case: "link", value: "https://a.test" });
    expect(
      eventRequest(good({ placeKind: "address", address: " Porch " }), "c")
        .place.kind,
    ).toEqual({ case: "address", value: "Porch" });
  });
});
