import type { DirectMessage } from "../gen/stoop/chat/v1/chat_pb";
import type { Message } from "../gen/stoop/chat/v1/message_pb";
import type { Space } from "../gen/stoop/chat/v1/space_pb";
import { isPostedForAuthor } from "./unreads";

// Alerts are the reader's unread mention and reply activity items,
// counted by the server on Channel.alertCount and
// Space.alertCount (docs/architecture/messaging.md → Alert counts). The
// badges show those numbers as given; this file holds what a client adds
// between answers: the one total, and how a live arrival is judged.

// What the desktop shell's dock and tray show for a server, and the
// mobile app's icon, switcher and You tab for one: the alerts over every space, plus one per
// conversation with unread messages. A conversation's alertCount is
// always 0, its unreadCount being the number there, so it
// counts once however many messages wait. A muted space or conversation
// counts nothing: the server leaves it out of alertCount, but a mute a
// moment old is still only local until the refetch, as is a closed
// conversation's row.
export function alertingTotal(
  spaces: Space[] | undefined,
  dms: DirectMessage[] | undefined,
): number {
  let total = 0;
  for (const space of spaces ?? []) {
    if (!space.muted) total += space.alertCount;
  }
  for (const dm of dms ?? []) {
    if (dm.channel && !dm.channel.muted && !dm.closed) {
      if (dm.channel.unreadCount > 0) total += 1;
    }
  }
  return total;
}

// Whether a server has unread messages anywhere the reader follows,
// alerting or not, for the desktop shell's dot beside a server whose
// alert total is zero: a space with unread (Space.hasUnread), or an open
// conversation with unread messages. A muted space or conversation shows
// no unread, so it counts for nothing here either.
export function hasUnread(
  spaces: Space[] | undefined,
  dms: DirectMessage[] | undefined,
): boolean {
  if ((spaces ?? []).some((space) => !space.muted && space.hasUnread))
    return true;
  return (dms ?? []).some(
    (dm) =>
      dm.channel !== undefined &&
      !dm.channel.muted &&
      !dm.closed &&
      dm.channel.unreadCount > 0,
  );
}

// Whether a message is addressed to the reader the way the server writes
// the mention and reply items it counts as alerts: it names them (@channel and @here reach everyone
// there), or it replies to a message of theirs. Their own never is, with
// one exception: a row the server posted in their name that names them
// (isPostedForAuthor), since they are not at the keyboard when it posts.
// That is a reminder of theirs that names them or says @channel or
// @here, and the start line of an event they planned and are going to
// (docs/architecture/messaging.md → Reminders, Events). One of theirs
// that names nobody of theirs is unread for them, not an alert.
export function addressesMe(
  message: Message,
  me: string | null | undefined,
): boolean {
  if (!me) return false;
  if (message.author?.id === me && !isPostedForAuthor(message)) return false;
  return (
    message.mentionUserIds.includes(me) ||
    message.mentionsEntireChannel ||
    message.mentionsHere ||
    message.replyTo?.author?.id === me
  );
}
