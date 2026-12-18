import { useQueryClient } from "@tanstack/react-query";
import { useChannelRecord } from "../../api/dms";
import { isAlerting } from "../../api/unreads";
import { type ChatMarkKind, chatMarkOf } from "./chatButton";

// The room's unread mark for the stage's chat button (chatButton.ts).
export function useChatMark(spaceId: string, channelId: string): ChatMarkKind {
  const queryClient = useQueryClient();
  const { channel } = useChannelRecord(spaceId, channelId);
  if (!channel) return null;
  return chatMarkOf(
    channel.alertCount,
    isAlerting(queryClient, spaceId, channel),
  );
}
