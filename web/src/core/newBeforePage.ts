import type { Channel } from "../gen/stoop/chat/v1/channel_pb";
import type { ListMessagesResponse } from "../gen/stoop/chat/v1/chat_pb";
import type { Message } from "../gen/stoop/chat/v1/message_pb";

// Whether a channel's newest page leaves out something new to the reader:
// it starts past their marker, with fewer unread rows than the channel
// has. The rows older than the page may all be read or quiet, and quiet
// ones never count as unread, so the page's unread rows are counted as the
// server counts unreadCount and compared with it. A message arriving
// between the channel's read and the page's can make up for one left out,
// which this then misses. A thread's page is asked about the same way,
// with its own count and marker, and `counts` saying which rows that
// count is of.
export function newBeforePage(
  newest: ListMessagesResponse,
  {
    lastReadMessageId,
    unreadCount,
  }: Pick<Channel, "lastReadMessageId" | "unreadCount">,
  counts: (message: Message) => boolean = (message) => !message.quiet,
): boolean {
  const oldest = newest.messages[0];
  if (!newest.hasOlder || !oldest || oldest.id <= lastReadMessageId)
    return false;
  const unreadOnPage = newest.messages.filter(
    (message) => counts(message) && message.id > lastReadMessageId,
  ).length;
  return unreadOnPage < unreadCount;
}
