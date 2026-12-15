import { useMemo } from "react";
import { useEmojiImages } from "../../customEmoji/useEmojiImages";

// The server's custom emoji as the composer's field draws them
// (RichEditorProps.emoji: each one's image key, "" for one whose image
// would not load, null while the list is unknown), with the images of
// those it holds (`held`, from fieldEmoji's emojiInLines) asked for.
export function useFieldEmoji(held: string): Record<string, string> | null {
  const ids = useMemo(() => (held ? held.split(" ") : []), [held]);
  const { list, index, imageOf } = useEmojiImages(ids);
  return useMemo(
    () => (index ? Object.fromEntries(list.map((emoji) => [emoji.id, imageOf(emoji) ?? ""])) : null),
    [list, index, imageOf],
  );
}
