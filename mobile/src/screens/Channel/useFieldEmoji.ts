import { useMemo } from "react";
import { useEmojiImages } from "../../customEmoji/useEmojiImages";

// The server's custom emoji as the composer's field draws them
// (RichEditorProps.emoji: each one's image key, "" for one whose image
// would not load, null while the list is unknown; and emojiFailed: the
// list could not be loaded, so each is drawn as its :name:, as a message
// reads it, until it is), with the images of those it holds (`held`,
// from fieldEmoji's emojiInLines) asked for.
export function useFieldEmoji(held: string) {
  const ids = useMemo(() => (held ? held.split(" ") : []), [held]);
  const { list, index, failed, imageOf } = useEmojiImages(ids);
  const emoji = useMemo(
    () => (index ? Object.fromEntries(list.map((each) => [each.id, imageOf(each) ?? ""])) : null),
    [list, index, imageOf],
  );
  return { emoji, emojiFailed: failed };
}
