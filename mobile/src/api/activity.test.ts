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
    markActivityRead.mockResolvedValue({ ...FLAGS, readIds: [] });
    vi.mocked(chatClient).mockReturnValue({ listActivityCards, markActivityRead } as never);
  });

  it("come with the list", async () => {
    const { flags } = await loadActivityCards("https://stoop.example", "session", ActivityTab.FOR_YOU);
    expect(flags).toEqual(FLAGS);
  });

  it("come with a read of one section of For you", async () => {
    const read = { tab: ActivityTab.FOR_YOU, section: ActivitySection.DIRECT_MESSAGES, upToItemId: "i7" };
    expect(await readActivity("https://stoop.example", "session", read)).toEqual({ flags: FLAGS, readIds: [] });
    expect(markActivityRead).toHaveBeenCalledWith(
      { all: true, tab: ActivityTab.FOR_YOU, section: ActivitySection.DIRECT_MESSAGES, upToItemId: "i7" },
      expect.anything(),
    );
  });

  it("say the ids a whole card's read took", async () => {
    markActivityRead.mockResolvedValue({ ...FLAGS, readIds: ["a", "b", "c"] });
    const { readIds } = await readActivity("https://stoop.example", "session", {
      cardKeys: ["mentions:c:p:unread"],
      upToItemId: "c",
    });
    expect(readIds).toEqual(["a", "b", "c"]);
    expect(markActivityRead).toHaveBeenCalledWith(
      { cardKeys: ["mentions:c:p:unread"], upToItemId: "c" },
      expect.anything(),
    );
  });

  it("read a whole tab no further than the newest item its list held", async () => {
    await readActivity("https://stoop.example", "session", { tab: ActivityTab.THREADS, upToItemId: "i9" });
    expect(markActivityRead).toHaveBeenCalledWith(
      { all: true, tab: ActivityTab.THREADS, section: undefined, upToItemId: "i9" },
      expect.anything(),
    );
  });

  it("read tapped items by id alone", async () => {
    await readActivity("https://stoop.example", "session", { ids: ["n1"] });
    expect(markActivityRead).toHaveBeenCalledWith({ ids: ["n1"] }, expect.anything());
  });
});
