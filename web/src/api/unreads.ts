import type { QueryClient } from "@tanstack/react-query";
import { emptyView, type View } from "../core/channelLog";
import { channelReadPatch, isUnread } from "../core/unreads";
import type { Channel } from "../gen/stoop/chat/v1/channel_pb";
import type { Space } from "../gen/stoop/chat/v1/space_pb";
import { chatClient } from "./clients";
import { heldChannel, patchDirectMessage } from "./dms";
import { isMuted } from "./mutes";
import { patchList } from "./stale";

// Unread state lives on the server (channel_reads); the client keeps the
// channels/spaces caches in step with realtime events so bolding is
// instant without refetches, except of a list whose fetch was out when it
// changed (patchList, api/stale.ts).

// How far the reader has got in a timeline on screen, the channel's or an
// open thread's, which are read by one rule: `id`, the newest
// message a loaded page brought or that arrived while the list was at its
// bottom, or while there was no list. One that arrived out of view, live
// or by a catch-up, is in the window (`newestId`) but not reached until the
// list gets to the bottom.
export interface Reached {
  id: string;
  newestId: string;
  // The channel's id, or the thread's root's.
  timelineId: string;
  generation: number;
  hasNewer: boolean;
  // The timeline's newest message when the last page came, which a window
  // short of it was read to: one that arrives since is beyond the window.
  readTo: string;
}

// The next of it, after a change to the window or the list's scroll;
// `before` itself when nothing moved. `newestId` is the window's newest
// message that is not quiet: a quiet row is after the marker of a channel
// that is read. A window grows at its newest end by a page only while it
// stops short of the timeline's newest message, and by arrivals only when
// it does not. With no list on screen (a voice room's chat hidden,
// replaced or covered) nothing is held back, atBottom being true then:
// showing it again is opening it.
export function reachedAfter(
  before: Reached | null,
  now: {
    timelineId: string;
    view: View | undefined;
    newestId: string;
    atBottom: boolean;
    lastMessageId: string;
  },
): Reached {
  const { timelineId, newestId } = now;
  const { generation, hasNewer } = now.view ?? emptyView;
  const paged =
    before?.timelineId !== timelineId ||
    before.generation !== generation ||
    (before.hasNewer && newestId > before.newestId);
  const id = paged || now.atBottom ? newestId : before.id;
  if (
    !paged &&
    before.id === id &&
    before.newestId === newestId &&
    before.hasNewer === hasNewer
  )
    return before;
  const readTo = paged ? now.lastMessageId : before.readTo;
  return { id, newestId, timelineId, generation, hasNewer, readTo };
}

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
function readOnArrivalTarget(channel: Channel): string {
  const pending = readOnArrival.get(channel.id);
  return pending && pending === channel.lastReadMessageId ? pending : "";
}

// The message to read a timeline on screen up to, "" for nothing: once
// what the reader reached is past the marker, the timeline's newest, short
// of what arrived out of view since. A window wholly at or before the
// marker (a link to an old message, history) reads nothing. A timeline
// never read has no marker to be past: only a window that reaches its
// newest message reads it.
export function readTarget(
  marker: string,
  lastMessageId: string,
  reached: Reached,
): string {
  if (reached.id <= marker) return "";
  if (!marker && reached.hasNewer) return "";
  if (reached.id < reached.newestId) return reached.id;
  return (reached.hasNewer && reached.readTo) || lastMessageId;
}

// The same for the channel on screen, or a message shown read there as it
// arrived.
export function channelReadTarget(channel: Channel, reached: Reached): string {
  return isUnread(channel)
    ? readTarget(channel.lastReadMessageId, channel.lastMessageId, reached)
    : readOnArrivalTarget(channel);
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
  clearReadOnArrival(channelId, messageId);
  // Only forward: two calls out at once may answer in either order, and
  // the ChannelRead of this one may have come first. Shown read as it
  // landed, that event is still to come if it has not, and does the rest.
  const held = heldChannel(queryClient, spaceId, channelId);
  if (held && held.lastReadMessageId >= messageId) return;
  patchChannel(queryClient, spaceId, channelId, (channel) =>
    channelReadPatch(channel, messageId),
  );
  recomputeSpaceUnread(queryClient, spaceId);
}

// Unread and not effectively muted: what bolds a row and dots a pill.
export function isAlerting(
  queryClient: QueryClient,
  spaceId: string,
  c: Channel,
): boolean {
  return isUnread(c) && !isMuted(queryClient, spaceId, c.id);
}

// `ahead` as in patchList: a message shown read as it lands, which the
// server has unread until it is told.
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
  ahead = false,
) {
  // No space: a direct message, kept in its own list.
  if (spaceId === "") {
    patchDirectMessage(
      queryClient,
      channelId,
      (c) => (typeof patch === "function" ? patch(c) : patch),
      ahead,
    );
    return;
  }
  patchList<Channel>(
    queryClient,
    ["channels", spaceId],
    (channels) =>
      channels.map((c) =>
        c.id === channelId
          ? { ...c, ...(typeof patch === "function" ? patch(c) : patch) }
          : c,
      ),
    ahead,
  );
}

export function setSpaceUnread(
  queryClient: QueryClient,
  spaceId: string,
  hasUnread: boolean,
) {
  if (spaceId === "") return; // the DMs pill derives its dot from the list
  patchList<Space>(queryClient, ["spaces"], (spaces) =>
    spaces.map((s) => (s.id === spaceId ? { ...s, hasUnread } : s)),
  );
}

// After a channel is read, the space is unread only if another of its
// (loaded) channels still is.
export function recomputeSpaceUnread(
  queryClient: QueryClient,
  spaceId: string,
) {
  if (spaceId === "") return;
  const channels = queryClient.getQueryData<Channel[]>(["channels", spaceId]);
  if (!channels) {
    queryClient.invalidateQueries({ queryKey: ["spaces"] });
    return;
  }
  setSpaceUnread(
    queryClient,
    spaceId,
    channels.some((c) => isAlerting(queryClient, spaceId, c)),
  );
}
