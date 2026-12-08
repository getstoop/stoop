import { create } from "@bufbuild/protobuf";
import { describe, expect, it } from "vitest";
import {
  type Message,
  MessageSchema,
  SystemEventSchema,
} from "../gen/stoop/chat/v1/message_pb";
import {
  blockedIds,
  blockView,
  isByBlocked,
  isHidden,
  unblockedFaces,
} from "./blocks";

const message = (id: string, authorId: string): Message =>
  create(MessageSchema, { id, channelId: "c1", author: { id: authorId } });

const poll = (id: string, authorId: string): Message => {
  const made = message(id, authorId);
  made.event = create(SystemEventSchema, {
    kind: { case: "poll", value: { question: "Friday?" } },
  });
  return made;
};

const reminder = (id: string, authorId: string): Message => {
  const made = message(id, authorId);
  made.event = create(SystemEventSchema, {
    kind: { case: "reminder", value: {} },
  });
  return made;
};

const blocked = blockedIds([{ id: "bea" }]);
const nothingOpened = new Set<string>();

describe("blockedIds", () => {
  it("is empty before the list has loaded", () => {
    expect(blockedIds(undefined).size).toBe(0);
  });

  it("holds each blocked person's id", () => {
    expect([...blockedIds([{ id: "bea" }, { id: "cal" }])]).toEqual([
      "bea",
      "cal",
    ]);
  });
});

describe("isByBlocked", () => {
  it("is true for a blocked person's message and nobody else's", () => {
    expect(isByBlocked(message("m1", "bea"), blocked)).toBe(true);
    expect(isByBlocked(message("m2", "dee"), blocked)).toBe(false);
  });

  it("is true for their poll, their delivered reminder and their event", () => {
    expect(isByBlocked(poll("m1", "bea"), blocked)).toBe(true);
    expect(isByBlocked(reminder("m2", "bea"), blocked)).toBe(true);
    const card = message("m3", "bea");
    card.event = create(SystemEventSchema, {
      kind: { case: "scheduledEvent", value: { title: "Movie night" } },
    });
    expect(isByBlocked(card, blocked)).toBe(true);
  });

  it("is false for the other system rows about them", () => {
    const left = message("m1", "bea");
    left.event = create(SystemEventSchema, {
      kind: { case: "memberLeft", value: {} },
    });
    const closed = message("m2", "bea");
    closed.event = create(SystemEventSchema, {
      kind: { case: "pollClosed", value: { question: "Friday?" } },
    });
    const pinned = message("m3", "bea");
    pinned.event = create(SystemEventSchema, {
      kind: { case: "pin", value: {} },
    });
    const started = message("m4", "bea");
    started.event = create(SystemEventSchema, {
      kind: { case: "eventStarted", value: { title: "Movie night" } },
    });
    for (const row of [left, closed, pinned, started])
      expect(isByBlocked(row, blocked)).toBe(false);
  });

  it("is false for a deleted root's placeholder", () => {
    const root = message("m1", "bea");
    root.deleted = true;
    expect(isByBlocked(root, blocked)).toBe(false);
  });

  it("is false for a row with no author", () => {
    const row = create(MessageSchema, { id: "m1" });
    expect(isByBlocked(row, blocked)).toBe(false);
  });
});

describe("blockView", () => {
  it("hides a blocked person's message until it is opened", () => {
    const row = message("m1", "bea");
    expect(blockView(row, blocked, nothingOpened)).toBe("hidden");
    expect(isHidden(row, blocked, nothingOpened)).toBe(true);
    expect(blockView(row, blocked, new Set(["m1"]))).toBe("opened");
    expect(isHidden(row, blocked, new Set(["m1"]))).toBe(false);
  });

  it("opens one message, not the others by the same person", () => {
    expect(blockView(message("m2", "bea"), blocked, new Set(["m1"]))).toBe(
      "hidden",
    );
  });

  it("says nothing of anyone else's message, opened or not", () => {
    const row = message("m1", "dee");
    expect(blockView(row, blocked, new Set(["m1"]))).toBeUndefined();
    expect(isHidden(row, blocked, nothingOpened)).toBe(false);
  });

  it("says nothing once the person is unblocked", () => {
    expect(
      blockView(message("m1", "bea"), blockedIds([]), new Set(["m1"])),
    ).toBeUndefined();
  });
});

describe("unblockedFaces", () => {
  it("drops blocked people and keeps the order of the rest", () => {
    const faces = [{ id: "dee" }, { id: "bea" }, { id: "cal" }];
    expect(unblockedFaces(faces, blocked)).toEqual([
      { id: "dee" },
      { id: "cal" },
    ]);
  });
});
