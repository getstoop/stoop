import { queryOptions, useQuery } from "@tanstack/react-query";
import {
  type CustomEmojiIndex,
  customEmojiTokens,
  indexCustomEmoji,
} from "../core/customEmoji";
import type { CustomEmoji } from "../gen/stoop/chat/v1/emoji_pb";
import { chatClient } from "./clients";

// The server's custom emoji and whether the reader may add one: one list
// for the whole server, fresh until an event says otherwise, as every
// message, chip and editor reads it. It is fetched again on
// custom_emoji_changed, when the reader's own role changes and on Ready
// (api/ws.ts). Nothing says may_add changed with the server's setting, so
// the emoji picker and the Emoji window ask again as they open
// (useCustomEmojiOnOpen). docs/architecture/messaging.md → Custom emoji.
export const CUSTOM_EMOJI_KEY = ["custom-emoji"];

export const customEmojiQuery = queryOptions({
  queryKey: CUSTOM_EMOJI_KEY,
  queryFn: async () => chatClient.listCustomEmoji({}),
  staleTime: Number.POSITIVE_INFINITY,
});

function useCustomEmoji() {
  return useQuery(customEmojiQuery);
}

// The list, asked for again as the caller mounts: once per opening.
export function useCustomEmojiOnOpen() {
  return useQuery({ ...customEmojiQuery, refetchOnMount: "always" });
}

// The custom emoji as every place that draws them reads them: the list,
// by ID and by name as tokens, or null while it has not loaded; failed
// when the last try to load it did not.
export interface CustomEmojiSet {
  list: readonly CustomEmoji[];
  index: CustomEmojiIndex | null;
  tokens: ReadonlyMap<string, string>;
  failed: boolean;
}

const NONE: readonly CustomEmoji[] = [];
const NO_TOKENS: ReadonlyMap<string, string> = new Map();

// Worked out once per fetched list, however many messages read it.
const derived = new WeakMap<
  readonly CustomEmoji[],
  { index: CustomEmojiIndex; tokens: ReadonlyMap<string, string> }
>();

function derive(list: readonly CustomEmoji[]) {
  let found = derived.get(list);
  if (!found) {
    found = { index: indexCustomEmoji(list), tokens: customEmojiTokens(list) };
    derived.set(list, found);
  }
  return found;
}

export function useCustomEmojiSet(): CustomEmojiSet {
  const { data, isError } = useCustomEmoji();
  if (!data) {
    return { list: NONE, index: null, tokens: NO_TOKENS, failed: isError };
  }
  return { list: data.emoji, ...derive(data.emoji), failed: false };
}
