import { timestampDate } from "@bufbuild/protobuf/wkt";
import { useQueryClient } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { isMuted } from "../../api/mutes";
import { useMe } from "../../api/queries";
import { isAlerting } from "../../api/unreads";
import { AvatarStack } from "../../components/AvatarStack";
import { ChannelMenu } from "../../components/ChannelMenu";
import { DeletedMark } from "../../components/DeletedMark";
import { Tooltip } from "../../components/Tooltip";
import {
  dmFaces,
  dmIsGroup,
  dmIsNotes,
  dmOther,
  dmPeople,
  dmRowPreview,
  dmTime,
  dmTitle,
} from "../../core/dms";
import { presenceClass, presenceLabel } from "../../core/presence";
import { badgeCount } from "../../core/unreads";
import type { DirectMessage } from "../../gen/stoop/chat/v1/chat_pb";
import { useConnectionStore } from "../../stores/connection";

// One conversation in the DM list: who it is with, when it last moved,
// and its newest message on one line, worded as the phone's Messages tab
// words it (core/dms). A presence dot belongs to a 1:1: in a group, "who
// of the four is online" is a question for the header, not a dot on one
// of two faces. My own notes carry my own dot: a row without one looks
// like something is missing, and it shows how I appear. The row is
// narrow, so resting on it names everyone in full.
export function DMRow({ dm }: { dm: DirectMessage }) {
  const queryClient = useQueryClient();
  const { data: me } = useMe();
  const online = useConnectionStore((s) => s.online);
  const dnd = useConnectionStore((s) => s.dnd);
  const mobile = useConnectionStore((s) => s.mobile);
  const channel = dm.channel;
  if (!channel) return null;
  const other = dmIsGroup(dm) ? undefined : dmOther(dm, me?.id);
  const title = dmTitle(dm, me?.id);
  const preview = dmRowPreview(dm, me?.id);
  const sent = dm.lastMessage?.createdAt;
  const when = sent ? dmTime(timestampDate(sent)) : "";
  const unread = isAlerting(queryClient, "", channel) ? "unread" : "";
  const muted = isMuted(queryClient, "", channel.id) ? "muted" : "";

  return (
    <div className={`channel-row dm-row ${other ? "" : "group"}`.trim()}>
      <Tooltip
        text={dmPeople(dm, me?.id)}
        detail={other && !dmIsNotes(dm) ? `@${other.username}` : undefined}
        side="right"
      >
        <Link
          to="/dm/$channelId"
          params={{ channelId: channel.id }}
          className={`channel-link dm-link ${unread} ${muted}`}
          activeProps={{
            className: `channel-link dm-link active ${unread} ${muted}`,
          }}
        >
          <AvatarStack people={dmFaces(dm, me?.id)} name={title} size="medium">
            {other && (
              <span
                className={`online-dot ${presenceClass(online.has(other.id), dnd[other.id], mobile[other.id])}`}
                role="img"
                aria-label={presenceLabel(
                  online.has(other.id),
                  dnd[other.id],
                  mobile[other.id],
                )}
              />
            )}
          </AvatarStack>
          <span className="dm-row-lines">
            <span className="dm-row-line">
              <span className="channel-name">{title}</span>
              {other && <DeletedMark deleted={other.deleted} />}
              {when && <span className="dm-row-time">{when}</span>}
            </span>
            <span className="dm-row-line">
              <span className="dm-row-preview">{preview}</span>
              {channel.unreadCount > 0 && !channel.muted && (
                <span className="channel-badge">
                  {badgeCount(channel.unreadCount)}
                </span>
              )}
            </span>
          </span>
        </Link>
      </Tooltip>
      <ChannelMenu channel={channel} />
    </div>
  );
}
