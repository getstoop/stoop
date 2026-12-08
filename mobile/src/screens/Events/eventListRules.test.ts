import { create, type MessageInitShape } from "@bufbuild/protobuf";
import { timestampFromDate } from "@bufbuild/protobuf/wkt";
import { Code, ConnectError } from "@connectrpc/connect";
import { eventGroups } from "@stoop/core/eventList";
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
import { eventListItems, eventsFailure, eventsStaleAfter, goingCount } from "./eventListRules";

// Groups, tiles and row times are core/eventList's, tested there.

const NOW = new Date("2026-12-08T18:45:00Z");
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

describe("eventListItems", () => {
  it("lays the groups out as headings and rows, in order", () => {
    const live = cardOf("live", makeEvent(hours(-0.5)));
    const friday = cardOf("fri", makeEvent(hours(72)));
    const later = cardOf("later", makeEvent(hours(24 * 9)));
    const items = eventListItems(eventGroups([live, friday, later], NOW));
    expect(items.map((item) => (item.kind === "heading" ? item.key : item.card.id))).toEqual([
      "now",
      "live",
      "week",
      "fri",
      "later",
      "later",
    ]);
  });

  it("has nothing for no groups", () => {
    expect(eventListItems([])).toEqual([]);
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
