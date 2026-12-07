import { timestampDate } from "@bufbuild/protobuf/wkt";
import { memo } from "react";
import { TrashIcon } from "../../../components/Icons";
import { MessageBody } from "../../../components/MessageBody";
import { dayAndTime, fullDateTime } from "../../../core/dates";
import type {
  MentionChannels,
  MentionGroups,
  MentionMembers,
} from "../../../core/mentions";
import type { Group } from "../../../gen/stoop/chat/v1/group_pb";
import type { Message } from "../../../gen/stoop/chat/v1/message_pb";
import { BlockedTag } from "../BlockedTag";
import { ReminderBell } from "./ReminderBell";
import { SystemPerson } from "./SystemPerson";

// A delivered reminder (docs/architecture/web.md → Reminders): a system
// row of its own look, so it is noticed. A bare bell in the avatar
// column, "Reminder from <name>" and the time on the head line, and the
// text under it at message size in full ink, as plain text exactly as
// typed: no Markdown and no links. Its mentions are a message's (the
// server kept them), drawn by MessageBody as plain content: the same
// pills, cards and highlight, and @channel / @here as the row's flags
// say. It never groups with the rows round it. Delete is the one action,
// for the person who set it and moderators (core/reminders
// mayDeleteReminder); nothing replies to, reacts to, edits, pins or
// quotes it.
export const ReminderRow = memo(function ReminderRow({
  message,
  index,
  top,
  measure,
  members,
  groups,
  channels,
  myUserId,
  fresh,
  canDelete,
  withDay = false,
  rowIdPrefix = "msg-",
  onCard,
  onGroup,
  onDelete,
  onHide,
}: {
  message: Message;
  // Its place in the virtualised list, as a MessageRow's.
  index: number;
  top: number;
  measure: (element: HTMLDivElement | null) => void;
  members: MentionMembers;
  groups: MentionGroups;
  channels: MentionChannels;
  myUserId?: string;
  // New to the reader, so its bell rings (ReminderBell).
  fresh: boolean;
  canDelete: boolean;
  withDay?: boolean;
  rowIdPrefix?: string;
  onCard: (userId: string, anchor: DOMRect) => void;
  onGroup: (group: Group, anchor: DOMRect) => void;
  onDelete: (message: Message) => void;
  // Its author is blocked and the reader opened it (MessageRow's onHide).
  onHide?: (messageId: string) => void;
}) {
  const created = message.createdAt
    ? timestampDate(message.createdAt)
    : undefined;
  const time = !created
    ? ""
    : withDay
      ? dayAndTime(created)
      : created.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
  return (
    <div
      id={`${rowIdPrefix}${message.id}`}
      tabIndex={-1}
      className="system-row reminder-row"
      data-index={index}
      ref={measure}
      style={{ top }}
    >
      <ReminderBell messageId={message.id} fresh={fresh} />
      <div className="reminder-head">
        <span className="reminder-from">
          <strong>Reminder</strong> from{" "}
          {message.author ? (
            <SystemPerson
              person={message.author}
              members={members}
              onCard={onCard}
            />
          ) : (
            "someone"
          )}
        </span>
        <span
          className="reminder-time"
          title={created && fullDateTime(created)}
        >
          {time}
        </span>
        {onHide && <BlockedTag onHide={() => onHide(message.id)} />}
      </div>
      <div className="reminder-text">
        <MessageBody
          plain
          content={message.content}
          members={members}
          mentionsEntireChannel={message.mentionsEntireChannel}
          mentionsHere={message.mentionsHere}
          myUserId={myUserId}
          onMention={onCard}
          groups={groups}
          onGroup={onGroup}
          channels={channels}
        />
      </div>
      {canDelete && (
        <div className="message-toolbar">
          <button
            type="button"
            className="message-action danger"
            onClick={() => onDelete(message)}
            title="Delete"
            aria-label="Delete"
          >
            <TrashIcon />
          </button>
        </div>
      )}
    </div>
  );
});
