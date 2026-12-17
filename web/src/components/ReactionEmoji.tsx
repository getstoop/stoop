import type { CustomEmojiSet } from "../api/customEmoji";
import { reactionCustomEmoji } from "../core/customEmoji";
import { mentionText } from "../core/mentions";
import { CustomEmojiImage } from "./CustomEmojiImage";

// A reaction's emoji as a chip draws it: the Unicode emoji, or a custom
// one's image. While the list loads the image's place is held empty; a
// list that failed to load leaves the name. named as CustomEmojiImage's.
export function ReactionEmoji({
  emoji,
  customEmoji,
  named = false,
}: {
  emoji: string;
  customEmoji: CustomEmojiSet;
  named?: boolean;
}) {
  const custom = reactionCustomEmoji(emoji);
  if (!custom) return <>{emoji}</>;
  const image = customEmoji.index?.get(custom.id);
  if (image) return <CustomEmojiImage emoji={image} named={named} />;
  if (customEmoji.failed) return <>{mentionText(custom)}</>;
  return <span className="custom-emoji" />;
}
