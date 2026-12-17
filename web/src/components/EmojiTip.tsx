import { nameForEmoji } from "../core/shortcodes";
import type { CustomEmoji } from "../gen/stoop/chat/v1/emoji_pb";
import { CustomEmojiImage } from "./CustomEmojiImage";
import { Tooltip } from "./Tooltip";

// An emoji in a message, which on hover shows itself large over its
// :name:. A standard emoji is its glyph; one the name list doesn't have
// gets no tip. The name is not given as a description: a screen reader
// already says the glyph, and an image's alt is its name.
export function EmojiTip({ emoji }: { emoji: string | CustomEmoji }) {
  if (typeof emoji === "string") {
    const name = nameForEmoji(emoji);
    return (
      <Tooltip
        text={name && `:${name}:`}
        figure={<span className="emoji-tip-figure">{emoji}</span>}
        describes={false}
      >
        <span className="emoji">{emoji}</span>
      </Tooltip>
    );
  }
  return (
    <Tooltip
      text={`:${emoji.name}:`}
      figure={
        <span className="emoji-tip-figure">
          <CustomEmojiImage emoji={emoji} named={false} />
        </span>
      }
      describes={false}
    >
      <CustomEmojiImage emoji={emoji} titled={false} />
    </Tooltip>
  );
}
