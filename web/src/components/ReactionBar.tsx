import { useCustomEmojiSet } from "../api/customEmoji";
import { usePeople } from "../api/dms";
import { emojiName } from "../api/emoji";
import { useMe } from "../api/queries";
import { toggleReaction } from "../api/reactions";
import { reactionCustomEmoji, shownReactions } from "../core/customEmoji";
import { mentionText } from "../core/mentions";
import type { Message } from "../gen/stoop/chat/v1/message_pb";
import { CustomEmojiImage } from "./CustomEmojiImage";

// The row of reaction chips under a message: "👍 3", highlighted when the
// viewer is among the reactors, tooltip naming them. Clicking toggles the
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
        return (
          <button
            key={reaction.emoji}
            type="button"
            className={`reaction-chip${mine ? " mine" : ""}`}
            title={`${listNames(names)} reacted with ${custom ? label : emojiName(reaction.emoji)}`}
            aria-label={`${label} ${reaction.userIds.length}, ${listNames(names)}`}
            aria-pressed={mine}
            onClick={() => me && toggleReaction(message, reaction.emoji, me.id)}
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
