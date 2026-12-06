import { useEffect, useState } from "react";
import { copyShareLink } from "../../../../api/shareLinks";
import {
  CheckIcon,
  FlagIcon,
  LinkIcon,
  PinIcon,
  TrashIcon,
} from "../../../../components/Icons";
import type { Message } from "../../../../gen/stoop/chat/v1/message_pb";

// A poll's toolbar: Copy link for everyone, Pin for whoever pins here,
// Report for whoever may report it, Delete for its author and moderators.
// Nothing else a message offers: a poll takes no reaction, reply, thread,
// quote or edit.
export function PollActions({
  message,
  link,
  canPin,
  canDelete,
  onTogglePin,
  onDelete,
  onReport,
}: {
  message: Message;
  link: string;
  canPin: boolean;
  canDelete: boolean;
  onTogglePin: () => void;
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

  return (
    <span className="message-actions" data-message={message.id}>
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
      {onReport && (
        <button
          type="button"
          className="message-action"
          onClick={onReport}
          title="Report poll"
          aria-label="Report poll"
        >
          <FlagIcon />
        </button>
      )}
      {canDelete && (
        <button
          type="button"
          className="message-action danger"
          onClick={onDelete}
          title="Delete poll"
          aria-label="Delete poll"
        >
          <TrashIcon />
        </button>
      )}
    </span>
  );
}
