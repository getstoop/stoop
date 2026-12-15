import { fileUrl } from "../api/files";
import type { CustomEmoji } from "../gen/stoop/chat/v1/emoji_pb";
import { useReducedMotion } from "../hooks/useReducedMotion";

// A custom emoji as an image, named :name: on hover, to a screen reader
// and in copied text. Its box is sized by the stylesheet before the image
// arrives, so nothing moves when it does. Reduced motion shows the first
// frame of an animated one. titled false leaves the hover to a control
// around it (a reaction chip says who reacted).
export function CustomEmojiImage({
  emoji,
  titled = true,
}: {
  emoji: CustomEmoji;
  titled?: boolean;
}) {
  const reduced = useReducedMotion();
  const name = `:${emoji.name}:`;
  return (
    <img
      className="custom-emoji"
      src={fileUrl(reduced ? emoji.stillFileId : emoji.fileId)}
      alt={name}
      title={titled ? name : undefined}
      draggable={false}
    />
  );
}
