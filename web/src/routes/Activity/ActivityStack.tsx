import { timestampDate } from "@bufbuild/protobuf/wkt";
import { Link } from "@tanstack/react-router";
import { type CSSProperties, useState } from "react";
import { ChevronIcon } from "../../components/Icons";
import { activityTime } from "../../core/activity";
import { fullDateTime } from "../../core/dates";
import type {
  ActivityCard,
  ActivityItem,
} from "../../gen/stoop/chat/v1/activity_pb";
import { CardFace } from "./CardFace";
import { itemTarget, type TabName } from "./cards";
import { ItemText } from "./ItemText";
import { KindGlyph } from "./KindGlyph";

// Two or more mentions and replies from one person in one channel. Closed,
// the card shows the newest with a count, its items peeking beneath as
// layers; opened, the layers slide down into a list, newest first, each a
// link to the channel at that message (activity.css → The stack).
export function ActivityStack({
  card,
  tab,
  openMessageId,
  onOpen,
}: {
  card: ActivityCard;
  tab: TabName;
  // The message last opened from the sidebar, if it is one of these.
  openMessageId: string | undefined;
  onOpen: (item: ActivityItem) => void;
}) {
  const [expanded, setExpanded] = useState(false);
  const holdsOpen = card.items.some((i) => i.messageId === openMessageId);
  return (
    <div
      className={`activity-stack ${card.unread ? "unread" : "read"} ${expanded ? "expanded" : ""}`}
      style={{ "--n": card.items.length } as CSSProperties}
    >
      <button
        type="button"
        className={`activity-card activity-stack-head ${holdsOpen && !expanded ? "open" : ""}`}
        aria-expanded={expanded}
        onClick={() => setExpanded((e) => !e)}
      >
        <CardFace
          card={card}
          lineClass="activity-stack-preview"
          chip={
            <span className="activity-stack-chip">
              {card.itemCount}
              <ChevronIcon />
            </span>
          }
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
      </ul>
    </div>
  );
}
