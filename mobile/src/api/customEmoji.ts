import { Code, ConnectError } from "@connectrpc/connect";
import type { CustomEmoji } from "@stoop/gen/stoop/chat/v1/emoji_pb";
import { chatClient } from "./clients";

const TIMEOUT_MS = 10000;

// The server's custom emoji (ListCustomEmoji), one list for the whole
// server (docs/architecture/messaging.md → Custom emoji). The phone
// neither adds nor removes them, so whether the reader may is not kept.
// A server from before custom emoji answers Unimplemented and has none.
export async function loadCustomEmoji(origin: string, token: string): Promise<CustomEmoji[]> {
  try {
    const { emoji } = await chatClient(origin, token).listCustomEmoji({}, { timeoutMs: TIMEOUT_MS });
    return emoji;
  } catch (err) {
    if (err instanceof ConnectError && err.code === Code.Unimplemented) return [];
    throw err;
  }
}
