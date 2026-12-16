import { timestampDate } from "@bufbuild/protobuf/wkt";
import { Link } from "@tanstack/react-router";
import type { CSSProperties } from "react";
import { activityTime } from "../../core/activity";
import { fullDateTime } from "../../core/dates";
import {
  type ActivityCard,
  ActivityCardKind,
  type ActivityItem,
} from "../../gen/stoop/chat/v1/activity_pb";
import { ActivityChip } from "./ActivityChip";
import { CardFace } from "./CardFace";
import { itemTarget, placeTarget, type TabName } from "./cards";
import { ItemText } from "./ItemText";
import { KindGlyph } from "./KindGlyph";

// A card of more than one item: a conversation, a thread, or mentions
// and replies from one person in one channel. Closed, the card shows the
// newest with its chip, its items peeking beneath as layers; opened, the
// layers slide down into a list, newest first (the five the server
// sends), each a link to its message, and under them a link to the
// place itself (activity-stack.css).
export function ActivityStack({
  card,
  tab,
  open,
  openMessageId,
  onOpen,
  expanded,
  onToggle,
}: {
  card: ActivityCard;
  tab: TabName;
  // The card's place is the one open (a conversation, a thread).
  open: boolean;
  // The message last opened from the sidebar, if it is one of these.
  openMessageId: string | undefined;
  onOpen: (opened: ActivityItem | "place") => void;
  // Held by the layout, so a stack stays open when opening one of its
  // items moves the card to Seen.
  expanded: boolean;
  onToggle: () => void;
}) {
  const holdsOpen = card.items.some((i) => i.messageId === openMessageId);
  return (
    <div
      className={`activity-stack ${card.unread ? "unread" : "read"} ${expanded ? "expanded" : ""}`}
      style={{ "--n": card.items.length } as CSSProperties}
    >
      <button
        type="button"
        className={`activity-card activity-stack-head ${open || (holdsOpen && !expanded) ? "open" : ""}`}
        aria-expanded={expanded}
        onClick={onToggle}
      >
        <CardFace
          card={card}
          lineClass="activity-stack-preview"
          chip={<ActivityChip card={card} stacked />}
        />
      </button>
      <ul className="activity-stack-items" inert={!expanded}>
        {card.items.map((item, i) => {
          const when = item.createdAt
            ? timestampDate(item.createdAt)
            : undefined;
          const open = item.messageId === openMessageId;
          return (
            <li key={item.id}>
              <Link
                {...itemTarget(card, item, tab)}
                className={`activity-stack-item ${open ? "open" : ""}`}
                aria-current={open ? "true" : undefined}
                style={{ "--i": i } as CSSProperties}
                onClick={() => onOpen(item)}
              >
                <KindGlyph card={card} item={item} />
                <span className="activity-line">
                  <ItemText item={item} />
                </span>
                <span
                  className="muted small activity-time"
                  title={when ? fullDateTime(when) : ""}
                >
                  {when ? activityTime(when, true) : ""}
                </span>
              </Link>
            </li>
          );
        })}
        <li>
          <Link
            {...placeTarget(card, tab)}
            className="activity-stack-place"
            onClick={() => onOpen("place")}
          >
            {PLACE_LINK[card.kind] ?? "Go to channel"}
          </Link>
        </li>
      </ul>
    </div>
  );
}

const PLACE_LINK: Partial<Record<ActivityCardKind, string>> = {
  [ActivityCardKind.DM]: "Go to direct message",
  [ActivityCardKind.THREAD]: "Go to thread",
};
