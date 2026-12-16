import { isAnimated } from "@stoop/core/customEmoji";
import { useCallback, useEffect, useMemo } from "react";
import { fileUrl } from "../../api/files";
import { loadMovingEmoji } from "../../api/movingEmoji";
import { useEmojiImages } from "../../customEmoji/useEmojiImages";
import { useReduceMotion } from "../../hooks/useReduceMotion";
import { useCurrentServer } from "../../servers";
import { emojiIn, type Line } from "./lines";
import type { EmojiLookup } from "./native";

const NO_EMOJI: EmojiLookup = () => null;

// How each custom emoji in a paragraph is drawn (native.ts), with its
// image asked for: the server's still copy, and an animated one's GIF,
// which plays in its place unless the phone asks for less motion. One
// under a cover has its GIF asked for as it is revealed: until then the
// module is shown no place for it, and lets it go. While the list loads
// the place is held empty, as on web, so nothing moves when the image
// comes; one the loaded list doesn't have, or whose image or whose list
// wouldn't load, reads as its :name:.
export function useParagraphEmoji(lines: Line[], isCovered: (path: string) => boolean): EmojiLookup {
  const ids = useMemo(() => emojiIn(lines), [lines]);
  const { index, failed, imageOf, generation } = useEmojiImages(ids);
  const server = useCurrentServer();
  const reduced = useReduceMotion();
  const animated = useMemo(
    () => (reduced ? [] : ids.flatMap((id) => index?.get(id) ?? []).filter(isAnimated)),
    [reduced, ids, index],
  );

  const playing = useMemo(() => {
    const shown = emojiIn(lines, isCovered);
    return animated.filter((emoji) => shown.includes(emoji.id));
  }, [animated, lines, isCovered]);

  // biome-ignore lint/correctness/useExhaustiveDependencies: a forgotten GIF, and one whose still came after all, is asked for again
  useEffect(() => {
    for (const emoji of playing) void loadMovingEmoji(server.id, server.origin, emoji);
  }, [playing, server.id, server.origin, imageOf, generation]);

  const lookup = useCallback<EmojiLookup>(
    (id) => {
      if (!index) return failed ? null : {};
      const emoji = index.get(id);
      const image = emoji && imageOf(emoji);
      if (!image) return null;
      return animated.includes(emoji) ? { image, moving: fileUrl(server.origin, emoji.fileId) } : { image };
    },
    [index, failed, imageOf, animated, server.origin],
  );
  // The list changing is nothing to a paragraph with none.
  return ids.length > 0 ? lookup : NO_EMOJI;
}
