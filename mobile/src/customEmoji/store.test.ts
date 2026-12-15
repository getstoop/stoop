import { create } from "@bufbuild/protobuf";
import { type CustomEmoji, CustomEmojiSchema } from "@stoop/gen/stoop/chat/v1/emoji_pb";
import { describe, expect, it, vi } from "vitest";
import { customEmojiStore } from "./store";

const emoji = (id: string, name: string): CustomEmoji =>
  create(CustomEmojiSchema, { id, name, fileId: `${id}-file`, stillFileId: `${id}-file` });
const PARTY = emoji("e1", "party_time");
const WAVE = emoji("e2", "porch_wave");

// A call the test answers when it chooses.
function held() {
  let answer: (list: CustomEmoji[]) => void = () => {};
  const call = new Promise<CustomEmoji[]>((resolve) => {
    answer = resolve;
  });
  return { call, answer };
}

describe("a server's custom emoji", () => {
  it("is not loaded until its list answers, then is indexed by ID", async () => {
    const store = customEmojiStore(async () => [PARTY, WAVE]);
    const told = vi.fn();
    store.subscribe(told);
    expect(store.get("elm")).toEqual({ list: [], index: null, failed: false });
    await store.load("elm");
    const set = store.get("elm");
    expect(set.list).toEqual([PARTY, WAVE]);
    expect(set.index?.get("e2")).toBe(WAVE);
    expect(set.failed).toBe(false);
    expect(told).toHaveBeenCalled();
    expect(store.get("elm")).toBe(set);
  });

  it("keeps each server's list apart", async () => {
    const store = customEmojiStore(async (serverId) => (serverId === "elm" ? [PARTY] : [WAVE]));
    await store.load("elm");
    await store.load("oak");
    expect(store.get("elm").list).toEqual([PARTY]);
    expect(store.get("oak").list).toEqual([WAVE]);
  });

  it("says a first load failed, and keeps a loaded list through a later failure", async () => {
    let fail = true;
    const store = customEmojiStore(async () => {
      if (fail) throw new Error("out of reach");
      return [PARTY];
    });
    await store.load("elm");
    expect(store.get("elm")).toEqual({ list: [], index: null, failed: true });
    fail = false;
    await store.load("elm");
    const loaded = store.get("elm");
    expect(loaded.failed).toBe(false);
    fail = true;
    await store.load("elm");
    expect(store.get("elm")).toBe(loaded);
  });

  it("takes only the latest load's answer", async () => {
    const first = held();
    const second = held();
    const calls = [first.call, second.call];
    const store = customEmojiStore(() => calls.shift() as Promise<CustomEmoji[]>);
    const one = store.load("elm");
    const two = store.load("elm");
    second.answer([WAVE]);
    await two;
    first.answer([PARTY]);
    await one;
    expect(store.get("elm").list).toEqual([WAVE]);
  });

  it("forgets a server, and an answer still out for it", async () => {
    const out = held();
    const store = customEmojiStore(() => out.call);
    const loading = store.load("elm");
    store.forget("elm");
    out.answer([PARTY]);
    await loading;
    expect(store.get("elm").index).toBeNull();
  });
});
