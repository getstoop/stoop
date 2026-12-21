import { describe, expect, it, vi } from "vitest";
import { threadReadSender } from "./threadReadSender";

describe("threadReadSender", () => {
  it("sends a reply once, and a newer one again", async () => {
    const send = vi.fn().mockResolvedValue(undefined);
    const read = threadReadSender(send);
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
    const read = threadReadSender(send);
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
    const read = threadReadSender(send);
    const first = read("t", "r5");
    expect(await read("t", "r6")).toBe(true);
    fail(new Error("offline"));
    await first;
    expect(read("t", "r6")).toBeUndefined();
  });
});
