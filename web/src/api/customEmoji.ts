import { queryOptions, useQuery } from "@tanstack/react-query";
import { chatClient } from "./clients";

// The server's custom emoji and whether the reader may add one: one list
// for the whole server, fetched again on custom_emoji_changed and when
// the reader's own role changes (api/ws.ts), as nothing says may_add
// changed. docs/architecture/messaging.md → Custom emoji.
export const CUSTOM_EMOJI_KEY = ["custom-emoji"];

export const customEmojiQuery = queryOptions({
  queryKey: CUSTOM_EMOJI_KEY,
  queryFn: async () => chatClient.listCustomEmoji({}),
});

export function useCustomEmoji() {
  return useQuery(customEmojiQuery);
}
