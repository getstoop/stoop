import { Code, ConnectError } from "@connectrpc/connect";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { loadLinkedChannels, loadLinkedMessage } from "./linkedMessages";

const chat = vi.hoisted(() => ({ listChannels: vi.fn(), listMessages: vi.fn() }));
vi.mock("./clients", () => ({ chatClient: () => chat }));

const ORIGIN = "https://a.example";
const target = { spaceId: "s1", channelId: "c1", messageId: "m1", threadRootId: "root" };
const slow = new ConnectError("too slow", Code.DeadlineExceeded);

beforeEach(() => {
  vi.clearAllMocks();
});

describe("loadLinkedMessage", () => {
  it("asks for the one message, in its thread", async () => {
    chat.listMessages.mockResolvedValue({ messages: [{ id: "m1" }] });
    expect(await loadLinkedMessage(ORIGIN, "t", target)).toEqual({ id: "m1" });
    expect(chat.listMessages.mock.calls[0][0]).toEqual({
      channelId: "c1",
      threadId: "root",
      aroundId: "m1",
      limit: 1,
    });
  });

  it("is null for one that is gone or can't be seen", async () => {
    chat.listMessages.mockResolvedValue({ messages: [{ id: "root" }] });
    expect(await loadLinkedMessage(ORIGIN, "t", target)).toBeNull();
    chat.listMessages.mockRejectedValue(new ConnectError("message not found", Code.NotFound));
    expect(await loadLinkedMessage(ORIGIN, "t", target)).toBeNull();
  });

  it("throws when the server didn't answer", async () => {
    chat.listMessages.mockRejectedValue(slow);
    await expect(loadLinkedMessage(ORIGIN, "t", target)).rejects.toBe(slow);
  });
});

describe("loadLinkedChannels", () => {
  it("is none for a space the reader isn't in", async () => {
    chat.listChannels.mockRejectedValue(new ConnectError("not a member", Code.PermissionDenied));
    expect(await loadLinkedChannels(ORIGIN, "t", "s1")).toEqual([]);
  });

  it("throws when the server didn't answer", async () => {
    chat.listChannels.mockRejectedValue(slow);
    await expect(loadLinkedChannels(ORIGIN, "t", "s1")).rejects.toBe(slow);
  });
});
