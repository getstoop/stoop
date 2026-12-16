import { Link } from "@tanstack/react-router";
import {
  ActivityCardKind,
  type ActivityCard as Card,
} from "../../gen/stoop/chat/v1/activity_pb";
import { CardFace } from "./CardFace";
import { cardTarget, type TabName } from "./cards";

// A card that opens by itself: a thread, or a single mention. A new
// thread says how many replies are new: in the badges' red with an @ when
// one names you (or replies to you), neutral otherwise.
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
  const counted =
    card.unread && card.newCount > 0 && card.kind === ActivityCardKind.THREAD;
  return (
    <Link
      {...cardTarget(card, tab)}
      className={`activity-card ${card.unread ? "unread" : "read"} ${open ? "open" : ""}`}
      aria-current={open ? "true" : undefined}
      onClick={onOpen}
    >
      <CardFace
        card={card}
        chip={
          counted && (
            <span className={`activity-new ${card.atYou ? "at-you" : ""}`}>
              {card.atYou && (
                <>
                  @<span className="activity-new-dot">·</span>
                </>
              )}
              {card.newCount} new
            </span>
          )
        }
      />
    </Link>
  );
}
