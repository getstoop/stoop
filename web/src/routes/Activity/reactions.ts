import { personName } from "../../core/dms";
import type { ReactionCard } from "../../gen/stoop/chat/v1/activity_pb";
import type { MessageAuthor } from "../../gen/stoop/chat/v1/message_pb";
import type { Reaction } from "../../gen/stoop/chat/v1/reaction_pb";
import type { ActivityTarget } from "./cards";

// The Reactions tab's rules that draw nothing: who a card names, which
// emoji it shows and where it opens. The tab keeps no read state: it is
// a list of recent reactions to the reader's messages, not an inbox.

// How many emoji a card shows before "+N".
export const REACTION_CHIPS = 6;

// Who reacted, as a group conversation is titled (core/dms dmTitle):
// "Rosa", "Rosa and Theo", "Rosa, Theo and Dev", "Rosa, Theo and 12
// others". The server sends the newest three reactors and how many
// there are. Split so the card can cut the names short and never the
// count: `names` is everyone named, `others` " and 12 others" or "".
export function reactorsLine(
  reactors: MessageAuthor[],
  count: number,
): { names: string; others: string } {
  const names = reactors.slice(0, 2).map((p) => personName(p) || "Someone");
  if (names.length === 0) return { names: "Someone", others: "" };
  const rest = Math.max(count, names.length) - names.length;
  if (rest === 0) return { names: names.join(" and "), others: "" };
  if (rest === 1 && reactors[2]) {
    return {
      names: `${names.join(", ")} and ${personName(reactors[2]) || "Someone"}`,
      others: "",
    };
  }
  return {
    names: names.join(", "),
    others: ` and ${rest === 1 ? "1 other" : `${rest} others`}`,
  };
}

// The chips a card shows: the first six emoji (the server sends the
// most used first) and how many more kinds there are, for the "+N" chip.
export function reactionChips(reactions: Reaction[]): {
  shown: Reaction[];
  more: number;
} {
  return {
    shown: reactions.slice(0, REACTION_CHIPS),
    more: Math.max(0, reactions.length - REACTION_CHIPS),
  };
}

// Where a card opens: at the reader's message, in its thread when it is
// a reply in one, as a mention card does. The Activity layout stays.
export function reactionTarget(card: ReactionCard): ActivityTarget {
  const search = {
    tab: "reactions" as const,
    ...(card.threadRootId ? { t: card.threadRootId } : {}),
    m: card.messageId,
  };
  return card.spaceId
    ? {
        to: "/activity/s/$spaceId/c/$channelId",
        params: { spaceId: card.spaceId, channelId: card.channelId },
        search,
      }
    : {
        to: "/activity/dm/$channelId",
        params: { channelId: card.channelId },
        search,
      };
}

// Whether a card is the one open: its message is the one last opened
// from the sidebar, and its channel is the one showing.
export const isOpenReaction = (
  card: ReactionCard,
  open: { channelId?: string; messageId?: string },
) => card.channelId === open.channelId && card.messageId === open.messageId;
