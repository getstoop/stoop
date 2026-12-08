import { timestampDate } from "@bufbuild/protobuf/wkt";
import { memo, useId } from "react";
import { useAuthorShown } from "../../../../api/authors";
import { useChannels, useSpaces, useSpaceVoice } from "../../../../api/queries";
import { Avatar } from "../../../../components/Avatar";
import { BotMark } from "../../../../components/BotMark";
import { DeletedMark } from "../../../../components/DeletedMark";
import { ClockIcon, EventIcon, PinIcon } from "../../../../components/Icons";
import { authorShown } from "../../../../core/author";
import { dayAndTime, fullDateTime } from "../../../../core/dates";
import { eventPermissions } from "../../../../core/eventEdit";
import type { MentionMembers } from "../../../../core/mentions";
import {
  eventBadge,
  eventState,
  eventTimeLabel,
  scheduledEventOf,
} from "../../../../core/scheduledEvents";
import { ChannelKind } from "../../../../gen/stoop/chat/v1/channel_pb";
import type { Message } from "../../../../gen/stoop/chat/v1/message_pb";
import { useMinuteClock } from "../../../../hooks/useMinuteClock";
import { BlockedTag } from "../../BlockedTag";
import { EventActions } from "./EventActions";
import { EventAnswers } from "./EventAnswers";
import { EventPlace } from "./EventPlace";

// An event in the timeline (docs/architecture/web.md → The message list):
// a card under its author's avatar and name, as a poll is, that always
// heads its own group. The title and a badge (Event, Happening now,
// Ended, Cancelled), when it is in the reader's zone, where it is, the
// details, who is going, and the answers; while it is live, a way in.
// Its state comes from the times and the minute clock (core/
// scheduledEvents), so "Happening now" arrives on the minute with no word
// from the server. Memoised as MessageRow is.
export const EventRow = memo(function EventRow({
  message,
  index,
  top,
  measure,
  spaceId,
  link,
  myUserId,
  members,
  canPin,
  canModerate,
  rowIdPrefix = "msg-",
  onCard,
  onTogglePin,
  onEdit,
  onCancel,
  onDelete,
  onReport,
  onHide,
}: {
  message: Message;
  // Its place in the virtualised list, as a MessageRow's.
  index: number;
  top: number;
  measure: (element: HTMLDivElement | null) => void;
  spaceId: string;
  link: string;
  myUserId: string | undefined;
  members: MentionMembers;
  canPin: boolean;
  // messages.moderate in the space: cancel and delete anyone's event.
  canModerate: boolean;
  rowIdPrefix?: string;
  onCard: (userId: string, anchor: DOMRect) => void;
  onTogglePin: (message: Message) => void;
  // Each asks first where it has to (useRowHandlers).
  onEdit: (message: Message) => void;
  onCancel: (message: Message) => void;
  onDelete: (message: Message) => void;
  // Only where it may be reported (core/permissions canReportMessage).
  onReport?: (message: Message) => void;
  // Its author is blocked and the reader opened it (MessageRow's onHide).
  onHide?: (messageId: string) => void;
}) {
  const titleId = useId();
  const now = useMinuteClock();
  const author = useAuthorShown(message.author, members);
  const { data: channels } = useChannels(spaceId);
  const { data: spaces } = useSpaces();
  const voiceOn = useSpaceVoice(spaces?.find((space) => space.id === spaceId));
  const event = scheduledEventOf(message);
  if (!event) return null;
  const state = eventState(event, now);
  const may = eventPermissions({ message, myUserId, canModerate, now });
  const place = event.place?.kind;
  // The room as the reader sees it: none when it is not in their list
  // (a private room they are not in) or voice is off here.
  const room =
    voiceOn && place?.case === "voiceChannelId"
      ? channels?.find(
          (channel) =>
            channel.id === place.value && channel.kind === ChannelKind.VOICE,
        )
      : undefined;
  const authorName = author?.displayName || author?.username || "?";
  const created = message.createdAt
    ? timestampDate(message.createdAt)
    : undefined;
  const cancelled = state === "cancelled";
  const canceller = authorShown(event.cancelledBy, members);
  const cancelledAt = event.cancelledAt
    ? timestampDate(event.cancelledAt)
    : undefined;

  return (
    <div
      id={`${rowIdPrefix}${message.id}`}
      tabIndex={-1}
      className="message event-row"
      data-index={index}
      ref={measure}
      style={{ top }}
    >
      {message.pinned && (
        <div className="pinned-marker eyebrow">
          <PinIcon size={11} />
          Pinned
        </div>
      )}
      <button
        type="button"
        className="message-avatar"
        aria-label={`${authorName} — profile`}
        onClick={(click) =>
          author &&
          onCard(author.id, click.currentTarget.getBoundingClientRect())
        }
      >
        <Avatar
          name={authorName}
          fileId={author?.avatarFileId}
          kind={author?.kind}
          size="medium"
        />
      </button>
      <div className="message-meta">
        <button
          type="button"
          className="message-author"
          onClick={(click) =>
            author &&
            onCard(author.id, click.currentTarget.getBoundingClientRect())
          }
        >
          {authorName}
          <BotMark kind={author?.kind} />
          <DeletedMark deleted={author?.deleted} />
        </button>
        <span
          className="message-time"
          title={created ? fullDateTime(created) : undefined}
        >
          {created
            ? created.toLocaleTimeString([], {
                hour: "2-digit",
                minute: "2-digit",
              })
            : ""}
        </span>
        {onHide && <BlockedTag onHide={() => onHide(message.id)} />}
      </div>
      <div className="message-toolbar">
        <EventActions
          message={message}
          link={link}
          canPin={canPin}
          may={may}
          onTogglePin={() => onTogglePin(message)}
          onEdit={() => onEdit(message)}
          onCancel={() => onCancel(message)}
          onDelete={() => onDelete(message)}
          onReport={onReport && (() => onReport(message))}
        />
      </div>
      <section
        className={`event-card ${state}`}
        aria-labelledby={titleId}
        data-state={state}
      >
        <div className="event-head">
          <span className="event-glyph">
            <EventIcon />
          </span>
          <h3 className="event-title" id={titleId}>
            {event.title || message.content}
          </h3>
          <span className={`badge event-badge${state === "live" ? " ok" : ""}`}>
            {eventBadge(state)}
          </span>
        </div>
        <p className="event-line">
          <ClockIcon />
          <span className="event-line-text">{eventTimeLabel(event, now)}</span>
          <span className="muted small">your time</span>
        </p>
        <EventPlace place={event.place} room={room} />
        {cancelled ? (
          <p className="event-going muted small">
            {[
              `Cancelled by ${canceller?.displayName || canceller?.username || "someone"}`,
              cancelledAt ? dayAndTime(cancelledAt, now) : "",
            ]
              .filter(Boolean)
              .join(" · ")}
          </p>
        ) : (
          <>
            {event.details && <p className="event-details">{event.details}</p>}
            <EventAnswers
              message={message}
              event={event}
              state={state}
              room={room}
              spaceId={spaceId}
              myUserId={myUserId}
              members={members}
            />
          </>
        )}
      </section>
    </div>
  );
});
