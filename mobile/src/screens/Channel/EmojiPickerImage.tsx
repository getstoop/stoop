import { isAnimated } from "@stoop/core/customEmoji";
import type { CustomEmoji } from "@stoop/gen/stoop/chat/v1/emoji_pb";
import { Image } from "expo-image";
import { useEffect, useLayoutEffect, useRef, useSyncExternalStore } from "react";
import { fileSource } from "../../api/files";
import type { EmojiPlayQueue } from "./emojiPlay";

// A custom emoji in the reaction picker, played when the picker's queue
// says (./emojiPlay): its still until then, and its animated file once
// that has loaded, in the same view, which keeps the still up until the
// new image is drawn. Stopped while off screen. Tracked from layout, so
// no answer from the image comes before the queue knows the cell.
export default function EmojiPickerImage({
  queue,
  cellKey,
  row,
  emoji,
  origin,
  token,
  size,
}: {
  queue: EmojiPlayQueue;
  cellKey: string;
  row: string;
  emoji: CustomEmoji;
  origin: string;
  token: string;
  size: number;
}) {
  const image = useRef<Image>(null);
  const animated = isAnimated(emoji);
  const mode = useSyncExternalStore(queue.subscribe, () => queue.mode(row, emoji.id));

  useLayoutEffect(() => queue.track(cellKey, row, emoji.id, animated), [queue, cellKey, row, emoji.id, animated]);

  // Playing and pausing go through the view's methods, not `autoplay`:
  // expo-image loads its image again on any change of a prop. A call
  // refused because the cell went before it landed needs nothing more.
  useEffect(() => {
    if (mode === "playing") image.current?.startAnimating().catch(() => {});
    if (mode === "paused") image.current?.stopAnimating().catch(() => {});
  }, [mode]);

  const still = fileSource(origin, token, emoji.stillFileId);
  return (
    <Image
      ref={image}
      source={mode === "still" ? still : fileSource(origin, token, emoji.fileId)}
      placeholder={still}
      onLoad={() => {
        queue.answered(cellKey);
        if (mode === "still") return;
        queue.played(emoji.id, true);
        if (mode === "paused") image.current?.stopAnimating().catch(() => {});
      }}
      onError={() => {
        queue.answered(cellKey);
        if (mode !== "still") queue.played(emoji.id, false);
      }}
      style={{ width: size, height: size }}
      contentFit="contain"
      accessibilityElementsHidden
      importantForAccessibility="no"
    />
  );
}
