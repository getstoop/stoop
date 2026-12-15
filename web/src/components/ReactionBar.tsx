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
    const m = members?.find((x) => x.userId === id);
    return m ? m.displayName || m.username : "someone";
  };

  return (
    <div className="reaction-bar">
      {reactions.map((r) => {
        const mine = !!me && r.userIds.includes(me.id);
        const names = r.userIds.map(nameOf);
        const custom = reactionCustomEmoji(r.emoji);
        const image = custom && customEmoji.index?.get(custom.id);
        const label = custom ? mentionText(custom) : r.emoji;
        return (
          <button
            key={r.emoji}
            type="button"
            className={`reaction-chip${mine ? " mine" : ""}`}
            title={`${listNames(names)} reacted with ${custom ? label : emojiName(r.emoji)}`}
            aria-label={`${label} ${r.userIds.length}, ${listNames(names)}`}
            aria-pressed={mine}
            onClick={() => me && toggleReaction(message, r.emoji, me.id)}
          >
            {/* While the list loads the image's place is held empty; a
                list that failed to load leaves the name. */}
            <span className="reaction-emoji" aria-hidden="true">
              {!custom ? (
                r.emoji
              ) : image ? (
                <CustomEmojiImage emoji={image} titled={false} />
              ) : customEmoji.failed ? (
                label
              ) : (
                <span className="custom-emoji" />
              )}
            </span>
            <span className="reaction-count">{r.userIds.length}</span>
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
