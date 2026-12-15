import type { CustomEmoji } from "../gen/stoop/chat/v1/emoji_pb";

// The server's custom emoji, as the apps read them. The server decides
// every rule (docs/architecture/messaging.md → Custom emoji); these are
// what a form shows before it asks.

// How many emoji a server holds (chat.MaxCustomEmoji).
export const MAX_CUSTOM_EMOJI = 500;

// The most an emoji's image may send (files.MaxEmojiUploadBytes), checked
// before the upload so a large photo is refused at once, in the server's
// own words.
export const MAX_CUSTOM_EMOJI_BYTES = 1 << 20;
export const CUSTOM_EMOJI_TOO_BIG = "That image is over 1 MB.";

// A name as it is typed: lower case, with spaces and hyphens as
// underscores. Anything else stays for the server to refuse.
export function typedEmojiName(raw: string): string {
  return raw.toLowerCase().replace(/[\s-]/g, "_");
}

// A name from an image's file name, for an empty name field: the typed
// rule, then only what a name may hold, at most 32 long.
export function emojiNameFromFile(fileName: string): string {
  return typedEmojiName(fileName.replace(/\.[^.]*$/, ""))
    .replace(/[^a-z0-9_]/g, "")
    .replace(/_+/g, "_")
    .replace(/^_|_$/g, "")
    .slice(0, 32);
}

// Whether an emoji moves: an animated one has a still of its own.
export function isAnimated(emoji: CustomEmoji): boolean {
  return emoji.stillFileId !== emoji.fileId;
}

// The emoji whose name holds what was typed, colons and case aside.
export function searchCustomEmoji(
  list: readonly CustomEmoji[],
  query: string,
): readonly CustomEmoji[] {
  const wanted = typedEmojiName(query.trim()).replace(/:/g, "");
  if (!wanted) return list;
  return list.filter((emoji) => emoji.name.includes(wanted));
}
