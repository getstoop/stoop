import type { Message } from "@stoop/gen/stoop/chat/v1/message_pb";
import type { PinnedMessage } from "@stoop/gen/stoop/chat/v1/pin_pb";
import { chatClient } from "./clients";

// A channel's pins, for its Pinned messages screen (screens/Pins) and
// the count on the title menu's row: every member may read them. The
// server holds at most fifty to a channel and answers with them all,
// most recently pinned first, so there are no pages and the list's
// length is the count.

const TIMEOUT_MS = 10000;

// A pin with its message, which every pin the server lists has.
export type Pin = PinnedMessage & { message: Message };

export async function listPinnedMessages(origin: string, token: string, channelId: string): Promise<Pin[]> {
  const { pins } = await chatClient(origin, token).listPinnedMessages({ channelId }, { timeoutMs: TIMEOUT_MS });
  return pins.filter((pin): pin is Pin => !!pin.message);
}
