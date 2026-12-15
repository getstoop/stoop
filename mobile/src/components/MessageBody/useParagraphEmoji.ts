import { useCallback, useMemo } from "react";
import { useEmojiImages } from "../../customEmoji/useEmojiImages";
import { emojiIn, type Line } from "./lines";
import type { EmojiLookup } from "./native";

const NO_EMOJI: EmojiLookup = () => null;

// How each custom emoji in a paragraph is drawn (native.ts), with its
// image asked for: the server's still copy, as its place holds nothing
// else. While the list loads the place is held empty, as on web, so
// nothing moves when the image comes; one the loaded list doesn't have,
// or whose image or whose list wouldn't load, reads as its :name:.
export function useParagraphEmoji(lines: Line[]): EmojiLookup {
  const ids = useMemo(() => emojiIn(lines), [lines]);
  const { index, failed, imageOf } = useEmojiImages(ids);

  const lookup = useCallback<EmojiLookup>(
    (id) => {
      if (!index) return failed ? null : {};
      const emoji = index.get(id);
      const image = emoji && imageOf(emoji);
      return image ? { image } : null;
    },
    [index, failed, imageOf],
  );
  // The list changing is nothing to a paragraph with none.
  return ids.length > 0 ? lookup : NO_EMOJI;
}
