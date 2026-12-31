import { reactionCustomEmoji } from "@stoop/core/customEmoji";
import { mentionText } from "@stoop/core/mentions";

// A reaction's emoji as it is said or, without its image, written: the
// emoji itself, a custom one (a token, <%ID:name>) as :name:.
export function reactionName(emoji: string): string {
  const custom = reactionCustomEmoji(emoji);
  return custom ? mentionText(custom) : emoji;
}

// A chip as a screen reader hears it: the emoji and how many.
export function reactionWords(emoji: string, count: number): string {
  return `${reactionName(emoji)} ${count} ${count === 1 ? "reaction" : "reactions"}`;
}
