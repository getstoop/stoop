import { timestampDate } from "@bufbuild/protobuf/wkt";
import { useQueryClient } from "@tanstack/react-query";
import { useNavigate } from "@tanstack/react-router";
import { Fragment } from "react";
import { markActivityRead } from "../../api/activity";
import {
  useChannels,
  useInstanceStatus,
  useMe,
  useSpaces,
} from "../../api/queries";
import { messageSearch } from "../../api/shareLinks";
import { Avatar } from "../../components/Avatar";
import { ChannelName } from "../../components/ChannelName";
import { DeletedMark } from "../../components/DeletedMark";
import {
  ChatBubbleIcon,
  FlagIcon,
  MailIcon,
  ReplyIcon,
} from "../../components/Icons";
import { MutedMark } from "../../components/MutedMark";
import { activityTime, activityVerb } from "../../core/activity";
import { splitPreview } from "../../core/activityPreview";
import { fullDateTime } from "../../core/dates";
import {
  type ActivityItem,
  ActivityKind,
} from "../../gen/stoop/chat/v1/activity_pb";

// One thing that happened to you: who did it, with the kind as a glyph
// on their avatar; what they did and where, on the line under their
// name; and a two-line preview with your handle lit. A direct message
// names no place: the verb already does, and a thread's channel is
// enough beside its verb. Opening it reads it and jumps to the message.
// A report names its space and Reports, never a channel (it carries
// none), previews the message as it was reported, and opens the space's
// settings at Reports. A person report names no one but its reporter:
// the server and Reports, no preview, and it opens the server admin's
// Reports.
// `dated` is for a row with no day divider above it (the New section):
// its time carries the date once it is more than a day old.
export function ActivityRow({
  item,
  dated = false,
  day,
}: {
  item: ActivityItem;
  dated?: boolean;
  // The day label this row opens, on the first row of a day in the
  // Read section; the rows after it in the same day carry none.
  day?: string;
}) {
  const { data: me } = useMe();
  const { data: spaces } = useSpaces();
  const { data: status } = useInstanceStatus();
  const { data: channels } = useChannels(item.spaceId);
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const space = spaces?.find((s) => s.id === item.spaceId);
  const channel = channels?.find((c) => c.id === item.channelId);
  const who = item.actor?.displayName || item.actor?.username || "Someone";
  const when = item.createdAt ? timestampDate(item.createdAt) : undefined;

  const report = item.kind === ActivityKind.REPORT;
  const userReport = item.kind === ActivityKind.USER_REPORT;

  const open = async () => {
    if (!item.readAt) await markActivityRead(queryClient, [item.id]);
    if (userReport) {
      navigate({ to: "/admin", search: { tab: "reports" } });
    } else if (report) {
      navigate({
        to: "/s/$spaceId/settings",
        params: { spaceId: item.spaceId },
        search: { tab: "reports" },
      });
    } else if (item.spaceId) {
      navigate({
        to: "/s/$spaceId/c/$channelId",
        params: { spaceId: item.spaceId, channelId: item.channelId },
        search: messageSearch(item.messageId, item.threadRootId),
      });
    } else {
      navigate({
        to: "/dm/$channelId",
        params: { channelId: item.channelId },
        search: messageSearch(item.messageId, item.threadRootId),
      });
    }
  };

  return (
    <button
      type="button"
      className={`activity-row ${item.readAt ? "read" : "unread"}`}
      onClick={open}
    >
      {day && <span className="activity-day eyebrow">{day}</span>}
      <span className="activity-avatar">
        <Avatar
          name={who}
          fileId={item.actor?.avatarFileId ?? ""}
          kind={item.actor?.kind}
          size="medium"
        />
        <KindGlyph kind={item.kind} />
      </span>
      <span className="activity-title">
        <strong>{who}</strong>
        <DeletedMark deleted={item.actor?.deleted} />
        {item.muted && <MutedMark />}{" "}
        <span className="activity-meta">
          <span className="activity-verb">{activityVerb(item.kind)}</span>
          {report && (
            <span className="activity-place">
              {" · "}
              {space ? space.name : "…"}
              {" · Reports"}
            </span>
          )}
          {userReport && (
            <span className="activity-place">
              {" · "}
              {status?.instanceName || "Stoop"}
              {" · Reports"}
            </span>
          )}
          {!report && item.spaceId && (
            <span className="activity-place">
              {" · "}
              {channel ? <ChannelName channel={channel} /> : "…"}
              {space && (spaces?.length ?? 0) > 1 && ` · ${space.name}`}
            </span>
          )}
        </span>
      </span>
      <span
        className="muted small activity-time"
        title={when ? fullDateTime(when) : ""}
      >
        {when ? activityTime(when, dated) : ""}
      </span>
      {item.preview ? (
        <span className="activity-preview">
          {splitPreview(item.preview, me?.username ?? "").map((part, i) =>
            part.mention ? (
              // biome-ignore lint/suspicious/noArrayIndexKey: parts never reorder
              <span key={i} className="mention">
                {part.text}
              </span>
            ) : (
              // biome-ignore lint/suspicious/noArrayIndexKey: parts never reorder
              <Fragment key={i}>{part.text}</Fragment>
            ),
          )}
        </span>
      ) : (
        // A report with no preview is one whose copy the retention sweep
        // emptied: the message was not deleted, so the row says nothing.
        // A person report never has one.
        !report &&
        !userReport && (
          <span className="activity-preview gone">Message deleted</span>
        )
      )}
    </button>
  );
}

// The kind, as a mark on the avatar's corner: @ for a mention, an arrow
// for a reply, a bubble for a thread, an envelope for a direct message,
// a flag for a report of a message or of a person.
function KindGlyph({ kind }: { kind: ActivityKind }) {
  const [label, glyph] = (() => {
    switch (kind) {
      case ActivityKind.REPLY:
        return ["Reply", <ReplyIcon key="r" />];
      case ActivityKind.DM:
        return ["Direct message", <MailIcon key="d" />];
      case ActivityKind.THREAD_REPLY:
        return ["Thread reply", <ChatBubbleIcon key="t" />];
      case ActivityKind.REPORT:
      case ActivityKind.USER_REPORT:
        return ["Report", <FlagIcon key="f" />];
      default:
        return ["Mention", "@"];
    }
  })();
  return (
    <span className="activity-kind" title={label}>
      {glyph}
      <span className="visually-hidden">{label}</span>
    </span>
  );
}
