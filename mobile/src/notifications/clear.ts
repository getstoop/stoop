import { ActivityKind, ActivitySection, ActivityTab } from "@stoop/gen/stoop/chat/v1/activity_pb";
import type { NotificationData } from "./content";
import type { FocusedPlace } from "./focus";

// Which notifications a read takes out of the system's list: one stays
// only while what it points at is unread, as far as its data can say
// (docs/architecture/messaging.md → Reads and unreads). Always one
// server's. A channel's read, a conversation's too (its screen in front,
// a swipe in Activity, or its marker moved, here or on another device),
// clears what is about its timeline (aboutTimeline). A thread's read
// clears that thread's other notifications; a `dm` item's is the
// conversation's entry, standing for its newest message (one per
// conversation, each replacing the last), so a thread's read leaves it
// for the conversation's read, though the server read that item too.
// Marking activity read clears those items, or one Activity tab's or
// section's (inTab, below); and everything goes when the server is
// forgotten or its session ends. A channel or a conversation that has
// gone for the reader (left; closed, or its person blocked:
// `goneChannelId`) takes everything in it, its threads' replies too.
//
// A known limit: the data can't tell a reply also sent to its channel
// from one kept in its thread. In a conversation the server reads a
// `mention`, `reply` or `thread_reply` item about an also-sent reply as
// the conversation's marker passes it, and moves the thread's marker
// across the run of shown replies, publishing ThreadRead, which clears
// it. When an unread reply kept in the thread sits before it, the marker
// stops there: the item is read on the server, but no ThreadRead covers
// it, and its notification stays, for a message the reader has seen,
// until the thread is read. For `thread_reply` the list holds one entry
// per thread, showing the newest reply's words, which then stands in
// for the older unread one; a tap opens the thread at that reply.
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
// thread root, or a `dm` item, which a group conversation tells the
// members outside a thread about a reply also sent to it, and which sits
// on the conversation's card (For you).
const aboutTimeline = (data: NotificationData) => !data.threadRootId || data.kind === ActivityKind.DM;

export function clears(read: Read, data: NotificationData): boolean {
  if (data.serverId !== read.serverId) return false;
  if ("all" in read) return true;
  if ("itemIds" in read) return read.itemIds.includes(data.itemId);
  if ("activityTab" in read) return data.itemId <= read.upToItemId && inTab(read.activityTab, read.section, data);
  if ("goneChannelId" in read) return data.channelId === read.goneChannelId;
  if (data.messageId > read.upToMessageId) return false;
  if ("threadRootId" in read) return data.threadRootId === read.threadRootId && data.kind !== ActivityKind.DM;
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
