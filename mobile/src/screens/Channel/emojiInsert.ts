import { reactionCustomEmoji } from "@stoop/core/customEmoji";
import type { EditorLine } from "@stoop/core/editor/lines";
import type { Format } from "@stoop/core/editor/formats";
import { type MentionRef, mentionText } from "@stoop/core/mentions";

// What a pick from the composer's emoji picker puts in at the caret, by
// web's rules (web/src/components/RichEditor/emoji.ts insertEmoji): a
// standard emoji as itself; a custom one (its token) as the pill the
// field draws as its image, as a pick from the :name: list makes, but
// as its :name: words in code, a code block or a link's words, where a
// pill would be its words. A space follows only at the end of a line,
// so a pick mid-sentence doesn't double one, and never in a code block,
// which is taken as typed.
export type EmojiInsert = { text: string } | { mention: MentionRef; after: string };

export function emojiInsert(emoji: string, formats: readonly Format[], atLineEnd: boolean): EmojiInsert {
  const custom = reactionCustomEmoji(emoji);
  const block = formats.includes("codeblock");
  const space = atLineEnd && !block ? " " : "";
  if (!custom) return { text: emoji + space };
  if (block || formats.includes("code") || formats.includes("link")) return { text: mentionText(custom) + space };
  return { mention: custom, after: space };
}

// Whether the caret (an offset into the field's text, as the field
// reports it) is at the end of its line, from the lines the field last
// reported: each line's words, a pill as its words (a custom emoji's
// :name: is its length in the field too), a line break as one, and an
// empty line in a block as one, its holder (the zero-width space the
// field keeps there, EditorBlocks). A caret past the text is at its end.
// An empty block line loaded from a draft mid-text has no holder, so
// past one the count may be one out; that costs only the space.
export function caretAtLineEnd(lines: readonly EditorLine[], caret: number): boolean {
  let start = 0;
  for (const line of lines) {
    const words = line.runs.reduce(
      (sum, run) => sum + ("text" in run ? run.text.length : mentionText(run.mention).length),
      0,
    );
    if (words === 0 && line.block !== "paragraph") {
      if (caret <= start + 1) return true;
      start += 2;
      continue;
    }
    const end = start + words;
    if (caret <= end) return caret === end;
    start = end + 1;
  }
  return true;
}
