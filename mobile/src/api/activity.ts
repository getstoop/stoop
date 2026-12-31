import type { ActivityCard, ActivitySection, ActivityTab, ReactionCard } from "@stoop/gen/stoop/chat/v1/activity_pb";
import type { DirectMessage } from "@stoop/gen/stoop/chat/v1/chat_pb";
import type { Channel } from "@stoop/gen/stoop/chat/v1/channel_pb";
import type { Space } from "@stoop/gen/stoop/chat/v1/space_pb";
import { authClient, chatClient } from "./clients";

// The Activity tab (src/activity): one tab's cards with what both tabs'
// badges show, reading items, who is reading (whose handle a preview
// lights), and the names of the spaces, channels and conversations the
// cards point at, which a card carries only as IDs.

const TIMEOUT_MS = 10000;

export type Reader = { id: string; username: string };

// What the badges show, as the server says it for both tabs: something
// in For you, or a mention of or reply to the reader in a thread, is an
// alert (red); a thread with new replies is unread (a neutral dot).
export type ActivityFlags = { forYouAlert: boolean; threadsAlert: boolean; threadsUnread: boolean };

export type ActivityCards = { cards: ActivityCard[]; flags: ActivityFlags };

const flagsOf = (res: ActivityFlags): ActivityFlags => ({
  forYouAlert: res.forYouAlert,
  threadsAlert: res.threadsAlert,
  threadsUnread: res.threadsUnread,
});

export async function loadActivityCards(origin: string, token: string, tab: ActivityTab): Promise<ActivityCards> {
  const res = await chatClient(origin, token).listActivityCards({ tab }, { timeoutMs: TIMEOUT_MS });
  return { cards: res.cards, flags: flagsOf(res) };
}

// The Reactions tab: the reader's messages that others reacted to in the
// last 30 days, at most 50, the newest reaction first.
export async function loadReactionCards(origin: string, token: string): Promise<ReactionCard[]> {
  const { cards } = await chatClient(origin, token).listReactionCards({}, { timeoutMs: TIMEOUT_MS });
  return cards;
}

// What to read: the given items; every unread item of the named cards
// (by ActivityCard.key), however many more than it holds; or everything
// in one tab (Mark all read) or one section of For you (its heading's
// button).
export type ActivityRead =
  | { ids: string[] }
  | { cardKeys: string[] }
  | { tab: ActivityTab; section?: ActivitySection };

// Reads the given items, whole cards, or one tab's or section's. Says
// what the badges show now and, for items or cards, the ids it read.
export async function readActivity(
  origin: string,
  token: string,
  what: ActivityRead,
): Promise<{ flags: ActivityFlags; readIds: string[] }> {
  const res = await chatClient(origin, token).markActivityRead(
    "tab" in what
      ? { all: true, tab: what.tab, section: what.section }
      : "cardKeys" in what
        ? { cardKeys: what.cardKeys }
        : { ids: what.ids },
    { timeoutMs: TIMEOUT_MS },
  );
  return { flags: flagsOf(res), readIds: res.readIds };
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

// The account's conversations, closed ones too, for a direct message
// card's title and faces.
export async function loadDirectMessageList(origin: string, token: string): Promise<DirectMessage[]> {
  const { directMessages } = await chatClient(origin, token).listDirectMessages({}, { timeoutMs: TIMEOUT_MS });
  return directMessages;
}
