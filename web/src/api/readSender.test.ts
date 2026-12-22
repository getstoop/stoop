import { afterEach, describe, expect, it, vi } from "vitest";
import { READ_TRIES, readSender } from "./readSender";

// Never due again: a failure is not tried again by itself.
const never = () => false;

describe("readSender", () => {
  it("sends a reply once, and a newer one again", async () => {
    const send = vi.fn().mockResolvedValue(undefined);
    const read = readSender(send, never);
    expect(await read("t", "r5")).toBe(true);
    expect(read("t", "r5")).toBeUndefined();
    expect(read("t", "r4")).toBeUndefined();
    expect(await read("t", "r6")).toBe(true);
    expect(await read("u", "r1")).toBe(true);
    expect(send).toHaveBeenCalledTimes(3);
  });

  // A read for r5 is out; the reader scrolls up and back, so another
  // effect asks for r5 and sends nothing; the read then fails. The next
  // ask, from the effect alive now, sends it again.
  it("sends a failed read again for whoever asks next", async () => {
    let fail: (reason: Error) => void = () => {};
    const send = vi
      .fn()
      .mockImplementationOnce(
        () =>
          new Promise((_resolve, reject) => {
            fail = reject;
          }),
      )
      .mockResolvedValue(undefined);
    const read = readSender(send, never);
    const first = read("t", "r5");
    expect(read("t", "r5")).toBeUndefined();
    fail(new Error("offline"));
    expect(await first).toBe(false);
    expect(await read("t", "r5")).toBe(true);
    expect(send).toHaveBeenCalledTimes(2);
  });

  it("keeps a newer reply sent meanwhile when an older one fails", async () => {
    let fail: (reason: Error) => void = () => {};
    const send = vi
      .fn()
      .mockImplementationOnce(
        () =>
          new Promise((_resolve, reject) => {
            fail = reject;
          }),
      )
      .mockResolvedValue(undefined);
    const read = readSender(send, never);
    const first = read("t", "r5");
    expect(await read("t", "r6")).toBe(true);
    fail(new Error("offline"));
    await first;
    expect(read("t", "r6")).toBeUndefined();
  });

  describe("a failed read, tried again by itself", () => {
    afterEach(() => vi.useRealTimers());
    const failingOnce = () =>
      vi
        .fn()
        .mockRejectedValueOnce(new Error("offline"))
        .mockResolvedValue(undefined);

    // The reader stays at the bottom and touches nothing.
    it("goes again after a second while it is still due", async () => {
      vi.useFakeTimers();
      const send = failingOnce();
      const read = readSender(send, () => true);
      const out = read("t", "r5");
      await vi.advanceTimersByTimeAsync(1000);
      expect(await out).toBe(true);
      expect(send).toHaveBeenCalledTimes(2);
      expect(read("t", "r5")).toBeUndefined();
    });

    it("stops once the place is no longer at its newest", async () => {
      vi.useFakeTimers();
      const send = failingOnce();
      let due = true;
      const read = readSender(send, () => due);
      const out = read("t", "r5");
      await vi.advanceTimersByTimeAsync(0);
      due = false;
      await vi.advanceTimersByTimeAsync(1000);
      expect(await out).toBe(false);
      expect(send).toHaveBeenCalledTimes(1);
      // Forgotten: the next ask sends it.
      expect(read("t", "r5")).toBeDefined();
    });

    it("stops when a newer read has gone out", async () => {
      vi.useFakeTimers();
      const send = failingOnce();
      const read = readSender(send, () => true);
      const out = read("t", "r5");
      await vi.advanceTimersByTimeAsync(0);
      expect(await read("t", "r6")).toBe(true);
      await vi.advanceTimersByTimeAsync(1000);
      expect(await out).toBe(false);
      expect(send).toHaveBeenCalledTimes(2);
      expect(read("t", "r6")).toBeUndefined();
    });

    it("gives up after its tries, backing off", async () => {
      vi.useFakeTimers();
      const send = vi.fn().mockRejectedValue(new Error("offline"));
      const read = readSender(send, () => true);
      const out = read("t", "r5");
      await vi.advanceTimersByTimeAsync(1000);
      expect(send).toHaveBeenCalledTimes(2);
      await vi.advanceTimersByTimeAsync(1999);
      expect(send).toHaveBeenCalledTimes(2);
      await vi.advanceTimersByTimeAsync(60_000);
      expect(await out).toBe(false);
      expect(send).toHaveBeenCalledTimes(READ_TRIES);
    });
  });
});
