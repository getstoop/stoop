import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { readSender } from "./readSender";

const { hasAttention } = vi.hoisted(() => ({ hasAttention: vi.fn() }));
vi.mock("./notifications", () => ({ hasAttention }));

describe("readSender", () => {
  const send = vi.fn();
  const settled = () => Promise.resolve();
  const sent = () => send.mock.calls.map(([target]) => target);

  beforeEach(() => {
    hasAttention.mockReturnValue(true);
    send.mockResolvedValue(undefined);
  });
  afterEach(() => vi.resetAllMocks());

  it("sends each target once", () => {
    const sender = readSender();
    sender.show({ target: "05", send, marker: "05" });
    sender.show({ target: "05", send, marker: "05" });
    sender.run();
    sender.show({ target: "", send, marker: "05" });
    sender.show({ target: "06", send, marker: "06" });
    expect(sent()).toEqual(["05", "06"]);
  });

  it("waits for attention", () => {
    hasAttention.mockReturnValue(false);
    const sender = readSender();
    sender.show({ target: "05", send, marker: "05" });
    sender.show({ target: "05", send, marker: "04" });
    expect(sent()).toEqual([]);
    hasAttention.mockReturnValue(true);
    sender.run();
    expect(sent()).toEqual(["05"]);
  });

  it("sends nothing for no target", () => {
    const sender = readSender();
    sender.show({ target: "", send, marker: "05" });
    sender.run();
    expect(sent()).toEqual([]);
  });

  it("sends again after a failure when focus returns", async () => {
    send.mockRejectedValueOnce(new Error("offline"));
    const sender = readSender();
    sender.show({ target: "05", send, marker: "05" });
    await settled();
    expect(sent()).toEqual(["05"]);
    sender.run();
    expect(sent()).toEqual(["05", "05"]);
  });

  it("sends again when the marker moves back, and not as it moves forward", async () => {
    send.mockRejectedValue(new Error("offline"));
    const sender = readSender();
    sender.show({ target: "05", send, marker: "05" });
    await settled();
    sender.show({ target: "05", send, marker: "03" });
    await settled();
    expect(sent()).toEqual(["05", "05"]);
    sender.show({ target: "05", send, marker: "04" });
    sender.show({ target: "05", send, marker: "05" });
    expect(sent()).toEqual(["05", "05"]);
  });
});
