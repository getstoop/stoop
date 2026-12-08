import { useEffect, useState } from "react";
import { copyShareLink } from "../../../../api/shareLinks";
import { DotsMenu, type MenuItem } from "../../../../components/DotsMenu";
import {
  CheckIcon,
  LinkIcon,
  PencilIcon,
  PinIcon,
} from "../../../../components/Icons";
import type { Message } from "../../../../gen/stoop/chat/v1/message_pb";

// An event card's toolbar. Its creator, while it is upcoming or live,
// has Edit event as a button, and in the ⋮ menu Edit event, Copy link
// and Cancel event. Whoever moderates has Copy link, Cancel event (while
// it is upcoming or live) and Delete event. Its creator once it has
// ended or been cancelled has Delete event; whoever may report it,
// Report message. Pin sits beside for whoever pins here. With nothing
// but Copy link to offer, that is a button of its own, as before. A card
// takes no reaction, reply, thread or quote.
export function EventActions({
  message,
  link,
  canPin,
  may,
  onTogglePin,
  onEdit,
  onCancel,
  onDelete,
  onReport,
}: {
  message: Message;
  link: string;
  canPin: boolean;
  // core/scheduledEvents eventPermissions.
  may: { edit: boolean; cancel: boolean; delete: boolean };
  onTogglePin: () => void;
  onEdit: () => void;
  onCancel: () => void;
  onDelete: () => void;
  // Only where it may be reported (core/permissions canReportMessage).
  onReport?: () => void;
}) {
  // The tick that stands in for the icon once the link is copied.
  const [copied, setCopied] = useState(false);
  useEffect(() => {
    if (!copied) return;
    const id = setTimeout(() => setCopied(false), 1500);
    return () => clearTimeout(id);
  }, [copied]);

  const items: MenuItem[] = [];
  if (may.edit) items.push({ label: "Edit event", onSelect: onEdit });
  items.push({
    label: "Copy link",
    done: "Copied!",
    onSelect: () => copyShareLink(link),
  });
  if (onReport) items.push({ label: "Report message", onSelect: onReport });
  if (may.cancel)
    items.push({ label: "Cancel event", danger: true, onSelect: onCancel });
  if (may.delete)
    items.push({ label: "Delete event", danger: true, onSelect: onDelete });
  const menu = items.length > 1;

  return (
    <span className="message-actions" data-message={message.id}>
      {may.edit && (
        <button
          type="button"
          className="message-action"
          onClick={onEdit}
          title="Edit event"
          aria-label="Edit event"
        >
          <PencilIcon />
        </button>
      )}
      {!menu && (
        <button
          type="button"
          className="message-action"
          onClick={async () => {
            if (await copyShareLink(link)) setCopied(true);
          }}
          title={copied ? "Copied!" : "Copy link"}
          aria-label={copied ? "Link copied" : "Copy link"}
        >
          {copied ? <CheckIcon /> : <LinkIcon />}
        </button>
      )}
      {canPin && (
        <button
          type="button"
          className={`message-action ${message.pinned ? "on" : ""}`}
          onClick={onTogglePin}
          title={message.pinned ? "Unpin" : "Pin"}
          aria-label={message.pinned ? "Unpin" : "Pin"}
        >
          <PinIcon size={15} filled={message.pinned} />
        </button>
      )}
      {menu && (
        <DotsMenu
          label="More event actions"
          tip="More"
          className="event-more"
          items={items}
        />
      )}
    </span>
  );
}
