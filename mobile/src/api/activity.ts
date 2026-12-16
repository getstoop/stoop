import type { ActivityCard, ActivityTab } from "@stoop/gen/stoop/chat/v1/activity_pb";
import type { Channel } from "@stoop/gen/stoop/chat/v1/channel_pb";
import type { Space } from "@stoop/gen/stoop/chat/v1/space_pb";
import { authClient, chatClient } from "./clients";

// The Activity tab (src/activity): one tab's cards with both tabs' counts
// of unread activity, reading items, who is reading (whose handle a preview
// lights, and whose own message moves a read marker), and the names of
// the spaces and channels the cards point at, which a card carries only
// as IDs.

const TIMEOUT_MS = 10000;

export type Reader = { id: string; username: string };

// Both tabs' counts of unread activity (items, not cards): For you's
// mentions and replies, Threads' mentions and replies inside threads;
// and whether any thread has something new at all (threadsUnread),
// which shows as a dot where there is no number.
export type ActivityCounts = { forYou: number; threads: number; threadsUnread: boolean };

export type ActivityCards = { cards: ActivityCard[]; counts: ActivityCounts };

export async function loadActivityCards(origin: string, token: string, tab: ActivityTab): Promise<ActivityCards> {
  const res = await chatClient(origin, token).listActivityCards({ tab }, { timeoutMs: TIMEOUT_MS });
  return { cards: res.cards, counts: { forYou: res.forYouItems, threads: res.threadsItems, threadsUnread: res.threadsUnread } };
}

// What to read: the given items, or everything in one tab (Mark all
// read).
export type ActivityRead = { ids: string[] } | { tab: ActivityTab };

// Reads the given items, or one tab's. Says the server's new counts.
export async function readActivity(origin: string, token: string, what: ActivityRead): Promise<ActivityCounts> {
  const res = await chatClient(origin, token).markActivityRead("tab" in what ? { all: true, tab: what.tab } : { ids: what.ids }, {
    timeoutMs: TIMEOUT_MS,
  });
  return { forYou: res.forYouItems, threads: res.threadsItems, threadsUnread: res.threadsUnread };
}

export async function loadReader(origin: string, token: string): Promise<Reader> {
  const { user } = await authClient(origin, token).getMe({}, { timeoutMs: TIMEOUT_MS });
  if (!user) throw new Error("The server answered with nothing.");
  return { id: user.id, username: user.username };
}

// The spaces this account is in, for a card's space name.
export async function loadSpaceList(origin: string, token: string): Promise<Space[]> {
  const { spaces } = await chatClient(origin, token).listSpaces({}, { timeoutMs: TIMEOUT_MS });
  return spaces;
}

// A space's channels, for a card's channel name.
export async function loadChannelList(origin: string, token: string, spaceId: string): Promise<Channel[]> {
  const { channels } = await chatClient(origin, token).listChannels({ spaceId }, { timeoutMs: TIMEOUT_MS });
  return channels;
}
