import type { EditorState, Transaction } from "prosemirror-state";
import { reactionCustomEmoji } from "../../core/customEmoji";
import { mentionText } from "../../core/mentions";
import { schema } from "./schema";

// An emoji picked from the picker (a character, or a custom one's
// token) put over the selection, with a space after it where nothing
// follows on the line, as a pick from the :name: list leaves one. A
// custom one goes in as its image, taking the formatting around it (so
// in code the mentions plugin makes it its words); in a code block,
// which holds only text, it is :name:.
export function insertEmoji(state: EditorState, emoji: string): Transaction {
  const { $from, $to } = state.selection;
  const custom = reactionCustomEmoji(emoji);
  const tr = state.tr;
  if (custom && !$from.parent.type.spec.code) {
    tr.replaceSelectionWith(schema.nodes.mention.create({ ...custom }));
  } else {
    tr.insertText(custom ? mentionText(custom) : emoji);
  }
  if ($to.parentOffset === $to.parent.content.size) tr.insertText(" ");
  return tr;
}
