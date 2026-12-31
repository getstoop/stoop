import { sentToConversation } from "@stoop/core/activity";
import { ActivityKind, ActivitySection, ActivityTab } from "@stoop/gen/stoop/chat/v1/activity_pb";
import type { ServerEvent } from "@stoop/gen/stoop/realtime/v1/realtime_pb";
import type { NotificationData } from "./content";

// Which notifications a read takes out of the system's list: one stays
// only while what it points at is unread. Always one server's: a
// channel's read clears what landed in the channel itself up to the
// reader's marker (`upTo`, a message id), here or moved on another
// device, and leaves what came after it, and the replies kept in its
// threads, which only the thread's read clears, up to the thread's own
// marker; marking activity read clears those items, or one Activity
// tab's or section's (inTab, below); and everything goes when the
// server is forgotten or its session ends. A channel or a conversation
// that has gone for the reader (left; closed, or its person blocked:
// `goneChannelId`) takes everything in it, its threads' replies too,
// and a space the reader has left (`goneSpaceId`) everything in any of
// its channels, and its reports; a
// conversation read whole from Activity (`conversationId`) all but its
// threads' replies. A deleted message (`deletedMessageId`) takes the
// notification raised for it, not one a newer message has replaced,
// which carries that message's id; and, unless its thread lives on
// (`repliesStay`), those of the replies under it. A thread's reply also sent to
// its channel or conversation is in both, as the server reads its item:
// a read of either clears it. In Activity one also sent to a direct message is
// Direct messages', not Threads'; one also sent to a space's channel
// stays Threads'.

export type Read = { serverId: string } & (
  | { all: true }
  | { itemIds: string[] }
  | { activityTab: ActivityTab; section?: ActivitySection }
  | { channelId: string; upTo: string }
  | { goneChannelId: string }
  | { goneSpaceId: string }
  | { conversationId: string }
  | { deletedMessageId: string; repliesStay: boolean }
  | { threadRootId: string; upTo: string }
);

export function clears(read: Read, data: NotificationData): boolean {
  if (data.serverId !== read.serverId) return false;
  if ("all" in read) return true;
  if ("itemIds" in read) return read.itemIds.includes(data.itemId);
  if ("activityTab" in read) return inTab(read.activityTab, read.section, data);
  if ("threadRootId" in read) {
    return data.threadRootId === read.threadRootId && data.messageId <= read.upTo;
  }
  if ("goneChannelId" in read) return data.channelId === read.goneChannelId;
  if ("goneSpaceId" in read) return data.spaceId === read.goneSpaceId;
  if ("conversationId" in read) return data.inChannel && data.channelId === read.conversationId;
  if ("deletedMessageId" in read) {
    if (data.messageId === read.deletedMessageId) return true;
    return !read.repliesStay && data.threadRootId === read.deletedMessageId;
  }
  return data.inChannel && data.channelId === read.channelId && data.messageId <= read.upTo;
}

// Whether its item is on Activity's Threads tab.
const onThreadsTab = (data: NotificationData): boolean => data.threadRootId !== "" && !sentToConversation(data);

// What an event takes out of the list: a channel's or a thread's up to
// the marker it moved, here or on another device, or a deleted
// message's; null for any other event. A thread's root deleted while it
// has replies is an update, kept as a placeholder; messageDeleted for a
// root means no reply is left under it.
export function readOfEvent(serverId: string, { payload }: ServerEvent): Read | null {
  switch (payload.case) {
    case "channelRead":
      return { serverId, channelId: payload.value.channelId, upTo: payload.value.lastReadMessageId };
    case "threadRead":
      return { serverId, threadRootId: payload.value.rootMessageId, upTo: payload.value.lastReadMessageId };
    case "messageDeleted":
      return { serverId, deletedMessageId: payload.value.messageId, repliesStay: false };
    case "messageUpdated":
      return payload.value.deleted ? { serverId, deletedMessageId: payload.value.id, repliesStay: true } : null;
    default:
      return null;
  }
}

// Whether a notification's item is one Mark all read reads in a tab, or
// a section's button in a section of For you: Direct messages holds
// everything a conversation shows, a thread's reply also sent there
// included; Mentions and replies a mention or a reply in a space's
// channel, outside threads; Threads everything else in a thread, in a
// space or a conversation. A report is no
// tab's.
function inTab(tab: ActivityTab, section: ActivitySection | undefined, data: NotificationData): boolean {
  if (data.kind === ActivityKind.REPORT || data.kind === ActivityKind.USER_REPORT) return false;
  if (tab === ActivityTab.THREADS) return onThreadsTab(data);
  if (onThreadsTab(data)) return false;
  const dm = !data.spaceId;
  const mention = !dm && [ActivityKind.MENTION, ActivityKind.REPLY].includes(data.kind);
  if (section === ActivitySection.DIRECT_MESSAGES) return dm;
  if (section === ActivitySection.MENTIONS) return mention;
  return dm || mention;
}
