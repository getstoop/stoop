import { parseTokens } from "../../../core/markdown";
import { type MentionRef, tokensAsText } from "../../../core/mentions";
import {
  newReminderForm,
  type ReminderForm,
  withText,
} from "../../../core/reminderForm";

// The form as it opens with the composer's words (/remind and what
// follows, with the composer's mention tokens): its text is what the
// field shows, each mention as its @handle or #name, and those mentions
// are kept as picked, so Set sends them as the tokens they were.
export function openingForm(text: string): {
  form: ReminderForm;
  picked: MentionRef[];
} {
  const opened = newReminderForm(text);
  return {
    form: withText(opened, tokensAsText(opened.text)),
    picked: parseTokens(opened.text).flatMap((part) =>
      part.type === "mention" ? [part.mention] : [],
    ),
  };
}
