import { useCustomEmojiSet } from "../api/customEmoji";
import { usePeople } from "../api/dms";
import { emojiName } from "../api/emoji";
import { useMe } from "../api/queries";
import { toggleReaction } from "../api/reactions";
import { reactionCustomEmoji, shownReactions } from "../core/customEmoji";
import { mentionText } from "../core/mentions";
import { nameForEmoji } from "../core/shortcodes";
import type { Message } from "../gen/stoop/chat/v1/message_pb";
import { CustomEmojiImage } from "./CustomEmojiImage";
import { Tooltip } from "./Tooltip";

// How many reactors a chip's tooltip names before "and N others".
const TIP_NAMES = 10;

// The row of reaction chips under a message: "👍 3", highlighted when the
// viewer is among the reactors. Its tooltip shows the emoji large over
// its :name: and who reacted, the first ten by name; the chip's label
// names them all. It opens below the chip, off the message, and above
// only when below would run out of the message list. Clicking toggles the
// viewer's own reaction (optimistically). A custom emoji's chip shows its
// image and reads as :name:; one the server no longer has is left out
// (core/customEmoji shownReactions).
export function ReactionBar({
  message,
  spaceId,
}: {
  message: Message;
  spaceId: string;
}) {
  const { data: me } = useMe();
  const members = usePeople(spaceId, message.channelId);
  const customEmoji = useCustomEmojiSet();
  const reactions = shownReactions(message.reactions, customEmoji.index);
  if (reactions.length === 0) return null;

  const nameOf = (id: string) => {
    const member = members?.find((candidate) => candidate.userId === id);
    return member ? member.displayName || member.username : "someone";
  };

  return (
    <div className="reaction-bar">
      {reactions.map((reaction) => {
        const mine = !!me && reaction.userIds.includes(me.id);
        const names = reaction.userIds.map(nameOf);
        const custom = reactionCustomEmoji(reaction.emoji);
        const image = custom && customEmoji.index?.get(custom.id);
        const label = custom ? mentionText(custom) : reaction.emoji;
        const code = custom ? undefined : nameForEmoji(reaction.emoji);
        const tipName = custom
          ? label
          : code
            ? `:${code}:`
            : emojiName(reaction.emoji);
        const shown = names.slice(0, TIP_NAMES);
        const others = names.length - shown.length;
        if (others > 0) {
          shown.push(others === 1 ? "1 other" : `${others} others`);
        }
        return (
          <Tooltip
            key={reaction.emoji}
            text={tipName}
            detail={`${listNames(shown)} reacted`}
            figure={
              <span className="emoji-tip-figure">
                {image ? (
                  <CustomEmojiImage emoji={image} named={false} />
                ) : custom ? null : (
                  reaction.emoji
                )}
              </span>
            }
            describes={false}
            side="bottom"
            inScroller
          >
            <button
              type="button"
              className={`reaction-chip${mine ? " mine" : ""}`}
              aria-label={`${label} ${reaction.userIds.length}, ${listNames(names)}`}
              aria-pressed={mine}
              onClick={() =>
                me && toggleReaction(message, reaction.emoji, me.id)
              }
            >
              {/* While the list loads the image's place is held empty; a
                list that failed to load leaves the name. */}
              <span className="reaction-emoji" aria-hidden="true">
                {!custom ? (
                  reaction.emoji
                ) : image ? (
                  <CustomEmojiImage emoji={image} named={false} />
                ) : customEmoji.failed ? (
                  label
                ) : (
                  <span className="custom-emoji" />
                )}
              </span>
              <span className="reaction-count">{reaction.userIds.length}</span>
            </button>
          </Tooltip>
        );
      })}
    </div>
  );
}

function listNames(names: string[]): string {
  if (names.length <= 1) return names[0] ?? "";
  if (names.length === 2) return `${names[0]} and ${names[1]}`;
  return `${names.slice(0, -1).join(", ")}, and ${names[names.length - 1]}`;
}
