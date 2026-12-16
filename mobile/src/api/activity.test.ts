import { ActivityTab } from "@stoop/gen/stoop/chat/v1/activity_pb";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { loadActivityCards, readActivity } from "./activity";
import { chatClient } from "./clients";

vi.mock("./clients", () => ({ chatClient: vi.fn(), authClient: vi.fn() }));

const listActivityCards = vi.fn();
const markActivityRead = vi.fn();
// Card counts and item counts apart, so a mix-up shows.
const COUNTS = { forYouCount: 1, threadsCount: 2, forYouItems: 5, threadsItems: 7, threadsUnread: true };

describe("Activity's counts", () => {
  beforeEach(() => {
    listActivityCards.mockReset();
    listActivityCards.mockResolvedValue({ cards: [], ...COUNTS });
    markActivityRead.mockReset();
    markActivityRead.mockResolvedValue({ unreadCount: 3, ...COUNTS });
    vi.mocked(chatClient).mockReturnValue({ listActivityCards, markActivityRead } as never);
  });

  it("are the unread items per tab, not the cards, from the list", async () => {
    const { counts } = await loadActivityCards("https://stoop.example", "session", ActivityTab.FOR_YOU);
    expect(counts).toEqual({ forYou: 5, threads: 7, threadsUnread: true });
  });

  it("are the unread items per tab from a read", async () => {
    expect(await readActivity("https://stoop.example", "session", { tab: ActivityTab.THREADS })).toEqual({
      forYou: 5,
      threads: 7,
      threadsUnread: true,
    });
    expect(markActivityRead).toHaveBeenCalledWith({ all: true, tab: ActivityTab.THREADS }, expect.anything());
  });
});
