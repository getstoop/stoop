import { Code, ConnectError } from "@connectrpc/connect";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { loadChannel } from "./messages";

const chat = vi.hoisted(() => ({
  getSpace: vi.fn(),
  listChannels: vi.fn(),
  listMembers: vi.fn(),
  listGroups: vi.fn(),
  listMessages: vi.fn(),
}));
vi.mock("./clients", () => ({
  chatClient: () => chat,
  authClient: () => ({ getMe: async () => ({ user: { id: "me" } }) }),
}));

const slow = new ConnectError("too slow", Code.DeadlineExceeded);

beforeEach(() => {
  vi.clearAllMocks();
  chat.getSpace.mockResolvedValue({ space: { id: "s1" } });
  chat.listChannels.mockResolvedValue({ channels: [{ id: "c1", name: "porch" }] });
  chat.listMembers.mockResolvedValue({ members: [] });
  chat.listGroups.mockResolvedValue({ groups: [] });
});

describe("loadChannel", () => {
  it("says the header though the messages fail, and fails all the same", async () => {
    chat.listMessages.mockRejectedValue(slow);
    const heard = vi.fn();
    await expect(loadChannel("https://a.example", "t", "s1", "c1", "", heard)).rejects.toBe(slow);
    await vi.waitFor(() => expect(heard).toHaveBeenCalledTimes(1));
    expect(heard.mock.calls[0][0].channel.id).toBe("c1");
  });

  it("says no header when that is what fails", async () => {
    chat.listMessages.mockResolvedValue({ messages: [] });
    chat.listGroups.mockRejectedValue(slow);
    const heard = vi.fn();
    await expect(loadChannel("https://a.example", "t", "s1", "c1", "", heard)).rejects.toBe(slow);
    expect(heard).not.toHaveBeenCalled();
  });
});
