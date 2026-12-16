import { ActivitySection, ActivityTab } from "@stoop/gen/stoop/chat/v1/activity_pb";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { loadActivityCards, readActivity } from "./activity";
import { chatClient } from "./clients";

vi.mock("./clients", () => ({ chatClient: vi.fn(), authClient: vi.fn() }));

const listActivityCards = vi.fn();
const markActivityRead = vi.fn();
const FLAGS = { forYouAlert: true, threadsAlert: false, threadsUnread: true };

describe("Activity's badge flags", () => {
  beforeEach(() => {
    listActivityCards.mockReset();
    listActivityCards.mockResolvedValue({ cards: [], ...FLAGS });
    markActivityRead.mockReset();
    markActivityRead.mockResolvedValue(FLAGS);
    vi.mocked(chatClient).mockReturnValue({ listActivityCards, markActivityRead } as never);
  });

  it("come with the list", async () => {
    const { flags } = await loadActivityCards("https://stoop.example", "session", ActivityTab.FOR_YOU);
    expect(flags).toEqual(FLAGS);
  });

  it("come with a read of one section of For you", async () => {
    const read = { tab: ActivityTab.FOR_YOU, section: ActivitySection.DIRECT_MESSAGES };
    expect(await readActivity("https://stoop.example", "session", read)).toEqual(FLAGS);
    expect(markActivityRead).toHaveBeenCalledWith(
      { all: true, tab: ActivityTab.FOR_YOU, section: ActivitySection.DIRECT_MESSAGES },
      expect.anything(),
    );
  });
});
