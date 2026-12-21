import { describe, expect, it, vi } from "vitest";
import { readThreadShown, type ThreadShown, threadReadDue } from "./threadReadDue";

const shown = (over: Partial<ThreadShown> = {}): ThreadShown => ({
  ready: true,
  newestId: "r5",
  unread: 0,
  onScreen: true,
  hasNewer: false,
  ...over,
});

describe("threadReadDue", () => {
  it("reads a newer reply drawn, whoever wrote it", () => {
    expect(threadReadDue(shown(), "")).toBe(true);
    expect(threadReadDue(shown(), "r4")).toBe(true);
  });

  it("has nothing to do when the newest reply drawn is already marked", () => {
    expect(threadReadDue(shown(), "r5")).toBe(false);
  });

  it("reads again when the count comes back above nothing, naming the same reply", () => {
    expect(threadReadDue(shown({ unread: 1 }), "r5")).toBe(true);
  });

  it("reads nothing with no reply drawn", () => {
    expect(threadReadDue(shown({ newestId: "", unread: 2 }), "")).toBe(false);
  });

  it("reads nothing before the replies are drawn, or off screen", () => {
    expect(threadReadDue(shown({ ready: false }), "")).toBe(false);
    expect(threadReadDue(shown({ onScreen: false, unread: 1 }), "")).toBe(false);
  });

  it("reads nothing while the replies stop short of the newest", () => {
    expect(threadReadDue(shown({ hasNewer: true, unread: 3 }), "")).toBe(false);
  });
});

describe("readThreadShown", () => {
  // Back from the background: replies came while the socket was closed,
  // so the count is above nothing while the rows are stale. The read
  // names the newest reply drawn, never one the catch-up has not brought.
  it("names only the newest reply drawn on a return with unread replies not yet drawn", async () => {
    const memory = { marked: { current: "r3" } };
    const read = vi.fn().mockResolvedValue(undefined);
    expect(await readThreadShown(memory, shown({ newestId: "r4", unread: 3 }), read)).toBe(true);
    expect(read).toHaveBeenCalledWith("r4");
    expect(memory.marked.current).toBe("r4");
  });

  it("asks again after a failure, naming what is drawn by then", async () => {
    const memory = { marked: { current: "" } };
    const read = vi.fn().mockRejectedValueOnce(new Error("offline")).mockResolvedValue(undefined);
    expect(await readThreadShown(memory, shown({ newestId: "r4", unread: 1 }), read)).toBe(false);
    expect(memory.marked.current).toBe("");
    // The catch-up has drawn two more by the time the retry comes.
    expect(await readThreadShown(memory, shown({ newestId: "r6", unread: 3 }), read)).toBe(true);
    expect(read).toHaveBeenLastCalledWith("r6");
    expect(read).toHaveBeenCalledTimes(2);
  });

  it("sends nothing when the newest reply drawn is already marked", () => {
    const memory = { marked: { current: "r5" } };
    const read = vi.fn();
    expect(readThreadShown(memory, shown(), read)).toBeUndefined();
    expect(read).not.toHaveBeenCalled();
  });

  it("sends nothing while the replies stop short of the newest", () => {
    const read = vi.fn();
    expect(readThreadShown({ marked: { current: "" } }, shown({ hasNewer: true, unread: 2 }), read)).toBeUndefined();
    expect(read).not.toHaveBeenCalled();
  });

  it("keeps a newer mark made while a read that failed was out", async () => {
    const memory = { marked: { current: "" } };
    let fail: (err: Error) => void = () => {};
    const first = readThreadShown(memory, shown({ newestId: "r4" }), () => new Promise((_, reject) => (fail = reject)));
    void readThreadShown(memory, shown({ newestId: "r5" }), vi.fn().mockResolvedValue(undefined));
    fail(new Error("offline"));
    expect(await first).toBe(false);
    expect(memory.marked.current).toBe("r5");
  });
});
