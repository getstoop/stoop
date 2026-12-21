import { isPollRow } from "@stoop/core/polls";
import { isEventCard } from "@stoop/core/scheduledEvents";
import type { DirectMessage } from "@stoop/gen/stoop/chat/v1/chat_pb";
import type { MessageAuthor } from "@stoop/gen/stoop/chat/v1/message_pb";
import type { ServerEvent } from "@stoop/gen/stoop/realtime/v1/realtime_pb";
import { loadReader, type Reader } from "./activity";
import { chatClient } from "./clients";

// The Messages tab: this account's direct messages on the server, newest
// first as the server lists them, each with its newest message, and who
// is reading (whose own messages say "You", and who is left out of a
// conversation's title). A snapshot, fetched again on pull, on coming
// back to the app and when an event says it changed. How a conversation
// is named and previewed is core/dms.ts, shared with web. New message
// lists who the account may start one with and opens it.

const TIMEOUT_MS = 10000;

export type Conversations = { reader: Reader; dms: DirectMessage[] };

export async function loadConversations(origin: string, token: string): Promise<Conversations> {
  const [{ directMessages }, reader] = await Promise.all([
    chatClient(origin, token).listDirectMessages({}, { timeoutMs: TIMEOUT_MS }),
    loadReader(origin, token),
  ]);
  // A conversation you closed has no row until a message brings it back.
  return { reader, dms: directMessages.filter((dm) => !dm.closed) };
}

// A conversation's menu (screens/Messages/ConversationMenu), as web's
// channel menu: the caller's own mute (setChannelMuted in ./channels.ts)
// and closing it, which takes it off the caller's own list until
// someone writes in it. A close is told to none of the caller's other
// devices, as on web.
export async function closeConversation(origin: string, token: string, channelId: string) {
  await chatClient(origin, token).setDirectMessageClosed({ channelId, closed: true }, { timeoutMs: TIMEOUT_MS });
}

// Blocking the other person in a conversation, from its title's menu
// (BlockUser): no direct messages either way, every conversation they
// are in hidden from the caller, and their alerts dropped. Undone by
// unblockPerson, from their profile or the Blocked people screen. Who
// is blocked is held per server in src/blocks, which the screen that
// did either tells as well.
export async function blockPerson(origin: string, token: string, userId: string) {
  await chatClient(origin, token).blockUser({ userId }, { timeoutMs: TIMEOUT_MS });
}

export async function unblockPerson(origin: string, token: string, userId: string) {
  await chatClient(origin, token).unblockUser({ userId }, { timeoutMs: TIMEOUT_MS });
}

// What no event says about the caller's conversations, told here by the
// screen that did it: one taken off their list (closed, or its person
// blocked), or someone blocked or unblocked, which hides or brings back
// every conversation that person is in. The Messages tab asks for its
// list again; an open conversation that has gone leaves
// (useConversationMenu).
export type ConversationsChanged = {
  serverId: string;
  goneId?: string;
  blockedId?: string;
  unblockedId?: string;
};
type ChangeListener = (change: ConversationsChanged) => void;
const changeListeners = new Set<ChangeListener>();

export function conversationsChanged(change: ConversationsChanged) {
  for (const listener of changeListeners) listener(change);
}

export function onConversationsChanged(listener: ChangeListener): () => void {
  changeListeners.add(listener);
  return () => {
    changeListeners.delete(listener);
  };
}

// Whether an event could change what the list shows: a conversation's
// newest message, its unread count, its mute, a new one, or the people
// in them (a renamed person, a new avatar). A direct message is a
// channel with no space. Its unread count is the reader's unread
// activity items there, its threads' included
// (docs/architecture/messaging.md → Alert counts), so an item written
// for them there raises it, and a read of its timeline, of one of its
// threads, or in Activity (ActivityRead, which names no place) lowers
// it, as does a thread's mute. Ready follows a reconnect, when anything
// may have been missed. A poll's update is a vote, and an event card's
// an answer, which change none of that.
export function touchesConversations(event: ServerEvent): boolean {
  const payload = event.payload;
  switch (payload.case) {
    case "ready":
    case "memberUpdated":
    case "activityRead":
      return true;
    case "messageUpdated":
      return payload.value.spaceId === "" && !isPollRow(payload.value) && !isEventCard(payload.value);
    case "messageCreated":
    case "channelCreated":
    case "messageDeleted":
    case "channelRead":
    case "threadRead":
    case "channelMuted":
    case "threadMuted":
      return payload.value.spaceId === "";
    case "activityItemCreated":
      return payload.value.item?.spaceId === "";
    default:
      return false;
  }
}

// The most a conversation holds, the reader included: the server's cap,
// mirrored so the picker stops before the refusal (as web's).
export const MAX_PARTICIPANTS = 10;

// Everyone the reader may start a conversation with: the people they
// share a space with on this server, minus blocks either way.
export async function loadCandidates(origin: string, token: string): Promise<MessageAuthor[]> {
  const { users } = await chatClient(origin, token).listDirectMessageCandidates({}, { timeoutMs: TIMEOUT_MS });
  return users;
}

// The conversation with these people, the reader left out: the one that
// exists already, or a new one. Its channel's ID.
export async function openConversation(origin: string, token: string, userIds: string[]): Promise<string> {
  const { directMessage } = await chatClient(origin, token).openDirectMessage({ userIds }, { timeoutMs: TIMEOUT_MS });
  const channelId = directMessage?.channel?.id;
  if (!channelId) throw new Error("The server answered with nothing.");
  return channelId;
}
