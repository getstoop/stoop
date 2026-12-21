import { QueryClient, QueryObserver } from "@tanstack/react-query";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  type ActivityCard,
  ActivitySection,
  ActivityTab,
} from "../gen/stoop/chat/v1/activity_pb";
import type { ListActivityCardsResponse } from "../gen/stoop/chat/v1/chat_pb";
import {
  ACTIVITY_REFETCH_MAX_MS,
  ACTIVITY_REFETCH_MS,
  activityCardsKey,
  markActivityRead,
  readMayChangeActivity,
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
  const key = activityCardsKey(ActivityTab.FOR_YOU);

  it("refetches once, after a burst of events stops", () => {
    vi.useFakeTimers();
    const qc = new QueryClient();
    qc.setQueryData(key, { cards: [] });
    const invalidate = vi.spyOn(qc, "invalidateQueries").mockResolvedValue();
    refetchActivity(qc);
    vi.advanceTimersByTime(ACTIVITY_REFETCH_MS - 1);
    refetchActivity(qc);
    vi.advanceTimersByTime(ACTIVITY_REFETCH_MS - 1);
    expect(invalidate).not.toHaveBeenCalled();
    vi.advanceTimersByTime(1);
    expect(invalidate).toHaveBeenCalledTimes(1);
    expect(invalidate).toHaveBeenCalledWith({ queryKey: key, exact: true });
  });

  it("refetches within the longest wait however steady the events", () => {
    vi.useFakeTimers();
    const qc = new QueryClient();
    qc.setQueryData(key, { cards: [] });
    const invalidate = vi.spyOn(qc, "invalidateQueries").mockResolvedValue();
    for (let t = 0; t < ACTIVITY_REFETCH_MAX_MS; t += 100) {
      refetchActivity(qc);
      vi.advanceTimersByTime(100);
    }
    expect(invalidate).toHaveBeenCalledTimes(1);
    vi.advanceTimersByTime(ACTIVITY_REFETCH_MS);
  });

  it("asks again after a first load that was out when it fired", async () => {
    vi.useFakeTimers();
    const qc = new QueryClient();
    const answers: ((value: unknown) => void)[] = [];
    const queryFn = vi.fn(
      () => new Promise((resolve) => answers.push(resolve)),
    );
    const observer = new QueryObserver(qc, { queryKey: key, queryFn });
    const unsubscribe = observer.subscribe(() => {});
    expect(queryFn).toHaveBeenCalledTimes(1);
    refetchActivity(qc);
    vi.advanceTimersByTime(ACTIVITY_REFETCH_MS);
    // Joined onto the first load, nothing new yet.
    expect(queryFn).toHaveBeenCalledTimes(1);
    answers[0]({ cards: [] });
    await vi.waitFor(() => expect(queryFn).toHaveBeenCalledTimes(2));
    answers[1]({ cards: [] });
    unsubscribe();
  });
});

describe("markActivityRead", () => {
  const answer = (forYouAlert: boolean, threadsAlert: boolean) =>
    ({
      cards: [],
      forYouAlert,
      threadsAlert,
      threadsUnread: true,
    }) as unknown as ListActivityCardsResponse;

  it("reads one tab and puts the new flags in both tabs' answers", async () => {
    markActivityReadRpc.mockResolvedValue({
      forYouAlert: false,
      threadsAlert: true,
      threadsUnread: true,
    });
    const qc = new QueryClient();
    vi.spyOn(qc, "invalidateQueries").mockResolvedValue();
    qc.setQueryData(activityCardsKey(ActivityTab.FOR_YOU), answer(true, true));
    qc.setQueryData(activityCardsKey(ActivityTab.THREADS), answer(true, true));
    await markActivityRead(qc, {
      tab: ActivityTab.FOR_YOU,
      upToItemId: "i9",
    });
    expect(markActivityReadRpc).toHaveBeenCalledWith({
      all: true,
      tab: ActivityTab.FOR_YOU,
      upToItemId: "i9",
    });
    for (const tab of [ActivityTab.FOR_YOU, ActivityTab.THREADS]) {
      const data = qc.getQueryData<ListActivityCardsResponse>(
        activityCardsKey(tab),
      );
      expect([data?.forYouAlert, data?.threadsAlert]).toEqual([false, true]);
    }
  });

  it("reads one For you section", async () => {
    markActivityReadRpc.mockResolvedValue({});
    const qc = new QueryClient();
    vi.spyOn(qc, "invalidateQueries").mockResolvedValue();
    await markActivityRead(qc, {
      tab: ActivityTab.FOR_YOU,
      section: ActivitySection.MENTIONS,
      upToItemId: "i9",
    });
    expect(markActivityReadRpc).toHaveBeenCalledWith({
      all: true,
      tab: ActivityTab.FOR_YOU,
      section: ActivitySection.MENTIONS,
      upToItemId: "i9",
    });
  });

  it("reads whole cards by key", async () => {
    markActivityReadRpc.mockResolvedValue({});
    const qc = new QueryClient();
    vi.spyOn(qc, "invalidateQueries").mockResolvedValue();
    await markActivityRead(qc, { cardKeys: ["dm:c1"], upToItemId: "i4" });
    expect(markActivityReadRpc).toHaveBeenCalledWith({
      cardKeys: ["dm:c1"],
      upToItemId: "i4",
    });
  });

  // A list that held no new item has nothing on screen to read.
  it("sends nothing without a newest item", async () => {
    const qc = new QueryClient();
    const invalidate = vi.spyOn(qc, "invalidateQueries").mockResolvedValue();
    await markActivityRead(qc, { tab: ActivityTab.FOR_YOU, upToItemId: "" });
    await markActivityRead(qc, { cardKeys: ["dm:c1"], upToItemId: "" });
    expect(markActivityReadRpc).not.toHaveBeenCalled();
    expect(invalidate).not.toHaveBeenCalled();
  });
});

describe("readMayChangeActivity", () => {
  const answer = (
    over: Partial<ListActivityCardsResponse>,
  ): ListActivityCardsResponse =>
    ({
      cards: [],
      forYouAlert: false,
      threadsAlert: false,
      threadsUnread: false,
      ...over,
    }) as unknown as ListActivityCardsResponse;
  const unreadIn = (channelId: string) =>
    ({ unread: true, channelId }) as unknown as ActivityCard;

  it("skips a read when nothing held is new", () => {
    expect(readMayChangeActivity([answer({}), undefined], "c1")).toBe(false);
    expect(readMayChangeActivity([undefined, undefined], "c1")).toBe(false);
  });

  it("refetches while a badge is up or the channel has a new card", () => {
    expect(readMayChangeActivity([answer({ forYouAlert: true })], "c1")).toBe(
      true,
    );
    expect(readMayChangeActivity([answer({ threadsUnread: true })], "c1")).toBe(
      true,
    );
    expect(
      readMayChangeActivity([answer({ cards: [unreadIn("c1")] })], "c1"),
    ).toBe(true);
  });
});
