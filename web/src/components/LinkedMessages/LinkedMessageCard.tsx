import { timestampDate } from "@bufbuild/protobuf/wkt";
import { useLinkableChannels } from "../../api/channelLinks";
import { useChannelGroups } from "../../api/groups";
import {
  useChannels,
  useLinkedMessage,
  useMe,
  useMembers,
  useSpaces,
} from "../../api/queries";
import { type LinkedMessage, messageSearch } from "../../api/shareLinks";
import { attachmentKind } from "../../core/attachments";
import { fullDateTime, shortDateTime } from "../../core/dates";
import { mentionMembers } from "../../core/mentions";
import { messagePreview } from "../../core/messagePreview";
import { pollPreview } from "../../core/polls";
import { isReminderRow } from "../../core/reminders";
import { isEventCard } from "../../core/scheduledEvents";
import { Avatar } from "../Avatar";
import { BotMark } from "../BotMark";
import { ChannelName } from "../ChannelName";
import { ChannelPlaceLink } from "../ChannelPlaceLink";
import { DeletedMark } from "../DeletedMark";
import { EventPreview } from "../EventPreview";
import { CloseIcon } from "../Icons";
import { MessageBody } from "../MessageBody";
import { PollPreview } from "../PollPreview";
import { ReminderPreview } from "../ReminderPreview";
import { LinkedMessageThumbs } from "./LinkedMessageThumbs";

// The linked message itself: who said it, when and where, then the words
// clamped to two lines and its images as small squares. Its other files
// are left out; with neither words nor images, its first file is named in
// brief, as a reply strip names it. Nothing for a message
// the reader can't see, one that is gone, or one in a private channel.
// onDismiss offers a ×, as on a link preview.
export function LinkedMessageCard({
  target,
  onDismiss,
}: {
  target: LinkedMessage;
  onDismiss?: () => void;
}) {
  const { spaceId, channelId, messageId, threadRootId } = target;
  const { data: me } = useMe();
  const { data: spaces } = useSpaces();
  const inSpace = !!spaces?.some((space) => space.id === spaceId);
  const { data: channels } = useChannels(inSpace ? spaceId : "");
  const channel = channels?.find((c) => c.id === channelId);
  const shown = !!channel && !channel.private;
  const groups = useChannelGroups(inSpace ? spaceId : "", channelId);
  const linkable = useLinkableChannels(inSpace ? spaceId : "", channelId);
  const { data: members } = useMembers(shown ? spaceId : "");
  const { data: found } = useLinkedMessage(
    channelId,
    messageId,
    threadRootId,
    shown,
  );
  const message = found?.[0];
  if (!shown || !message || message.deleted) return null;

  const who = message.author?.displayName || message.author?.username || "…";
  const when = message.createdAt ? timestampDate(message.createdAt) : null;
  const membersById = mentionMembers(members);
  const hasImages = message.attachments.some(
    (a) => attachmentKind(a) === "image",
  );
  return (
    <div className="link-preview-card">
      <div className="link-preview linked-message">
        <ChannelPlaceLink
          className="linked-message-head"
          spaceId={spaceId}
          channelId={channelId}
          search={messageSearch(messageId, threadRootId)}
        >
          <Avatar
            name={who}
            fileId={message.author?.avatarFileId ?? ""}
            kind={message.author?.kind}
            size="small"
          />
          <span className="linked-message-title">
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
          </span>
          <span className="linked-message-where muted">
            Posted in <ChannelName channel={channel} />
          </span>
        </ChannelPlaceLink>
        {pollPreview(message) !== null ? (
          <div className="linked-message-body message-content">
            <PollPreview message={message} />
          </div>
        ) : isEventCard(message) ? (
          <div className="linked-message-body message-content">
            <EventPreview message={message} />
          </div>
        ) : isReminderRow(message) ? (
          <div className="linked-message-body message-content">
            <ReminderPreview message={message} />
          </div>
        ) : message.content ? (
          <div className="linked-message-body message-content">
            <MessageBody
              content={message.content}
              members={membersById}
              groups={groups}
              channels={linkable}
              mentionsEntireChannel={message.mentionsEntireChannel}
              mentionsHere={message.mentionsHere}
              myUserId={me?.id}
            />
          </div>
        ) : (
          message.attachments.length > 0 &&
          !hasImages && (
            <div className="linked-message-body">{messagePreview(message)}</div>
          )
        )}
        <LinkedMessageThumbs attachments={message.attachments} />
      </div>
      {onDismiss && (
        <button
          type="button"
          className="icon-button link-preview-dismiss"
          aria-label="Remove preview"
          title="Remove preview"
          onClick={onDismiss}
        >
          <CloseIcon />
        </button>
      )}
    </div>
  );
}
