import { useCallback, useEffect, useMemo, useSyncExternalStore } from "react";
import { emojiImageFailed, emojiImagesGeneration, loadEmojiImage, subscribeEmojiImages } from "../../api/emojiImages";
import { fileUrl } from "../../api/files";
import { useCustomEmoji } from "../../customEmoji/CustomEmojiProvider";
import { useCurrentServer } from "../../servers";
import { emojiIn, type Line } from "./lines";
import type { EmojiLookup } from "./native";

const NO_EMOJI: EmojiLookup = () => null;

// How each custom emoji in a paragraph is drawn (native.ts), with its
// image asked for: the server's still copy, as its place holds nothing
// else. While the list loads the place is held empty, as on web, so
// nothing moves when the image comes; one the loaded list doesn't have,
// or whose image or whose list wouldn't load, reads as its :name:. A
// failed image is asked for again when the list next is, which follows a
// reconnect, and by the next paragraph that shows it.
export function useParagraphEmoji(lines: Line[]): EmojiLookup {
  const server = useCurrentServer();
  const { index, failed } = useCustomEmoji(server.id);
  const ids = useMemo(() => emojiIn(lines), [lines]);
  const files = useMemo(() => ids.flatMap((id) => index?.get(id)?.stillFileId ?? []), [ids, index]);
  const broken = useSyncExternalStore(subscribeEmojiImages, () =>
    files.filter((fileId) => emojiImageFailed(fileUrl(server.origin, fileId))).join(" "),
  );
  const generation = useSyncExternalStore(subscribeEmojiImages, emojiImagesGeneration);

  // biome-ignore lint/correctness/useExhaustiveDependencies: forgotten images are asked for again
  useEffect(() => {
    for (const fileId of files) void loadEmojiImage(server.id, server.origin, fileId);
  }, [files, server.id, server.origin, generation]);

  const lookup = useCallback<EmojiLookup>(
    (id) => {
      if (!index) return failed ? null : {};
      const emoji = index.get(id);
      if (!emoji || broken.split(" ").includes(emoji.stillFileId)) return null;
      return { image: fileUrl(server.origin, emoji.stillFileId) };
    },
    [index, failed, broken, server.origin],
  );
  // The list changing is nothing to a paragraph with none.
  return ids.length > 0 ? lookup : NO_EMOJI;
}
