import type { Channel } from "../gen/stoop/chat/v1/channel_pb";
import type { Message } from "../gen/stoop/chat/v1/message_pb";
import type { View } from "./channelLog/types";
import { withoutHiddenSystemRows } from "./systemMessages";

// Badge pills are narrow, and past a hundred the exact number stops
// telling you anything you'd act on.
export function badgeCount(n: number): string {
  return n > 99 ? "99+" : String(n);
}

// Whether the server posted a row in its author's name while they may be
// anywhere, moving nobody's read marker: a delivered reminder
// (docs/architecture/messaging.md → Reminders) and the line at an
// event's start, which is by the event's creator (→ Events).
export function isPostedForAuthor(message: Message): boolean {
  const kind = message.event?.kind.case;
  return kind === "reminder" || kind === "eventStarted";
}

// Whether a row is the reader's own post: one they authored, a poll and
// its closing row included, and not one the server posted in their name
// (isPostedForAuthor). The "New messages" line skips them
// (core/grouping.ts). Whether a row is read is not this: it is read when
// the reader's marker is at or past it, which the server moves, and says
// so, only for what they post from the app
// (docs/architecture/messaging.md → Reads and unreads).
export function isOwnSend(
  message: Message,
  me: string | null | undefined,
): boolean {
  return !!me && message.author?.id === me && !isPostedForAuthor(message);
}

// What a row arriving in a channel's timeline does to the reader's
// marker, until the server's next answer: the row is the newest message,
// and the marker moves onto it when the reader is looking at the channel
// (reading) and it is not at or past it already (the server sends a
// post's ChannelRead before the post). A conversation takes only this:
// its count is its unread activity items, which the server counts
// (api/dms.ts refetchConversationCounts).
export function markerOnArrival(
  channel: Pick<Channel, "lastReadMessageId">,
  message: Message,
  reading: boolean,
): Pick<Channel, "lastMessageId"> &
  Partial<Pick<Channel, "lastReadMessageId">> {
  return reading && message.id > channel.lastReadMessageId
    ? { lastMessageId: message.id, lastReadMessageId: message.id }
    : { lastMessageId: message.id };
}

// What a row arriving in a space channel's timeline does to the reader's
// record of it, until the server's next answer: markerOnArrival, and the
// count, which a space channel keeps from its marker: none when the row
// is read (the marker at or past it, or the reader looking), one more
// otherwise.
export function withArrival(
  channel: Pick<Channel, "unreadCount" | "lastReadMessageId">,
  message: Message,
  reading: boolean,
): Pick<Channel, "lastMessageId" | "unreadCount"> &
  Partial<Pick<Channel, "lastReadMessageId">> {
  const read = reading || message.id <= channel.lastReadMessageId;
  return {
    ...markerOnArrival(channel, message, reading),
    unreadCount: read ? 0 : channel.unreadCount + 1,
  };
}

// What a read marker move does to a held space channel: the marker moves
// to where it says, and the unread count goes to 0 when nothing held is
// past it. A marker short of the newest message (read elsewhere up to a
// point) leaves what is past it unread, and the count is left for a
// refetch to say. A conversation takes only the marker: its count is its
// unread items, which a marker does not say (api/dms.ts
// refetchConversationCounts).
export function channelReadPatch(
  c: Channel,
  marker: string,
): Partial<Pick<Channel, "lastReadMessageId" | "unreadCount">> {
  return c.lastMessageId > marker
    ? { lastReadMessageId: marker }
    : { lastReadMessageId: marker, unreadCount: 0 };
}

export function isUnread(c: Channel): boolean {
  return c.lastMessageId !== "" && c.lastMessageId > c.lastReadMessageId;
}

// The row a read marker follows: the newest drawn that is not quiet. A
// quiet row (a system message: the channel renamed, its topic set) marks
// nothing unread, so moving the marker onto one would cost a call, and
// the refetches its read brings, for nothing; the marker stays below it,
// which reads as everything read.
//
// The channel's last message (`lastMessageId`, the header's, never a
// quiet row) instead when it is newer than any message drawn but not
// newer than the newest row the log holds (`newestHeld`, the view's
// newestId, quiet and hidden rows included): then the reader is at the
// newest of the channel and every row after its last message is quiet,
// so marking up to it leaves nothing unread behind. That covers a newest
// page of nothing but quiet rows, whose last message is on an older page.
// It does not say the reader saw that message's words. A last message
// beyond what the log holds (a header that answered before the rows, as
// a reconnect's catch-up can) is never marked: the rows have not reached
// the screen. "" when there is nothing to mark.
export function newestToRead(
  messages: Message[],
  lastMessageId = "",
  newestHeld = "",
): string {
  let newest = "";
  for (let at = messages.length - 1; at >= 0 && !newest; at--) {
    if (!messages[at].quiet) newest = messages[at].id;
  }
  return lastMessageId > newest && lastMessageId <= newestHeld
    ? lastMessageId
    : newest;
}

type ViewEdge = Pick<View, "newestId" | "hasNewer">;

// Whether a list follows its newest row as new ones arrive: its view
// reaches the newest row (no newer rows unloaded) and the list is at its
// bottom (`atBottom`, the list's own reading: landed there, or scrolled
// back). The one answer to whether an arrival is brought into view and
// whether anything is read, so a message the list did not bring into
// view is never marked read (docs/architecture/messaging.md → Reads and
// unreads).
export function isFollowing(
  view: Pick<View, "hasNewer"> | undefined,
  atBottom: boolean,
): boolean {
  return !!view && !view.hasNewer && atBottom;
}

// What a view's read names: newestToRead over the rows it draws (its
// items less the hidden system rows), and nothing while its list is not
// following the newest row (isFollowing): scrolled up, not landed yet,
// or stopping short of the newest row.
export function viewReadTarget(
  items: Message[],
  view: ViewEdge | undefined,
  atBottom: boolean,
  lastMessageId = "",
): string {
  if (!view || !isFollowing(view, atBottom)) return "";
  return newestToRead(
    withoutHiddenSystemRows(items),
    lastMessageId,
    view.newestId ?? "",
  );
}

// The reply an open thread reads up to: the newest its panel draws, the
// root (first in its items, core/channelLog threadItems) aside. "" when
// it draws none or the panel is not following its newest reply.
export function threadReadTarget(
  items: Message[],
  rootId: string,
  view: ViewEdge | undefined,
  atBottom: boolean,
): string {
  return viewReadTarget(
    items.filter((row) => row.id !== rootId),
    view,
    atBottom,
  );
}

// What the channel on screen tells the server it read: its view's target
// when that is past the reader's marker, or when a message shown read as
// it landed (`arrived`, api/unreads.ts) has moved the marker here before
// the server heard. "" when there is nothing to send.
export function channelReadTarget(
  channel: Pick<Channel, "lastMessageId" | "lastReadMessageId">,
  items: Message[],
  view: ViewEdge | undefined,
  atBottom: boolean,
  arrived: boolean,
): string {
  const target = viewReadTarget(items, view, atBottom, channel.lastMessageId);
  return target && (target > channel.lastReadMessageId || arrived)
    ? target
    : "";
}
