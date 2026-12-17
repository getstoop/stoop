import { useReactionCards } from "../../api/queries";
import { ReactionCard } from "./ReactionCard";
import { isOpenReaction } from "./reactions";

// The Reactions tab: one card per message of the reader's that others
// reacted to, newest reaction first, as the server sends them. No
// sections, no read state, nothing to mark.
export function ReactionList({
  channelId,
  messageId,
  onOpen,
}: {
  // The channel open now and the message last opened from the sidebar.
  channelId: string | undefined;
  messageId: string | undefined;
  onOpen: (messageId: string) => void;
}) {
  const { data: cards } = useReactionCards();
  if (!cards) return null;
  if (cards.length === 0) {
    return (
      <p className="muted activity-caught-up">
        No reactions to your messages in the last 30 days.
      </p>
    );
  }
  return (
    <ul className="activity-cards activity-reactions">
      {cards.map((card) => (
        <li key={card.messageId}>
          <ReactionCard
            card={card}
            open={isOpenReaction(card, { channelId, messageId })}
            onOpen={() => onOpen(card.messageId)}
          />
        </li>
      ))}
    </ul>
  );
}
