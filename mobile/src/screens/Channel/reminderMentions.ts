import { parseTokens } from "@stoop/core/markdown";
import type { Replace } from "@stoop/core/mentionPicks";
import { type MentionRef, mentionText } from "@stoop/core/mentions";
import { newReminderForm, type ReminderForm, withText } from "@stoop/core/reminderForm";

// The reminder form's text field and its mentions (ReminderForm,
// docs/architecture/messaging.md → Reminders), what is the phone's own
// of it. The field is a plain one-line field, so it holds the words a
// reader sees: a mention is its @handle or #name there, never a raw
// token. The mentions picked from the list are kept beside the words,
// and as Set is pressed core's withTypedMentions (the rule web's form
// and the composer use) makes each handle typed in full its token, the
// latest pick of it first.

// What would run on into a handle or a channel's name after it.
const RUNS_ON = /^[a-z0-9_-]/i;

// The form as it opens with a text that may hold tokens (web's
// openingForm): cut to the limit by shown length, each token as its
// words, and the mentions it held kept as picked. A mention right
// against a word (a pill, then "_ops") gets a space after it, or the two
// would read back as one longer handle.
export function openingForm(text: string): { form: ReminderForm; picked: MentionRef[] } {
  const opened = newReminderForm(text);
  const parts = parseTokens(opened.text);
  const picked: MentionRef[] = [];
  let shown = "";
  parts.forEach((part, index) => {
    if (part.type === "mention") {
      picked.push(part.mention);
      shown += mentionText(part.mention);
      const next = parts[index + 1];
      if (next?.type === "text" && RUNS_ON.test(next.text)) shown += " ";
    } else if (part.type === "text") {
      shown += part.text;
    }
  });
  return { form: withText(opened, shown), picked };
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

// Whether the caret, at the end of `before`, is in code or a spoiler
// still open (web's markup.ts): the server saves a token there as text
// that names nobody, so no list is offered there. A "\\" escapes the
// next character, and nothing in code is a marker.
export function insideCodeOrSpoiler(before: string): boolean {
  let code = false;
  let spoiler = false;
  for (let index = 0; index < before.length; index++) {
    const char = before[index];
    if (!code && char === "\\") {
      index++;
    } else if (char === "`") {
      code = !code;
    } else if (!code && char === "|" && before[index + 1] === "|") {
      spoiler = !spoiler;
      index++;
    }
  }
  return code || spoiler;
}
