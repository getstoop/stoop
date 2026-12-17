// :shortcode: emoji. Names come from two places: every Unicode name in
// the generated list, snake_cased ("loudly_crying_face", "flag_canada"),
// and a curated alias map in the tradition chat apps share ("sob", "+1",
// "tada"). Aliases win when they collide. Messages are sent with the
// shortcodes already replaced by the emoji, so nothing downstream needs
// to know about them. A custom emoji's :name: is sent as its token.

import { EMOJI_GROUPS } from "./emojiData";

export type Shortcode = { code: string; emoji: string };

export const ALIASES: [string, string][] = [
  ["+1", "👍"],
  ["thumbsup", "👍"],
  ["-1", "👎"],
  ["thumbsdown", "👎"],
  ["heart", "❤️"],
  ["broken_heart", "💔"],
  ["smile", "😄"],
  ["grin", "😁"],
  ["grinning", "😀"],
  ["laughing", "😆"],
  ["joy", "😂"],
  ["rofl", "🤣"],
  ["lol", "😂"],
  ["sweat_smile", "😅"],
  ["wink", "😉"],
  ["blush", "😊"],
  ["innocent", "😇"],
  ["heart_eyes", "😍"],
  ["kissing_heart", "😘"],
  ["yum", "😋"],
  ["stuck_out_tongue", "😛"],
  ["zany", "🤪"],
  ["hugs", "🤗"],
  ["thinking", "🤔"],
  ["salute", "🫡"],
  ["neutral_face", "😐"],
  ["expressionless", "😑"],
  ["smirk", "😏"],
  ["unamused", "😒"],
  ["roll_eyes", "🙄"],
  ["eyeroll", "🙄"],
  ["grimacing", "😬"],
  ["relieved", "😌"],
  ["pensive", "😔"],
  ["sleeping", "😴"],
  ["sleepy", "😪"],
  ["mask", "😷"],
  ["nauseated", "🤢"],
  ["vomiting", "🤮"],
  ["hot_face", "🥵"],
  ["cold_face", "🥶"],
  ["dizzy_face", "😵"],
  ["exploding_head", "🤯"],
  ["mind_blown", "🤯"],
  ["partying_face", "🥳"],
  ["party", "🥳"],
  ["sunglasses", "😎"],
  ["cool", "😎"],
  ["nerd", "🤓"],
  ["confused", "😕"],
  ["worried", "😟"],
  ["frowning", "🙁"],
  ["open_mouth", "😮"],
  ["astonished", "😲"],
  ["flushed", "😳"],
  ["pleading", "🥺"],
  ["cry", "😢"],
  ["crying", "😢"],
  ["sob", "😭"],
  ["scream", "😱"],
  ["triumph", "😤"],
  ["rage", "😡"],
  ["angry", "😠"],
  ["cursing", "🤬"],
  ["skull", "💀"],
  ["poop", "💩"],
  ["clown", "🤡"],
  ["ghost", "👻"],
  ["alien", "👽"],
  ["robot", "🤖"],
  ["wave", "👋"],
  ["ok_hand", "👌"],
  ["v", "✌️"],
  ["peace", "✌️"],
  ["crossed_fingers", "🤞"],
  ["metal", "🤘"],
  ["point_up", "☝️"],
  ["point_left", "👈"],
  ["point_right", "👉"],
  ["fist", "✊"],
  ["punch", "👊"],
  ["clap", "👏"],
  ["raised_hands", "🙌"],
  ["handshake", "🤝"],
  ["pray", "🙏"],
  ["muscle", "💪"],
  ["eyes", "👀"],
  ["brain", "🧠"],
  ["dog", "🐶"],
  ["cat", "🐱"],
  ["bee", "🐝"],
  ["bug", "🐛"],
  ["snake", "🐍"],
  ["crab", "🦀"],
  ["unicorn", "🦄"],
  ["goat", "🐐"],
  ["star", "⭐"],
  ["star2", "🌟"],
  ["sparkles", "✨"],
  ["zap", "⚡"],
  ["fire", "🔥"],
  ["boom", "💥"],
  ["snowflake", "❄️"],
  ["sunny", "☀️"],
  ["moon", "🌙"],
  ["rainbow", "🌈"],
  ["ocean", "🌊"],
  ["coffee", "☕"],
  ["beer", "🍺"],
  ["beers", "🍻"],
  ["champagne", "🥂"],
  ["wine", "🍷"],
  ["pizza", "🍕"],
  ["taco", "🌮"],
  ["burger", "🍔"],
  ["cake", "🎂"],
  ["cookie", "🍪"],
  ["popcorn", "🍿"],
  ["trophy", "🏆"],
  ["dart", "🎯"],
  ["gift", "🎁"],
  ["balloon", "🎈"],
  ["tada", "🎉"],
  ["confetti_ball", "🎊"],
  ["rocket", "🚀"],
  ["car", "🚗"],
  ["bike", "🚲"],
  ["airplane", "✈️"],
  ["house", "🏠"],
  ["bulb", "💡"],
  ["idea", "💡"],
  ["lock", "🔒"],
  ["unlock", "🔓"],
  ["key", "🔑"],
  ["hammer", "🔨"],
  ["wrench", "🔧"],
  ["gear", "⚙️"],
  ["pill", "💊"],
  ["moneybag", "💰"],
  ["gem", "💎"],
  ["crown", "👑"],
  ["bell", "🔔"],
  ["no_bell", "🔕"],
  ["zzz", "💤"],
  ["100", "💯"],
  ["white_check_mark", "✅"],
  ["check", "✅"],
  ["heavy_check_mark", "✔️"],
  ["x", "❌"],
  ["question", "❓"],
  ["exclamation", "❗"],
  ["warning", "⚠️"],
  ["no_entry_sign", "🚫"],
  ["recycle", "♻️"],
  ["alarm_clock", "⏰"],
  ["hourglass", "⏳"],
  ["speech_balloon", "💬"],
  ["memo", "📝"],
  ["pushpin", "📌"],
  ["books", "📚"],
  ["computer", "💻"],
  ["phone", "📱"],
  ["camera", "📷"],
  ["headphones", "🎧"],
  ["guitar", "🎸"],
  ["music", "🎵"],
  ["game", "🎮"],
  ["dice", "🎲"],
  ["soccer", "⚽"],
  ["basketball", "🏀"],
  ["football", "🏈"],
  ["pride", "🏳️‍🌈"],
  ["checkered_flag", "🏁"],
];

