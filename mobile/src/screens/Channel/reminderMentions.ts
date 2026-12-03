import type { Replace } from "@stoop/core/mentionPicks";
import { mentionText } from "@stoop/core/mentions";

// The reminder form's text field (ReminderForm, docs/architecture/
// messaging.md → Reminders), what is the phone's own of it: the field is
// a plain one-line field holding the words a reader sees, so a pick from
// the list is put in as its @handle or #name. The rules shared with web
// (the opening text, where no list opens) are core/reminderText's, and
// Set's is core/mentions withTypedMentions.

// A pick from the mention list put in the field (core/mentionPicks
// pickReplace): the `count` characters before the caret replaced by the
// mention's words, if any, and `text`. Where a space already follows,
// the pick's own space is left out and the caret goes after the one
// there (as web's form), so the query is over either way and the list
// shuts. The words come back unchanged when the pick names what is
// already typed in full before a space.
export function replaceInField(words: string, caret: number, edit: Replace): { words: string; caret: number } {
  const start = Math.max(0, caret - edit.count);
  const after = words.slice(caret);
  const spaced = edit.text.endsWith(" ") && /^\s/.test(after);
  const text = spaced ? edit.text.slice(0, -1) : edit.text;
  const put = (edit.mention ? mentionText(edit.mention) : "") + text;
  return { words: words.slice(0, start) + put + after, caret: start + put.length + (spaced ? 1 : 0) };
}
