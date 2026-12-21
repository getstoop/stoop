import { timestampDate } from "@bufbuild/protobuf/wkt";
import { useBlockedIds } from "../../api/blocks";
import { Avatar } from "../../components/Avatar";
import { BellOffIcon } from "../../components/Icons";
import { unblockedFaces } from "../../core/blocks";
import { fullDateTime, shortDateTime } from "../../core/dates";
import type { ThreadSummary as Summary } from "../../gen/stoop/chat/v1/message_pb";
import { threadLine } from "./threadLine";

// The line under a root that has replies: who replied lately, how many,
// when the last one came, and how many are new to you (Activity's chip,
// red with its "@ ·" when they name or answer you, red alone for any in
// a conversation: threadLine) or that you muted it. Opens the
// thread. The faces leave out anyone the reader blocked; the count is
// the server's, unchanged.
export function ThreadSummary({
  thread,
  open,
  onOpen,
  conversation = false,
}: {
  thread: Summary;
  // The root is in a conversation (no space).
  conversation?: boolean;
  // The thread is already the one in the side panel.
  open: boolean;
  onOpen: () => void;
}) {
  const blocked = useBlockedIds();
  const count = thread.replyCount;
  const { unread, alert, at, label } = threadLine(thread, conversation);
  const last = thread.lastReplyAt
    ? timestampDate(thread.lastReplyAt)
    : undefined;
  return (
    <button
      type="button"
      className={open ? "thread-summary open" : "thread-summary"}
      onClick={onOpen}
      aria-label={label}
    >
      <span className="thread-faces" aria-hidden="true">
        {unblockedFaces(thread.recentAuthors, blocked).map((author) => (
          <Avatar
            key={author.id}
            name={author.displayName || author.username}
            fileId={author.avatarFileId}
            kind={author.kind}
            size="small"
          />
        ))}
      </span>
      <span className="thread-count">
        {count} {count === 1 ? "reply" : "replies"}
      </span>
      {unread > 0 && (
        <span
          className={
            alert ? "new-chip alert thread-new" : "new-chip thread-new"
          }
        >
          {at && (
            <>
              @<span className="new-chip-dot">·</span>
            </>
          )}
          {unread} new
        </span>
      )}
      {thread.muted && (
        <span className="thread-muted-icon" title="Muted" aria-hidden="true">
          <BellOffIcon size={14} />
        </span>
      )}
      {last && (
        <span className="thread-last" title={fullDateTime(last)}>
          Last reply {shortDateTime(last)}
        </span>
      )}
    </button>
  );
}
