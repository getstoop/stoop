import { ActivityKind, ActivityTab } from "@stoop/gen/stoop/chat/v1/activity_pb";
import type { NotificationData } from "./content";
import type { FocusedPlace } from "./focus";

// Which notifications a read takes out of the system's list: one stays
// only while what it points at is unread. Always one server's: a
// channel's read (its screen in front, or its marker moved, here or on
// another device) clears what landed in the channel itself and leaves
// its threads' replies, which only the thread's read clears; marking
// activity read clears those items, or one Activity tab's (Mark all
// read: For you's mentions and replies in a space's channels, Threads'
// in its threads, never a direct message or a report's); and everything goes
// when the server is forgotten or its session ends. A channel or a
// conversation that has gone for the reader (left; closed, or its
// person blocked: `goneChannelId`) takes
// everything in it, its threads' replies too. A thread's reply
// also sent to its channel counts as the thread's alone: the data
// doesn't say it is in the channel too.

export type Read = { serverId: string } & (
  | { all: true }
  | { itemIds: string[] }
  | { activityTab: ActivityTab }
  | { channelId: string }
  | { goneChannelId: string }
  | { threadRootId: string }
);

export function clears(read: Read, data: NotificationData): boolean {
  if (data.serverId !== read.serverId) return false;
  if ("all" in read) return true;
  if ("itemIds" in read) return read.itemIds.includes(data.itemId);
  if ("activityTab" in read) return inTab(read.activityTab, data);
  if ("threadRootId" in read) return data.threadRootId === read.threadRootId;
  if ("goneChannelId" in read) return data.channelId === read.goneChannelId;
  return !data.threadRootId && data.channelId === read.channelId;
}

// What having a place on screen reads: the thread on a thread's screen,
// the channel on a channel's.
export function readOfPlace({ serverId, channelId, threadRootId }: FocusedPlace): Read {
  return threadRootId ? { serverId, threadRootId } : { serverId, channelId };
}

// Whether a notification's item is one Mark all read reads in a tab:
// a mention, a reply or a thread's reply in a space, in its channel for
// For you, in a thread for Threads.
function inTab(tab: ActivityTab, data: NotificationData): boolean {
  const kinds = [ActivityKind.MENTION, ActivityKind.REPLY, ActivityKind.THREAD_REPLY];
  if (!data.spaceId || !kinds.includes(data.kind)) return false;
  return tab === ActivityTab.THREADS ? data.threadRootId !== "" : data.threadRootId === "";
}
