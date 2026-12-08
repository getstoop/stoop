import { timestampDate } from "@bufbuild/protobuf/wkt";
import { useNavigate } from "@tanstack/react-router";
import { memo } from "react";
import { useChannels, useSpaces, useSpaceVoice } from "../../../api/queries";
import { joinVoice } from "../../../api/voice";
import { EventIcon, TrashIcon } from "../../../components/Icons";
import { SpeakerIcon } from "../../../components/VoiceIcons";
import { dayAndTime, fullDateTime } from "../../../core/dates";
import {
  type EventLinePart,
  eventLine,
  startLineLive,
  startLineRoomId,
} from "../../../core/eventLines";
import type { MentionMembers } from "../../../core/mentions";
import { ChannelKind } from "../../../gen/stoop/chat/v1/channel_pb";
import type { Message } from "../../../gen/stoop/chat/v1/message_pb";
import { useMinuteClock } from "../../../hooks/useMinuteClock";
import { SystemPerson } from "./SystemPerson";

// An event's start, change or cancel line (docs/architecture/web.md →
// Events), at a delivered reminder's size so it is seen: a calendar in
// the accent where an avatar goes, "Event starting", or "Event changed"
// or "Event cancelled" by whoever did it, and the time on the head line;
// under it at a message's size the event in the words core/eventLines
// gives both apps, and View event, which goes to the card while there is
// one. A start line in a voice room the reader can join has Join, while
// the event is happening (startLineLive, from the newest the list holds
// about the event: `newest`); it does what the card's Join does. A room
// is named from the reader's own channel list, as the card names it.
// It never groups with the rows round it, and a moderator's only action
// is Delete, as on any system row.
export const EventLineRow = memo(function EventLineRow({
  message,
  index,
  top,
  measure,
  spaceId,
  members,
  newest,
  canDelete,
  withDay = false,
  rowIdPrefix = "msg-",
  onCard,
  onDelete,
  onJumpTo,
}: {
  message: Message;
  // Its place in the virtualised list, as a MessageRow's.
  index: number;
  top: number;
  measure: (element: HTMLDivElement | null) => void;
  spaceId: string;
  members: MentionMembers;
  // The card, or the newest change line, the list holds about the event.
  newest: Message | undefined;
  // The reader may delete any message here (a moderator).
  canDelete: boolean;
  withDay?: boolean;
  rowIdPrefix?: string;
  onCard: (userId: string, anchor: DOMRect) => void;
  onDelete: (message: Message) => void;
  // The in-list jump, for View event.
  onJumpTo: (id: string) => void;
}) {
  const navigate = useNavigate();
  const now = useMinuteClock();
  const { data: channels } = useChannels(spaceId);
  const { data: spaces } = useSpaces();
  const voiceOn = useSpaceVoice(spaces?.find((space) => space.id === spaceId));
  // A room as the reader sees it: none when it is not in their list (a
  // private room they are not in) or voice is off here.
  const roomOf = (id: string) =>
    voiceOn
      ? channels?.find(
          (channel) => channel.id === id && channel.kind === ChannelKind.VOICE,
        )
      : undefined;
  const line = eventLine(message, (id) => roomOf(id)?.name, now);
  if (!line) return null;
  const roomId = startLineRoomId(message);
  const room =
    roomId && startLineLive(message, newest, now) ? roomOf(roomId) : undefined;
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
      className="system-row event-line-row"
      data-index={index}
      data-line={line.kind}
      ref={measure}
      style={{ top }}
    >
      <span className="event-line-mark">
        <EventIcon size={24} />
      </span>
      <div className="event-line-head">
        <span className="event-line-what">
          <strong>{line.head}</strong>
          {line.by !== undefined && (
            <>
              {" "}
              by{" "}
              {line.by ? (
                <SystemPerson
                  person={line.by}
                  members={members}
                  onCard={onCard}
                />
              ) : (
                "someone"
              )}
            </>
          )}
        </span>
        <span
          className="event-line-time"
          title={created && fullDateTime(created)}
        >
          {time}
        </span>
      </div>
      <div className="event-line-body">
        <span className="event-line-event">
          {line.body.map((part, partIndex) => (
            // biome-ignore lint/suspicious/noArrayIndexKey: a line's parts never reorder
            <Part key={partIndex} part={part} />
          ))}
        </span>
        {room && (
          <button
            type="button"
            className="primary event-line-join"
            onClick={() => {
              joinVoice(spaceId, room.id);
              navigate({
                to: "/s/$spaceId/c/$channelId",
                params: { spaceId, channelId: room.id },
              });
            }}
          >
            <SpeakerIcon />
            Join {room.name}
          </button>
        )}
        {line.cardId && (
          <button
            type="button"
            className="event-line-view"
            onClick={() => line.cardId && onJumpTo(line.cardId)}
          >
            View event
          </button>
        )}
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

function Part({ part }: { part: EventLinePart }) {
  switch (part.kind) {
    case "text":
      return part.text;
    case "muted":
      return <span className="event-line-muted">{part.text}</span>;
    case "strong":
      return <strong>{part.text}</strong>;
    case "link":
      return (
        <a
          className="md-link"
          href={part.url}
          target="_blank"
          rel="noopener noreferrer"
          title={part.url}
        >
          {part.label}
        </a>
      );
  }
}
