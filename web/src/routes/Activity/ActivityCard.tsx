import { Link } from "@tanstack/react-router";
import type { ActivityCard as Card } from "../../gen/stoop/chat/v1/activity_pb";
import { ActivityChip } from "./ActivityChip";
import { CardFace } from "./CardFace";
import { cardTarget, type TabName } from "./cards";

// A card of one item, which opens by itself: a conversation at its first
// unread message, a thread at its root, a mention at its message.
export function ActivityCard({
  card,
  tab,
  open,
  onOpen,
}: {
  card: Card;
  tab: TabName;
  open: boolean;
  onOpen: () => void;
}) {
  return (
    <Link
      {...cardTarget(card, tab)}
      className={`activity-card ${card.unread ? "unread" : "read"} ${open ? "open" : ""}`}
      aria-current={open ? "true" : undefined}
      onClick={onOpen}
    >
      <CardFace card={card} chip={<ActivityChip card={card} />} />
    </Link>
  );
}
