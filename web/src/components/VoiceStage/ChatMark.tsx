import { useQueryClient } from "@tanstack/react-query";
import { useChannelRecord } from "../../api/dms";
import { isAlerting } from "../../api/unreads";
import { badgeCount } from "../../core/unreads";

// The room's unread mark on the stage's chat button while the chat is
// hidden, so the row's badge still leads somewhere, by the row's own
// rule (VoiceChannel): the server's count of unread mentions and replies
// (mutes applied) whenever there is one, a thread's included, else a dot
// while the room is unread and not muted.
export function ChatMark({
  spaceId,
  channelId,
}: {
  spaceId: string;
  channelId: string;
}) {
  const queryClient = useQueryClient();
  const { channel } = useChannelRecord(spaceId, channelId);
  if (!channel) return null;
  if (channel.alertCount > 0)
    return (
      <span className="pill-badge" title="Unread mentions">
        {badgeCount(channel.alertCount)}
      </span>
    );
  if (!isAlerting(queryClient, spaceId, channel)) return null;
  return <span className="pill-dot corner" title="Unread messages" />;
}
