import { parseTokens } from "@stoop/core/markdown";
import type { Replace } from "@stoop/core/mentionPicks";
import { type MentionRef, mentionText, tokensAsText } from "@stoop/core/mentions";
import { newReminderForm, type ReminderForm, withText } from "@stoop/core/reminderForm";

// The reminder form's text field and its mentions (ReminderForm,
// docs/architecture/messaging.md → Reminders), what is the phone's own
// of it. The field is a plain one-line field, so it holds the words a
// reader sees: a mention is its @handle or #name there, never a raw
// token. The mentions picked from the list are kept beside the words,
// and as Set is pressed core's withTypedMentions (the rule web's form
// and the composer use) makes each handle typed in full its token, the
// latest pick of it first.

// The form as it opens with a text that may hold tokens (web's
// openingForm): cut to the limit by shown length, each token as its
// words, and the mentions it held kept as picked.
export function openingForm(text: string): { form: ReminderForm; picked: MentionRef[] } {
  const opened = newReminderForm(text);
  return {
    form: withText(opened, tokensAsText(opened.text)),
    picked: parseTokens(opened.text).flatMap((part) => (part.type === "mention" ? [part.mention] : [])),
  };
}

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

// Whether the caret is after an unclosed ` or || on the line: the server
// saves a token there as text that names nobody, so no list is offered
// there, as on web.
export const insideCodeOrSpoiler = (before: string): boolean =>
  before.split("`").length % 2 === 0 || before.split("||").length % 2 === 0;
