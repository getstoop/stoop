import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { TYPING_EVERY_MS, typingSignal } from "./typing";

const channel = { spaceId: "space", channelId: "channel" };

describe("typingSignal", () => {
  const send = vi.fn();
  beforeEach(() => {
    vi.useFakeTimers();
    send.mockReset();
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it("names the channel at the first words", () => {
    typingSignal(send, channel)("", "h");
    expect(send.mock.calls).toEqual([
      [{ payload: { case: "typing", value: { spaceId: "space", channelId: "channel", threadRootId: "" } } }],
    ]);
  });

  it("names the thread's root in a thread, and no space in a direct conversation", () => {
    typingSignal(send, { spaceId: "", channelId: "dm", threadRootId: "root" })("", "h");
    expect(send).toHaveBeenCalledWith({
      payload: { case: "typing", value: { spaceId: "", channelId: "dm", threadRootId: "root" } },
    });
  });

  it("sends once in a while as the words go on, and nothing once they stop", () => {
    const typed = typingSignal(send, channel);
    typed("", "h");
    vi.advanceTimersByTime(TYPING_EVERY_MS - 1);
    typed("h", "he");
    expect(send).toHaveBeenCalledTimes(1);
    vi.advanceTimersByTime(1);
    typed("he", "hel");
    expect(send).toHaveBeenCalledTimes(2);
    vi.advanceTimersByTime(TYPING_EVERY_MS * 4);
    expect(send).toHaveBeenCalledTimes(2);
  });

  it("sends nothing for an empty draft, which doesn't hold up the next words", () => {
    const typed = typingSignal(send, channel);
    typed("h", "");
    typed("", " \n");
    expect(send).not.toHaveBeenCalled();
    typed(" \n", "h");
    expect(send).toHaveBeenCalledTimes(1);
  });

  it("sends nothing when the words are the same", () => {
    typingSignal(send, channel)("a draft", "a draft");
    expect(send).not.toHaveBeenCalled();
  });
});
