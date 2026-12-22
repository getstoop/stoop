import type { Channel } from "../gen/stoop/chat/v1/channel_pb";
import type { Message } from "../gen/stoop/chat/v1/message_pb";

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
// record of the channel, until the server's next answer: it is the
// newest message, read if the reader's marker is already at it (the
// server sends a post's ChannelRead before the post) or they are looking
// at the channel (reading), and one more unread otherwise.
export function withArrival(
  channel: Pick<Channel, "unreadCount" | "lastReadMessageId">,
  message: Message,
  reading: boolean,
): Pick<Channel, "lastMessageId" | "unreadCount"> &
  Partial<Pick<Channel, "lastReadMessageId">> {
  if (message.id <= channel.lastReadMessageId) {
    return { lastMessageId: message.id, unreadCount: 0 };
  }
  return reading
    ? {
        lastMessageId: message.id,
        lastReadMessageId: message.id,
        unreadCount: 0,
      }
    : { lastMessageId: message.id, unreadCount: channel.unreadCount + 1 };
}

// What a ChannelRead does to a held channel: the marker moves to where
// it says, and the unread count goes to 0 when nothing held is past it.
// A marker short of the newest message (read elsewhere up to a point, or
// Activity reading a conversation up to the messages it listed) leaves
// what is past it unread, and the count is left for a refetch to say.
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
