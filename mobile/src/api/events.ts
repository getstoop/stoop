import { SEND_STALL_MS } from "@stoop/core/drafts";
import type { EventResponse, Message } from "@stoop/gen/stoop/chat/v1/message_pb";
import { chatClient } from "./clients";

// An event card's writes (docs/architecture/messaging.md → Events). The
// answer is the card as it stands after the write, for the screen to
// merge as it merges a send's answer (core/channelScreen `sent`); it
// waits as long as a vote does (api/polls).

const TIMEOUT_MS = SEND_STALL_MS;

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
