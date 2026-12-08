import { timestampDate } from "@bufbuild/protobuf/wkt";
import { useMe } from "../../api/queries";
import { fullDateTime, shortDateTime } from "../../core/dates";
import type {
  MentionChannels,
  MentionGroups,
  MentionMembers,
} from "../../core/mentions";
import { pinnedByName } from "../../core/pins";
import { isPollRow } from "../../core/polls";
import { isEventCard } from "../../core/scheduledEvents";
import type { PinnedMessage } from "../../gen/stoop/chat/v1/pin_pb";
import { Attachments } from "../Attachments";
import { Avatar } from "../Avatar";
import { BotMark } from "../BotMark";
import { DeletedMark } from "../DeletedMark";
import { EventPreview } from "../EventPreview";
import { MessageBody } from "../MessageBody";
import { PollPreview } from "../PollPreview";

// One kept message: who said it and when, who pinned it, then the message
// itself clamped to a few lines. The row opens the channel at it: the
// who-and-when line is the button, stretched over the row (pins.css), so
// the links and files in the message stay their own controls.
export function PinRow({
  pin,
  members,
  groups,
  channels,
  canUnpin,
  onOpen,
  onUnpin,
}: {
  pin: PinnedMessage;
  // The space's handles, so @mentions in a kept message read as mentions.
  members: MentionMembers;
  // The channel's groups, by ID.
  groups: MentionGroups;
  // The channels a link may open, by ID.
  channels: MentionChannels;
  canUnpin: boolean;
  onOpen: () => void;
  onUnpin: () => void;
}) {
  const { data: me } = useMe();
  const message = pin.message;
  if (!message) return null;
  const who = message.author?.displayName || message.author?.username || "…";
  const when = message.createdAt ? timestampDate(message.createdAt) : null;
  const pinnedBy = pinnedByName(pin);
  const pinnedAt = pin.pinnedAt ? timestampDate(pin.pinnedAt) : null;
  return (
    <div className="pin-row">
      <div className="pin-row-open">
        <Avatar
          name={who}
          fileId={message.author?.avatarFileId ?? ""}
          kind={message.author?.kind}
          size="small"
        />
        <button type="button" className="pin-row-title" onClick={onOpen}>
          <strong>
            {who}
            <BotMark kind={message.author?.kind} />
            <DeletedMark deleted={message.author?.deleted} />
          </strong>
          <span
            className="muted small"
            title={when ? fullDateTime(when) : undefined}
          >
            {when ? shortDateTime(when) : ""}
          </span>
        </button>
        <span className="pin-row-by muted">
          Pinned by {pinnedBy}
          {pinnedAt ? ` · ${shortDateTime(pinnedAt)}` : ""}
        </span>
        {/* Only the words are clamped; a strip of files keeps its own
            line under them. */}
        <span className="pin-row-body message-content">
          {isPollRow(message) ? (
            <PollPreview message={message} />
          ) : isEventCard(message) ? (
            <EventPreview message={message} />
          ) : (
            <MessageBody
              content={message.content}
              members={members}
              groups={groups}
              channels={channels}
              mentionsEntireChannel={message.mentionsEntireChannel}
              mentionsHere={message.mentionsHere}
              myUserId={me?.id}
            />
          )}
        </span>
        {message.attachments.length > 0 && (
          <span className="pin-row-files">
            <Attachments attachments={message.attachments} />
          </span>
        )}
      </div>
      {canUnpin && (
        <button
          type="button"
          className="icon-button pin-row-unpin"
          onClick={onUnpin}
          title="Unpin"
          aria-label={`Unpin ${who}'s message`}
        >
          ✕
        </button>
      )}
    </div>
  );
}
