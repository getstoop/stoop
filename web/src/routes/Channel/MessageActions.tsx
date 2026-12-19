import { useEffect, useState } from "react";
import { copyShareLink } from "../../api/shareLinks";
import {
  FlagIcon,
  LinkIcon,
  PencilIcon,
  PinIcon,
  TrashIcon,
} from "../../components/Icons";
import type { Message } from "../../gen/stoop/chat/v1/message_pb";

export function MessageActions({
  message,
  link,
  mine,
  readOnly = false,
  canDelete,
  canPin,
  onReply,
  onEdit,
  onDelete,
  onReact,
  onTogglePin,
  onThread,
  onReport,
}: {
  message: Message;
  // The message's permalink, ready to copy.
  link: string;
  mine: boolean;
  // The conversation takes no writes: no reacting, replying or editing.
  readOnly?: boolean;
  canDelete: boolean;
  // Whoever manages the channel; never in a direct message.
  canPin: boolean;
  onReply: () => void;
  onEdit: () => void;
  onDelete: () => void;
  onReact: (anchor: DOMRect) => void;
  onTogglePin: () => void;
  // Open this message's thread; only on a message that can have one.
  onThread?: () => void;
  // Report it to the space's moderators; only where it may be reported
  // (core/permissions canReportMessage).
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
      {!readOnly && (
        <button
          type="button"
          className="message-action"
          onClick={(e) => onReact(e.currentTarget.getBoundingClientRect())}
          title="Add reaction"
          aria-label="Add reaction"
        >
          <ReactIcon />
        </button>
      )}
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
      {onThread && (
        <button
          type="button"
          className="message-action"
          onClick={onThread}
          title="Reply in thread"
          aria-label="Reply in thread"
        >
          <ThreadIcon />
        </button>
      )}
      {!readOnly && (
        <button
          type="button"
          className="message-action"
          onClick={onReply}
          title="Reply"
          aria-label="Reply"
        >
          <ReplyIcon />
        </button>
      )}
      {onReport && (
        <button
          type="button"
          className="message-action"
          onClick={onReport}
          title="Report"
          aria-label="Report"
        >
          <FlagIcon />
        </button>
      )}
      {mine && !readOnly && (
        <button
          type="button"
          className="message-action"
          onClick={onEdit}
          title="Edit"
          aria-label="Edit"
        >
          <PencilIcon />
        </button>
      )}
      {canDelete && (
        <button
          type="button"
          className="message-action danger"
          onClick={onDelete}
          title="Delete"
          aria-label="Delete"
        >
          <TrashIcon />
        </button>
      )}
    </span>
  );
}

const iconProps = {
  width: 15,
  height: 15,
  viewBox: "0 0 24 24",
  fill: "none",
  stroke: "currentColor",
  strokeWidth: 2,
  strokeLinecap: "round" as const,
  strokeLinejoin: "round" as const,
};

// A smiley with a small plus: "add reaction".
function ReactIcon() {
  return (
    <svg {...iconProps} aria-hidden="true">
      <circle cx="11" cy="13" r="8" />
      <path d="M8 15c.8 1.2 1.8 1.8 3 1.8s2.2-.6 3-1.8" />
      <path d="M8.5 11h.01M13.5 11h.01" />
      <path d="M19 2v6M16 5h6" />
    </svg>
  );
}

// Two speech bubbles: "a conversation under this message".
function ThreadIcon() {
  return (
    <svg {...iconProps} aria-hidden="true">
      <path d="M4 5h10a2 2 0 0 1 2 2v5a2 2 0 0 1-2 2H9l-4 3v-3H4a2 2 0 0 1-2-2V7a2 2 0 0 1 2-2z" />
      <path d="M19 9a2 2 0 0 1 2 2v5a2 2 0 0 1-2 2v3l-4-3h-3" />
    </svg>
  );
}

function CheckIcon() {
  return (
    <svg {...iconProps} aria-hidden="true">
      <path d="M20 6 9 17l-5-5" />
    </svg>
  );
}

function ReplyIcon() {
  return (
    <svg {...iconProps} aria-hidden="true">
      <path d="M9 17l-5-5 5-5" />
      <path d="M4 12h9a6 6 0 0 1 6 6v1" />
    </svg>
  );
}
