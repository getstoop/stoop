import type { EditorState, Transaction } from "prosemirror-state";
import { reactionCustomEmoji } from "../../core/customEmoji";
import { mentionText } from "../../core/mentions";
import { schema } from "./schema";

// An emoji picked from the picker (a character, or a custom one's
// token) put over the selection. Where nothing follows on its line a
// space goes after it, as a pick from the :name: list leaves one; a
// paragraph is one line (Shift+Enter starts another). A custom one goes
// in as its image, taking the formatting around it (so in code the
// mentions plugin makes it its words). A code block holds only text and
// is taken as typed: a custom one goes in as :name:, and no space is
// added there.
export function insertEmoji(state: EditorState, emoji: string): Transaction {
  const { $from, $to } = state.selection;
  const custom = reactionCustomEmoji(emoji);
  const code = $from.parent.type.spec.code;
  const tr = state.tr;
  if (custom && !code) {
    tr.replaceSelectionWith(schema.nodes.mention.create({ ...custom }));
  } else {
    tr.insertText(custom ? mentionText(custom) : emoji);
  }
  if (!code && $to.parentOffset === $to.parent.content.size) {
    tr.insertText(" ");
  }
  return tr;
}
