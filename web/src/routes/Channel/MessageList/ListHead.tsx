import type { ReactNode } from "react";
import { replyCountLabel } from "../../../core/threadReplies";
import type { Message } from "../../../gen/stoop/chat/v1/message_pb";
import { FirstRunCard } from "../FirstRunCard";
import { MessageSkeleton } from "./MessageSkeleton";

// The view's older edge, the first virtual row: skeleton rows while
// something lies older (pulsing while a page is in flight), the
// beginning marker once there is nothing older (with the first-run card
// under it in a channel), or a thread's root above the count of its
// replies. Measured like any row, so its contents changing moves the
// rows below it, never the view.
export function ListHead({
  index,
  top,
  measure,
  atStart,
  loading,
  threadRoot,
  rootRow,
  replyCount,
  channelId,
  channelName,
  channelLabel,
  dm,
  group,
  notes,
  retentionNote,
}: {
  index: number;
  top: number;
  measure: (element: HTMLDivElement | null) => void;
  // The view has had its first page and nothing lies older.
  atStart: boolean;
  // A page or a jump is out for the view.
  loading: boolean;
  threadRoot?: Message;
  // The root's rendered row, when this is a thread's head.
  rootRow?: ReactNode;
  // Undefined when the "New messages" line below carries the count.
  replyCount: number | undefined;
  channelId: string;
  channelName: string;
  channelLabel?: ReactNode;
  dm: boolean;
  group: boolean;
  // The reader's own notes: a conversation with nobody else in it.
  notes: boolean;
  retentionNote: string;
}) {
  return (
    <div
      className="message-list-head"
      data-index={index}
      ref={measure}
      style={{ top }}
    >
      {!atStart && <MessageSkeleton edge="older" loading={loading} />}
      {atStart && !threadRoot && (
        <div className="history-head history-start">
          <span>
            {notes ? (
              "Beginning of your notes. Nobody else is in this conversation."
            ) : group ? (
              "Beginning of this conversation"
            ) : dm ? (
              `Beginning of your conversation with ${channelName}`
            ) : (
              <>Beginning of {channelLabel ?? channelName}</>
            )}
            {retentionNote && (
              <>
                {" · "}
                <strong>{retentionNote}</strong>
              </>
            )}
          </span>
        </div>
      )}
      {!threadRoot && atStart && <FirstRunCard channelId={channelId} />}
      {threadRoot && atStart && (
        <>
          {rootRow}
          {replyCount !== undefined && (
            <div className="day-divider eyebrow">
              <span>{replyCountLabel(replyCount)}</span>
            </div>
          )}
        </>
      )}
    </div>
  );
}
