import type { ComponentProps } from "react";
import { fileUrl } from "../api/files";
import type { CustomEmoji } from "../gen/stoop/chat/v1/emoji_pb";
import { useReducedMotion } from "../hooks/useReducedMotion";

// A custom emoji as an image, named :name: on hover, to a screen reader
// and in copied text. It carries the editor's mention attributes
// (RichEditor/schema.ts), so a copied message pastes back with its emoji.
// Its box is sized by the stylesheet before the image arrives, so nothing
// moves when it does. Reduced motion shows the first frame of an animated
// one. named false is for where the name is already said beside it or by
// a control around it (a suggestion's row, a reaction chip). titled false
// leaves off the browser's own tip, where a Tooltip shows the name
// (EmojiTip); a Tooltip's handlers come through as the rest.
export function CustomEmojiImage({
  emoji,
  named = true,
  titled = true,
  ...anchor
}: {
  emoji: CustomEmoji;
  named?: boolean;
  titled?: boolean;
} & Omit<ComponentProps<"img">, "className" | "src" | "alt" | "title">) {
  const reduced = useReducedMotion();
  const name = `:${emoji.name}:`;
  return (
    <img
      {...anchor}
      className="custom-emoji"
      src={fileUrl(reduced ? emoji.stillFileId : emoji.fileId)}
      alt={named ? name : ""}
      title={named && titled ? name : undefined}
      draggable={false}
      data-mention-kind="emoji"
      data-mention-id={emoji.id}
      data-mention-handle={emoji.name}
    />
  );
}
