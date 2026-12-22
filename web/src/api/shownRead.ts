import type { QueryClient } from "@tanstack/react-query";
import { refetchConversationCountsNow } from "./conversationCounts";
import { isMuted } from "./mutes";
import { type Place, readLedger } from "./readLedger";
import { refetch } from "./stale";
import { askAtYou } from "./threads";

export type { Place } from "./readLedger";

// The ledger of arrivals shown read on this page (api/readLedger.ts has
// the rule): api/ws.ts records each and its confirmations, the read hooks
// (useMarkChannelRead, useMarkThreadRead) the reads they send and when
// they stop or leave. A place it gives up on is asked of the server and
// set as the server says:
// - a space channel: the space's channel list (its marker, count and
//   alert count) and the spaces list (its dot), refetched, any answer
//   still out restarted;
// - a conversation: its counts and marker (the ["dms"] list), at once;
// - a thread: the reader's half of its line (askAtYou), and the alerts
//   or the conversation's counts its reply was not counted in.
const ledger = readLedger<QueryClient>(correct);

function correct(place: Place, queryClient: QueryClient) {
  if (place.rootId) askAtYou(place.channelId, place.rootId);
  if (place.spaceId === "") {
    refetchConversationCountsNow(queryClient);
    return;
  }
  for (const queryKey of [["channels", place.spaceId], ["spaces"]]) {
    const query = queryClient.getQueryCache().find({ queryKey, exact: true });
    if (query) void refetch(queryClient, query);
  }
}

// A muted channel's timeline expects nothing: muted, it is never bold,
// counts nothing and has no alert (api/mutes.ts), so nothing shown there
// is ahead of the server in a way the reader can see, and there is
// nothing to ask for. A thread in it still has its line.
export function shownRead(
  queryClient: QueryClient,
  place: Place,
  messageId: string,
) {
  if (!place.rootId && isMuted(queryClient, place.spaceId, place.channelId))
    return;
  ledger.shownRead(queryClient, place, messageId);
}

export const readOut = ledger.sending;
export const confirmed = ledger.confirmed;
export const readGaveUp = ledger.gaveUp;
export const readRefused = ledger.refused;
export const leftPlace = ledger.left;

// A conversation's count is held while anything there is expected
// (api/dms.ts).
export const holdsCount = ledger.holds;
