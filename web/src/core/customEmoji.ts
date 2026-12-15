import type { CustomEmoji } from "../gen/stoop/chat/v1/emoji_pb";
import type { Reaction } from "../gen/stoop/chat/v1/reaction_pb";
import { searchEmoji } from "./emoji";
import { type MentionRef, mentionToken, mentionTokenAt } from "./mentions";
import {
  emojiForShortcode,
  type Shortcode,
  searchShortcodes,
} from "./shortcodes";

// The server's custom emoji, as the apps read them. The server decides
// every rule (docs/architecture/messaging.md → Custom emoji); these are
// what a form shows before it asks, and how messages, reactions and
// pickers read the list.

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
// The list by ID, or null while it has not loaded: nothing is judged
// removed until it has.
export type CustomEmojiIndex = ReadonlyMap<string, CustomEmoji>;

export function indexCustomEmoji(
  list: readonly CustomEmoji[],
): CustomEmojiIndex {
  return new Map(list.map((emoji) => [emoji.id, emoji]));
}

// The token a message or a reaction holds for an emoji.
export function customEmojiToken(emoji: CustomEmoji): string {
  return mentionToken({ kind: "emoji", id: emoji.id, handle: emoji.name });
}

// The custom emoji a reaction's emoji names, when it is a whole token.
export function reactionCustomEmoji(emoji: string): MentionRef | null {
  const token = mentionTokenAt(emoji);
  if (!token || token.length !== emoji.length) return null;
  return token.mention.kind === "emoji" ? token.mention : null;
}

// Whether an emoji (Unicode, or a custom one's token) can be shown: a
// custom one only once the list has it. While the list is unknown, a
// reaction stays (its chip waits for the image) and a recent one waits.
function known(emoji: string, index: CustomEmojiIndex | null): boolean {
  const custom = reactionCustomEmoji(emoji);
  return !custom || !!index?.has(custom.id);
}

// A message's reactions without those of a removed custom emoji. The
// server deleted them, but the message was not restamped, so a copy held
// before the removal still has them.
export function shownReactions(
  reactions: Reaction[],
  index: CustomEmojiIndex | null,
): Reaction[] {
  if (!index) return reactions;
  const shown = reactions.filter((reaction) => known(reaction.emoji, index));
  return shown.length === reactions.length ? reactions : shown;
}

// The recently used list as a picker shows it: a custom emoji only while
// the server has it.
export function shownRecent(
  recent: readonly string[],
  index: CustomEmojiIndex | null,
): string[] {
  return recent.filter((emoji) => known(emoji, index));
}

// A row of a composer's :query list: a custom emoji or a standard one.
export type EmojiSuggestion =
  | { kind: "custom"; emoji: CustomEmoji }
  | { kind: "standard"; shortcode: Shortcode };

// How many places a list of matches keeps for standard emoji, however
// many of the server's own match.
const STANDARD_ROOM = 3;

// The server's own matching a name, those starting with it first.
function customMatches(
  list: readonly CustomEmoji[],
  typed: string,
): CustomEmoji[] {
  return [
    ...list.filter(
      (emoji) => emoji.name !== typed && emoji.name.startsWith(typed),
    ),
    ...list.filter(
      (emoji) => !emoji.name.startsWith(typed) && emoji.name.includes(typed),
    ),
  ];
}

// Custom matches, then standard ones, in at most limit places, keeping
// STANDARD_ROOM of them for standard matches where there are any.
function shared<Custom, Standard>(
  custom: Custom[],
  standard: Standard[],
  limit: number,
): (Custom | Standard)[] {
  const standardKept = Math.min(standard.length, STANDARD_ROOM);
  const customKept = custom.slice(0, Math.max(0, limit - standardKept));
  return [...customKept, ...standard.slice(0, limit - customKept.length)];
}

// The rows for a :query: the name typed in full first, of either kind,
// then the server's own, then the standard ones, which always keep a few
// places.
export function emojiSuggestions(
  list: readonly CustomEmoji[],
  query: string,
  limit = 8,
): EmojiSuggestion[] {
  const typed = query.toLowerCase();
  if (!typed) return [];
  const exactCustom = list.find((emoji) => emoji.name === typed);
  const standard = searchShortcodes(typed, limit);
  const exactStandard = standard[0]?.code === typed ? standard[0] : undefined;
  const exact: EmojiSuggestion[] = exactCustom
    ? [{ kind: "custom", emoji: exactCustom }]
    : exactStandard
      ? [{ kind: "standard", shortcode: exactStandard }]
      : [];
  const rest = shared<EmojiSuggestion, EmojiSuggestion>(
    customMatches(list, typed).map((emoji) => ({ kind: "custom", emoji })),
    standard
      .filter((shortcode) => shortcode !== exactStandard)
      .map((shortcode) => ({ kind: "standard", shortcode })),
    limit - exact.length,
  );
  return [...exact, ...rest];
}

// The picker's search results, each a Unicode emoji or a custom one's
// token: the name typed in full first, of either kind (a custom name, or
// a standard shortcode), then the server's own matches, then the
// standard ones, which always keep a few places.
export function pickerResults(
  list: readonly CustomEmoji[],
  query: string,
  limit = 48,
): string[] {
  const typed = typedEmojiName(query.trim()).replace(/:/g, "");
  const exactCustom = list.find((emoji) => emoji.name === typed);
  const exact = exactCustom
    ? customEmojiToken(exactCustom)
    : emojiForShortcode(typed);
  const custom = searchCustomEmoji(list, query)
    .filter((emoji) => emoji !== exactCustom)
    .map(customEmojiToken);
  const standard = searchEmoji(query, limit)
    .map((entry) => entry.emoji)
    .filter((emoji) => emoji !== exact);
  const rest = shared(custom, standard, limit - (exact ? 1 : 0));
  return exact ? [exact, ...rest] : rest;
}

// Each custom emoji's token by name, for a :name: typed in full to be
// sent as its emoji (replaceShortcodes).
export function customEmojiTokens(
  list: readonly CustomEmoji[],
): ReadonlyMap<string, string> {
  return new Map(list.map((emoji) => [emoji.name, customEmojiToken(emoji)]));
}
