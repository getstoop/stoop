import { useQueryClient } from "@tanstack/react-query";
import { useChannelRecord } from "../../api/dms";
import { isAlerting } from "../../api/unreads";
import { badgeCount } from "../../core/unreads";

// The room's unread mark on the stage's chat button while the chat is
// hidden, so the row's badge still leads somewhere: the count of unread
// mentions and replies, else a dot while unread, and nothing for a muted
// room — the row's own rule (VoiceChannel).
export function ChatMark({
  spaceId,
  channelId,
}: {
  spaceId: string;
  channelId: string;
}) {
  const queryClient = useQueryClient();
  const { channel } = useChannelRecord(spaceId, channelId);
  if (!channel || !isAlerting(queryClient, spaceId, channel)) return null;
  if (channel.alertCount > 0)
    return (
      <span className="pill-badge" title="Unread mentions">
        {badgeCount(channel.alertCount)}
      </span>
    );
  return <span className="pill-dot corner" title="Unread messages" />;
}
