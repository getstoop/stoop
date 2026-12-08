import { timestampDate } from "@bufbuild/protobuf/wkt";
import { useNavigate } from "@tanstack/react-router";
import { useLinkableChannels } from "../../api/channelLinks";
import { useChannelGroups } from "../../api/groups";
import { useChannels, useMe } from "../../api/queries";
import { messageSearch } from "../../api/shareLinks";
import { Attachments } from "../../components/Attachments";
import { Avatar } from "../../components/Avatar";
import { BotMark } from "../../components/BotMark";
import { ChannelName } from "../../components/ChannelName";
import { DeletedMark } from "../../components/DeletedMark";
import { EventPreview } from "../../components/EventPreview";
import { MessageBody } from "../../components/MessageBody";
import { PollPreview } from "../../components/PollPreview";
import { ReminderPreview } from "../../components/ReminderPreview";
import { fullDateTime, shortDateTime } from "../../core/dates";
import type { MentionMembers } from "../../core/mentions";
import { isPollRow } from "../../core/polls";
import { isReminderRow } from "../../core/reminders";
import { isEventCard } from "../../core/scheduledEvents";
import type { Message } from "../../gen/stoop/chat/v1/message_pb";

// One search result: who said it where and when, then the message with
// the matching words marked (a poll, an event or a delivered reminder as
// its one-line preview, by whoever asked, made or set it). The whole row opens the channel at that
// message.
export function ResultRow({
  message,
  spaceId,
  members,
  highlight,
}: {
  message: Message;
  spaceId: string;
  members: MentionMembers;
  highlight: RegExp | null;
}) {
  const navigate = useNavigate();
  const { data: channels } = useChannels(spaceId);
  const { data: me } = useMe();
  const channel = channels?.find((c) => c.id === message.channelId);
  const groups = useChannelGroups(spaceId, message.channelId);
  const linkable = useLinkableChannels(spaceId, message.channelId);
  const who = message.author?.displayName || message.author?.username || "…";
  const when = message.createdAt ? timestampDate(message.createdAt) : null;
  return (
    <button
      type="button"
      className="search-row"
      onClick={() =>
        navigate({
          to: "/s/$spaceId/c/$channelId",
          params: { spaceId, channelId: message.channelId },
          search: messageSearch(message.id, message.threadRootId),
        })
      }
    >
      <Avatar
        name={who}
        fileId={message.author?.avatarFileId ?? ""}
        kind={message.author?.kind}
        size="medium"
      />
      <span className="search-row-title">
        <strong>
          {who}
          <BotMark kind={message.author?.kind} />
          <DeletedMark deleted={message.author?.deleted} />
        </strong>
        <span className="muted">
          {" "}
          in {channel ? <ChannelName channel={channel} /> : "…"}
        </span>
      </span>
      <span
        className="muted small search-row-time"
        title={when ? fullDateTime(when) : ""}
      >
        {when ? shortDateTime(when) : ""}
      </span>
      <span className="search-row-body message-content">
        {isPollRow(message) ? (
          <PollPreview message={message} highlight={highlight} />
        ) : isEventCard(message) ? (
          <EventPreview message={message} highlight={highlight} />
        ) : isReminderRow(message) ? (
          <ReminderPreview message={message} highlight={highlight} />
        ) : (
          <MessageBody
            content={message.content}
            members={members}
            mentionsEntireChannel={message.mentionsEntireChannel}
            mentionsHere={message.mentionsHere}
            myUserId={me?.id}
            highlight={highlight}
            groups={groups}
            channels={linkable}
            channelLinks={false}
          />
        )}
        <Attachments attachments={message.attachments} />
      </span>
    </button>
  );
}
