import { parseTokens } from "../../../core/markdown";
import { type MentionRef, mentionText } from "../../../core/mentions";
import {
  newReminderForm,
  type ReminderForm,
  withText,
} from "../../../core/reminderForm";

// What would run on into a handle or a channel's name after it.
const RUNS_ON = /^[a-z0-9_-]/i;

// The form as it opens with the composer's words (/remind and what
// follows, with the composer's mention tokens): its text is what the
// field shows, each mention as its @handle or #name, and those mentions
// are kept as picked, so Set sends them as the tokens they were. A
// mention the composer had right against a word (a pill, then "_ops")
// gets a space after it, or the two would read back as one handle.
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
      shown += mentionText(part.mention);
      const next = parts[i + 1];
      if (next?.type === "text" && RUNS_ON.test(next.text)) shown += " ";
    } else if (part.type === "text") {
      shown += part.text;
    }
  });
  return { form: withText(opened, shown), picked };
}
