import { Code, ConnectError } from "@connectrpc/connect";
import type { LinkedMessage } from "@stoop/core/shareLinks";
import type { Channel } from "@stoop/gen/stoop/chat/v1/channel_pb";
import type { Message } from "@stoop/gen/stoop/chat/v1/message_pb";
import { chatClient } from "./clients";

// What the card under a link to a message shows (components/LinkedMessages):
// the message, and the channels of its space, for the channel's name and
// whether it is private. A refusal is an answer (the message is gone, or
// the reader isn't in the space); anything else is thrown.

const TIMEOUT_MS = 10000;

const refused = (err: unknown) =>
  err instanceof ConnectError && (err.code === Code.NotFound || err.code === Code.PermissionDenied);

// Null for a message that is gone, or that the reader can't see.
export async function loadLinkedMessage(
  origin: string,
  token: string,
  { channelId, messageId, threadRootId }: LinkedMessage,
): Promise<Message | null> {
  try {
    const { messages } = await chatClient(origin, token).listMessages(
      { channelId, threadId: threadRootId, aroundId: messageId, limit: 1 },
      { timeoutMs: TIMEOUT_MS },
    );
    return messages.find((message) => message.id === messageId) ?? null;
  } catch (err) {
    if (refused(err)) return null;
    throw err;
  }
}

// The space's channels the reader sees, none for a space they aren't in.
export async function loadLinkedChannels(origin: string, token: string, spaceId: string): Promise<Channel[]> {
  try {
    return (await chatClient(origin, token).listChannels({ spaceId }, { timeoutMs: TIMEOUT_MS })).channels;
  } catch (err) {
    if (refused(err)) return [];
    throw err;
  }
}
