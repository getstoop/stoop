import type { CustomEmoji } from "@stoop/gen/stoop/chat/v1/emoji_pb";
import { useCallback, useEffect, useMemo, useSyncExternalStore } from "react";
import { emojiImageFailed, emojiImagesGeneration, loadEmojiImage, subscribeEmojiImages } from "../api/emojiImages";
import { fileUrl } from "../api/files";
import { useCurrentServer } from "../servers";
import { useCustomEmoji } from "./CustomEmojiProvider";

// The current server's custom emoji, with the still images of those
// whose IDs are given asked for (api/emojiImages), for the native views
// that draw them: a message's words and the composer's field. `imageOf`
// is the key an emoji's image is kept under, or null when it would not
// load. A failed image is asked for again when the list next is, which
// follows a reconnect, and by the next view that shows it.
export function useEmojiImages(ids: readonly string[]) {
  const server = useCurrentServer();
  const set = useCustomEmoji(server.id);
  const { index } = set;
  const files = useMemo(() => ids.flatMap((id) => index?.get(id)?.stillFileId ?? []), [ids, index]);
  const broken = useSyncExternalStore(subscribeEmojiImages, () =>
    files.filter((fileId) => emojiImageFailed(fileUrl(server.origin, fileId))).join(" "),
  );
  const generation = useSyncExternalStore(subscribeEmojiImages, emojiImagesGeneration);

  // biome-ignore lint/correctness/useExhaustiveDependencies: forgotten images are asked for again
  useEffect(() => {
    for (const fileId of files) void loadEmojiImage(server.id, server.origin, fileId);
  }, [files, server.id, server.origin, generation]);

  const imageOf = useCallback(
    (emoji: CustomEmoji) =>
      broken.split(" ").includes(emoji.stillFileId) ? null : fileUrl(server.origin, emoji.stillFileId),
    [broken, server.origin],
  );
  return { ...set, imageOf, generation };
}