// "Loudly crying face" → "loudly_crying_face"; "flag: Canada" → "flag_canada".
function slug(name: string): string {
  return name
    .toLowerCase()
    .replace(/['’]/g, "")
    .replace(/[^a-z0-9+]+/g, "_")
    .replace(/^_+|_+$/g, "");
}

// Suggestion order: aliases first (short, familiar), then the Unicode names.
export const SHORTCODES: Shortcode[] = (() => {
  const seen = new Set<string>();
  const out: Shortcode[] = [];
  const add = (code: string, emoji: string) => {
    if (seen.has(code)) return;
    seen.add(code);
    out.push({ code, emoji });
  };
  for (const [code, emoji] of ALIASES) add(code, emoji);
  for (const [, entries] of EMOJI_GROUPS)
    for (const [emoji, name] of entries) add(slug(name), emoji);
  return out;
})();

const BY_CODE = new Map(SHORTCODES.map((s) => [s.code, s.emoji]));

export function emojiForShortcode(code: string): string | undefined {
  return BY_CODE.get(code.toLowerCase());
}

// Every alias for an emoji, for search keywords.
const ALIASES_BY_EMOJI = new Map<string, string[]>();
for (const [code, emoji] of ALIASES) {
  ALIASES_BY_EMOJI.set(emoji, [...(ALIASES_BY_EMOJI.get(emoji) ?? []), code]);
}
export function aliasesFor(emoji: string): string[] {
  return ALIASES_BY_EMOJI.get(emoji) ?? [];
}

// The name an emoji is shown by: its first alias, else its snake_cased
// Unicode name, even one an alias took for another emoji (🐈 is "cat",
// though :cat: types 🐱). Looked up without variation selectors or skin
// tones, so "❤" and "☺︎" find "❤️" and "☺️", and a toned thumb its plain
// one. Undefined for one the list doesn't have.
const bare = (emoji: string) =>
  emoji.replace(/[\uFE0E\uFE0F]|[\u{1F3FB}-\u{1F3FF}]/gu, "");
const NAME_BY_EMOJI = new Map<string, string>();
const name = (emoji: string, code: string) => {
  const key = bare(emoji);
  if (!NAME_BY_EMOJI.has(key)) NAME_BY_EMOJI.set(key, code);
};
for (const [code, emoji] of ALIASES) name(emoji, code);
for (const [, entries] of EMOJI_GROUPS)
  for (const [emoji, unicodeName] of entries) name(emoji, slug(unicodeName));
export function nameForEmoji(emoji: string): string | undefined {
  return NAME_BY_EMOJI.get(bare(emoji));
}

const CODE_CHARS = "a-z0-9_+\\-";
// A ":code:" in Markdown, an underscore in it perhaps escaped: the web
// editor writes "__" as "\_\_" so it is not read as underline.
const SHORTCODE_TOKEN = new RegExp(`:((?:[${CODE_CHARS}]|\\\\_)+):`, "gi");
const CODE_SPANS = /(```[\s\S]*?```|`[^`\n]+`)/;
const WORD_CHAR = /[a-z0-9]/i;

// Replaces every known :shortcode: outside code with its emoji, and a
// custom emoji's :name: with its token (custom, by name; core/customEmoji
// customEmojiTokens). Unknown ones are left alone, and so is a code
// wedged between letters or digits, so 10:100:45 stays a time.
export function replaceShortcodes(
  text: string,
  custom?: ReadonlyMap<string, string>,
): string {
  return text
    .split(CODE_SPANS)
    .map((segment, index) =>
      index % 2 === 1
        ? segment
        : segment.replace(
            SHORTCODE_TOKEN,
            (written, typed: string, at: number) => {
              const before = segment[at - 1] ?? "";
              const after = segment[at + written.length] ?? "";
              if (WORD_CHAR.test(before) || WORD_CHAR.test(after)) {
                return written;
              }
              const code = typed.replace(/\\_/g, "_").toLowerCase();
              return emojiForShortcode(code) ?? custom?.get(code) ?? written;
            },
          ),
    )
    .join("");
}

const QUERY_AT = new RegExp(`(?:^|\\s):([${CODE_CHARS}]{2,})$`, "i");

// The :query being typed at the caret, if any: "so :so|" → "so".
export function shortcodeQueryAt(
  value: string,
  caret: number,
): { start: number; query: string } | null {
  const m = QUERY_AT.exec(value.slice(0, caret));
  if (!m) return null;
  return { start: caret - m[1].length - 1, query: m[1].toLowerCase() };
}

// The code typed in full first, then prefix matches, then anything
// containing the query; one entry per emoji so 👍 doesn't show up as both
// +1 and thumbsup.
export function searchShortcodes(query: string, limit = 8): Shortcode[] {
  const q = query.toLowerCase();
  if (!q) return [];
  const out: Shortcode[] = [];
  const seen = new Set<string>();
  const take = (pred: (s: Shortcode) => boolean) => {
    for (const s of SHORTCODES) {
      if (out.length >= limit) return;
      if (!seen.has(s.emoji) && pred(s)) {
        seen.add(s.emoji);
        out.push(s);
      }
    }
  };
  take((s) => s.code === q);
  take((s) => s.code.startsWith(q));
  take((s) => s.code.includes(q));
  return out;
}
