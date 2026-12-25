import { channelReadPatch } from "../core/unreads";
import type { Channel } from "../gen/stoop/chat/v1/channel_pb";
import { useConnectionStore } from "../stores/connection";

// The newest message shown read the moment it landed in the channel being
// read (api/ws.ts), by reader and channel. Kept apart from the cache, and
// sent only by the hook for the channel on screen (useMarkChannelRead), so
// a message judged "being read" while the page was already on its way
// elsewhere is never read on the server by a channel nobody is looking
// at; the channel's record is right again on its next list. `told` once
// the server has it.
const landed = new Map<string, { messageId: string; told: boolean }>();

const keyOf = (channelId: string) =>
  `${useConnectionStore.getState().userId}/${channelId}`;

export function noteReadOnArrival(channelId: string, messageId: string) {
  landed.set(keyOf(channelId), { messageId, told: false });
}

// The message still to be sent for a channel, if its record still shows
// it as the one read: a later own message, or a list fetched since,
// has moved past it otherwise.
export function readOnArrivalTarget(channel: Channel): string {
  const read = landed.get(keyOf(channel.id));
  return read && !read.told && read.messageId === channel.lastReadMessageId
    ? read.messageId
    : "";
}

export function toldReadOnArrival(channelId: string, messageId: string) {
  const read = landed.get(keyOf(channelId));
  if (read && read.messageId <= messageId) read.told = true;
}

// The marker to show for a channel the server says is read to `marker`:
// while it is on screen, no earlier than what was seen landing there. The
// server's word may be from before it heard of that, and taking it would
// show the message unread and alert for it (api/ws.ts,
// activityItemCreated).
export function shownMarker(channelId: string, marker: string): string {
  if (useConnectionStore.getState().activeChannelId !== channelId)
    return marker;
  const seen = landed.get(keyOf(channelId))?.messageId ?? "";
  return seen > marker ? seen : marker;
}

// A channel's record from a list's answer, with that marker.
export function keepReadOnArrival(channel: Channel): Channel {
  const marker = shownMarker(channel.id, channel.lastReadMessageId);
  if (marker === channel.lastReadMessageId) return channel;
  const newest =
    marker > channel.lastMessageId
      ? { ...channel, lastMessageId: marker }
      : channel;
  return { ...newest, ...channelReadPatch(newest, marker) };
}
