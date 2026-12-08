import { SEND_STALL_MS } from "@stoop/core/drafts";
import type { EventUpdate } from "@stoop/core/eventEdit";
import type { EventRequest } from "@stoop/core/eventForm";
import type { Channel } from "@stoop/gen/stoop/chat/v1/channel_pb";
import type { EventResponse, Message } from "@stoop/gen/stoop/chat/v1/message_pb";
import type { Space } from "@stoop/gen/stoop/chat/v1/space_pb";
import { authClient, chatClient } from "./clients";

// An event card's writes and a space's list of events
// (docs/architecture/messaging.md → Events). A write's answer is the
// card as it stands after the write, for the screen to merge as it
// merges a send's answer (core/channelScreen `sent`); an answer and a
// cancel wait as long as a vote does (api/polls), a create and an edit
// as long as the server takes (below).

const TIMEOUT_MS = SEND_STALL_MS;

// A list's load waits as long as the other screens' loads do.
const LOAD_TIMEOUT_MS = 10000;

// The reader's answer to an event: Going, Can't go, or unspecified to take
// it back. An answer the server holds already is answered with the card
// and no event follows, so the answer is what settles the card.
export async function setEventResponse(
  origin: string,
  token: string,
  messageId: string,
  response: EventResponse,
): Promise<Message | undefined> {
  const { message } = await chatClient(origin, token).setEventResponse(
    { messageId, response },
    { timeoutMs: TIMEOUT_MS },
  );
  return message;
}

// A new event in the channel (core/eventForm eventRequest), with no
// deadline, as a poll is created (api/polls): there is no idempotency
// key, so a create given up on while the server saved it would offer
// Create event again and make a second card. The server checks what the
// form checks, and whether the reader may post here.
export async function createEvent(origin: string, token: string, request: EventRequest): Promise<Message> {
  const { message } = await chatClient(origin, token).createEvent(request);
  if (!message) throw new Error("The server answered with nothing.");
  return message;
}

// The whole event as its creator now has it (core/eventEdit eventUpdate),
// waiting as creating one does. The answer is the card as it stands.
export async function updateEvent(origin: string, token: string, update: EventUpdate): Promise<Message | undefined> {
  const { message } = await chatClient(origin, token).updateEvent(update);
  return message;
}

// Cancels an event for good: the card stays, marked cancelled, and the
// line saying so arrives as a message of its own.
export async function cancelEvent(origin: string, token: string, messageId: string): Promise<Message | undefined> {
  const { message } = await chatClient(origin, token).cancelEvent({ messageId }, { timeoutMs: TIMEOUT_MS });
  return message;
}

// A space's event cards alone (`ListEvents`), for the Events button's
// badge on the Spaces tab (screens/Spaces/useLiveGoing).
export async function listSpaceEvents(origin: string, token: string, spaceId: string): Promise<Message[]> {
  const { messages } = await chatClient(origin, token).listEvents({ spaceId }, { timeoutMs: LOAD_TIMEOUT_MS });
  return messages;
}

// What a space's Events screen shows (screens/Events): the space, for
// its name and whether its voice is on; the reader's channels in it, for
// each card's channel and its voice room's name; and the events that
// are happening or still to come, not cancelled, in the channels the
// reader can read, earliest first, at most a hundred (`ListEvents`); and
// who the reader is, to find them among those going (GetMe, as search's
// scope asks); all asked together so they agree. A server without events
// answers Unimplemented.
export type SpaceEvents = {
  space: Space;
  channels: Channel[];
  cards: Message[];
  myUserId: string;
};

export async function loadSpaceEvents(origin: string, token: string, spaceId: string): Promise<SpaceEvents> {
  const chat = chatClient(origin, token);
  const options = { timeoutMs: LOAD_TIMEOUT_MS };
  const [{ space }, { channels }, { messages }, { user }] = await Promise.all([
    chat.getSpace({ spaceId }, options),
    chat.listChannels({ spaceId }, options),
    chat.listEvents({ spaceId }, options),
    authClient(origin, token).getMe({}, options),
  ]);
  if (!space || !user) throw new Error("The server answered with nothing.");
  return { space, channels, cards: messages, myUserId: user.id };
}
