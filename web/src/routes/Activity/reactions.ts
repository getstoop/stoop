import type { ReactionCard } from "../../gen/stoop/chat/v1/activity_pb";
import type { ActivityTarget } from "./cards";

// The Reactions tab's rules that draw nothing and are web's alone: where
// a card opens and which one is open (who it names and which emoji it
// shows are core/reactionCards). The tab keeps no read state: it is a
// list of recent reactions to the reader's messages, not an inbox.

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
