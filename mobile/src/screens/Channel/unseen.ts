// What arrived in the channel, or in a thread, out of the reader's view:
// how far they have seen it on this screen, and how many messages lie
// after that, which the jump control says as "3 new" (JumpToLatest). What
// is unseen is not read (readPass): it stays unread until the reader is at
// the latest message again, or a page passes the marker.

import { type BlockedIds, isByBlocked } from "@stoop/core/blocks";
import { type ChannelLog, isShown, showsInChannel } from "@stoop/core/channelLog";
import { isOwnSend } from "@stoop/core/unreads";
import type { Message } from "@stoop/gen/stoop/chat/v1/message_pb";

export type Seen = {
  // The range this is about (channel or thread, and generation).
  mount: string;
  // Whether that range reached the newest message.
  live: boolean;
  // The newest message seen: its id, "" with none.
  to: string;
};

export type Showing = {
  mount: string;
  live: boolean;
  newestId: string;
  // At the newest edge of the list, as the jump control judges it, with no
  // landing still to be made on a row further up.
  atEdge: boolean;
};

// What is seen once the screen shows this. A range that reached the newest
// message already grows at that end only by arrivals, so with the reader
// away from the edge what is seen stays where it was. Any other growth is
// a page's, and all of it counts as seen, as does everything once the
// reader is at the edge. The same object when nothing changed.
export function nextSeen(held: Seen, { mount, live, newestId, atEdge }: Showing): Seen {
  const arrivalsOnly = held.mount === mount && held.live && live;
  const to = arrivalsOnly && !atEdge ? held.to : newestId;
  return held.mount === mount && held.live === live && held.to === to ? held : { mount, live, to };
}

// The newest message there as a channel's screen opens, which nothing up
// to counts as new: the channel's last message as its header says, or a
// later row the log holds. The header is as old as its load, and a thread
// open before the channel's screen has kept the log taking what arrived
// since.
export function lastThere(lastMessageId: string, rows: ChannelLog["rows"]): string {
  let last = lastMessageId;
  for (const id of rows.keys()) if (id > last) last = id;
  return last;
}

// How many messages new to the reader the log holds after what is seen:
// past the range too, where the log keeps what arrives beyond one that
// stops short of the newest. (Its own count of those, pendingNewer, has
// the reader's own and blocked people's in it, and whatever a reconnect's
// newest page brought back.) None the reader's marker is past (`readTo`),
// whichever device moved it, so nothing read counts. Nor what was in the
// channel already, up to `lastAtOpening`, its last message as the screen
// opened: unread or not, it did not arrive here. The log can hold such
// rows past the range, where a thread loaded the newest page before the
// channel opened at an older message, and a channel never opened has no
// marker (""). `lists` says which rows are the view's: the
// channel's, unless given. A thread gives its own replies, and its own
// marker and newest reply for the channel's.
export function newCount(
  rows: ChannelLog["rows"],
  seenTo: string,
  readTo: string,
  lastAtOpening: string,
  myUserId: string,
  blocked: BlockedIds,
  lists: (row: Message) => boolean = showsInChannel,
): number {
  const from = readTo > lastAtOpening ? readTo : lastAtOpening;
  let count = 0;
  for (const row of rows.values()) {
    if (row.id <= seenTo || row.id <= from || !lists(row) || !isShown(row)) continue;
    if (!row.quiet && !isOwnSend(row, myUserId) && !isByBlocked(row, blocked)) count++;
  }
  return count;
}
