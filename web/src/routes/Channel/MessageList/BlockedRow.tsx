import { memo } from "react";
import { BlockedIcon } from "../../../components/Icons";
import type { Message } from "../../../gen/stoop/chat/v1/message_pb";
import { ThreadSummary } from "../ThreadSummary";

// The placeholder for a message, poll or delivered reminder by someone
// the reader blocked (core/blocks.ts): nothing of the row but that it is
// there, and Show, which opens that one. A root keeps the line that
// opens its thread. Memoised as MessageRow is.
export const BlockedRow = memo(function BlockedRow({
  message,
  index,
  top,
  measure,
  threadOpen = false,
  rowIdPrefix = "msg-",
  onShow,
  onThread,
}: {
  message: Message;
  // Its place in the virtualised list, as a MessageRow's: absent on a
  // thread's root on the head.
  index?: number;
  top?: number;
  measure?: (element: HTMLDivElement | null) => void;
  // Its thread is the one open in the side panel.
  threadOpen?: boolean;
  rowIdPrefix?: string;
  onShow: (messageId: string) => void;
  // Opens its thread; absent inside a thread.
  onThread?: (message: Message) => void;
}) {
  const placement =
    top === undefined
      ? {}
      : { "data-index": index, ref: measure, style: { top } };
  return (
    <div
      id={`${rowIdPrefix}${message.id}`}
      tabIndex={-1}
      className={`message blocked-message${threadOpen ? " thread-open" : ""}`}
      {...placement}
    >
      <span className="blocked-glyph">
        <BlockedIcon />
      </span>
      <div className="blocked-line">
        <span className="blocked-text">Message from someone you blocked</span>
        <button
          type="button"
          className="link"
          onClick={() => onShow(message.id)}
        >
          Show
        </button>
      </div>
      {message.thread && onThread && (
        <ThreadSummary
          thread={message.thread}
          open={threadOpen}
          onOpen={() => onThread(message)}
        />
      )}
    </div>
  );
});
