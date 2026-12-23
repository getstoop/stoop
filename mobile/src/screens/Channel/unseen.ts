// What arrived in the channel out of the reader's view: how far they have
// seen it on this screen, and how many messages lie after that, which the
// jump control says as "3 new" (JumpToLatest). What is unseen is not read
// (readPass): the channel stays unread until the reader is at the latest
// message again, or a page passes the marker.

import { type BlockedIds, isByBlocked } from "@stoop/core/blocks";
import { type ChannelLog, isShown, showsInChannel } from "@stoop/core/channelLog";
import { isOwnSend } from "@stoop/core/unreads";

export type Seen = {
  // The range this is about (channel and generation).
  mount: string;
  // Whether that range reached the channel's newest message.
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

// How many messages new to the reader the log holds after what is seen:
// past the range too, where the log keeps what arrives beyond one that
// stops short of the newest. (Its own count of those, pendingNewer, has
// the reader's own and blocked people's in it, and whatever a reconnect's
// newest page brought back.) None the reader's marker is past (`readTo`),
// whichever device moved it, so nothing read counts. A channel never
// opened has no marker (""), and what was in it already is not new: there
// it counts what came after `lastAtOpening`, the channel's last message as
// the screen opened.
export function newCount(
  rows: ChannelLog["rows"],
  seenTo: string,
  readTo: string,
  lastAtOpening: string,
  myUserId: string,
  blocked: BlockedIds,
): number {
  const from = readTo || lastAtOpening;
  let count = 0;
  for (const row of rows.values()) {
    if (row.id <= seenTo || row.id <= from || !showsInChannel(row) || !isShown(row)) continue;
    if (!row.quiet && !isOwnSend(row, myUserId) && !isByBlocked(row, blocked)) count++;
  }
  return count;
}
