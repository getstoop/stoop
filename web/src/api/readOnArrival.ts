import { channelReadPatch } from "../core/unreads";
import type { Channel } from "../gen/stoop/chat/v1/channel_pb";
import { useConnectionStore } from "../stores/connection";

// The newest message shown read the moment it landed in the channel being
// read (api/ws.ts), by reader and channel. Kept apart from the cache, and
// sent only by the hook for the channel on screen (useMarkChannelRead), so
// a message judged "being read" while the page was already on its way
// elsewhere is never read on the server by a channel nobody is looking
// at; once off screen, the channel's record is right again on its next
// list. `told` once the server has it, by its answer or its own marker,
// and for good; `failed` when telling it did not work.
const landed = new Map<
  string,
  { messageId: string; state: "pending" | "told" | "failed" }
>();

const keyOf = (channelId: string) =>
  `${useConnectionStore.getState().userId}/${channelId}`;

export function noteReadOnArrival(channelId: string, messageId: string) {
  landed.set(keyOf(channelId), { messageId, state: "pending" });
}

// The message still to be sent for a channel, if its record still shows
// it as the one read: a later own message, or a list fetched since,
// has moved past it otherwise.
export function readOnArrivalTarget(channel: Channel): string {
  const read = landed.get(keyOf(channel.id));
  return read &&
    read.state !== "told" &&
    read.messageId === channel.lastReadMessageId
    ? read.messageId
    : "";
}

// The server has the channel read to messageId.
export function toldReadOnArrival(channelId: string, messageId: string) {
  const read = landed.get(keyOf(channelId));
  if (read && read.messageId <= messageId) read.state = "told";
}

// Telling the server of messageId failed. True when that leaves a message
// shown read here that the server may not have, the first time it fails.
// It says nothing of a message the server has, or of another one.
export function failedReadOnArrival(
  channelId: string,
  messageId: string,
): boolean {
  const read = landed.get(keyOf(channelId));
  if (read?.messageId !== messageId || read.state !== "pending") return false;
  read.state = "failed";
  return true;
}

// The marker to show for a channel the server says is read to `marker`:
// while it is on screen, no earlier than what was seen landing there. The
// server's word may be from before it heard of that, and taking it would
// show the message unread and alert for it (api/ws.ts,
// activityItemCreated). Not when telling it failed: then the server's word
// is right, and the marker moving back sends the read again (useSendRead).
// A `marker` at that message says the server has it, which the ChannelRead
// can do before the read's own answer.
export function shownMarker(channelId: string, marker: string): string {
  toldReadOnArrival(channelId, marker);
  if (useConnectionStore.getState().activeChannelId !== channelId)
    return marker;
  const read = landed.get(keyOf(channelId));
  if (!read || read.state === "failed") return marker;
  return read.messageId > marker ? read.messageId : marker;
}

// A channel's record from a list's answer, with that marker. With a newer
// message past it the count stays the server's, from its own marker: how
// many of those were seen is not known here, and the ChannelRead to come
// asks for the list again.
export function keepReadOnArrival(channel: Channel): Channel {
  const marker = shownMarker(channel.id, channel.lastReadMessageId);
  if (marker === channel.lastReadMessageId) return channel;
  const newest =
    marker > channel.lastMessageId
      ? { ...channel, lastMessageId: marker }
      : channel;
  return { ...newest, ...channelReadPatch(newest, marker) };
}
