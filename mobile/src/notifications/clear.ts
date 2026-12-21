import { ActivityKind, ActivitySection, ActivityTab } from "@stoop/gen/stoop/chat/v1/activity_pb";
import type { NotificationData } from "./content";
import type { FocusedPlace } from "./focus";

// Which notifications a read takes out of the system's list: one stays
// only while what it points at is unread, as the server keeps it
// (docs/architecture/messaging.md → Reads and unreads). Always one
// server's. A channel's read, a conversation's too (its screen in front,
// a swipe in Activity, or its marker moved, here or on another device),
// clears what is about its timeline: a message there, or a `dm` item,
// which is always about one, even for a reply also sent there from a
// thread. It leaves its threads' replies, which only the thread's read
// clears. A conversation's marker reads too the items about replies also
// sent to it, but the data can't tell such a reply from one kept in its
// thread: the server moves the thread's marker across them and says so
// with ThreadRead, which clears them (a thread's notification is its
// newest reply's, so one left behind past a reply kept in the thread
// stands for that unread reply until the thread is read). Marking
// activity read clears those items, or one Activity tab's or section's
// (inTab, below); and everything goes when the server is forgotten or
// its session ends. A channel or a conversation that has gone for the
// reader (left; closed, or its person blocked: `goneChannelId`) takes
// everything in it, its threads' replies too.
//
// A read that stops somewhere says where, and clears nothing past it: a
// marker moved (a channel's or a thread's) up to `upToMessageId`, the
// message it names or the marker an event carries; a tab or a section
// up to `upToItemId`, the newest item the list on screen held. Ids are
// UUIDv7, so "at or before" is a string comparison. What came after
// stays unread on the server, so its notification stays too. A place on
// screen clears its own up to the newest message it has drawn, and more
// as it draws more.

export type Read = { serverId: string } & (
  | { all: true }
  | { itemIds: string[] }
  | { activityTab: ActivityTab; section?: ActivitySection; upToItemId: string }
  | { channelId: string; upToMessageId: string }
  | { goneChannelId: string }
  | { threadRootId: string; upToMessageId: string }
);

// Whether a notification is about a timeline rather than a thread: no
// thread root, or a `dm` item, which a conversation tells about a reply
// also sent to it to the members outside its thread.
const aboutTimeline = (data: NotificationData) => !data.threadRootId || data.kind === ActivityKind.DM;

export function clears(read: Read, data: NotificationData): boolean {
  if (data.serverId !== read.serverId) return false;
  if ("all" in read) return true;
  if ("itemIds" in read) return read.itemIds.includes(data.itemId);
  if ("activityTab" in read) return data.itemId <= read.upToItemId && inTab(read.activityTab, read.section, data);
  if ("goneChannelId" in read) return data.channelId === read.goneChannelId;
  if (data.messageId > read.upToMessageId) return false;
  if ("threadRootId" in read) return data.threadRootId === read.threadRootId;
  return aboutTimeline(data) && data.channelId === read.channelId;
}

// What having a place on screen reads: the thread on a thread's screen,
// the channel on a channel's, up to the newest message it has drawn.
export function readOfPlace({ serverId, channelId, threadRootId, drawnTo }: FocusedPlace): Read {
  return threadRootId
    ? { serverId, threadRootId, upToMessageId: drawnTo }
    : { serverId, channelId, upToMessageId: drawnTo };
}

// Whether a notification's item is one Mark all read reads in a tab, or
// a section's button in a section of For you, as the server sorts items
// onto cards: Direct messages holds what is about a conversation's
// timeline (aboutTimeline); Mentions and replies a mention or a reply in
// a space's channel, outside threads; Threads every other item about a
// reply in a thread, a space's or a conversation's. A report is no tab's.
function inTab(tab: ActivityTab, section: ActivitySection | undefined, data: NotificationData): boolean {
  if (data.kind === ActivityKind.REPORT || data.kind === ActivityKind.USER_REPORT) return false;
  if (tab === ActivityTab.THREADS) return !aboutTimeline(data);
  const dm = !data.spaceId && aboutTimeline(data);
  const mention = !!data.spaceId && !data.threadRootId && [ActivityKind.MENTION, ActivityKind.REPLY].includes(data.kind);
  if (section === ActivitySection.DIRECT_MESSAGES) return dm;
  if (section === ActivitySection.MENTIONS) return mention;
  return dm || mention;
}
