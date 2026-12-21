import { ActivityKind, ActivitySection, ActivityTab } from "@stoop/gen/stoop/chat/v1/activity_pb";
import type { NotificationData } from "./content";
import type { FocusedPlace } from "./focus";

// Which notifications a read takes out of the system's list: one stays
// only while what it points at is unread. Always one server's: a
// channel's read (its screen in front, or its marker moved, here or on
// another device) clears what landed in the channel itself and leaves
// its threads' replies, which only the thread's read clears; marking
// activity read clears those items, or one Activity tab's or section's
// (inTab, below); and everything goes when the server is forgotten or its
// session ends. A channel or a conversation that has gone for the reader
// (left; closed, or its person blocked: `goneChannelId`) takes
// everything in it, its threads' replies too, and so does a
// conversation read whole from Activity (`conversationId`): its marker
// reads its threads' items as well. A thread's reply
// also sent to its channel counts as the thread's alone: the data
// doesn't say it is in the channel too.
//
// A read that stops somewhere says where, and clears nothing past it: a
// marker moved (a channel's, a thread's, a conversation's read whole)
// up to `upToMessageId`, the message it names or the marker an event
// carries; a tab or a section up to `upToItemId`, the newest item the
// list on screen held. Ids are UUIDv7, so "at or before" is a string
// comparison. What came after stays unread on the server, so its
// notification stays too. A place on screen (`onScreen`) is being read
// as it lands, and clears all of its own.

export type Read = { serverId: string } & (
  | { all: true }
  | { itemIds: string[] }
  | { activityTab: ActivityTab; section?: ActivitySection; upToItemId: string }
  | { channelId: string; upToMessageId: string }
  | { goneChannelId: string }
  | { conversationId: string; upToMessageId: string }
  | { threadRootId: string; upToMessageId: string }
  | { onScreen: { channelId: string; threadRootId?: string } }
);

export function clears(read: Read, data: NotificationData): boolean {
  if (data.serverId !== read.serverId) return false;
  if ("all" in read) return true;
  if ("itemIds" in read) return read.itemIds.includes(data.itemId);
  if ("activityTab" in read) return data.itemId <= read.upToItemId && inTab(read.activityTab, read.section, data);
  if ("goneChannelId" in read) return data.channelId === read.goneChannelId;
  if ("onScreen" in read) return inPlace(read.onScreen.channelId, read.onScreen.threadRootId, data);
  if (data.messageId > read.upToMessageId) return false;
  if ("threadRootId" in read) return data.threadRootId === read.threadRootId;
  if ("conversationId" in read) return data.channelId === read.conversationId;
  return inPlace(read.channelId, undefined, data);
}

// The thread's own for a thread, else the channel's own, not its threads'.
function inPlace(channelId: string, threadRootId: string | undefined, data: NotificationData): boolean {
  return threadRootId ? data.threadRootId === threadRootId : !data.threadRootId && data.channelId === channelId;
}

// What having a place on screen reads: the thread on a thread's screen,
// the channel on a channel's.
export function readOfPlace({ serverId, channelId, threadRootId }: FocusedPlace): Read {
  return { serverId, onScreen: threadRootId ? { channelId, threadRootId } : { channelId } };
}

// Whether a notification's item is one Mark all read reads in a tab, or
// a section's button in a section of For you: Direct messages holds
// everything in a conversation; Mentions and replies a mention or a
// reply in a space's channel, outside threads; Threads a mention, a
// reply or a thread's reply in a space's thread. A report is no tab's.
function inTab(tab: ActivityTab, section: ActivitySection | undefined, data: NotificationData): boolean {
  if (data.kind === ActivityKind.REPORT || data.kind === ActivityKind.USER_REPORT) return false;
  const dm = !data.spaceId;
  if (tab === ActivityTab.THREADS) return !dm && data.threadRootId !== "";
  const mention = !dm && data.threadRootId === "" && [ActivityKind.MENTION, ActivityKind.REPLY].includes(data.kind);
  if (section === ActivitySection.DIRECT_MESSAGES) return dm;
  if (section === ActivitySection.MENTIONS) return mention;
  return dm || mention;
}
