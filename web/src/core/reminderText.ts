import { parseTokens } from "./markdown";
import { type MentionRef, mentionText } from "./mentions";
import { newReminderForm, type ReminderForm, withText } from "./reminderForm";

// The reminder form's text field, as both apps hold it
// (docs/architecture/messaging.md → Reminders): the form as it opens
// with the composer's words, and where no mention list is offered. The
// field and its list are each app's own.

// What, right before a mention, would keep its @ or # from starting one.
const RUNS_INTO = /[a-z0-9_@#&/]$/i;

// What would run on into a handle or a channel's name after it, or keep
// a mention right after it from reading as one.
const RUNS_ON = /^[a-z0-9_@#-]/i;

// The form as it opens with the composer's words (/remind and what
// follows, with the composer's mention tokens): its text is what the
// field shows, each mention as its @handle or #name, and those mentions
// are kept as picked, so Set sends them as the tokens they were. A
// mention the composer had right against a word or another mention (a
// pill, then "_ops" or a second pill, or "Call" then a pill) gets a space
// between them, or they would read back as one handle or lose one.
export function openingForm(text: string): {
  form: ReminderForm;
  picked: MentionRef[];
} {
  const opened = newReminderForm(text);
  const parts = parseTokens(opened.text);
  const picked: MentionRef[] = [];
  let shown = "";
  parts.forEach((part, i) => {
    if (part.type === "mention") {
      picked.push(part.mention);
      if (RUNS_INTO.test(shown)) shown += " ";
      shown += mentionText(part.mention);
      const next = parts[i + 1];
      if (
        next?.type === "mention" ||
        (next?.type === "text" && RUNS_ON.test(next.text))
      ) {
        shown += " ";
      }
    } else if (part.type === "text") {
      shown += part.text;
    }
  });
  return { form: withText(opened, shown), picked };
}

// The server reads a reminder's tokens through a message's Markdown, so
// one in `code` or a ||spoiler|| is saved as text and names nobody
// (docs/architecture/messaging.md → Mentions). Whether the caret, at the
// end of before, is in code or a spoiler that is still open: a "\"
// escapes the next character, nothing in code is a marker, and "||"
// opens nothing with whitespace after it and closes nothing with
// whitespace before it.
export function insideCodeOrSpoiler(before: string): boolean {
  let code = false;
  let spoiler = false;
  for (let i = 0; i < before.length; i++) {
    const char = before[i];
    if (!code && char === "\\") {
      i++;
    } else if (char === "`") {
      code = !code;
    } else if (!code && char === "|" && before[i + 1] === "|") {
      // An opener needs something other than whitespace after it, and a
      // closer something other than whitespace before it, as the
      // server's parser has them (matchDelimited, findCloser).
      const next = spoiler ? before[i - 1] : before[i + 2];
      if (next !== undefined && !/\s/.test(next)) spoiler = !spoiler;
      i++;
    }
  }
  return code || spoiler;
}
