import type { QueryClient } from "@tanstack/react-query";
import {
  type ActivitySection,
  ActivityTab,
} from "../gen/stoop/chat/v1/activity_pb";
import type { ListActivityCardsResponse } from "../gen/stoop/chat/v1/chat_pb";
import { refetchMatching } from "./stale";

// The Activity sidebar's cache: one ListActivityCards answer per tab, under
// ["activity", "cards", tab]. Both answers carry both tabs' counts, and
// the rail badge reads For you's. Nothing is merged on the client: every
// change is a refetch.

export const activityCardsKey = (tab: ActivityTab) =>
  ["activity", "cards", tab] as const;

// Events come in bursts (a live conversation, a reconnect), so the
// refetch they ask for waits until they pause, but never longer than
// ACTIVITY_REFETCH_MAX_MS after the first, so a steady stream still
// refreshes the list.
export const ACTIVITY_REFETCH_MS = 300;
export const ACTIVITY_REFETCH_MAX_MS = 1500;

let timer: ReturnType<typeof setTimeout> | undefined;
// When the first event still waiting asked.
let firstAsked: number | undefined;

// Asks for the open tab and the counts again, once the events asking for
// it have paused.
export function refetchActivity(queryClient: QueryClient) {
  clearTimeout(timer);
  const now = Date.now();
  firstAsked ??= now;
  const wait = Math.min(
    ACTIVITY_REFETCH_MS,
    firstAsked + ACTIVITY_REFETCH_MAX_MS - now,
  );
  timer = setTimeout(() => {
    timer = undefined;
    firstAsked = undefined;
    // A first load still out may have read the server before the event:
    // it is fetched again once it lands (stale.ts refetch).
    void refetchMatching(queryClient, ["activity"]);
  }, wait);
}

// What the badges go by, as the server says it after a read.
export interface ActivityFlags {
  forYouAlert: boolean;
  threadsAlert: boolean;
  threadsUnread: boolean;
}

// The flags into every tab's answer, so the dots move before a refetch
// lands.
export function setActivityFlags(
  queryClient: QueryClient,
  flags: ActivityFlags,
) {
  for (const tab of [ActivityTab.FOR_YOU, ActivityTab.THREADS]) {
    queryClient.setQueryData<ListActivityCardsResponse>(
      activityCardsKey(tab),
      (old) =>
        old && {
          ...old,
          forYouAlert: flags.forYouAlert,
          threadsAlert: flags.threadsAlert,
          threadsUnread: flags.threadsUnread,
        },
    );
  }
}

// Whether a read marker that moved in a channel (by reading it, or by
// sending to it) could have read something Activity shows: a badge is
// up, or a card held for that channel is new. Nothing held: nothing to
// fetch again.
export function readMayChangeActivity(
  answers: (ListActivityCardsResponse | undefined)[],
  channelId: string,
): boolean {
  return answers.some(
    (answer) =>
      !!answer &&
      (answer.forYouAlert ||
        answer.threadsAlert ||
        answer.threadsUnread ||
        answer.cards.some((c) => c.unread && c.channelId === channelId)),
  );
}

// Fetches Activity again after a read in a channel, when it could have
// changed.
export function refetchActivityAfterRead(
  queryClient: QueryClient,
  channelId: string,
) {
  const answers = [ActivityTab.FOR_YOU, ActivityTab.THREADS].map((tab) =>
    queryClient.getQueryData<ListActivityCardsResponse>(activityCardsKey(tab)),
  );
  if (readMayChangeActivity(answers, channelId)) refetchActivity(queryClient);
}

// Marks activity read: one tab's items with Mark all read, one For you
// section's with its heading's button, or whole cards when one is
// opened, each up to upToItemId, the newest item the cards read held on
// screen (Activity/cards newestUnreadItemId); without one there is
// nothing to read and nothing is sent. The badge flags the server
// answers with go into every tab's answer at once, so the dots move
// before the refetch lands.
export async function markActivityRead(
  queryClient: QueryClient,
  what: (
    | { tab: ActivityTab; section?: ActivitySection }
    | { cardKeys: string[] }
  ) & { upToItemId: string },
) {
  if (!what.upToItemId) return;
  const { chatClient } = await import("./clients");
  const res = await chatClient.markActivityRead(
    "tab" in what
      ? {
          all: true,
          tab: what.tab,
          section: what.section,
          upToItemId: what.upToItemId,
        }
      : { cardKeys: what.cardKeys, upToItemId: what.upToItemId },
  );
  setActivityFlags(queryClient, res);
  await refetchMatching(queryClient, ["activity"]);
}
