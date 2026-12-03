import type { QueryClient } from "@tanstack/react-query";
import { isUnread } from "../core/unreads";
import type { Channel } from "../gen/stoop/chat/v1/channel_pb";
import type { Space } from "../gen/stoop/chat/v1/space_pb";
import { chatClient } from "./clients";
import { patchDirectMessage } from "./dms";
import { isMuted } from "./mutes";
import {
  type AskAgain,
  askAfterPatch,
  differs,
  isBeingAsked,
  refetchKey,
} from "./stale";

// Unread state lives on the server (channel_reads); the client keeps the
// channels/spaces caches in step with realtime events so bolding is
// instant without refetches. The one refetch is for a list whose fetch
// was already out when a patch changed it: its answer may be from before
// the change and would land over the patch, so it is asked again
// (askAfterPatch, api/stale.ts).

// A message shown read the moment it landed in the channel being read
// (api/ws.ts), by channel, until useMarkChannelRead has told the server.
// Kept apart from the cache, and sent only by the hook for the channel
// on screen, so a message judged "being read" while the page was already
// on its way elsewhere is never read on the server by a channel nobody
// is looking at; the channel's record is right again on its next list.
const readOnArrival = new Map<string, string>();

export function noteReadOnArrival(channelId: string, messageId: string) {
  readOnArrival.set(channelId, messageId);
}

// The message still to be sent for a channel, if its record still shows
// it as the one read: a later own message, or a list fetched since,
// has moved past it otherwise.
export function readOnArrivalTarget(channel: Channel): string {
  const pending = readOnArrival.get(channel.id);
  return pending && pending === channel.lastReadMessageId ? pending : "";
}

// Whether a read up to messageId covers a message this channel showed
// read as it landed: until that read was told, the lists here were ahead
// of the server, and a fetch out may carry the message unread though a
// patch for the read changes nothing. Not for a read that stops short
// of it: the server still has the later message unread.
export function wasReadOnArrival(channelId: string, messageId: string) {
  const pending = readOnArrival.get(channelId);
  return pending !== undefined && pending <= messageId;
}

export function clearReadOnArrival(channelId: string, messageId: string) {
  if ((readOnArrival.get(channelId) ?? "") <= messageId) {
    readOnArrival.delete(channelId);
  }
}

// Moves the server's read marker for a channel to messageId and shows it
// read here at once; the ChannelRead event that follows is what refetches
// the activity feed and the alert counts the marker passed.
export async function markChannelRead(
  queryClient: QueryClient,
  spaceId: string,
  channelId: string,
  messageId: string,
) {
  await chatClient.markChannelRead({ channelId, messageId });
  // A message shown read as it landed left the lists here ahead of the
  // server until now: a fetch out may still carry it unread, though the
  // patches below change nothing.
  const ask = wasReadOnArrival(channelId, messageId) ? "always" : "changed";
  clearReadOnArrival(channelId, messageId);
  // Only forward: two calls out at once may answer in either order.
  patchChannel(
    queryClient,
    spaceId,
    channelId,
    (c) =>
      c.lastReadMessageId >= messageId
        ? {}
        : { lastReadMessageId: messageId, unreadCount: 0 },
    ask,
  );
  recomputeSpaceUnread(queryClient, spaceId, ask);
}

// Unread and not effectively muted: what bolds a row and dots a pill.
export function isAlerting(
  queryClient: QueryClient,
  spaceId: string,
  c: Channel,
): boolean {
  return isUnread(c) && !isMuted(queryClient, spaceId, c.id);
}

export function patchChannel(
  queryClient: QueryClient,
  spaceId: string,
  channelId: string,
  patch:
    | Partial<
        Pick<
          Channel,
          | "lastMessageId"
          | "lastReadMessageId"
          | "unreadCount"
          | "alertCount"
          | "muted"
        >
      >
    | ((c: Channel) => Partial<Channel>),
  // Whether the list is asked again if a fetch of it is out (AskAgain,
  // api/stale.ts).
  ask: AskAgain = "changed",
) {
  // No space: a direct message, kept in its own list.
  if (spaceId === "") {
    patchDirectMessage(
      queryClient,
      channelId,
      (c) => (typeof patch === "function" ? patch(c) : patch),
      ask,
    );
    return;
  }
  // Until the row is found: with no list held, or no such row in it,
  // a first load out may be from before this, and is asked again.
  let changed = true;
  queryClient.setQueryData<Channel[]>(["channels", spaceId], (old) =>
    old?.map((c) => {
      if (c.id !== channelId) return c;
      const fields = typeof patch === "function" ? patch(c) : patch;
      changed = differs(c, fields);
      return { ...c, ...fields };
    }),
  );
  askAfterPatch(queryClient, ["channels", spaceId], ask, changed);
}

export function setSpaceUnread(
  queryClient: QueryClient,
  spaceId: string,
  hasUnread: boolean,
  ask: AskAgain = "changed",
) {
  if (spaceId === "") return; // the DMs pill derives its dot from the list
  let changed = true; // as in patchChannel
  queryClient.setQueryData<Space[]>(["spaces"], (old) =>
    old?.map((s) => {
      if (s.id !== spaceId) return s;
      changed = s.hasUnread !== hasUnread;
      return { ...s, hasUnread };
    }),
  );
  askAfterPatch(queryClient, ["spaces"], ask, changed);
}

// After a channel is read, the space is unread only if another of its
// (loaded) channels still is. While the channel list is still being
// asked for, what is held may be an in-between answer (api/stale.ts),
// and a dot worked out from it would outlast it: the spaces list may be
// at rest, with nothing to ask it again. The dot is shown as worked
// out, and the server asked for it.
export function recomputeSpaceUnread(
  queryClient: QueryClient,
  spaceId: string,
  ask: AskAgain = "changed",
) {
  if (spaceId === "") return;
  const channels = queryClient.getQueryData<Channel[]>(["channels", spaceId]);
  if (!channels) {
    // refetchKey: a first load still out may be from before the change.
    refetchKey(queryClient, ["spaces"]);
    return;
  }
  const unread = channels.some((c) => isAlerting(queryClient, spaceId, c));
  if (isBeingAsked(queryClient, ["channels", spaceId])) {
    setSpaceUnread(queryClient, spaceId, unread, "never");
    refetchKey(queryClient, ["spaces"]);
    return;
  }
  setSpaceUnread(queryClient, spaceId, unread, ask);
}
