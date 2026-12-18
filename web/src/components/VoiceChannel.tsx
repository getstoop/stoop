import { useQueryClient } from "@tanstack/react-query";
import { useNavigate } from "@tanstack/react-router";
import { useMemo } from "react";
import { isMuted } from "../api/mutes";
import { useMembers } from "../api/queries";
import { isAlerting } from "../api/unreads";
import { joinVoice } from "../api/voice";
import { badgeCount } from "../core/unreads";
import type { Channel } from "../gen/stoop/chat/v1/channel_pb";
import { useSpeaking } from "../hooks/useSpeaking";
import { participantsIn, useVoiceStore } from "../stores/voice";
import { Avatar } from "./Avatar";
import { ChannelGlyph } from "./ChannelGlyph";
import { MutedMark } from "./MutedMark";
import { Tooltip } from "./Tooltip";
import { CameraIcon, HeadphonesIcon, ScreenIcon } from "./VoiceIcons";

// A voice channel in the sidebar: clicking joins it — muted, camera off —
// and opens its view, where the stage takes the pane. Its chat badges
// as a text channel's row does: bold while unread, the count of unread
// mentions and replies, and the bell when the reader muted it (a muted
// voice room stays listed, dimmed). Everyone currently in it is listed
// underneath with a deafened flag and a ring while they speak.
export function VoiceChannel({
  spaceId,
  channel,
}: {
  spaceId: string;
  channel: Channel;
}) {
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const status = useVoiceStore((s) =>
    s.connection?.channelId === channel.id ? s.connection.status : "",
  );

  const label =
    status === "connected" ? `Open ${channel.name}` : `Join ${channel.name}`;

  return (
    <div className="voice-channel" data-channel-id={channel.id}>
      {/* With a topic the label moves into the tooltip, which can carry
          it underneath; without one the native title is enough. Either
          is a description: the button is named by its content, the name,
          the muted mark and the count, as a text row is. */}
      <Tooltip
        text={channel.topic ? label : undefined}
        detail={channel.topic}
        side="right"
      >
        <button
          type="button"
          className={`channel-link voice ${status} ${isAlerting(queryClient, spaceId, channel) ? "unread" : ""} ${isMuted(queryClient, spaceId, channel.id) ? "muted" : ""}`}
          // Join and go: the join is a no-op once we're already in it, so
          // clicking a channel we're in just opens it again.
          onClick={() => {
            joinVoice(spaceId, channel.id);
            navigate({
              to: "/s/$spaceId/c/$channelId",
              params: { spaceId, channelId: channel.id },
            });
          }}
          title={channel.topic ? undefined : label}
        >
          <ChannelGlyph channel={channel} />
          <span className="channel-name">{channel.name}</span>
          {channel.muted && <MutedMark />}
          {/* The server's count of your unread mentions and replies,
              mutes applied (core/alerts.ts), as on a text row. */}
          {channel.alertCount > 0 && (
            <span className="channel-badge" title="Unread mentions">
              {badgeCount(channel.alertCount)}
            </span>
          )}
        </button>
      </Tooltip>
      <VoiceParticipants spaceId={spaceId} channelId={channel.id} />
    </div>
  );
}

function VoiceParticipants({
  spaceId,
  channelId,
}: {
  spaceId: string;
  channelId: string;
}) {
  // Select the stable record and derive here: a selector returning a new
  // array each call would re-render forever under useSyncExternalStore.
  const all = useVoiceStore((s) => s.participants);
  const participants = useMemo(
    () => participantsIn(all, channelId),
    [all, channelId],
  );
  const speaking = useSpeaking();
  const { data: members } = useMembers(spaceId);
  if (participants.length === 0) return null;
  const byId = new Map(members?.map((m) => [m.userId, m]));
  return (
    <ul className="voice-participants">
      {participants.map((p) => {
        const m = byId.get(p.userId);
        const name = m?.displayName || m?.username || "…";
        return (
          <li
            key={p.userId}
            className={`voice-participant ${speaking.has(p.userId) ? "speaking" : ""}`}
            data-user-id={p.userId}
          >
            <Avatar name={name} fileId={m?.avatarFileId} size="small" />
            <span className="member-name">{name}</span>
            {p.screenSharing && (
              <span className="voice-flag live" title="Sharing their screen">
                <ScreenIcon />
              </span>
            )}
            {p.camera && (
              <span className="voice-flag live" title="Camera on">
                <CameraIcon />
              </span>
            )}
            {/* Muted lives on the stage tile now (VoiceStage); deafened
                stays here, since it is about what they can hear and has
                no tile of its own. */}
            {p.deafened && (
              <span className="voice-flag" title="Deafened">
                <HeadphonesIcon off />
              </span>
            )}
          </li>
        );
      })}
    </ul>
  );
}
