import { ACTIVITY_REFETCH_MAX_MS, ACTIVITY_REFETCH_MS } from "./activity";
import { pausedRefetch } from "./stale";

// A conversation's unread_count is the reader's unread activity items
// there, thread items included (docs/architecture/messaging.md → Direct
// messages), which only the server knows, so no event moves it here: the
// list is asked again when the server says the reader's items there
// changed (api/ws.ts): an item written, a read of the conversation, a
// thread in it or Activity, a mute, a deletion. Events come in bursts,
// so this waits for them to pause, as the Activity refetch does.
export const refetchConversationCounts = pausedRefetch(
  ["dms"],
  ACTIVITY_REFETCH_MS,
  ACTIVITY_REFETCH_MAX_MS,
);

// The same at once, for a read of a conversation or a thread there (its
// ChannelRead or ThreadRead, from this device or another): the reader is
// looking at the number it lowers.
export const refetchConversationCountsNow = refetchConversationCounts.now;
