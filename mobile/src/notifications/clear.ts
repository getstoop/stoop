import { ActivityKind, ActivitySection, ActivityTab } from "@stoop/gen/stoop/chat/v1/activity_pb";
import type { NotificationData } from "./content";
import type { FocusedPlace } from "./focus";

// Which notifications a read takes out of the system's list: one stays
// only while what it points at is unread. Always one server's: a
// channel's read clears what landed in the channel itself up to the
// reader's marker (`upTo`, a message id), here or moved on another
// device, and leaves what came after it, and its threads' replies, which
// only the thread's read clears; marking
// activity read clears those items, or one Activity tab's or section's
// (inTab, below); and everything goes when the server is forgotten or its
// session ends. A channel or a conversation that has gone for the reader
// (left; closed, or its person blocked: `goneChannelId`) takes
// everything in it, its threads' replies too, and so does a
// conversation read whole from Activity (`conversationId`): its marker
// reads its threads' items as well. A thread's reply
// also sent to its channel counts as the thread's alone: the data
// doesn't say it is in the channel too.

export type Read = { serverId: string } & (
  | { all: true }
  | { itemIds: string[] }
  | { activityTab: ActivityTab; section?: ActivitySection }
  | { channelId: string; upTo: string }
  | { goneChannelId: string }
  | { conversationId: string }
  | { threadRootId: string }
);

export function clears(read: Read, data: NotificationData): boolean {
  if (data.serverId !== read.serverId) return false;
  if ("all" in read) return true;
  if ("itemIds" in read) return read.itemIds.includes(data.itemId);
  if ("activityTab" in read) return inTab(read.activityTab, read.section, data);
  if ("threadRootId" in read) return data.threadRootId === read.threadRootId;
  if ("goneChannelId" in read) return data.channelId === read.goneChannelId;
  if ("conversationId" in read) return data.channelId === read.conversationId;
  return !data.threadRootId && data.channelId === read.channelId && data.messageId <= read.upTo;
}

// What a place coming on screen reads by that alone: the thread on a
// thread's screen. A channel's nothing: it can be opened at an old
// message, or come back to away from its latest, and stay unread, so its
// own go with its marker (useClearedToMarker).
export function readOfPlace({ serverId, threadRootId }: FocusedPlace): Read | null {
  return threadRootId ? { serverId, threadRootId } : null;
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
