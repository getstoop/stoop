import type { QueryClient } from "@tanstack/react-query";
import { ActivityTab } from "../gen/stoop/chat/v1/activity_pb";
import type { ListActivityCardsResponse } from "../gen/stoop/chat/v1/chat_pb";

// The Activity sidebar's cache: one ListActivityCards answer per tab, under
// ["activity", "cards", tab]. Both answers carry both tabs' counts, and
// the rail badge reads For you's. Nothing is merged on the client: every
// change is a refetch.

export const activityCardsKey = (tab: ActivityTab) =>
  ["activity", "cards", tab] as const;

// Events come in bursts (a live conversation, a reconnect), so the
// refetch they ask for waits until they stop.
export const ACTIVITY_REFETCH_MS = 300;

let timer: ReturnType<typeof setTimeout> | undefined;

// Asks for the open tab and the counts again, once the events asking for
// it have paused.
export function refetchActivity(queryClient: QueryClient) {
  clearTimeout(timer);
  timer = setTimeout(() => {
    timer = undefined;
    queryClient.invalidateQueries({ queryKey: ["activity"] });
  }, ACTIVITY_REFETCH_MS);
}

// Marks activity read: one tab's items with Mark all read, or the given
// items when a mention is opened. The counts the server answers with go
// into every tab's answer at once, so the badges move before the refetch
// lands.
export async function markActivityRead(
  queryClient: QueryClient,
  what: { tab: ActivityTab } | { ids: string[] },
) {
  const { chatClient } = await import("./clients");
  const res = await chatClient.markActivityRead(
    "tab" in what ? { all: true, tab: what.tab } : { ids: what.ids },
  );
  for (const tab of [ActivityTab.FOR_YOU, ActivityTab.THREADS]) {
    queryClient.setQueryData<ListActivityCardsResponse>(
      activityCardsKey(tab),
      (old) =>
        old && {
          ...old,
          forYouCount: res.forYouCount,
          threadsCount: res.threadsCount,
        },
    );
  }
  await queryClient.invalidateQueries({ queryKey: ["activity"] });
}
