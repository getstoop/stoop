import { useEffect, useRef, useState } from "react";
import { fileUrl } from "../../api/files";
import { isAnimated } from "../../core/customEmoji";
import type { CustomEmoji } from "../../gen/stoop/chat/v1/emoji_pb";
import type { EmojiLoader } from "./emojiLoader";

// A custom emoji in the grid: its place held empty until the loader asks
// for its still, then the still, then the animation once the loader has
// it, or at once when pointed at or focused. With motion reduced (still)
// it never plays. Once playing it keeps playing, on screen or off: the
// browser draws nothing it does not show. An animation that fails to
// load gives way to the still for good.
export function CustomOption({
  emoji,
  loader,
  still,
  onPick,
}: {
  emoji: CustomEmoji;
  loader: EmojiLoader;
  still: boolean;
  onPick: () => void;
}) {
  const ref = useRef<HTMLButtonElement>(null);
  const [shown, setShown] = useState(false);
  const [playing, setPlaying] = useState(false);
  const [broken, setBroken] = useState(false);
  const moving = playing && !broken;
  const animated = !still && isAnimated(emoji);
  useEffect(() => {
    const element = ref.current;
    if (!element) return;
    return loader.track(
      element,
      animated ? fileUrl(emoji.fileId) : null,
      () => setShown(true),
      () => setPlaying(true),
    );
  }, [loader, animated, emoji.fileId]);
  const playNow = () => {
    if (ref.current) loader.playNow(ref.current);
  };
  const answered = () => {
    if (ref.current) loader.answered(ref.current);
  };
  const failed = () => {
    if (moving) setBroken(true);
    else answered();
  };
  const name = `:${emoji.name}:`;
  return (
    <button
      ref={ref}
      type="button"
      className="emoji-option"
      title={name}
      aria-label={name}
      onClick={onPick}
      onPointerEnter={playNow}
      onFocus={playNow}
    >
      {shown || playing ? (
        <img
          className="custom-emoji"
          src={fileUrl(moving ? emoji.fileId : emoji.stillFileId)}
          alt=""
          onLoad={answered}
          onError={failed}
        />
      ) : (
        <span className="custom-emoji" />
      )}
    </button>
  );
}
