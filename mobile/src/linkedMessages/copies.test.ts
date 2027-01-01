import { describe, expect, it, vi } from "vitest";
import { copies } from "./copies";

// Lets every request already made be answered.
const settle = () => new Promise((resolve) => setTimeout(resolve, 0));

function setup() {
  const load = vi.fn(async (_serverId: string, ask: string) => `${ask} 1`);
  return { load, store: copies(load, (ask) => ask) };
}

describe("copies", () => {
  it("asks once for everything watching the same answer, and tells each", async () => {
    const { load, store } = setup();
    const [one, other] = [vi.fn(), vi.fn()];
    store.watch("elm", "m1", one);
    store.watch("elm", "m1", other);
    expect(store.get("elm", "m1")).toBeUndefined();
    await settle();
    expect(load).toHaveBeenCalledTimes(1);
    expect(store.get("elm", "m1")).toBe("m1 1");
    expect(one).toHaveBeenCalledTimes(1);
    expect(other).toHaveBeenCalledTimes(1);
  });

  it("keeps an answer once nothing watches it, for the next to", async () => {
    const { load, store } = setup();
    store.watch("elm", "m1", vi.fn())();
    await settle();
    store.watch("elm", "m1", vi.fn());
    expect(store.get("elm", "m1")).toBe("m1 1");
    expect(load).toHaveBeenCalledTimes(1);
  });

  it("keeps each server's answers apart", async () => {
    const { load, store } = setup();
    store.watch("elm", "m1", vi.fn());
    await settle();
    expect(store.get("oak", "m1")).toBeUndefined();
    store.watch("oak", "m1", vi.fn());
    expect(load).toHaveBeenLastCalledWith("oak", "m1");
  });

  it("asks again for a stale answer that is watched, showing the old one meanwhile", async () => {
    const { load, store } = setup();
    const listener = vi.fn();
    store.watch("elm", "m1", listener);
    store.watch("elm", "m2", vi.fn());
    await settle();
    load.mockResolvedValue("edited");
    store.refresh("elm", (ask, value) => ask === "m1" && value === "m1 1");
    expect(store.get("elm", "m1")).toBe("m1 1");
    await settle();
    expect(store.get("elm", "m1")).toBe("edited");
    expect(store.get("elm", "m2")).toBe("m2 1");
    expect(listener).toHaveBeenCalledTimes(2);
  });

  it("lets go of a stale answer that nothing watches", async () => {
    const { load, store } = setup();
    store.watch("elm", "m1", vi.fn())();
    await settle();
    store.refresh("elm", () => true);
    expect(store.get("elm", "m1")).toBeUndefined();
    expect(load).toHaveBeenCalledTimes(1);
  });

  it("counts only the latest request", async () => {
    const { load, store } = setup();
    let answerFirst: (value: string) => void = () => {};
    load.mockReturnValueOnce(new Promise((resolve) => (answerFirst = resolve))).mockResolvedValueOnce("newer");
    store.watch("elm", "m1", vi.fn());
    store.refresh("elm", () => true);
    await settle();
    answerFirst("older");
    await settle();
    expect(store.get("elm", "m1")).toBe("newer");
  });

  it("keeps what was held when a request fails", async () => {
    const { load, store } = setup();
    store.watch("elm", "m1", vi.fn());
    await settle();
    load.mockRejectedValueOnce(new Error("no network"));
    store.refresh("elm", () => true);
    await settle();
    expect(store.get("elm", "m1")).toBe("m1 1");
  });

  it("drops what was deleted before asking again, so a request that fails shows nothing", async () => {
    const { load, store } = setup();
    const listener = vi.fn();
    store.watch("elm", "m1", listener);
    store.watch("elm", "m2", vi.fn());
    await settle();
    load.mockRejectedValueOnce(new Error("no network"));
    store.drop("elm", (ask) => ask === "m1");
    expect(store.get("elm", "m1")).toBeUndefined();
    expect(listener).toHaveBeenCalledTimes(2);
    expect(load).toHaveBeenCalledTimes(3);
    await settle();
    expect(store.get("elm", "m1")).toBeUndefined();
    expect(store.get("elm", "m2")).toBe("m2 1");
  });

  it("asks again at the next watch when the first request failed", async () => {
    const { load, store } = setup();
    load.mockRejectedValueOnce(new Error("no network"));
    store.watch("elm", "m1", vi.fn())();
    await settle();
    store.watch("elm", "m1", vi.fn());
    await settle();
    expect(store.get("elm", "m1")).toBe("m1 1");
  });

  it("forgets a server, a request still out included, and answers what still watches after", async () => {
    const { load, store } = setup();
    const listener = vi.fn();
    store.watch("elm", "m1", listener);
    await settle();
    store.refresh("elm", () => true);
    store.forget("elm");
    await settle();
    expect(store.get("elm", "m1")).toBeUndefined();
    expect(listener).toHaveBeenCalledTimes(2);
    load.mockResolvedValue("as someone else");
    store.refresh("elm", () => true);
    await settle();
    expect(store.get("elm", "m1")).toBe("as someone else");
  });
});
