import { describe, expect, it } from "vitest";
import type { Member } from "../gen/stoop/chat/v1/member_pb";
import {
  TYPING_TTL_MS,
  typingKey,
  typingLine,
  typingNames,
  withoutExpired,
  withTyping,
} from "./typing";

describe("typingKey", () => {
  it("keeps a thread's hints apart from its channel's", () => {
    expect(typingKey("c1")).toBe("c1");
    expect(typingKey("c1", "")).toBe("c1");
    expect(typingKey("c1", "m1")).toBe("c1/m1");
  });
});

describe("withTyping", () => {
  it("adds people under their key, leaving the others", () => {
    const first = withTyping({}, "c1", "ada", 1000);
    const second = withTyping(first, "c1", "bea", 2000);
    expect(withTyping(second, "c2", "ada", 3000)).toEqual({
      c1: { ada: 1000 + TYPING_TTL_MS, bea: 2000 + TYPING_TTL_MS },
      c2: { ada: 3000 + TYPING_TTL_MS },
    });
    expect(first).toEqual({ c1: { ada: 1000 + TYPING_TTL_MS } });
  });

  it("moves the expiry on when someone types on", () => {
    const first = withTyping({}, "c1", "ada", 1000);
    expect(withTyping(first, "c1", "ada", 4000)).toEqual({
      c1: { ada: 4000 + TYPING_TTL_MS },
    });
  });
});

describe("withoutExpired", () => {
  it("gives the same object back when nothing ran out", () => {
    const hints = { c1: { ada: 1001 } };
    expect(withoutExpired(hints, 1000)).toBe(hints);
  });

  it("drops a hint at its expiry, and a key with nobody left", () => {
    const hints = { c1: { ada: 1000, bea: 2000 }, c2: { ada: 1000 } };
    expect(withoutExpired(hints, 1000)).toEqual({ c1: { bea: 2000 } });
  });
});

describe("typingNames", () => {
  const member = (userId: string, username: string, displayName = "") =>
    ({ userId, username, displayName }) as Member;
  const members = [member("u1", "ada", "Ada L"), member("u2", "bea")];
  const users = { u2: 1000, u1: 1000 };

  it("names people in the order they started, by display name or username", () => {
    expect(typingNames(users, members, new Set())).toEqual(["bea", "Ada L"]);
  });

  it("leaves out anyone blocked, and anyone not among the members", () => {
    expect(typingNames(users, members, new Set(["u1"]))).toEqual(["bea"]);
    expect(typingNames({ u9: 1000 }, members, new Set())).toEqual([]);
  });

  it("names nobody before the block list or the members are in", () => {
    expect(typingNames(users, members, undefined)).toEqual([]);
    expect(typingNames(users, undefined, new Set())).toEqual([]);
    expect(typingNames(undefined, members, new Set())).toEqual([]);
  });
});

describe("typingLine", () => {
  it("names one or two people, and only counts more as several", () => {
    expect(typingLine([])).toBe("");
    expect(typingLine(["ada"])).toBe("ada is typing…");
    expect(typingLine(["ada", "bea"])).toBe("ada and bea are typing…");
    expect(typingLine(["ada", "bea", "cy"])).toBe("Several people are typing…");
  });
});
