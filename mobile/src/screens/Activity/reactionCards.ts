import { timestampDate } from "@bufbuild/protobuf/wkt";
import { activityTime } from "@stoop/core/activity";
import type { ReactionCard } from "@stoop/gen/stoop/chat/v1/activity_pb";
import type { Reaction } from "@stoop/gen/stoop/chat/v1/reaction_pb";
import { reactionWords } from "../Channel/reactionWords";
import type { Target } from "./cards";

// The Reactions tab's rules that draw nothing and are the phone's alone
// (who a card names and which emoji it shows are core/reactionCards):
// where a card opens and what its lines say.

// Where a card opens: at the reader's message, in its thread when it is
// a reply in one, as a mention's card does.
export function reactionTarget(card: ReactionCard): Target {
  const { spaceId, channelId, messageId } = card;
  return card.threadRootId
    ? { kind: "thread", spaceId, channelId, rootId: card.threadRootId, messageId }
    : { kind: "channel", spaceId, channelId, messageId };
}

// A card's place: its channel and space, a thread reply's too, the
// names as "…" and nothing while not known; a conversation's says only
// that it is one, the card's title naming who.
export function reactionPlace(card: ReactionCard, channelName?: string, spaceName?: string): string {
  if (!card.spaceId) return "Direct message";
  return `${channelName ? `#${channelName}` : "…"}${spaceName ? ` · ${spaceName}` : ""}`;
}

// When the newest reaction was added, as the other cards say theirs.
export function reactionTime(card: ReactionCard): string {
  return card.latestAt ? activityTime(timestampDate(card.latestAt), true) : "";
}

// A card as a screen reader hears it: what it is, who reacted, where,
// each emoji it shows with its count as a message's chips are said,
// when, then the message.
export function reactionLabel(card: ReactionCard, who: string, place: string, shown: Reaction[]): string {
  const chips = shown.map((reaction) => reactionWords(reaction.emoji, reaction.userIds.length)).join(", ");
  return (
    ["Reaction", who, place, chips, reactionTime(card)].filter(Boolean).join(", ") +
    (card.preview ? `: ${card.preview}` : "")
  );
}
