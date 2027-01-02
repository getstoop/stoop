import { create } from "@bufbuild/protobuf";
import { TYPING_TTL_MS, type TypingHints } from "@stoop/core/typing";
import { ReadySchema, ServerEventSchema, UserTypingSchema } from "@stoop/gen/stoop/realtime/v1/realtime_pb";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { rosterStore } from "./rosterStore";
import { typingHints } from "./typingHints";

const ready = (userId: string) =>
  create(ServerEventSchema, { payload: { case: "ready", value: create(ReadySchema, { userId }) } });
const types = (userId: string, channelId: string, threadRootId = "") =>
  create(ServerEventSchema, {
    payload: { case: "userTyping", value: create(UserTypingSchema, { userId, channelId, threadRootId }) },
  });

describe("typingHints", () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });
  afterEach(() => {
    vi.useRealTimers();
  });
  const start = () => {
    const store = rosterStore<TypingHints>();
    const hints = typingHints(store, "alpha");
    hints.heard(ready("me"));
    const typing = (key: string) => Object.keys(store.get("alpha")?.[key] ?? {});
    return { store, hints, typing };
  };

  it("keeps a channel's typing apart from its threads'", () => {
    const { hints, typing } = start();
    hints.heard(types("ada", "c1"));
    hints.heard(types("bea", "c1", "m1"));
    expect(typing("c1")).toEqual(["ada"]);
    expect(typing("c1/m1")).toEqual(["bea"]);
  });

  it("leaves out the reader's own typing on another device", () => {
    const { store, hints } = start();
    hints.heard(types("me", "c1"));
    expect(store.get("alpha")).toBeUndefined();
  });

  it("drops each person once their hint runs out, and then stops its timer", () => {
    const { store, hints, typing } = start();
    hints.heard(types("ada", "c1"));
    hints.heard(types("bea", "c1"));
    vi.advanceTimersByTime(TYPING_TTL_MS - 1000);
    hints.heard(types("bea", "c1"));
    vi.advanceTimersByTime(1000);
    expect(typing("c1")).toEqual(["bea"]);
    vi.advanceTimersByTime(TYPING_TTL_MS);
    expect(store.get("alpha")).toBeUndefined();
    expect(vi.getTimerCount()).toBe(0);
  });

  it("drops everyone and its timer on clear, and hears typing afterwards", () => {
    const { store, hints, typing } = start();
    hints.heard(types("ada", "c1"));
    hints.clear();
    expect(store.get("alpha")).toBeUndefined();
    expect(vi.getTimerCount()).toBe(0);
    hints.heard(types("ada", "c1"));
    expect(typing("c1")).toEqual(["ada"]);
    hints.clear();
  });
});
