import { QueryClient } from "@tanstack/react-query";
import { afterEach, describe, expect, it, vi } from "vitest";
import { ActivityTab } from "../gen/stoop/chat/v1/activity_pb";
import type { ListActivityCardsResponse } from "../gen/stoop/chat/v1/chat_pb";
import {
  ACTIVITY_REFETCH_MAX_MS,
  ACTIVITY_REFETCH_MS,
  activityCardsKey,
  markActivityRead,
  refetchActivity,
} from "./activity";

const markActivityReadRpc = vi.fn();
vi.mock("./clients", () => ({
  chatClient: { markActivityRead: (req: unknown) => markActivityReadRpc(req) },
}));

afterEach(() => {
  vi.useRealTimers();
  markActivityReadRpc.mockReset();
});

describe("refetchActivity", () => {
  it("refetches once, after a burst of events stops", () => {
    vi.useFakeTimers();
    const qc = new QueryClient();
    const invalidate = vi.spyOn(qc, "invalidateQueries").mockResolvedValue();
    refetchActivity(qc);
    vi.advanceTimersByTime(ACTIVITY_REFETCH_MS - 1);
    refetchActivity(qc);
    vi.advanceTimersByTime(ACTIVITY_REFETCH_MS - 1);
    expect(invalidate).not.toHaveBeenCalled();
    vi.advanceTimersByTime(1);
    expect(invalidate).toHaveBeenCalledTimes(1);
    expect(invalidate).toHaveBeenCalledWith({ queryKey: ["activity"] });
  });

  it("refetches within the longest wait however steady the events", () => {
    vi.useFakeTimers();
    const qc = new QueryClient();
    const invalidate = vi.spyOn(qc, "invalidateQueries").mockResolvedValue();
    for (let t = 0; t < ACTIVITY_REFETCH_MAX_MS; t += 100) {
      refetchActivity(qc);
      vi.advanceTimersByTime(100);
    }
    expect(invalidate).toHaveBeenCalledTimes(1);
    vi.advanceTimersByTime(ACTIVITY_REFETCH_MS);
  });
});

describe("markActivityRead", () => {
  const answer = (forYouCount: number, threadsCount: number) =>
    ({
      cards: [],
      forYouCount,
      threadsCount,
    }) as unknown as ListActivityCardsResponse;

  it("reads one tab and puts the new counts in both tabs' answers", async () => {
    markActivityReadRpc.mockResolvedValue({
      unreadCount: 2,
      forYouCount: 0,
      threadsCount: 2,
    });
    const qc = new QueryClient();
    vi.spyOn(qc, "invalidateQueries").mockResolvedValue();
    qc.setQueryData(activityCardsKey(ActivityTab.FOR_YOU), answer(3, 2));
    qc.setQueryData(activityCardsKey(ActivityTab.THREADS), answer(3, 2));
    await markActivityRead(qc, { tab: ActivityTab.FOR_YOU });
    expect(markActivityReadRpc).toHaveBeenCalledWith({
      all: true,
      tab: ActivityTab.FOR_YOU,
    });
    for (const tab of [ActivityTab.FOR_YOU, ActivityTab.THREADS]) {
      const data = qc.getQueryData<ListActivityCardsResponse>(
        activityCardsKey(tab),
      );
      expect([data?.forYouCount, data?.threadsCount]).toEqual([0, 2]);
    }
  });

  it("reads items by id", async () => {
    markActivityReadRpc.mockResolvedValue({ forYouCount: 0, threadsCount: 0 });
    const qc = new QueryClient();
    vi.spyOn(qc, "invalidateQueries").mockResolvedValue();
    await markActivityRead(qc, { ids: ["a", "b"] });
    expect(markActivityReadRpc).toHaveBeenCalledWith({ ids: ["a", "b"] });
  });
});
